import { buildChatEndpoint, buildHeaders } from './requestBuilder';
import { CompletionHttpError, describeFetchError } from './httpError';
import type { FimClientOptions } from './client';
import { ChatCompletionRequest, ChatCompletionResponse } from './chatTypes';

/**
 * 可取消 token 的最小结构化接口（vscode.CancellationToken 满足此形状）。
 * 用结构类型而非直接 import vscode，保证本模块可在 `node --test` 下独立单测。
 */
export interface CancellationTokenLike {
  readonly isCancellationRequested: boolean;
  onCancellationRequested(listener: () => void): { dispose(): void };
}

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
}
