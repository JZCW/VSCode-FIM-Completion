import * as vscode from 'vscode';

/**
 * 内联补全后端的最小接口。用窄接口把 VS Code 表面与 provider 内部解耦，
 * 保持依赖方向单向。
 */
export interface InlineCompletionBackend {
  isEnabled(): boolean;
  getDebounceMs(): number;
  provideInlineCompletion(
    textBefore: string,
    textAfter: string,
    token: vscode.CancellationToken
  ): Promise<string | undefined>;
}

/**
 * 在 `ms` 后 resolve；若取消先到则立即 resolve。用于按键防抖——VS Code 在
 * 新请求开始时取消上一个，被替代的补全在到达服务器前退出。
 */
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
 * 独立的 ghost-text 内联补全 provider，直接对接第三方云厂商的
 * `/v1/completions` 端点（FIM）。
 */
export class FimInlineCompletionProvider
  implements vscode.InlineCompletionItemProvider
{
  constructor(private readonly backend: InlineCompletionBackend) {}

  async provideInlineCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position,
    _context: vscode.InlineCompletionContext,
    token: vscode.CancellationToken
  ): Promise<vscode.InlineCompletionItem[] | undefined> {
    if (!this.backend.isEnabled()) {
      return undefined;
    }

    const debounceMs = this.backend.getDebounceMs();
    if (debounceMs > 0) {
      await delay(debounceMs, token);
      if (token.isCancellationRequested) {
        return undefined;
      }
    }

    const textBefore = document.getText(
      new vscode.Range(new vscode.Position(0, 0), position)
    );
    const endPosition = document.lineAt(document.lineCount - 1).range.end;
    const textAfter = document.getText(new vscode.Range(position, endPosition));

    const completion = await this.backend.provideInlineCompletion(
      textBefore,
      textAfter,
      token
    );
    if (!completion || token.isCancellationRequested) {
      return undefined;
    }

    return [
      new vscode.InlineCompletionItem(
        completion,
        new vscode.Range(position, position)
      ),
    ];
  }
}
