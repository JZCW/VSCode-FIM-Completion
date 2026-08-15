import { isEmptyRange, Position, Range, toRange } from './dataTypes';

/**
 * 判定一个 NES edit 能否渲染为"光标处幽灵文本"，若能则返回（可能被调整过的）
 * 范围与文本（对齐官方 `inlineEdits/vscode-node/isInlineSuggestion.ts`，纯
 * 1-based 移植，无 VS Code 依赖）。
 *
 * 依次尝试三种形态：
 *  1. 同行幽灵文本：编辑落在光标行且满足"光标前缀一致 + 被替换文本是插入文本
 *     的子序列"（validateSameLineGhostText）；
 *  2. rebase 成光标编辑：把同行编辑重新表达为"从光标到行尾"的等价编辑；
 *  3. 下一行插入：光标在行尾、编辑是下一行行首空区间插入 → 上拉为光标处插入。
 *
 * 都不满足 → undefined，该建议走远端 inline-edit 视图（含删除线）渲染。
 */

export interface InlineSuggestionEdit {
  range: Range;
  newText: string;
}

export function toInlineSuggestion(
  cursorPos: Position,
  documentLineText: string,
  range: Range,
  newText: string,
  advanced = true
): InlineSuggestionEdit | undefined {
  const sameLine =
    range.startLineNumber === range.endLineNumber &&
    range.startLineNumber === cursorPos.lineNumber;

  if (sameLine) {
    const sameLineEdit = validateSameLineGhostText(
      cursorPos,
      documentLineText,
      range,
      newText
    );
    if (sameLineEdit) {
      return sameLineEdit;
    }
  }

  if (advanced && sameLine) {
    const cursorEdit = tryRebaseAsCursorEdit(
      cursorPos,
      documentLineText,
      range,
      newText
    );
    if (cursorEdit) {
      return cursorEdit;
    }
  }

  const nextLineInsertion = tryAdjustNextLineInsertion(
    cursorPos,
    documentLineText,
    range,
    newText
  );
  if (nextLineInsertion) {
    return nextLineInsertion;
  }

  return undefined;
}

/**
 * 同行编辑能否作为光标处幽灵文本：
 *  - 光标位于 range 起点之后（或等）；
 *  - range 被替换文本在光标前的部分与 newText 前缀一致；
 *  - 被替换文本是 newText 的子序列（即只需插入）。
 */
function validateSameLineGhostText(
  cursorPos: Position,
  docLine: string,
  range: Range,
  newText: string
): InlineSuggestionEdit | undefined {
  const replacedText = docLine.slice(range.startColumn - 1, range.endColumn - 1);
  const cursorOffsetInReplacedText = cursorPos.column - range.startColumn;
  if (cursorOffsetInReplacedText < 0) {
    return undefined;
  }
  if (
    replacedText.slice(0, cursorOffsetInReplacedText) !==
    newText.slice(0, cursorOffsetInReplacedText)
  ) {
    return undefined;
  }
  if (!isSubword(replacedText, newText)) {
    return undefined;
  }
  return { range, newText };
}

/**
 * 把同行编辑重新表达为"从光标到行尾"的等价编辑。若存在等价幽灵文本，则必以
 * 此形态存在。
 */
function tryRebaseAsCursorEdit(
  cursorPos: Position,
  docLine: string,
  range: Range,
  newText: string
): InlineSuggestionEdit | undefined {
  if (range.startLineNumber !== range.endLineNumber) {
    return undefined;
  }
  const cursorOffset = cursorPos.column - 1;
  const lineEnd = docLine.length;
  const rangeStartOffset = range.startColumn - 1;
  const rangeEndOffset = range.endColumn - 1;
  const affectedStart = Math.min(cursorOffset, rangeStartOffset);
  const affectedEnd = Math.max(lineEnd, rangeEndOffset);

  const editedText =
    docLine.slice(affectedStart, rangeStartOffset) +
    newText +
    docLine.slice(rangeEndOffset, affectedEnd);
  const unchangedPrefix = docLine.slice(affectedStart, cursorOffset);
  const unchangedSuffix = docLine.slice(lineEnd, affectedEnd);
  const cursorEditTextEnd = editedText.length - unchangedSuffix.length;
  if (cursorEditTextEnd < unchangedPrefix.length) {
    return undefined;
  }
  if (!editedText.startsWith(unchangedPrefix)) {
    return undefined;
  }
  if (!editedText.endsWith(unchangedSuffix)) {
    return undefined;
  }

  const cursorEdit: InlineSuggestionEdit = {
    range: toRange(
      cursorPos.lineNumber,
      cursorPos.column,
      cursorPos.lineNumber,
      lineEnd + 1
    ),
    newText: editedText.slice(unchangedPrefix.length, cursorEditTextEnd),
  };
  return validateSameLineGhostText(
    cursorPos,
    docLine,
    cursorEdit.range,
    cursorEdit.newText
  );
}

/**
 * 光标在行尾、编辑是下一行行首的空区间插入时，上拉为光标处插入。
 * 仅当 newText 以文档换行结尾才精确（避免出现多余空行）。
 */
function tryAdjustNextLineInsertion(
  cursorPos: Position,
  docLine: string,
  range: Range,
  newText: string
): InlineSuggestionEdit | undefined {
  if (!isEmptyRange(range)) {
    return undefined;
  }
  if (
    cursorPos.lineNumber + 1 !== range.startLineNumber ||
    range.startColumn !== 1
  ) {
    return undefined;
  }
  if (docLine.length !== cursorPos.column - 1) {
    return undefined; // 光标不在行尾
  }
  const lineBreak = '\n';
  if (!newText.endsWith(lineBreak)) {
    return undefined;
  }
  const trimmedNewText = newText.slice(0, -1);
  return {
    range: toRange(
      cursorPos.lineNumber,
      cursorPos.column,
      cursorPos.lineNumber,
      cursorPos.column
    ),
    newText: lineBreak + trimmedNewText,
  };
}

/** a 是 b 的子序列（b 删去若干字符可得 a）。 */
export function isSubword(a: string, b: string): boolean {
  for (let aIdx = 0, bIdx = 0; aIdx < a.length; bIdx++) {
    if (bIdx >= b.length) {
      return false;
    }
    if (a[aIdx] === b[bIdx]) {
      aIdx++;
    }
  }
  return true;
}
