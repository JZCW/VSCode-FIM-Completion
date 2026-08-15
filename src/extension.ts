import * as vscode from 'vscode';
import { FimProvider } from './provider/fimProvider';
import { StatusBarManager } from './status/statusBarManager';
import { registerCommands } from './commands';

/**
 * 扩展激活。先拉取 SecretStorage 里的 API Key / 自定义 Header（以及迁移历史
 * 明文设置），再注册统一 provider（官方风格 JointCompletionsProvider）——
 * 否则首次补全请求会与 secret 加载竞态、未鉴权。
 */
export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const provider = new FimProvider(context);
  await provider.loadSecrets();

  context.subscriptions.push(
    // 统一内联补全 provider：FIM 幽灵文本（当前里程碑已生效）+ NES（骨架）。
    // 以 proposed API（metadata 重载）注册，为 NES 的 inline-edit 渲染
    // （isInlineEdit / displayLocation / jumpToPosition）预留类型与通道。
    vscode.languages.registerInlineCompletionItemProvider(
      { pattern: '**' },
      provider.createInlineCompletionProvider(),
      {
        displayName: 'FIM Completion',
        groupId: 'nes',
        yieldTo: [],
      }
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
