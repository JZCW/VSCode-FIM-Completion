/**
 * 纯 FIM（Fill-In-the-Middle）补全逻辑 —— 不含任何 VS Code 依赖，可在
 * `node --test` 下独立单测。VS Code 表面（文档/光标解析、防抖、幽灵文本
 * item）位于 {@link ../inlineEdits/jointInlineCompletionProvider}（统一
 * JointCompletionsProvider：FIM 幽灵文本 + NES 竞速）。
 *
 * 通过 OpenAI 兼容的 `/v1/completions` 端点，用 `prompt`（光标前文本）+
 * `suffix`（光标后文本）做中间填充。服务器/模型必须支持 FIM 才有意义。
 */

import { FIMCompletionRequest, FIMCompletionResponse } from '../api/types';

/** 默认发送的上下文大小。补全延迟与服务器 prompt 上限都随上下文增长，故裁剪到光标附近的合理窗口。 */
export const DEFAULT_MAX_PREFIX_CHARS = 4000;
export const DEFAULT_MAX_SUFFIX_CHARS = 1000;

/** 低温度让补全更确定、更贴合分布。 */
export const COMPLETION_TEMPERATURE = 0.2;

export interface FimContext {
  prefix: string;
  suffix: string;
}

/**
 * 把光标两侧文本裁剪到 FIM 上下文预算：prefix 保留**尾部**（紧邻光标前的
 * 代码最重要），suffix 保留**头部**（紧邻光标后的代码）。
 */
export function extractFimContext(
  textBefore: string,
  textAfter: string,
  maxPrefixChars: number = DEFAULT_MAX_PREFIX_CHARS,
  maxSuffixChars: number = DEFAULT_MAX_SUFFIX_CHARS
): FimContext {
  const prefix =
    textBefore.length > maxPrefixChars
      ? textBefore.slice(textBefore.length - maxPrefixChars)
      : textBefore;
  const suffix =
    textAfter.length > maxSuffixChars
      ? textAfter.slice(0, maxSuffixChars)
      : textAfter;
  return { prefix, suffix };
}

/**
 * 该补全请求是否值得发送。跳过完全空文档这种退化场景（没有任何可依据的
 * 文本），否则空白文件会不断产生噪音请求。
 */
export function shouldRequestCompletion(context: FimContext): boolean {
  return context.prefix.length > 0 || context.suffix.trim().length > 0;
}

export interface CompletionRequestParams {
  model: string;
  context: FimContext;
  maxTokens: number;
  temperature?: number;
  /**
   * 为 false 时即使有 suffix 也省略该字段——服务器若不支持 FIM（拒收 suffix
   * 参数）时的降级方案，模型将退化为纯 prefix 续写。
   */
  includeSuffix?: boolean;
}

/**
 * 构建 `/v1/completions` 请求体。suffix 为空时省略该字段，让不接受空 suffix
 * 的服务器在文件末尾补全时也能工作。
 */
export function buildCompletionRequestBody(
  params: CompletionRequestParams
): FIMCompletionRequest {
  const request: FIMCompletionRequest = {
    model: params.model,
    prompt: params.context.prefix,
    max_tokens: params.maxTokens,
    temperature: params.temperature ?? COMPLETION_TEMPERATURE,
    stream: false,
  };
  if (params.includeSuffix !== false && params.context.suffix.length > 0) {
    request.suffix = params.context.suffix;
  }
  return request;
}

/**
 * 判断一个 `/v1/completions` HTTP 错误是否意味着服务器**拒绝 suffix 参数本身**
 * （而非瞬时或无关的 400）。例如 vLLM 返回 `400 {"error":{"message":"suffix is
 * not currently supported"}}`，LiteLLM 返回 `400 "suffix: Extra inputs are not
 * permitted"`。
 */
export function isSuffixUnsupportedError(status: number, body: string): boolean {
  return (
    status === 400 &&
    /suffix\b[\s\S]{0,80}?not[\s\S]{0,40}?(?:support|permit)/i.test(body)
  );
}

/**
 * 从 `/v1/completions` 响应中取出补全文本，容忍服务器省略 `choices` 或 `text`。
 * 取不到时返回空字符串。
 */
export function extractCompletionText(
  response: FIMCompletionResponse | undefined
): string {
  const text = response?.choices?.[0]?.text;
  return typeof text === 'string' ? text : '';
}

/**
 * 在展示为 ghost-text 前规整补全结果：丢弃纯空白结果（会渲染成空、
 * 不可接受的建议），并去掉模型常追加的单个尾部换行。
 */
export function cleanCompletionText(text: string): string {
  if (text.trim().length === 0) {
    return '';
  }
  // 手写扫描而非 /\n+$/ —— 锚定的量词在对抗性输入上会超线性回溯。
  let end = text.length;
  while (end > 0 && text[end - 1] === '\n') {
    end--;
  }
  return text.slice(0, end);
}
