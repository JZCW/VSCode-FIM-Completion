/**
 * 单文件 NES 编辑历史（对齐官方 workspaceEditTracker 的单文件简化版）。
 *
 * 记录最近对每个文档做的行级编辑，作为 NES prompt 的 `edit_diff_history` 输入，
 * 帮助模型理解开发者意图。纯逻辑、无 VS Code 依赖，可独立单测。
 */

export interface EditHistoryEntry {
  /** 1-based 行号（编辑起始行）。 */
  lineNumber: number;
  /** 插入/替换文本（截断到 {@link MAX_ENTRY_TEXT}）。 */
  text: string;
}

/** 单条历史里保存的最大文本长度（防止 prompt 失控）。 */
export const MAX_ENTRY_TEXT = 80;
/** 每个文档最多保留的历史条数。 */
export const DEFAULT_MAX_HISTORY = 10;

/** 按文档维护的滚动编辑历史。 */
export class EditHistory {
  private readonly docs = new Map<string, EditHistoryEntry[]>();

  constructor(private readonly maxEntries = DEFAULT_MAX_HISTORY) {}

  /** 记录一次编辑。`docKey` 为文档唯一标识（如 DocumentId.toString()）。 */
  public record(docKey: string, lineNumber: number, text: string): void {
    const list = this.docs.get(docKey) ?? [];
    const last = list[list.length - 1];
    // 同一行的连续输入合并为一条（保留该行最新内容），避免历史被逐键刷屏。
    if (last && last.lineNumber === lineNumber) {
      last.text = truncate(text);
      this.docs.set(docKey, list);
      return;
    }
    list.push({ lineNumber, text: truncate(text) });
    if (list.length > this.maxEntries) {
      list.splice(0, list.length - this.maxEntries);
    }
    this.docs.set(docKey, list);
  }

  /** 清空指定文档（或全部，docKey 缺省时）的历史。 */
  public clear(docKey?: string): void {
    if (docKey === undefined) {
      this.docs.clear();
    } else {
      this.docs.delete(docKey);
    }
  }

  public entries(docKey: string): readonly EditHistoryEntry[] {
    return this.docs.get(docKey) ?? [];
  }

  /**
   * 格式化为 prompt 段落（旧 → 新）：
   * ```
   * line 12: ...
   * line 14: ...
   * ```
   */
  public format(docKey: string): string {
    const list = this.docs.get(docKey) ?? [];
    if (list.length === 0) {
      return 'No recent edits in this file yet.';
    }
    return list.map((e) => `line ${e.lineNumber}: ${e.text}`).join('\n');
  }
}

export function truncate(text: string, max = MAX_ENTRY_TEXT): string {
  const singleLine = text.split('\n', 1)[0];
  if (singleLine.length <= max) {
    return singleLine;
  }
  return singleLine.slice(0, max) + '…';
}
