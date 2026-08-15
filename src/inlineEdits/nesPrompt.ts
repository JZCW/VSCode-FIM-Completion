/**
 * NES prompt 构建（对齐官方 `xtab/common/systemMessages.ts` + `promptCrafting.ts`
 * 的 edit-window 语义，自包含精简实现）。
 *
 * 官方现行 NES 让模型在 `<|code_to_edit|>` 窗口内"预测下一处编辑"：
 * 输入 当前文件 + 编辑历史 + 光标 + 待编辑窗口，输出 `<EDIT>修订后窗口</EDIT>`
 * 或 `<NO_CHANGE>`。对通用 chat 模型（DeepSeek/Qwen 等）此格式比 `-`/`+` 行
 * patch 更稳健，故采用之。
 *
 * 纯逻辑、无 VS Code 依赖，可独立单测。
 */

import { Position } from './dataTypes';

/** 当前文件内容进 prompt 的最大字符数。 */
export const DEFAULT_MAX_FILE_CHARS = 6000;

export const NES_EDIT_WINDOW_START = '<|code_to_edit|>';
export const NES_EDIT_WINDOW_END = '<|/code_to_edit|>';
export const NES_CURSOR = '<|cursor|>';
export const NES_EDIT_TAG = '<EDIT>';
export const NES_EDIT_END_TAG = '</EDIT>';
export const NES_NO_CHANGE_TAG = '<NO_CHANGE>';

/**
 * NES 系统提示（基于官方 systemMessages 精简，MIT）。
 * 要求模型在编辑窗口内预测下一处编辑，输出 `<EDIT>...</EDIT>` 或 `<NO_CHANGE>`。
 */
export const NES_SYSTEM_PROMPT = `You are an AI coding assistant that helps developers complete their code by predicting the next edit they intend to make in the file they are editing.

You are given:
- current_file_content: The file the developer is currently working on, with line numbers in the form #| to help reference specific lines.
- edit_diff_history: A record of the most recent edits the developer made in this file, from oldest to latest. It may be entirely irrelevant to the current change.
- area_around_code_to_edit: The code surrounding the section to be edited, wrapped in the <|code_to_edit|> and <|/code_to_edit|> tags.
- cursor position marked as <|cursor|>: Where the developer's cursor is currently located.

Your task is to predict and complete the change the developer would make next inside the <|code_to_edit|> section. The developer may have stopped in the middle of typing. Keep the developer on the path you think they are following, and only suggest an edit if you are confident it is what should happen next.

# Output format
- Reply ONLY with the revised code that should replace the content between the <|code_to_edit|> tags, wrapped in <EDIT> and </EDIT>.
- If no changes are necessary, reply with only <NO_CHANGE>.
- Do not include the line numbers of the form #| in your response.
- Preserve the existing indentation and style. Do not output duplicate code that exists outside the edit window.
- If the request may breach content guidelines, reply with: Sorry, I can't assist with that.`;

/** 裁剪窗口结果：窗口行（不含行号前缀）与窗口起始行号（1-based）。 */
export interface DocumentWindow {
  lines: string[];
  startLineNumber: number;
}

/**
 * 以 position（1-based）为中心，取上下各 contextLines 行的窗口。
 * 空文档返回空窗口（startLineNumber=1）。
 */
export function windowDocument(
  documentText: string,
  position: Position,
  contextLines: number
): DocumentWindow {
  if (documentText.length === 0) {
    return { lines: [], startLineNumber: 1 };
  }
  const lines = documentText.split('\n');
  const lineCount = lines.length;
  const cursorLine = Math.min(Math.max(position.lineNumber, 1), lineCount);
  const start = Math.max(1, cursorLine - contextLines);
  const end = Math.min(lineCount, cursorLine + contextLines);
  return {
    lines: lines.slice(start - 1, end),
    startLineNumber: start,
  };
}

export interface NesPromptInput {
  documentText: string;
  /** 触发位置（1-based）。 */
  position: Position;
  contextLines: number;
  /** 已格式化的 edit_diff_history 段落。 */
  historyText: string;
  /** current_file_content 字符上限。 */
  maxFileChars?: number;
}

/** 给一行加行号前缀 `N|`。 */
export function withLineNumbers(
  lines: string[],
  startLineNumber: number
): string[] {
  return lines.map(
    (line, i) => `${startLineNumber + i}|${line}`
  );
}

/**
 * 在窗口内容里插入光标标记：仅光标所在行，在 (column-1) 处插入 `<|cursor|>`。
 * 返回插入标记后的窗口行数组。
 */
export function insertCursorMarker(
  lines: string[],
  startLineNumber: number,
  position: Position
): string[] {
  const cursorLineIndex = position.lineNumber - startLineNumber;
  if (cursorLineIndex < 0 || cursorLineIndex >= lines.length) {
    return lines;
  }
  const column = Math.max(0, position.column - 1);
  const target = lines[cursorLineIndex];
  const withMarker =
    target.slice(0, column) + NES_CURSOR + target.slice(column);
  return lines.map((line, i) => (i === cursorLineIndex ? withMarker : line));
}

/** 构建 NES user 消息内容。`window` 缺省时内部按 contextLines 计算。 */
export function buildNesUserPrompt(
  input: NesPromptInput,
  window?: DocumentWindow
): string {
  const maxFileChars = input.maxFileChars ?? DEFAULT_MAX_FILE_CHARS;

  // current_file_content：整份文件，行号前缀，超长截断（保留首部）。
  const fileLines = input.documentText.split('\n');
  const capped = capLines(fileLines, maxFileChars);
  const fileBlock = withLineNumbers(capped.lines, 1).join('\n');

  const win =
    window ??
    windowDocument(input.documentText, input.position, input.contextLines);
  const windowWithCursor = insertCursorMarker(
    win.lines,
    win.startLineNumber,
    input.position
  );
  const windowBlock = withLineNumbers(
    windowWithCursor,
    win.startLineNumber
  ).join('\n');

  return [
    'current_file_content:',
    fileBlock,
    '',
    'edit_diff_history:',
    input.historyText,
    '',
    `The developer's cursor is marked as ${NES_CURSOR}. Predict the next edit inside the section below:`,
    NES_EDIT_WINDOW_START,
    windowBlock,
    NES_EDIT_WINDOW_END,
    '',
    `Provide the next edit as ${NES_EDIT_TAG}...${NES_EDIT_END_TAG} or ${NES_NO_CHANGE_TAG}.`,
  ].join('\n');
}

/** 按字符预算裁剪行数组（保留首部），并返回被裁掉的行数。 */
export function capLines(
  lines: string[],
  maxChars: number
): { lines: string[]; dropped: number } {
  let total = 0;
  let count = 0;
  for (const line of lines) {
    if (total + line.length + 1 > maxChars) {
      break;
    }
    total += line.length + 1;
    count++;
  }
  return { lines: lines.slice(0, count), dropped: lines.length - count };
}
