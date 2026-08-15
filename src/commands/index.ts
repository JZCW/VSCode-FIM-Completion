import * as vscode from 'vscode';
import { FimProvider } from '../provider/fimProvider';
import { configureProviderFlow } from './configureProvider';
import { editCustomHeadersFlow } from './editCustomHeaders';

export function registerCommands(
  context: vscode.ExtensionContext,
  provider: FimProvider
): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('fim.configureProvider', () =>
      configureProviderFlow(provider)
    ),

    vscode.commands.registerCommand('fim.configureNes', () =>
      configureProviderFlow(provider, 'nes')
    ),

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
