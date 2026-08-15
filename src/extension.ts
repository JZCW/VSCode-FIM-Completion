import * as vscode from 'vscode';
import { FimProvider } from './provider/fimProvider';
import { FimInlineCompletionProvider } from './completions/inlineCompletionProvider';
import { StatusBarManager } from './status/statusBarManager';
import { registerCommands } from './commands';

/**
 * 扩展激活。先拉取 SecretStorage 里的 API Key / 自定义 Header（以及迁移历史
 * 明文设置），再注册 provider——否则首次补全请求会与 secret 加载竞态、未鉴权。
 */
export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const provider = new FimProvider(context);
  await provider.loadSecrets();

  context.subscriptions.push(
    // 对所有文件注册内联补全；未配置/未启用时 no-op，切换设置即时生效。
    vscode.languages.registerInlineCompletionItemProvider(
      { pattern: '**' },
      new FimInlineCompletionProvider(provider)
    )
  );

  // 状态栏：连接状态 / 模型 / 最近耗时。点击进入配置向导。
  const statusBar = new StatusBarManager(provider);
  context.subscriptions.push(
    statusBar,
    provider.onDidChangeRequestState((event) => statusBar.onRequest(event))
  );

  registerCommands(context, provider);
}

export function deactivate(): void {
  // no-op
}
