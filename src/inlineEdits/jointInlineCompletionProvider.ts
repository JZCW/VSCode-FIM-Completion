import * as vscode from 'vscode';
import { Range, rebaseEdit, StreamedEdit } from './dataTypes';
import { toInlineSuggestion } from './isInlineSuggestion';
import { RejectionCollector } from './rejectionCollector';

/** FIM 幽灵文本后端的最小接口（由 FimProvider 实现，封装 InlineCompletionService）。 */
export interface GhostTextBackend {
  isEnabled(): boolean;
  getDebounceMs(): number;
  provideCompletion(
    textBefore: string,
    textAfter: string,
    token: vscode.CancellationToken
  ): Promise<string | undefined>;
}

/** NES 后端的最小接口（由 FimProvider 实现，内部组装 NextEditRequestContext）。 */
export interface NextEditBackend {
  isEnabled(): boolean;
  provideNextEdit(
    document: vscode.TextDocument,
    position: vscode.Position,
    context: vscode.InlineCompletionContext,
    token: vscode.CancellationToken
  ): AsyncGenerator<StreamedEdit>;
  /** 记录一条被用户拒绝的编辑（按 correlationId/签名）。 */
  rejectBySignature?(signature: string): void;
}

export interface JointProviderDeps {
  ghostText: GhostTextBackend;
  nextEdit: NextEditBackend;
  /** NES 触发激进程度 → 额外延迟（ms）。0 表示立即。 */
  getNesEagernessDelayMs: () => number;
  /** 模型切换 UI：读取 NES 模型选项（当前 + 可选列表）。 */
  getNesModelOptions?: () => { current: string; values: string[] };
  /** 模型切换 UI：写回 NES 模型并重载配置。 */
  setNesModel?: (model: string) => Promise<void>;
  /** 模型切换 UI：当前模型信息（FIM/NES 显示）。 */
  getModelInfo?: () => vscode.InlineCompletionModelInfo | undefined;
  log: (message: string) => void;
}

/** 在 `ms` 后 resolve；若取消先到则立即 resolve。用于按键防抖。 */
function delay(ms: number, token: vscode.CancellationToken): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    const sub = token.onCancellationRequested(() => {
      clearTimeout(timer);
      sub.dispose();
      resolve();
    });
  });
}

/** 竞速：首个产生非空结果的 task 胜出，返回其下标与结果；全部空则 undefined。 */
function firstNonEmpty(
  tasks: ReadonlyArray<Promise<vscode.InlineCompletionItem[]>>
): Promise<
  { index: number; items: vscode.InlineCompletionItem[] } | undefined
> {
  return new Promise((resolve) => {
    let pending = tasks.length;
    let settled = false;
    const onSettle = () => {
      pending--;
      if (pending === 0 && !settled) {
        settled = true;
        resolve(undefined);
      }
    };
    tasks.forEach((task, index) => {
      task.then(
        (items) => {
          if (!settled && items.length > 0) {
            settled = true;
            resolve({ index, items });
          } else {
            onSettle();
          }
        },
        () => onSettle()
      );
    });
  });
}

function positionsEqual(a: vscode.Position, b: vscode.Position): boolean {
  return a.line === b.line && a.character === b.character;
}

/**
 * 统一内联补全 provider（对齐官方 `JointCompletionsProvider`）：一次触发同时
 * 请求 FIM 幽灵文本与 NES，**竞速**——谁先返回且有货展示谁（方案 §4）。
 *
 * P3 增强：
 * - **NES 接管**：幽灵文本先展示；NES 稍后返回远端编辑时经 `onDidChange` 触发
 *   接管（替换幽灵文本），让删除线/远端编辑在 FIM 开启时也能看到；
 * - **拒绝收集**：`handleEndOfLifetime` 记录被拒编辑（correlationId），不再复现；
 * - **Eagerness**：NES 请求按激进程度附加延迟；
 * - **模型切换 UI**：暴露 `providerOptions` / `modelInfo`（proposed）供编辑器
 *   内联补全小组件切换 NES 模型。
 *
 * 以 proposed API（metadata 重载）注册。想单独验证 NES：`fim.enabled=false` +
 * `fim.nes.enabled=true`（NES 恒胜出）。
 */
