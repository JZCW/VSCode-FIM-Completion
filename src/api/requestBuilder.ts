/**
 * 请求/端点的纯构建逻辑 —— 无 fetch、无 VS Code 依赖，可独立单测。
 */

/**
 * 去掉尾斜杠和末尾的 `/v1`（或 `/openai/v1`）段，保证无论用户在设置里怎么填
 * Base URL，客户端都能安全地拼出 `/v1/completions`。
 */
export function normalizeBaseUrl(rawUrl: string): string {
  let url = rawUrl.trim();
  while (url.endsWith('/')) {
    url = url.slice(0, -1);
  }
  url = url.replace(/\/(openai\/)?v1$/i, '');
  return url;
}

/**
 * 去掉 API Key 前导的 `Bearer `（大小写不敏感）并去除首尾空白。客户端始终
 * 自行加 `Bearer`，否则用户粘贴完整 `Authorization: Bearer …` 会变成
 * `Bearer Bearer …` 导致 401。
 */
export function normalizeApiKey(rawKey: string | undefined): string {
  if (!rawKey) {
    return '';
  }
  return rawKey.trim().replace(/^Bearer\s+/i, '');
}

/**
 * 构建请求头。先放 Authorization（用户自定义 header 可覆盖它，以兼容需要
 * 非 Bearer 鉴权的后端，如 Azure 的 `api-key`）。
 */
export function buildHeaders(
  apiKey: string | undefined,
  customHeaders: Record<string, string> | undefined
): Record<string, string> {
  const headers: Record<string, string> = {};
  const key = normalizeApiKey(apiKey);
  if (key) {
    headers['Authorization'] = `Bearer ${key}`;
  }
  if (customHeaders) {
    for (const [name, value] of Object.entries(customHeaders)) {
      if (typeof value === 'string' && name.length > 0) {
        headers[name] = value;
      }
    }
  }
  return headers;
}

/** 拼出 FIM 补全端点 URL。 */
export function buildFimEndpoint(baseUrl: string): string {
  return `${normalizeBaseUrl(baseUrl)}/v1/completions`;
}

/** 拼出 chat 补全端点 URL（NES 路由使用）。 */
export function buildChatEndpoint(baseUrl: string): string {
  return `${normalizeBaseUrl(baseUrl)}/v1/chat/completions`;
}

/** 拼出模型列表端点 URL（用于测试连接）。 */
export function buildModelsEndpoint(baseUrl: string): string {
  return `${normalizeBaseUrl(baseUrl)}/v1/models`;
}
