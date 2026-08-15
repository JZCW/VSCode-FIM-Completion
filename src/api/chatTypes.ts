/**
 * OpenAI 兼容的 `/v1/chat/completions` 类型定义（NES 路由使用）。
 */

export type ChatRole = 'system' | 'user' | 'assistant';

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export interface ChatCompletionRequest {
  model: string;
  messages: ChatMessage[];
  max_tokens?: number;
  temperature?: number;
  top_p?: number;
  stream?: boolean;
  stop?: string[];
  [key: string]: unknown;
}

export interface ChatCompletionChoice {
  index?: number;
  message?: { role?: ChatRole; content?: string };
  finish_reason?: string | null;
}

export interface ChatCompletionResponse {
  id?: string;
  object?: string;
  created?: number;
  model?: string;
  choices?: ChatCompletionChoice[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}

/** 从 chat 响应中取出首条消息文本；取不到时返回空字符串。 */
export function extractChatText(
  response: ChatCompletionResponse | undefined
): string {
  const content = response?.choices?.[0]?.message?.content;
  return typeof content === 'string' ? content : '';
}
