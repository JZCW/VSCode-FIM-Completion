/**
 * 官方风格的核心数据结构 —— 对齐 microsoft/vscode 仓库中 copilot 扩展
 * `src/platform/inlineEdits/common/dataTypes` 的语义（自包含精简实现，
 * 不引入官方 DI / observable / util/vs 深层依赖）。
 *
 * 纯逻辑、无 VS Code 依赖，可在 `node --test` 下独立单测。
 */

/** 文档轻量标识（跨工作区唯一）：scheme + 路径。 */
export class DocumentId {
  constructor(
    public readonly scheme: string,
    public readonly path: string
  ) {}

  public toString(): string {
    return `${this.scheme}:${this.path}`;
  }

  public equals(other: DocumentId): boolean {
    return this.scheme === other.scheme && this.path === other.path;
  }

  /** 从 vscode.Uri 形状的对象构造。 */
  public static fromUri(uri: unknown): DocumentId {
    const u = uri as { scheme?: string; fsPath?: string };
    return new DocumentId(u.scheme ?? 'file', u.fsPath ?? String(uri));
  }
}

/** 1-based 行/列位置（与 VS Code 的 Position 语义一致）。 */
export interface Position {
  readonly lineNumber: number;
  readonly column: number;
}

/**
 * 可取消 token 的最小结构化接口（vscode.CancellationToken 满足此形状）。
 * 用结构类型而非直接 import vscode，保证纯逻辑模块可在 node --test 下测试。
 */
export interface CancellationTokenLike {
  readonly isCancellationRequested: boolean;
  onCancellationRequested(listener: () => void): { dispose(): void };
}

/** 编辑区间（1-based 行 + 1-based 列，与官方 `Range` 语义一致）。 */
export interface Range {
  readonly startLineNumber: number;
  readonly startColumn: number;
  readonly endLineNumber: number;
  readonly endColumn: number;
}

export function toRange(
  startLineNumber: number,
  startColumn: number,
  endLineNumber: number,
  endColumn: number
): Range {
  return { startLineNumber, startColumn, endLineNumber, endColumn };
}

/** 空区间（起点 == 终点）。 */
export function isEmptyRange(range: Range): boolean {
  return (
    range.startLineNumber === range.endLineNumber &&
    range.startColumn === range.endColumn
  );
}

/** 应用一个编辑后，其覆盖的行数净变化（新增行 - 删除行）。 */
export function lineDelta(edit: Edit): number {
  const newLines = edit.newText.split('\n').length;
  const removedLines =
    edit.range.endLineNumber - edit.range.startLineNumber + 1;
  return newLines - removedLines;
}

/**
 * 把相对"请求时原文档"的编辑，按先前已应用编辑的累计行位移平移到当前坐标。
 * 用于连续 NES：接受 edit_k 后文档变化，edit_{k+1} 的行号需平移。
 */
export function rebaseEdit(edit: Edit, priorEdits: readonly Edit[]): Edit {
  const shift = priorEdits.reduce((sum, e) => sum + lineDelta(e), 0);
  if (shift === 0) {
    return edit;
  }
  const r = edit.range;
  return {
    range: toRange(
      r.startLineNumber + shift,
      r.startColumn,
      r.endLineNumber + shift,
      r.endColumn
    ),
    newText: edit.newText,
    applied: edit.applied,
  };
}

/** 单行内的文本替换（对齐官方 `LineEdit`）。 */
export interface LineEdit {
  readonly range: Range;
  readonly text: string;
}

/**
 * 一处编辑建议 —— NES 响应解析后的最小单元（对齐官方 `Edit`）。
 * `newText` 为空表示删除建议。
 */
export interface Edit {
  readonly range: Range;
  readonly newText: string;
  /** 已应用（用户接受后置 true）。 */
  readonly applied: boolean;
}

/**
 * NES 编排层产出的流式编辑单元（对齐官方 `StreamedEdit`）：
 * - `edit`：建议编辑；
 * - `applied`：已接受；
 * - `displayLocation`：渲染位置。与光标同行且为纯插入时可作幽灵文本，
 *   否则走远端预览（displayLocation）或 inline-edit 视图（含删除线）。
 */
export interface StreamedEdit {
  readonly edit: Edit;
  readonly applied: boolean;
  readonly displayLocation: Range;
}

/**
 * 一次 NES 请求的上下文（官方 `StatelessNextEditProviderOptions` 的轻量版，
 * 与官方 `InlineCompletionContext.userPrompt/requestUuid` 对应）。
 */
export interface NextEditRequestContext {
  readonly documentId: DocumentId;
  /** 触发位置的文档快照（裁剪窗口由提供方决定）。 */
  readonly documentText: string;
  /** 触发位置。 */
  readonly position: Position;
  /** 官方 context.userPrompt（触发时的输入意图），可空。 */
  readonly userPrompt?: string;
  /** 官方 context.requestUuid。 */
  readonly requestUuid?: string;
  /** 取消信号（编排层透传，用于中断在途的 chat 请求）。 */
  readonly cancellationToken?: CancellationTokenLike;
}
