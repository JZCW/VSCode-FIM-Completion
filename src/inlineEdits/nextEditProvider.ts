import { ChatClient } from '../api/chatClient';
import {
  ChatCompletionRequest,
  extractChatText,
  extractDeltaContent,
} from '../api/chatTypes';
import type { FimClientOptions } from '../api/client';
import { NesConfig } from '../config/fimConfig';
import {
  CancellationTokenLike,
  NextEditRequestContext,
  StreamedEdit,
} from './dataTypes';
import { EditHistory } from './editHistory';
import {
  buildNesUserPrompt,
  NES_SYSTEM_PROMPT,
  windowDocument,
} from './nesPrompt';
import {
  parseNesEdits,
  ParsedEdit,
  toDataEdit,
} from './nesPatchParser';
import { NextEditCache } from './nextEditCache';
import { RejectionCollector } from './rejectionCollector';
import { IStatelessNextEditProvider } from './statelessNextEditProvider';

export interface NextEditProviderDeps {
  /** NES chat 客户端；未接入时 NES 不产出建议。 */
  chat?: ChatClient;
  cache: NextEditCache;
  editHistory: EditHistory;
  rejections: RejectionCollector;
  getConfig: () => NesConfig;
  getCustomHeaders: () => Record<string, string>;
  timeoutMs: number;
  log: (message: string) => void;
}

const NEVER_CANCEL: CancellationTokenLike = {
  isCancellationRequested: false,
  onCancellationRequested: () => ({ dispose() {} }),
};

/**
 * NES 编排核心（对齐官方 `nextEditProvider`）：单文件编辑历史 → prompt →
 * chat（流式 SSE 或非流式）→ 多 edit 自定位解析 → 过滤 → 产出 StreamedEdit。
 *
 * P4：一次响应可含多个 `<EDIT>` 块 → 多个连续 edit 一并产出（第 0 个展示、
 * 其余入连续 NES 链，接受后由 joint provider 免模型调用连续给出）。
 */
export class NextEditProvider implements IStatelessNextEditProvider {
  constructor(private readonly deps: NextEditProviderDeps) {}

  public async *provideNextEdit(
    options: NextEditRequestContext
  ): AsyncGenerator<StreamedEdit> {
    const config = this.deps.getConfig();
    if (!config.enabled || !this.deps.chat) {
      return;
    }
    const token = options.cancellationToken;
    if (token?.isCancellationRequested) {
      return;
    }

    const docKey = options.documentId.toString();
    const cacheKey = NextEditCache.key(docKey, options.position.lineNumber);

    // P3：光标同行为键的缓存命中（跳过被拒建议）。
    const cached = this.deps.cache.get(cacheKey);
    if (cached && cached.length > 0) {
      const fresh = cached.filter((e) => !this.deps.rejections.has(e.edit));
      if (fresh.length > 0) {
        yield* fresh;
        return;
      }
    }

    // 编辑窗口与历史（同一窗口复用于 prompt 与解析，保证 diff 基准一致）。
    const window = windowDocument(
      options.documentText,
      options.position,
      config.contextLines
    );
    const historyText = this.deps.editHistory.format(docKey);

    let prompt = buildNesUserPrompt(
      {
        documentText: options.documentText,
        position: options.position,
        contextLines: config.contextLines,
        historyText,
      },
      window
    );
    if (options.userPrompt) {
      prompt += `\n\nRecent user input:\n${options.userPrompt}`;
    }

    const text = config.streaming
      ? await this.fetchStreamedText(config, prompt, token)
      : await this.fetchText(config, prompt, token);
    if (!text) {
      return;
    }

    const parsed = parseNesEdits(text, {
      documentText: options.documentText,
      windowStartLineNumber: window.startLineNumber,
      windowLines: window.lines,
    });
    const edits = parsed
      .map(toStreamedEdit)
      .filter((e) => !isEmptyEdit(e) && !this.deps.rejections.has(e.edit));

    if (edits.length === 0) {
      return;
    }

    // 写缓存（连续 NES 链 + P3 同行为键命中）。
    this.deps.cache.set(cacheKey, edits);

    yield* edits;
  }

  /** 记录一条被用户拒绝的编辑（按签名）。 */
  public rejectBySignature(signature: string): void {
    this.deps.rejections.addSignature(signature);
  }

  private buildRequest(
    config: NesConfig,
    prompt: string
  ): ChatCompletionRequest {
    return {
      model: config.model,
      messages: [
        { role: 'system', content: NES_SYSTEM_PROMPT },
        { role: 'user', content: prompt },
      ],
      max_tokens: config.maxTokens,
      temperature: config.temperature,
    };
  }

  private buildClientOptions(config: NesConfig): FimClientOptions {
    return {
      baseUrl: config.baseUrl,
      apiKey: config.apiKey,
      customHeaders: this.deps.getCustomHeaders(),
      timeoutMs: this.deps.timeoutMs,
    };
  }

  /** 非流式：等完整响应一次返回。 */
  private async fetchText(
    config: NesConfig,
    prompt: string,
    token: CancellationTokenLike | undefined
  ): Promise<string | undefined> {
    try {
      const response = await this.deps.chat!.fetchChatCompletion(
        { ...this.buildRequest(config, prompt), stream: false },
        this.buildClientOptions(config),
        token ?? NEVER_CANCEL
      );
      return extractChatText(response);
    } catch (error) {
      this.deps.log(
        `NES request failed: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return undefined;
    }
  }

  /** 流式：SSE 累积完整文本；失败时回退非流式。 */
  private async fetchStreamedText(
    config: NesConfig,
    prompt: string,
    token: CancellationTokenLike | undefined
  ): Promise<string | undefined> {
    try {
      let text = '';
      for await (const payload of this.deps.chat!.streamChatCompletion(
        this.buildRequest(config, prompt),
        this.buildClientOptions(config),
        token ?? NEVER_CANCEL
      )) {
        text += extractDeltaContent(payload);
        if (token?.isCancellationRequested) {
          break;
        }
      }
      return text;
    } catch (error) {
      this.deps.log(
        `NES stream failed: ${
          error instanceof Error ? error.message : String(error)
        }; falling back to batched`
      );
      return this.fetchText(config, prompt, token);
    }
  }
}

function toStreamedEdit(parsed: ParsedEdit): StreamedEdit {
  return {
    edit: toDataEdit(parsed),
    applied: false,
    displayLocation: parsed.range,
  };
}

function isEmptyEdit(e: StreamedEdit): boolean {
  const r = e.edit.range;
  return (
    e.edit.newText === '' &&
    r.startLineNumber === r.endLineNumber &&
    r.startColumn === r.endColumn
  );
}
