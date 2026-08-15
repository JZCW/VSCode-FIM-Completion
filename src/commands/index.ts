import * as vscode from 'vscode';
import { FimProvider } from '../provider/fimProvider';
import { editCustomHeadersFlow } from './editCustomHeaders';
import { openModelManager } from '../webview/modelManagerPanel';

/** 密码输入框 → SecretStorage（留空保持不变）。 */
async function promptApiKey(
  title: string,
  routeLabel: string,
  hasKey: boolean
): Promise<string | undefined> {
  return vscode.window.showInputBox({
    title,
    prompt: `${routeLabel} API Key（保存到 VS Code 安全存储）`,
    password: true,
    placeHolder: hasKey ? '(已保存，输入以更新，留空保持不变)' : 'sk-...',
    ignoreFocusOut: true,
  });
}

export function registerCommands(
  context: vscode.ExtensionContext,
  provider: FimProvider
): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('fim.openModelManager', () =>
      openModelManager(provider)
    ),

    vscode.commands.registerCommand('fim.setApiKey', async () => {
      const key = await promptApiKey(
        'FIM Completion — FIM API Key',
        'FIM',
        provider.getConfig().apiKey.length > 0
      );
      if (key === undefined) {
        return;
      }
      if (key.trim()) {
        await provider.setApiKey(key.trim());
        provider.reloadConfig();
        vscode.window.showInformationMessage('FIM: API Key 已保存到安全存储。');
      }
    }),

    vscode.commands.registerCommand('fim.setNesApiKey', async () => {
      const key = await promptApiKey(
        'FIM Completion — NES API Key',
        'NES',
        provider.getNesConfig().apiKey.length > 0
      );
      if (key === undefined) {
        return;
      }
      if (key.trim()) {
        await provider.setNesApiKey(key.trim());
        provider.reloadConfig();
        vscode.window.showInformationMessage('NES: API Key 已保存到安全存储。');
      }
    }),

    vscode.commands.registerCommand('fim.testConnection', async () => {
      const result = await provider.testConnection();
      if (result.ok) {
        vscode.window.showInformationMessage(`FIM: ${result.message}`);
      } else {
        vscode.window.showErrorMessage(`FIM: ${result.message}`);
      }
    }),

    vscode.commands.registerCommand('fim.testNesConnection', async () => {
      const result = await provider.testNesConnection();
      if (result.ok) {
        vscode.window.showInformationMessage(`NES: ${result.message}`);
      } else {
        vscode.window.showErrorMessage(`NES: ${result.message}`);
      }
    }),

    vscode.commands.registerCommand('fim.toggle', async () => {
      const config = provider.getConfig();
      const cfg = vscode.workspace.getConfiguration('fim');
      await cfg.update('enabled', !config.enabled, vscode.ConfigurationTarget.Global);
      vscode.window.showInformationMessage(
        `FIM Completion: ${config.enabled ? '已禁用' : '已启用'}内联补全。`
      );
    }),

    vscode.commands.registerCommand('fim.showOutput', () => {
      provider.getOutputChannel().show(true);
    }),

    vscode.commands.registerCommand('fim.editCustomHeaders', () =>
      editCustomHeadersFlow(provider)
    )
  );
}
