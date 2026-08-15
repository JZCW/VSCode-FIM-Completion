import { StreamedEdit } from './dataTypes';

/**
 * NES 缓存（对齐官方 `nextEditCache` 精简版）：按 文档 + 行号 缓存最近一次
 * 建议，降低重复触发的延迟。用户接受/拒绝或文档变化时失效（P2 接入）。
 *
 * 纯逻辑、无 VS Code 依赖，可独立单测。
 */
export class NextEditCache {
  private readonly entries = new Map<string, StreamedEdit[]>();

  public static key(documentId: string, lineNumber: number): string {
    return `${documentId}|${lineNumber}`;
  }

  public get(key: string): readonly StreamedEdit[] | undefined {
    return this.entries.get(key);
  }

  public set(key: string, edits: readonly StreamedEdit[]): void {
    this.entries.set(key, [...edits]);
  }

  public delete(key: string): void {
    this.entries.delete(key);
  }

  /**
   * 清空缓存。传入 `docKey` 时只清空该文档（键前缀匹配）；缺省清空全部。
   * 用户接受/拒绝或文档变化后调用。
   */
  public clear(docKey?: string): void {
    if (docKey === undefined) {
      this.entries.clear();
      return;
    }
    const prefix = `${docKey}|`;
    for (const key of this.entries.keys()) {
      if (key.startsWith(prefix)) {
        this.entries.delete(key);
      }
    }
  }

  public get size(): number {
    return this.entries.size;
  }
}
