import * as vscode from 'vscode';
import { FIMCompletionRequest, FIMCompletionResponse, OpenAIModelsResponse } from './types';
import { buildFimEndpoint, buildHeaders, buildModelsEndpoint } from './requestBuilder';

export type FimLogger = (message: string) => void;

/**
 * `/v1/completions` 的 HTTP 级错误。携带原始 status 与响应体，调用方可据此
 * 识别服务器特定限制（如 vLLM 的 `400 suffix is not currently supported`）。
 */
export class CompletionHttpError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly body: string
  ) {
    super(message);
    this.name = 'CompletionHttpError';
  }
}

/**
 * Node 的 `fetch`（undici）会抛出不透明的 `TypeError: fetch failed`，真实原因
 * （DNS `ENOTFOUND`、连接拒绝 `ECONNREFUSED`、超时 `ETIMEDOUT`、TLS 错误等）
 * 藏在 `error.cause`。把它透传出来，让用户看到连接失败的原因。
 */
export function describeFetchError(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  const cause = (error as { cause?: unknown }).cause;
  if (cause instanceof Error && cause.message && !error.message.includes(cause.message)) {
    return `${error.message}: ${cause.message}`;
  }
  return error.message;
}

/** 客户端配置快照（每次请求时传入，避免持有过期状态）。 */
export interface FimClientOptions {
  baseUrl: string;
  apiKey?: string;
  customHeaders?: Record<string, string>;
  timeoutMs: number;
}

/**
 * 面向 OpenAI 兼容端点的 HTTP 客户端：负责请求超时、取消、
 * 错误体读取与原因透传。
 */
export class FimClient {
  private readonly log: FimLogger;

  constructor(logger?: FimLogger) {
    this.log = logger ?? (() => { /* no-op */ });
  }

  /**
   * 发送一次 FIM 补全请求。返回解析后的响应；HTTP 非 2xx 抛
   * {@link CompletionHttpError}（携带原始 body）。
   */
  public async fetchCompletion(
    request: FIMCompletionRequest,
    options: FimClientOptions,
    token: vscode.CancellationToken
  ): Promise<FIMCompletionResponse> {
    const url = buildFimEndpoint(options.baseUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs);
    const onCancel = () => controller.abort();
    const cancelSub = token.onCancellationRequested(onCancel);

    try {
      const response = await fetch(url, {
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
          `Completion failed: ${response.status} ${response.statusText}${suffix}`
        );
        throw new CompletionHttpError(
          `Completion failed: ${response.status} ${response.statusText}${suffix}`,
          response.status,
          bodyText
        );
      }

      return (await response.json()) as FIMCompletionResponse;
    } catch (error) {
      if (error instanceof CompletionHttpError) {
        throw error;
      }
      const message = describeFetchError(error);
      throw new Error(`FIM request failed: ${message}`);
    } finally {
      clearTimeout(timer);
      cancelSub.dispose();
    }
  }

  /**
   * 测试连接：GET `/v1/models`。成功返回 true；失败抛错（错误信息已含原因）。
   * 用于“Test Connection”命令与状态栏探测。
   */
  public async testConnection(
    options: FimClientOptions,
    token: vscode.CancellationToken
  ): Promise<OpenAIModelsResponse> {
    const url = buildModelsEndpoint(options.baseUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs);
    const onCancel = () => controller.abort();
    const cancelSub = token.onCancellationRequested(onCancel);

    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: buildHeaders(options.apiKey, options.customHeaders),
        signal: controller.signal,
      });
      if (!response.ok) {
        const bodyText = await response.text().catch(() => '');
        throw new Error(
          `Connection test failed: ${response.status} ${response.statusText}${
            bodyText ? ` — ${bodyText.slice(0, 200)}` : ''
          }`
        );
      }
      return (await response.json()) as OpenAIModelsResponse;
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('Connection test failed')) {
        throw error;
      }
      throw new Error(`Connection test failed: ${describeFetchError(error)}`);
    } finally {
      clearTimeout(timer);
      cancelSub.dispose();
    }
  }
}
