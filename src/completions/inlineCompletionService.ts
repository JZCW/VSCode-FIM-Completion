import type { CancellationToken } from 'vscode';
import { CompletionHttpError, FimClient } from '../api/client';
import { FIMCompletionRequest } from '../api/types';
import { FimConfig } from '../config/fimConfig';
import {
  buildCompletionRequestBody,
  cleanCompletionText,
  extractCompletionText,
  extractFimContext,
  FimContext,
  isSuffixUnsupportedError,
  shouldRequestCompletion,
} from './inlineCompletion';

interface InlineCompletionServiceDeps {
  client: FimClient;
  getConfig: () => FimConfig;
  log: (message: string) => void;
}

/**
 * 编排 `/v1/completions` 的 FIM 补全。持有 suffix 不支持的降级状态：
 * 服务器一旦拒绝 `suffix` 参数（400），记住并退化为纯 prefix 补全；
 * 配置重载时重置（服务器可能已更换）。
 */
export class InlineCompletionService {
  /**
   * 服务器拒绝 FIM `suffix` 参数后置为 true，后续补全只发 prefix，
   * 避免每次按键都失败。配置变更时清空。
   */
  private suffixUnsupported = false;

  constructor(private readonly deps: InlineCompletionServiceDeps) {}

  /** 服务器（或其能力）可能已变化——重新探测 suffix 支持。 */
  public resetSuffixProbe(): void {
    this.suffixUnsupported = false;
  }

  /**
   * 为光标两侧文本产生一条中间填充补全；禁用、缺模型、上下文为空或服务器
   * 出错时返回 `undefined`。错误静默（不弹 toast），只写日志。
   */
  public async provideCompletion(
    textBefore: string,
    textAfter: string,
    token: CancellationToken
  ): Promise<string | undefined> {
    const config = this.deps.getConfig();
    if (!config.enabled) {
      return undefined;
    }
    if (!config.model || !config.baseUrl) {
      this.deps.log(
        'Inline completion skipped: model or base URL not configured. ' +
          'Run "FIM Completion: Configure Provider".'
      );
      return undefined;
    }

    const context = extractFimContext(
      textBefore,
      textAfter,
      config.maxPrefixChars,
      config.maxSuffixChars
    );
    if (!shouldRequestCompletion(context)) {
      return undefined;
    }

    const request = buildCompletionRequestBody({
      model: config.model,
      context,
      maxTokens: config.maxTokens,
      temperature: config.temperature,
      includeSuffix: !this.suffixUnsupported,
    });

    try {
      return await this.fetchCompletionText(request, token, config);
    } catch (error) {
      if (
        request.suffix !== undefined &&
        error instanceof CompletionHttpError &&
        isSuffixUnsupportedError(error.status, error.body)
      ) {
        return this.retryWithoutSuffix(config.model, context, token, config);
      }
      this.deps.log(
        `Inline completion failed: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return undefined;
    }
  }

  /** 服务器拒绝 FIM `suffix` 参数——记住该状态，并用纯 prefix 重试同一次补全。 */
  private async retryWithoutSuffix(
    model: string,
    context: FimContext,
    token: CancellationToken,
    config: FimConfig
  ): Promise<string | undefined> {
    this.suffixUnsupported = true;
    this.deps.log(
      'Inline completion: server rejected the FIM "suffix" parameter. ' +
        'Falling back to prefix-only completions — text after the cursor is ignored.'
    );
    try {
      return await this.fetchCompletionText(
        buildCompletionRequestBody({
          model,
          context,
          maxTokens: config.maxTokens,
          temperature: config.temperature,
          includeSuffix: false,
        }),
        token,
        config
      );
    } catch (retryError) {
      this.deps.log(
        `Inline completion failed: ${
          retryError instanceof Error ? retryError.message : String(retryError)
        }`
      );
      return undefined;
    }
  }

  /** 发一次 `/v1/completions` 请求并把结果规整为 ghost text。 */
  private async fetchCompletionText(
    request: FIMCompletionRequest,
    token: CancellationToken,
    config: FimConfig
  ): Promise<string | undefined> {
    const response = await this.deps.client.fetchCompletion(
      request,
      {
        baseUrl: config.baseUrl,
        apiKey: config.apiKey,
        customHeaders: config.customHeaders,
        timeoutMs: config.timeoutMs,
      },
      token
    );
    const text = cleanCompletionText(extractCompletionText(response));
    return text.length > 0 ? text : undefined;
  }
}
