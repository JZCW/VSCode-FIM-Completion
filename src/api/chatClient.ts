import { buildChatEndpoint, buildHeaders } from './requestBuilder';
import { CompletionHttpError, describeFetchError } from './httpError';
import type { FimClientOptions } from './client';
import { ChatCompletionRequest, ChatCompletionResponse } from './chatTypes';
import type { CancellationTokenLike } from '../inlineEdits/dataTypes';
import { parseSseChunk, SSE_DONE } from './sse';

export type { CancellationTokenLike } from '../inlineEdits/dataTypes';

export type FetchImpl = typeof fetch;

/**
 * NES（chat）路由的 HTTP 客户端：POST `/v1/chat/completions`，非流式
 * （`stream: false`，等完整响应一次返回）。复用 FIM 客户端的错误透传与
 * 超时/取消机制。
 */
export class ChatClient {
  constructor(
    private readonly log: (message: string) => void = () => {
      /* no-op */
    },
    private readonly fetchImpl: FetchImpl = fetch
  ) {}

  /**
   * 发送一次 chat 补全请求。HTTP 非 2xx 抛 {@link CompletionHttpError}。
   */
  public async fetchChatCompletion(
    request: ChatCompletionRequest,
    options: FimClientOptions,
    token: CancellationTokenLike
  ): Promise<ChatCompletionResponse> {
    const url = buildChatEndpoint(options.baseUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs);
    const onCancel = () => controller.abort();
    const cancelSub = token.onCancellationRequested(onCancel);

    try {
      const response = await this.fetchImpl(url, {
        method: 'POST',
        headers: {
          ...buildHeaders(options.apiKey, options.customHeaders),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(request),
        signal: controller.signal,
      });

      if (!response.ok) {
        const bodyText = await response.text().catch(() => '');
        const truncated =
          bodyText.length > 300 ? bodyText.slice(0, 300) + '…' : bodyText;
        const suffix = truncated ? ` — ${truncated}` : '';
        this.log(
          `Chat completion failed: ${response.status} ${response.statusText}${suffix}`
        );
        throw new CompletionHttpError(
          `Chat completion failed: ${response.status} ${response.statusText}${suffix}`,
          response.status,
          bodyText
        );
      }

      return (await response.json()) as ChatCompletionResponse;
    } catch (error) {
      if (error instanceof CompletionHttpError) {
        throw error;
      }
      throw new Error(`Chat request failed: ${describeFetchError(error)}`);
    } finally {
      clearTimeout(timer);
      cancelSub.dispose();
    }
  }

  /**
   * 流式 chat 请求（`stream:true`）：逐 SSE chunk 产出原始 `data:` 负载
   * （`[DONE]` 时结束）。HTTP 非 2xx 抛 {@link CompletionHttpError}。
   */
  public async *streamChatCompletion(
    request: ChatCompletionRequest,
    options: FimClientOptions,
    token: CancellationTokenLike
  ): AsyncGenerator<string> {
    const url = buildChatEndpoint(options.baseUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs);
    const onCancel = () => controller.abort();
    const cancelSub = token.onCancellationRequested(onCancel);

    try {
      const response = await this.fetchImpl(url, {
        method: 'POST',
        headers: {
          ...buildHeaders(options.apiKey, options.customHeaders),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ...request, stream: true }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const bodyText = await response.text().catch(() => '');
        const truncated =
          bodyText.length > 300 ? bodyText.slice(0, 300) + '…' : bodyText;
        const suffix = truncated ? ` — ${truncated}` : '';
        throw new CompletionHttpError(
          `Chat stream failed: ${response.status} ${response.statusText}${suffix}`,
          response.status,
          bodyText
        );
      }
      if (!response.body) {
        throw new Error('Chat stream failed: empty response body');
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        const text = decoder.decode(value, { stream: true });
        const { events, rest } = parseSseChunk(text, buffer);
        buffer = rest;
        for (const data of events) {
          if (data === SSE_DONE) {
            return;
          }
          yield data;
        }
      }
    } catch (error) {
      if (error instanceof CompletionHttpError) {
        throw error;
      }
      throw new Error(`Chat stream failed: ${describeFetchError(error)}`);
    } finally {
      clearTimeout(timer);
      cancelSub.dispose();
      controller.abort();
    }
  }
}
