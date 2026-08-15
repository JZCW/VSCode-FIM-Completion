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

/** 流式（stream:true）响应的单个 chunk。 */
export interface ChatCompletionChunk {
  id?: string;
  object?: string;
  created?: number;
  model?: string;
  choices?: Array<{
    index?: number;
    delta?: { role?: ChatRole; content?: string };
    finish_reason?: string | null;
  }>;
}

/** 从流式 chunk 的 JSON payload 中提取增量文本；非 JSON/无内容 → ''。 */
export function extractDeltaContent(payload: string): string {
  try {
    const chunk = JSON.parse(payload) as ChatCompletionChunk;
    const content = chunk.choices?.[0]?.delta?.content;
    return typeof content === 'string' ? content : '';
  } catch {
    return '';
  }
}

/** 从 chat 响应中取出首条消息文本；取不到时返回空字符串。 */
export function extractChatText(
  response: ChatCompletionResponse | undefined
): string {
  const content = response?.choices?.[0]?.message?.content;
  return typeof content === 'string' ? content : '';
}
