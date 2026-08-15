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

async function promptModel(
  suggested: string[],
  current: string
): Promise<string | undefined> {
  const items = [
    ...suggested.map((m) => ({ label: m, description: '建议' })),
    { label: '$(edit) 输入其他模型 ID…', description: '', isFreeText: true },
  ];
  const picked = await vscode.window.showQuickPick(items, {
    title: 'FIM Completion — 模型',
    placeHolder: current || '选择或输入模型 ID',
    matchOnDescription: true,
    ignoreFocusOut: true,
  });
  if (!picked) {
    return undefined;
  }
  if ((picked as { isFreeText?: boolean }).isFreeText) {
    return vscode.window.showInputBox({
      title: 'FIM Completion — 模型 ID',
      value: current,
      placeHolder: '例如 deepseek-coder',
      ignoreFocusOut: true,
      validateInput: (value) => (value.trim() ? undefined : '模型 ID 不能为空'),
    });
  }
  return picked.label;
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
