/**
 * 厂商预设 —— 标准 OpenAI 兼容端点的常见云端厂商。切换 provider 即切换
 * Base URL 与推荐模型。`custom` 由用户自行填写 baseUrl 与 model。
 */
export interface ProviderPreset {
  id: string;
  label: string;
  /** 默认 Base URL（不含 `/v1` 也兼容，客户端会归一化）。 */
  baseUrl: string;
  /** 默认模型 ID（设置中未填写 fim.model 时使用）。 */
  defaultModel: string;
  /** 配置向导中建议的模型列表。 */
  suggestedModels: string[];
}

export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com',
    defaultModel: 'deepseek-coder',
    suggestedModels: ['deepseek-coder', 'deepseek-chat'],
  },
  {
    id: 'dashscope',
    label: '阿里云百炼 Qwen',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen2.5-coder-32b-instruct',
    suggestedModels: [
      'qwen2.5-coder-32b-instruct',
      'qwen2.5-coder-14b-instruct',
      'qwen2.5-coder-7b-instruct',
      'qwen2.5-coder-3b-instruct',
    ],
  },
  {
    id: 'together',
    label: 'Together AI',
    baseUrl: 'https://api.together.xyz/v1',
    defaultModel: 'Qwen/Qwen2.5-Coder-32B-Instruct',
    suggestedModels: [
      'Qwen/Qwen2.5-Coder-32B-Instruct',
      'Qwen/Qwen2.5-Coder-7B-Instruct',
      'deepseek-ai/DeepSeek-Coder-V2-Instruct',
    ],
  },
  {
    id: 'custom',
    label: '自定义 (Custom)',
    baseUrl: '',
    defaultModel: '',
    suggestedModels: [],
  },
];

export function getPresetById(id: string): ProviderPreset {
  return (
    PROVIDER_PRESETS.find((p) => p.id === id) ?? PROVIDER_PRESETS[0]
  );
}
