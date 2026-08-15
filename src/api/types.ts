/**
 * OpenAI 兼容的 `/v1/completions` 类型定义（FIM 使用）。
 */

export interface FIMCompletionRequest {
  model: string;
  /** 光标前文本（FIM prompt）。 */
  prompt: string;
  /** 光标后文本（FIM suffix）。省略即纯 prefix 续写。 */
  suffix?: string;
  max_tokens?: number;
  temperature?: number;
  top_p?: number;
  stream?: boolean;
  stop?: string[];
  [key: string]: unknown;
}

export interface FIMCompletionChoice {
  text?: string;
  index?: number;
  finish_reason?: string | null;
}

export interface FIMCompletionResponse {
  id?: string;
  object?: string;
  created?: number;
  model?: string;
  choices?: FIMCompletionChoice[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}

/** `/v1/models` 响应（用于“测试连接”，不做自动发现）。 */
export interface OpenAIModelsResponse {
  object?: string;
  data?: Array<{ id: string; object?: string }>;
}
