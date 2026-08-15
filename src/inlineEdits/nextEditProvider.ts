import { ChatClient } from '../api/chatClient';
import { extractChatText } from '../api/chatTypes';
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
import { parseNesResponse, toDataEdit } from './nesPatchParser';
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
 * chat 请求 → patch 解析 → 过滤 → 产出 StreamedEdit。P2 完整链路。
 *
 * 采用官方现行的 edit-window 格式：模型在 `<|code_to_edit|>` 窗口内预测
 * 下一处编辑，返回 `<EDIT>修订后窗口</EDIT>` 或 `<NO_CHANGE>`；解析器对
 * 原始窗口与修订窗口做行级 diff，得到一处绝对行号编辑。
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

    // 缓存命中：光标在同一行重复触发（未编辑）时直接复用，跳过被拒建议。
    const cached = this.deps.cache.get(cacheKey);
    if (cached && cached.length > 0) {
      const accepted = cached.filter((e) => !this.deps.rejections.has(e.edit));
      if (accepted.length > 0) {
        yield* accepted;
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

    const text = await this.fetchText(config, prompt, token);
    if (!text) {
      return;
    }

    const parsed = parseNesResponse(text, {
      originalWindow: window.lines,
      windowStartLineNumber: window.startLineNumber,
    });
    const edits = parsed
      .map((p): StreamedEdit => ({
        edit: toDataEdit(p),
        applied: false,
        displayLocation: p.range,
      }))
      // 过滤空编辑（空替换 + 空区间）与被拒建议。
      .filter(
        (e) => !isEmptyEdit(e) && !this.deps.rejections.has(e.edit)
      );

    if (edits.length === 0) {
      return;
    }

    // 写缓存，供光标同行的重复触发快速命中。
    this.deps.cache.set(cacheKey, edits);

    yield* edits;
  }

  /** 记录一条被用户拒绝的编辑（按签名）。 */
  public rejectBySignature(signature: string): void {
    this.deps.rejections.addSignature(signature);
  }

  private async fetchText(
    config: NesConfig,
    prompt: string,
    token: CancellationTokenLike | undefined
  ): Promise<string | undefined> {
    try {
      const response = await this.deps.chat!.fetchChatCompletion(
        {
          model: config.model,
          messages: [
            { role: 'system', content: NES_SYSTEM_PROMPT },
            { role: 'user', content: prompt },
          ],
          max_tokens: config.maxTokens,
          temperature: config.temperature,
          stream: false,
        },
        {
          baseUrl: config.baseUrl,
          apiKey: config.apiKey,
          customHeaders: this.deps.getCustomHeaders(),
          timeoutMs: this.deps.timeoutMs,
        },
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
}

function isEmptyEdit(e: StreamedEdit): boolean {
  const r = e.edit.range;
  return (
    e.edit.newText === '' &&
    r.startLineNumber === r.endLineNumber &&
    r.startColumn === r.endColumn
  );
}
