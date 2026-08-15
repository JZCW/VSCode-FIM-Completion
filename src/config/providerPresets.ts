/**
 * 厂商预设 —— 标准 OpenAI 兼容端点的常见云端厂商。每个厂商同时给出 FIM 与
 * NES 两条路由的默认模型：
 * - `defaultModel`：FIM（幽灵文本）路由的默认模型（/v1/completions + suffix）；
 * - `nesModel`：NES（chat）路由的默认模型（/v1/chat/completions）。
 * 二者可以不同，以满足"FIM 与普通调用选择不同模型或端点"。
 */
export interface ProviderPreset {
  id: string;
  label: string;
  /** 默认 Base URL（不含 `/v1` 也兼容，客户端会归一化）。 */
  baseUrl: string;
  /** FIM 路由默认模型 ID（注册表为空时使用）。 */
  defaultModel: string;
  /** NES（chat）路由默认模型 ID（注册表为空时使用）。 */
  nesModel: string;
}

export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com',
    defaultModel: 'deepseek-coder',
    nesModel: 'deepseek-chat',
  },
  {
    id: 'dashscope',
    label: '阿里云百炼 Qwen',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen2.5-coder-32b-instruct',
    nesModel: 'qwen2.5-coder-32b-instruct',
  },
  {
    id: 'together',
    label: 'Together AI',
    baseUrl: 'https://api.together.xyz/v1',
    defaultModel: 'Qwen/Qwen2.5-Coder-32B-Instruct',
    nesModel: 'Qwen/Qwen2.5-Coder-32B-Instruct',
  },
];
