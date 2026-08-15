import { Edit, Position } from './dataTypes';

/**
 * 判断一个 NES edit 是否能直接渲染为"光标处幽灵文本"（对齐官方
 * `inlineEdits/vscode-node/isInlineSuggestion.ts` 的语义，精简实现）。
 *
 * 渲染为幽灵文本的必要条件：
 *  1. edit 起点与触发位置重合（从光标处开始插入）；
 *  2. 编辑落在一个光标行内（不跨行删除、不引入换行）；
 *  3. 是纯插入（不改动既有文本）且插入非空。
 *
 * 满足则返回应插入的文本；否则返回 `undefined` —— 该建议应走远端预览
 * （displayLocation）或 inline-edit 视图（含删除线）渲染。
 */
export function toInlineSuggestion(
  edit: Edit,
  position: Position
): string | undefined {
  if (!isInsertAtCursor(edit.range, position)) {
    return undefined;
  }
  if (edit.newText.length === 0) {
    return undefined;
  }
  // 幽灵文本不允许引入换行（在光标行内插入多行文本不走 ghost text）。
  if (edit.newText.includes('\n')) {
    return undefined;
  }
  return edit.newText;
}

function isInsertAtCursor(
  range: { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number },
  position: Position
): boolean {
  const startsAtCursor =
    range.startLineNumber === position.lineNumber &&
    range.startColumn === position.column;
  const insertOnly =
    range.startLineNumber === range.endLineNumber &&
    range.startColumn === range.endColumn;
  return startsAtCursor && insertOnly;
}
