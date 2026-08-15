import * as vscode from 'vscode';
import { NextEditRequestContext, StreamedEdit } from './dataTypes';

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

/** NES 后端的最小接口。P1 只消费 isEnabled；P2 起消费 provideNextEdit。 */
export interface NextEditBackend {
  isEnabled(): boolean;
  provideNextEdit(
    context: NextEditRequestContext,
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

/**
 * 统一内联补全 provider（对齐官方 `JointCompletionsProvider`）：一次触发同时
 * 请求 FIM 幽灵文本（光标处续写）与 NES（预测文件内下一处编辑），竞速展示。
 *
 * 当前里程碑（P0–P1）：只跑 FIM 幽灵文本路径；NES 路径已挂接骨架（isEnabled
 * 检查），不产出。以 proposed API（metadata 重载）注册，为 P2 的 NES 项
 * （isInlineEdit / showRange / displayLocation / jumpToPosition）预留通道。
 */
export class JointCompletionsProvider
  implements vscode.InlineCompletionItemProvider
{
  constructor(private readonly deps: JointProviderDeps) {}

  public async provideInlineCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position,
    _context: vscode.InlineCompletionContext,
    token: vscode.CancellationToken
  ): Promise<vscode.InlineCompletionItem[] | undefined> {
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

    const items: vscode.InlineCompletionItem[] = [];

    // ---- 路径①：FIM 幽灵文本 ----
    if (ghostEnabled) {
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
      if (completion && !token.isCancellationRequested) {
        items.push(
          new vscode.InlineCompletionItem(
            completion,
            new vscode.Range(position, position)
          )
        );
      }
    }

    // ---- 路径②：NES（P1 骨架：不产出建议；P2 填充）----
    // P2: 调用 nextEdit.provideNextEdit(...) 并发竞速，产出的 edit 经
    // toInlineSuggestion 判定：同行纯插入→幽灵文本；否则→远端 inline-edit
    // 视图（isInlineEdit / displayLocation / jumpToPosition）。
    if (nesEnabled) {
      this.deps.log('NES enabled but not wired yet (P2).');
    }

    if (token.isCancellationRequested || items.length === 0) {
      return undefined;
    }
    return items;
  }
}
