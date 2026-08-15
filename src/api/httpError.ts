/**
 * HTTP 层错误与原因透传 —— 无 VS Code 依赖，供 FIM/chat 客户端与单测共用。
 */

/**
 * OpenAI 兼容端点的 HTTP 级错误。携带原始 status 与响应体，调用方可据此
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
  if (
    cause instanceof Error &&
    cause.message &&
    !error.message.includes(cause.message)
  ) {
    return `${error.message}: ${cause.message}`;
  }
  return error.message;
}
