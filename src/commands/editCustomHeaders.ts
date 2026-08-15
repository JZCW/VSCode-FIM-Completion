import * as vscode from 'vscode';
import { FimProvider } from '../provider/fimProvider';

/**
 * 编辑自定义 HTTP Header（如 Azure 的 `api-key`）。以 "Name: Value" 每行一个
 * 的方式输入，存储在 SecretStorage。留空则清空全部。
 */
export async function editCustomHeadersFlow(provider: FimProvider): Promise<void> {
  const current = provider.getConfig().customHeaders;
  const currentText = Object.entries(current)
    .map(([name, value]) => `${name}: ${value}`)
    .join('\n');

  const input = await vscode.window.showInputBox({
    title: 'FIM Completion — Custom Headers',
    prompt: '每行一个 Header，格式 "Name: Value"。留空清空。',
    value: currentText,
    placeHolder: 'api-key: xxx\nX-Tenant: yyy',
    ignoreFocusOut: true,
  });
  if (input === undefined) {
    return; // 取消
  }

  const headers: Record<string, string> = {};
  for (const line of input.split('\n')) {
    const idx = line.indexOf(':');
    if (idx > 0) {
      const name = line.slice(0, idx).trim();
      const value = line.slice(idx + 1).trim();
      if (name) {
        headers[name] = value;
      }
    }
  }

  await provider.setCustomHeaders(headers);
  provider.reloadConfig();
  vscode.window.showInformationMessage(
    `FIM: 已保存 ${Object.keys(headers).length} 个自定义 Header。`
  );
}
