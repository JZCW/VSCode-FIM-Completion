import * as vscode from 'vscode';
import { PROVIDER_PRESETS, ProviderPreset } from '../config/providerPresets';
import { FimProvider } from '../provider/fimProvider';

async function pickTarget(): Promise<vscode.ConfigurationTarget> {
  const pick = await vscode.window.showQuickPick(
    [
      {
        label: 'User',
        description: '应用到所有工作区',
        target: vscode.ConfigurationTarget.Global,
      },
      {
        label: 'Workspace',
        description: '仅应用到当前工作区',
        target: vscode.ConfigurationTarget.Workspace,
      },
    ],
    { title: 'FIM Completion — 配置范围', placeHolder: '保存到 User 还是 Workspace？', ignoreFocusOut: true }
  );
  return pick?.target ?? vscode.ConfigurationTarget.Global;
}

async function promptBaseUrl(current: string): Promise<string | undefined> {
  return vscode.window.showInputBox({
    title: 'FIM Completion — Base URL',
    prompt: 'OpenAI 兼容端点 Base URL（无需带 /v1）',
    value: current,
    placeHolder: 'https://api.example.com',
    ignoreFocusOut: true,
    validateInput: (value) => {
      if (!value.trim()) {
        return 'Base URL 不能为空';
      }
      try {
        new URL(value);
        return undefined;
      } catch {
        return '请输入合法的 URL';
      }
    },
  });
}

/**
 * 模型选择：既支持从建议列表选中，也支持直接键入自定义模型名后回车。
 *
 * 用 `createQuickPick()` 而不是 `showQuickPick()` —— 后者只按输入过滤列表，
 * 不接收自由文本：输入不在建议列表里的自定义名时列表被过滤为空、无可选项，
 * 回车会卡住无法继续。这里预填当前/默认模型（保持默认，可回车直接沿用），
 * 一旦用户键入了与默认不同的文本，就把它当作自定义模型名提交。
 */
async function promptModel(
  suggested: string[],
  current: string
): Promise<string | undefined> {
  const initialValue = current;
  const quickPick = vscode.window.createQuickPick<vscode.QuickPickItem>();
  quickPick.title = 'FIM Completion — 模型';
  quickPick.placeholder = '选择建议模型，或直接输入模型 ID 后回车';
  quickPick.items = suggested.map((m) => ({
    label: m,
    description: '建议',
  }));
  quickPick.value = initialValue;
  quickPick.matchOnDescription = true;
  quickPick.ignoreFocusOut = true;

  try {
    return await new Promise<string | undefined>((resolve) => {
      quickPick.onDidAccept(() => {
        const selected = quickPick.selectedItems[0] as
          | vscode.QuickPickItem
          | undefined;
        const typed = quickPick.value.trim();
        let value: string | undefined;
        if (typed && typed !== initialValue) {
          // 用户键入了自定义模型名 —— 优先采用。
          value = typed;
        } else if (selected) {
          // 未改动输入，取选中的建议项。
          value = selected.label;
        } else if (typed) {
          // 未改动且无选中项：沿用默认/当前模型。
          value = typed;
        }
        resolve(value);
        quickPick.dispose();
      });
      quickPick.onDidHide(() => {
        resolve(undefined);
        quickPick.dispose();
      });
      quickPick.show();
    });
  } finally {
    // 兜底释放（重复 dispose 是安全的）。
    quickPick.dispose();
  }
}

/**
 * 配置向导：选厂商 → （custom 时填 Base URL）→ 选模型 → 填 API Key →
 * 选保存范围 → 落盘 → 测试连接。
 */
export async function configureProviderFlow(provider: FimProvider): Promise<void> {
  const current = provider.getConfig();

  const presetPicks = PROVIDER_PRESETS.map((preset) => ({
    label: preset.label,
    description: preset.baseUrl || '需手动填写 Base URL',
    detail:
      preset.suggestedModels.length > 0
        ? `建议模型：${preset.suggestedModels.slice(0, 3).join(', ')}`
        : undefined,
    preset,
  }));

  const pickedProvider = await vscode.window.showQuickPick(presetPicks, {
    title: 'FIM Completion — 选择厂商',
    placeHolder: '选择模型厂商',
    ignoreFocusOut: true,
  });
  if (!pickedProvider) {
    return;
  }
  const preset: ProviderPreset = pickedProvider.preset;

  let baseUrl = current.providerId === preset.id ? current.baseUrl : preset.baseUrl;
  if (preset.id === 'custom' || baseUrl === '') {
    const input = await promptBaseUrl(baseUrl);
    if (input === undefined) {
      return;
    }
    baseUrl = input.trim();
  }

  const model = await promptModel(preset.suggestedModels, current.model);
  if (model === undefined) {
    return;
  }

  const apiKey = await vscode.window.showInputBox({
    title: 'FIM Completion — API Key',
    prompt: `API Key for ${preset.label}（保存到 VS Code 安全存储）`,
    password: true,
    placeHolder: current.apiKey ? '(已保存，输入以更新，留空保持不变)' : 'sk-...',
    ignoreFocusOut: true,
  });
  if (apiKey === undefined) {
    return;
  }
  if (apiKey.trim()) {
    await provider.setApiKey(apiKey.trim());
  }

  const target = await pickTarget();

  const cfg = vscode.workspace.getConfiguration('fim');
  await cfg.update('provider', preset.id, target);
  await cfg.update('baseUrl', baseUrl, target);
  await cfg.update('model', model, target);

  provider.reloadConfig();

  const result = await provider.testConnection();
  if (result.ok) {
    vscode.window.showInformationMessage(`FIM: 配置完成 — ${result.message}`);
  } else {
    vscode.window.showWarningMessage(`FIM: 已保存配置，但连接测试失败 — ${result.message}`);
  }
}
