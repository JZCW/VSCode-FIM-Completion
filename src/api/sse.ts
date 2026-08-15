/**
 * OpenAI 兼容 SSE（Server-Sent Events）解析 —— 纯逻辑、无 VS Code 依赖，
 * 可在 `node --test` 下独立单测。
 *
 * 兼容：`data:` 前缀、多行 data（多个 `data:` 行以 `\n` 拼接）、空行分隔事件、
 * `[DONE]` 终止、`event:`/`id:`/注释行忽略。
 */

/** 流结束哨兵（OpenAI 约定）。 */
export const SSE_DONE = '[DONE]';

export interface SseParseResult {
  /** 本块中完整事件的数据负载（`data:` 后的内容）。 */
  events: string[];
  /** 未消费的缓冲尾部（传给下一次调用）。 */
  rest: string;
}

/**
 * 把新增文本 `chunk` 与跨块累积缓冲 `buffer` 合并，解析出完整 SSE 事件。
 * 事件之间以空行分隔；`data:` 负载为 `[DONE]` 时仍返回字符串 `[DONE]`，
 * 由调用方判断终止。
 */
export function parseSseChunk(
  chunk: string,
  buffer: string
): SseParseResult {
  const buf = buffer + chunk;
  const parts = buf.split(/\r?\n\r?\n/);
  if (parts.length === 1) {
    // 还没有完整事件（无空行分隔）。
    return { events: [], rest: buf };
  }
  const events: string[] = [];
  for (let i = 0; i < parts.length - 1; i++) {
    const data = parseSseEvent(parts[i]);
    if (data !== undefined) {
      events.push(data);
    }
  }
  return { events, rest: parts[parts.length - 1] };
}

/** 解析单个 SSE 事件文本，返回其 data 负载（无 data 行 → undefined）。 */
export function parseSseEvent(eventText: string): string | undefined {
  const lines = eventText.split(/\r?\n/);
  const dataLines: string[] = [];
  for (const line of lines) {
    if (line.startsWith('data:')) {
      // `data:` 后紧跟一个可选空格（规范）再是值。
      dataLines.push(line.slice(5).replace(/^ /, ''));
    }
    // 忽略 event: / id: / 注释行。
  }
  if (dataLines.length === 0) {
    return undefined;
  }
  return dataLines.join('\n');
}
