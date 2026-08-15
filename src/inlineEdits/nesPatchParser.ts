/**
 * NES 响应解析（对齐官方 `xtab/node/xtabPatchResponseHandler.ts` 的 edit-window
 * 语义，自包含精简实现）。P4 支持**多 edit 自定位**：
 *
 * 模型输出一个或多个 `<EDIT>...</EDIT>` 块（每个块是带 `N|` 行号前缀的修订
 * 窗口，自定位），或 `<NO_CHANGE>` / 空。解析器对每个块：
 * 1. 从首行 `N|` 前缀读出窗口起始行（缺省回退到触发窗口起点）；
 * 2. 去掉行号前缀；
 * 3. 与**原文档**该区间的行做行级 diff → 绝对行号编辑。
 *
 * 多个块 = 连续多个 edit（第 0 个立即展示，其余入连续 NES 链）。
 * 纯逻辑、无 VS Code 依赖。
 */

import { Edit, toRange } from './dataTypes';

/** 单次 NES 建议允许的最大变更行数（安全阀，防模型吐整文件）。 */
export const MAX_EDIT_LINES = 300;

export interface ParsedEdit {
  range: import('./dataTypes').Range;
  newText: string;
}

/** 从模型响应中提取所有 `<EDIT>...</EDIT>` 块内容；无块返回 undefined。 */
export function extractEditBlocks(text: string): string[] | undefined {
  const trimmed = text.trim();
  if (!trimmed) {
    return undefined;
  }
  const blocks: string[] = [];
  const re = /<EDIT>([\s\S]*?)<\/EDIT>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(trimmed)) !== null) {
    blocks.push(m[1]);
  }
  if (blocks.length > 0) {
    return blocks;
  }
  // 其它标签（如 <NO_CHANGE>）→ 无编辑。
  if (/^<[A-Z_]+>/i.test(trimmed)) {
    return undefined;
  }
  // 容错：模型未包标签直接输出修订代码 → 整段视作一个块。
  return [trimmed];
}

/** 去掉每行 `N|` 行号前缀。 */
export function stripLineNumberPrefixes(lines: string[]): string[] {
  return lines.map((line) => line.replace(/^\d+\|/, ''));
}

/** 从块的首个非空行读出 `N|` 前缀 → 起始行号；缺省回退。 */
export function readStartLine(
  blockLines: string[],
  fallback: number
): number {
  for (const line of blockLines) {
    if (!line.trim()) {
      continue;
    }
    const m = /^(\d+)\|/.exec(line);
    if (m) {
      return parseInt(m[1], 10);
    }
    return fallback;
  }
  return fallback;
}

export interface ParseNesEditsOptions {
  /** 触发时的完整文档文本（自定位 diff 基准）。 */
  documentText: string;
  /** 触发窗口起始行（1-based；块无行号前缀时的回退）。 */
  windowStartLineNumber: number;
  /** 触发窗口内容行（模型所见；无前缀块 diff 的基准）。 */
  windowLines: string[];
}

/** 解析模型响应，返回 0..N 个自定位编辑。 */
export function parseNesEdits(
  text: string,
  options: ParseNesEditsOptions
): ParsedEdit[] {
  const blocks = extractEditBlocks(text);
  if (!blocks) {
    return [];
  }
  const docLines = options.documentText.split('\n');
  const edits: ParsedEdit[] = [];
  for (const block of blocks) {
    const edit = parseEditBlock(
      block.split('\n'),
      docLines,
      options.windowStartLineNumber,
      options.windowLines
    );
    if (edit) {
      edits.push(edit);
    }
  }
  return edits;
}

/** 解析单个块：带行号前缀 → 自定位 diff；无前缀 → 与触发窗口 diff。 */
export function parseEditBlock(
  blockLines: string[],
  docLines: string[],
  fallbackStartLine: number,
  fallbackWindowLines?: string[]
): ParsedEdit | undefined {
  if (hasLineNumberPrefix(blockLines)) {
    const startLine = readStartLine(blockLines, fallbackStartLine);
    const lines = stripLineNumberPrefixes(blockLines);
    const orig = docLines.slice(startLine - 1, startLine - 1 + lines.length);
    return diffWindow(orig, lines, startLine) ?? undefined;
  }
  const orig =
    fallbackWindowLines ??
    docLines.slice(fallbackStartLine - 1, fallbackStartLine - 1 + blockLines.length);
  const lines = stripLineNumberPrefixes(blockLines);
  return diffWindow(orig, lines, fallbackStartLine) ?? undefined;
}

/** 块的首个非空行是否带 `N|` 行号前缀（决定自定位 vs 触发窗口）。 */
export function hasLineNumberPrefix(blockLines: string[]): boolean {
  for (const line of blockLines) {
    if (!line.trim()) {
      continue;
    }
    return /^\d+\|/.test(line);
  }
  return false;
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
