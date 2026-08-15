import { Range } from './dataTypes';

/**
 * 拒绝收集器（对齐官方 `rejectionCollector` 精简版）：记录用户明确拒绝过的
 * NES 编辑签名，避免同一建议反复出现（"被拒建议复活"）。纯逻辑、可单测。
 */
export class RejectionCollector {
  private readonly rejected = new Map<string, true>();

  constructor(private readonly maxEntries = 50) {}

  /** 编辑签名：range + newText 的稳定编码，用作 item.correlationId。 */
  public static signature(edit: { range: Range; newText: string }): string {
    const r = edit.range;
    return `${r.startLineNumber}:${r.startColumn}-${r.endLineNumber}:${r.endColumn}:${edit.newText}`;
  }

  public add(edit: { range: Range; newText: string }): void {
    this.addSignature(RejectionCollector.signature(edit));
  }

  public addSignature(signature: string): void {
    if (this.rejected.has(signature)) {
      return;
    }
    this.rejected.set(signature, true);
    // Map 保序，超出上限时淘汰最旧的。
    while (this.rejected.size > this.maxEntries) {
      const oldest = this.rejected.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      this.rejected.delete(oldest);
    }
  }

  public has(edit: { range: Range; newText: string }): boolean {
    return this.hasSignature(RejectionCollector.signature(edit));
  }

  public hasSignature(signature: string): boolean {
    return this.rejected.has(signature);
  }

  public clear(): void {
    this.rejected.clear();
  }

  public get size(): number {
    return this.rejected.size;
  }
}
