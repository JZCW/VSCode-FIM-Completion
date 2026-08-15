/**
 * NES 响应解析（对齐官方 `xtab/node/xtabPatchResponseHandler.ts` 的 edit-window
 * 语义，自包含精简实现）。
 *
 * 模型在 `<|code_to_edit|>` 窗口内预测下一处编辑，返回：
 * - `<EDIT>修订后窗口代码</EDIT>` → 与原始窗口做行级 diff，得到一处编辑；
 * - `<NO_CHANGE>` / 空 → 无编辑。
 *
 * 解析产物是绝对行号（1-based）的 {@link Edit}。纯逻辑、无 VS Code 依赖。
 */

import { Edit, toRange } from './dataTypes';

/** 单次 NES 建议允许的最大变更行数（安全阀，防模型吐整文件）。 */
export const MAX_EDIT_LINES = 300;

export interface ParseNesOptions {
  /** 窗口内容行（不含行号前缀）。 */
  originalWindow: string[];
  /** 窗口起始行号（1-based）。 */
  windowStartLineNumber: number;
}

export interface ParsedEdit {
  range: import('./dataTypes').Range;
  newText: string;
}

/**
 * 解析 NES 响应文本。返回 0 或 1 个编辑（非流式）。
 */
export function parseNesResponse(
  responseText: string,
  options: ParseNesOptions
): ParsedEdit[] {
  const revised = extractEditWindow(responseText);
  if (revised === undefined) {
    return [];
  }
  const orig = stripLineNumberPrefixes(options.originalWindow);
  const rev = stripLineNumberPrefixes(revised.split('\n'));
  const edit = diffWindow(orig, rev, options.windowStartLineNumber);
  return edit ? [edit] : [];
}

/** 从模型响应中提取 `<EDIT>...</EDIT>` 之间的修订窗口。 */
function extractEditWindow(text: string): string | undefined {
  const trimmed = text.trim();
  if (!trimmed) {
    return undefined;
  }
  const editMatch = /<EDIT>([\s\S]*?)<\/EDIT>/i.exec(trimmed);
  if (editMatch) {
    return editMatch[1];
  }
  // 其它标签（如 <NO_CHANGE>）→ 无编辑。
  if (/^<[A-Z_]+>/i.test(trimmed)) {
    return undefined;
  }
  // 容错：模型未包标签直接输出修订代码 → 整段视作修订窗口。
  return trimmed;
}

/** 去掉每行 `N|` 行号前缀（模型若回带了行号）。 */
export function stripLineNumberPrefixes(lines: string[]): string[] {
  return lines.map((line) => line.replace(/^\d+\|/, ''));
}

/**
 * 行级 diff：公共前缀 + 公共后缀夹出的最小变更区 → 一个绝对行号编辑。
 * 纯空白差异 / 无差异 → undefined。
 */
export function diffWindow(
  orig: string[],
  rev: string[],
  windowStartLineNumber: number
): ParsedEdit | undefined {
  let prefix = 0;
  while (
    prefix < orig.length &&
    prefix < rev.length &&
    orig[prefix] === rev[prefix]
  ) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < orig.length - prefix &&
    suffix < rev.length - prefix &&
    orig[orig.length - 1 - suffix] === rev[rev.length - 1 - suffix]
  ) {
    suffix++;
  }

  const removed = orig.slice(prefix, orig.length - suffix);
  const added = rev.slice(prefix, rev.length - suffix);

  // 无实质差异（含仅空白差异）→ 无编辑。
  if (
    removed.join('\n') === added.join('\n') ||
    (removed.map((l) => l.trim()).join('\n') ===
      added.map((l) => l.trim()).join('\n') &&
      removed.length === added.length)
  ) {
    return undefined;
  }
  if (added.length > MAX_EDIT_LINES) {
    return undefined;
  }

  const startLineNumber = windowStartLineNumber + prefix; // 1-based
  const endLineNumber = windowStartLineNumber + orig.length - suffix - 1; // 1-based 末行
  const newText = added.join('\n');

  if (removed.length === 0) {
    // 纯插入：空区间位于插入行首（列 1）。
    return { range: toRange(startLineNumber, 1, startLineNumber, 1), newText };
  }
  // 替换/删除：range 覆盖被删行。
  return {
    range: toRange(startLineNumber, 1, endLineNumber, Number.MAX_SAFE_INTEGER),
    newText,
  };
}

/** 把解析出的编辑包装为数据层 {@link Edit}。 */
export function toDataEdit(parsed: ParsedEdit): Edit {
  return {
    range: parsed.range,
    newText: parsed.newText,
    applied: false,
  };
}