export class JointCompletionsProvider
  implements vscode.InlineCompletionItemProvider
{
  private pendingNes:
    | { items: vscode.InlineCompletionItem[]; position: vscode.Position }
    | undefined;

  /** 连续 NES 链：一次响应里的多个 edit，接受后免模型调用逐条给出。 */
  private chain?: { edits: StreamedEdit[]; index: number };
  /** 上一条已接受、下一次触发直接服链中下一条。 */
  private chainArmed = false;

  private readonly _onDidChange =
    new vscode.EventEmitter<vscode.InlineCompletionChangeHint | void>();
  readonly onDidChange = this._onDidChange.event;

  private readonly _onDidChangeProviderOptions = new vscode.EventEmitter<void>();
  readonly onDidChangeProviderOptions = this._onDidChangeProviderOptions.event;

  constructor(private readonly deps: JointProviderDeps) {}

  public async provideInlineCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position,
    context: vscode.InlineCompletionContext,
    token: vscode.CancellationToken
  ): Promise<vscode.InlineCompletionItem[] | vscode.InlineCompletionList | undefined> {
    const ghostEnabled = this.deps.ghostText.isEnabled();
    const nesEnabled = this.deps.nextEdit.isEnabled();
    if (!ghostEnabled && !nesEnabled) {
      return undefined;
    }

    // 我们 own 的 onDidChange 触发的接管重请求：直接返回挂起的 NES 建议。
    if (
      context.changeHint !== undefined &&
      this.pendingNes &&
      positionsEqual(this.pendingNes.position, position)
    ) {
      const pending = this.pendingNes;
      this.pendingNes = undefined;
      return this.toNesList(pending.items);
    }
    this.pendingNes = undefined;

    // 连续 NES：上一条已被接受 → 直接服链中下一条（免模型调用）。
    if (this.chainArmed && this.chain) {
      const chain = this.chain;
      if (chain.index + 1 < chain.edits.length) {
        const next = chain.edits[chain.index + 1];
        const prior = chain.edits
          .slice(0, chain.index + 1)
          .map((e) => e.edit);
        const rebased: StreamedEdit = {
          ...next,
          edit: rebaseEdit(next.edit, prior),
        };
        chain.index += 1;
        this.chainArmed = false;
        const item = this.toCompletionItem(document, position, rebased);
        if (item) {
          return this.toNesList([item]);
        }
      } else {
        // 链已耗尽。
        this.chain = undefined;
      }
    }
    this.chainArmed = false;

    // 防抖（沿用既有行为；官方用 metadata.debounceDelayMs，暂保留手动防抖以
    // 配合 Eagerness 对 NES 的独立延迟控制）。
    const debounceMs = this.deps.ghostText.getDebounceMs();
    if (debounceMs > 0) {
      await delay(debounceMs, token);
      if (token.isCancellationRequested) {
        return undefined;
      }
    }

    const tasks: Array<Promise<vscode.InlineCompletionItem[]>> = [];
    let nesTaskIndex = -1;
    if (ghostEnabled) {
      tasks.push(this.runGhostText(document, position, token));
    }
    if (nesEnabled) {
      nesTaskIndex = tasks.length;
      tasks.push(this.runNes(document, position, context, token));
    }

    const winner = await firstNonEmpty(tasks);
    if (token.isCancellationRequested || !winner || winner.items.length === 0) {
      return undefined;
    }

    if (nesTaskIndex >= 0 && winner.index === nesTaskIndex) {
      // NES 胜出：直接展示。
      return this.toNesList(winner.items);
    }

    // 幽灵文本胜出：立即展示；NES 稍后返回远端编辑时接管。
    if (nesEnabled) {
      this.scheduleNesTakeover(tasks[nesTaskIndex], token, position);
    }
    return winner.items;
  }

  /** 记录部分接受进度（供 forward-stability 续写复用；兼容新旧签名）。 */
  public handleDidPartiallyAcceptCompletionItem(
    _item: vscode.InlineCompletionItem,
    info: vscode.PartialAcceptInfo | number
  ): void {
    const acceptedLength = typeof info === 'number' ? info : info.acceptedLength;
    void acceptedLength; // P3+：用于续写；当前只保留接口。
  }

  /** 建议生命周期结束：接受 → 推进连续链；显式拒绝 → 记录，避免复现。 */
  public handleEndOfLifetime(
    item: vscode.InlineCompletionItem,
    reason: vscode.InlineCompletionEndOfLifeReason
  ): void {
    switch (reason.kind) {
      case vscode.InlineCompletionEndOfLifeReasonKind.Accepted:
        if (this.chain && this.chain.index + 1 < this.chain.edits.length) {
          this.chainArmed = true;
        } else {
          this.chain = undefined;
        }
        break;
      case vscode.InlineCompletionEndOfLifeReasonKind.Rejected:
        if (item.correlationId) {
          this.deps.nextEdit.rejectBySignature?.(item.correlationId);
        }
        this.chain = undefined;
        this.chainArmed = false;
        break;
      default:
        break;
    }
  }

  // ---- 模型切换 UI（proposed providerOptions / modelInfo） ----

  public get modelInfo(): vscode.InlineCompletionModelInfo | undefined {
    return this.deps.getModelInfo?.();
  }

  public get providerOptions():
    | readonly vscode.InlineCompletionProviderOption[]
    | undefined {
    const opts = this.deps.getNesModelOptions?.();
    if (!opts || opts.values.length === 0) {
      return undefined;
    }
    return [
      {
        id: 'nesModel',
        label: 'NES 模型',
        values: opts.values.map((v) => ({ id: v, label: v })),
        currentValueId: opts.current,
      },
    ];
  }

  public async setProviderOptionValue(
    optionId: string,
    valueId: string
  ): Promise<void> {
    if (optionId === 'nesModel' && this.deps.setNesModel) {
      await this.deps.setNesModel(valueId);
      this._onDidChangeProviderOptions.fire();
    }
  }

  /** 配置变更后由 FimProvider 调用，刷新小组件选项。 */
  public refreshProviderOptions(): void {
    this._onDidChangeProviderOptions.fire();
  }

  // ---- 路径①：FIM 幽灵文本 ----

  private async runGhostText(
    document: vscode.TextDocument,
    position: vscode.Position,
    token: vscode.CancellationToken
  ): Promise<vscode.InlineCompletionItem[]> {
    const textBefore = document.getText(
      new vscode.Range(new vscode.Position(0, 0), position)
    );
    const endPosition = document.lineAt(document.lineCount - 1).range.end;
    const textAfter = document.getText(new vscode.Range(position, endPosition));

    const completion = await this.deps.ghostText.provideCompletion(
      textBefore,
      textAfter,
      token
    );
    if (!completion || token.isCancellationRequested) {
      return [];
    }
    return [
      new vscode.InlineCompletionItem(
        completion,
        new vscode.Range(position, position)
      ),
    ];
  }

  // ---- 路径②：NES ----

  private async runNes(
    document: vscode.TextDocument,
    position: vscode.Position,
    context: vscode.InlineCompletionContext,
    token: vscode.CancellationToken
  ): Promise<vscode.InlineCompletionItem[]> {
    // Eagerness：按激进程度附加 NES 独立延迟（0 = 立即）。
    const eagernessDelay = this.deps.getNesEagernessDelayMs();
    if (eagernessDelay > 0) {
      await delay(eagernessDelay, token);
      if (token.isCancellationRequested) {
        return [];
      }
    }

    const edits: StreamedEdit[] = [];
    for await (const edit of this.deps.nextEdit.provideNextEdit(
      document,
      position,
      context,
      token
    )) {
      edits.push(edit);
      if (token.isCancellationRequested) {
        break;
      }
    }
    if (edits.length === 0) {
      return [];
    }
    // 多 edit → 建立连续 NES 链（第 0 个展示，其余接受后逐条给出）。
    if (edits.length > 1) {
      this.chain = { edits, index: 0 };
      this.chainArmed = false;
    }
    const pending = edits.find((e) => !e.applied);
    if (!pending) {
      return [];
    }
    const item = this.toCompletionItem(document, position, pending);
    return item ? [item] : [];
  }

  /** 幽灵文本已展示、NES 稍后返回远端编辑 → onDidChange 触发接管。 */
  private scheduleNesTakeover(
    nesTask: Promise<vscode.InlineCompletionItem[]>,
    token: vscode.CancellationToken,
    position: vscode.Position
  ): void {
    void nesTask.then(
      (items) => {
        if (token.isCancellationRequested || items.length === 0) {
          return;
        }
        // 仅远端 inline-edit 接管，避免与 FIM 幽灵文本抖动。
        if (!items.some((i) => i.isInlineEdit)) {
          return;
        }
        this.pendingNes = {
          items,
          position: new vscode.Position(position.line, position.character),
        };
        this._onDidChange.fire({ data: { source: 'nes' } });
      },
      () => {
        /* 请求失败：忽略，保持幽灵文本。 */
      }
    );
  }

  /** 把 NES 编辑转成 VS Code item：光标幽灵文本 或 远端 inline-edit。 */
  private toCompletionItem(
    document: vscode.TextDocument,
    position: vscode.Position,
    streamedEdit: StreamedEdit
  ): vscode.InlineCompletionItem | undefined {
    const edit = streamedEdit.edit;
    const cursor = {
      lineNumber: position.line + 1,
      column: position.character + 1,
    };
    const docLine = document.lineAt(position.line).text;
    // correlationId = 编辑签名，供 handleEndOfLifetime 拒绝收集。
    const correlationId = RejectionCollector.signature(edit);

    const inline = toInlineSuggestion(cursor, docLine, edit.range, edit.newText);
    if (inline) {
      const item = new vscode.InlineCompletionItem(
        inline.newText,
        toVscodeRange(document, inline.range)
      );
      item.correlationId = correlationId;
      return item;
    }

    // 远端 inline-edit 视图（含删除建议的删除线渲染）。
    const vRange = toVscodeRange(document, edit.range);
    return {
      insertText: edit.newText,
      range: vRange,
      isInlineEdit: true,
      showRange: vRange,
      displayLocation: {
        range: vRange,
        kind: vscode.InlineCompletionDisplayLocationKind.Code,
        label: 'Next edit',
      },
      jumpToPosition: new vscode.Position(
        Math.min(edit.range.startLineNumber - 1, document.lineCount - 1),
        Math.max(0, edit.range.startColumn - 1)
      ),
      completeBracketPairs: true,
      correlationId,
    };
  }

  private toNesList(
    items: vscode.InlineCompletionItem[]
  ): vscode.InlineCompletionList {
    const list = new vscode.InlineCompletionList(items);
    list.enableForwardStability = true;
    return list;
  }
}

/** 把 1-based Range 转成 vscode.Range（整行区间按行尾收敛）。 */
function toVscodeRange(document: vscode.TextDocument, r: Range): vscode.Range {
  const endLine = Math.min(r.endLineNumber - 1, document.lineCount - 1);
  const endLineLength = document.lineAt(endLine).text.length;
  const endCol =
    r.endColumn === Number.MAX_SAFE_INTEGER
      ? endLineLength
      : Math.max(0, r.endColumn - 1);
  return new vscode.Range(
    r.startLineNumber - 1,
    Math.max(0, r.startColumn - 1),
    endLine,
    endCol
  );
}
