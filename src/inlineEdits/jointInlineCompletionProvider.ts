import * as vscode from 'vscode';
import { Range, StreamedEdit } from './dataTypes';
import { toInlineSuggestion } from './isInlineSuggestion';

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
}

export interface JointProviderDeps {
  ghostText: GhostTextBackend;
  nextEdit: NextEditBackend;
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

/**
 * 统一内联补全 provider（对齐官方 `JointCompletionsProvider`）：一次触发同时
 * 请求 FIM 幽灵文本（光标处续写）与 NES（预测文件内下一处编辑），**竞速**：
 * 谁先返回且有货展示谁（方案 §4）。以 proposed API（metadata 重载）注册。
 *
 * NES 产出的编辑经 {@link toInlineSuggestion} 判定：
 * - 光标处幽灵文本 → 普通 inline completion item；
 * - 否则 → 远端 inline-edit 视图（isInlineEdit / displayLocation /
 *   jumpToPosition / completeBracketPairs），删除建议渲染为删除线。
 *
 * 想单独验证 NES 时：关掉 FIM（fim.enabled=false）+ 只开 NES，则 NES 恒胜出。
 */
export class JointCompletionsProvider
  implements vscode.InlineCompletionItemProvider
{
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

    // 防抖（沿用既有行为；官方用 metadata.debounceDelayMs，P3 再切换）。
    const debounceMs = this.deps.ghostText.getDebounceMs();
    if (debounceMs > 0) {
      await delay(debounceMs, token);
      if (token.isCancellationRequested) {
        return undefined;
      }
    }

    // NES 用独立的 CTS：一旦幽灵文本胜出，立即取消在途的 NES chat 请求。
    const nesCts = new vscode.CancellationTokenSource();
    const onMainCancel = token.onCancellationRequested(() => nesCts.cancel());
    try {
      const tasks: Array<Promise<vscode.InlineCompletionItem[]>> = [];
      let nesTaskIndex = -1;
      if (ghostEnabled) {
        tasks.push(this.runGhostText(document, position, token));
      }
      if (nesEnabled) {
        nesTaskIndex = tasks.length;
        tasks.push(this.runNes(document, position, context, nesCts.token));
      }

      const winner = await firstNonEmpty(tasks);
      if (token.isCancellationRequested || !winner || winner.items.length === 0) {
        return undefined;
      }

      if (nesTaskIndex >= 0 && winner.index === nesTaskIndex) {
        // NES 胜出：其 item 可能承载远端 inline-edit（删除线），启用 forward
        // stability，配合 handleDidPartiallyAcceptCompletionItem 让编辑器在
        // 用户沿建议输入时保持建议不抖动。
        const list = new vscode.InlineCompletionList(winner.items);
        list.enableForwardStability = true;
        return list;
      }
      return winner.items;
    } finally {
      nesCts.dispose();
      onMainCancel.dispose();
    }
  }

  /**
   * 记录部分接受进度（供 P3 的 forward-stability 续写复用）。
   * 兼容新旧两种签名（PartialAcceptInfo / acceptedLength）。
   */
  public handleDidPartiallyAcceptCompletionItem(
    _item: vscode.InlineCompletionItem,
    info: vscode.PartialAcceptInfo | number
  ): void {
    const acceptedLength = typeof info === 'number' ? info : info.acceptedLength;
    void acceptedLength; // P3: 用于续写；当前只保留接口。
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
    const pending = edits.find((e) => !e.applied);
    if (!pending) {
      return [];
    }
    const item = this.toCompletionItem(document, position, pending);
    return item ? [item] : [];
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

    const inline = toInlineSuggestion(cursor, docLine, edit.range, edit.newText);
    if (inline) {
      return new vscode.InlineCompletionItem(
        inline.newText,
        toVscodeRange(document, inline.range)
      );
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
    };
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

