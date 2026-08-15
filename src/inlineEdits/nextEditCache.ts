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

  /** 文档变化或用户接受/拒绝后整表失效。 */
  public clear(): void {
    this.entries.clear();
  }

  public get size(): number {
    return this.entries.size;
  }
}
