import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildNesUserPrompt,
  capLines,
  NES_CURSOR,
  NES_EDIT_WINDOW_END,
  NES_EDIT_WINDOW_START,
  windowDocument,
  withLineNumbers,
} from '../nesPrompt';

describe('windowDocument', () => {
  it('slices a window around the cursor', () => {
    const doc = Array.from({ length: 10 }, (_, i) => `L${i + 1}`).join('\n');
    const w = windowDocument(doc, { lineNumber: 5, column: 1 }, 2);
    assert.deepEqual(w.lines, ['L3', 'L4', 'L5', 'L6', 'L7']);
    assert.equal(w.startLineNumber, 3);
  });

  it('clamps at document edges', () => {
    const doc = 'a\nb\nc';
    const w = windowDocument(doc, { lineNumber: 1, column: 1 }, 5);
    assert.deepEqual(w.lines, ['a', 'b', 'c']);
    assert.equal(w.startLineNumber, 1);
  });

  it('handles empty documents', () => {
    const w = windowDocument('', { lineNumber: 1, column: 1 }, 5);
    assert.deepEqual(w.lines, []);
    assert.equal(w.startLineNumber, 1);
  });
});

describe('withLineNumbers', () => {
  it('prefixes lines with 1-based numbers', () => {
    assert.deepEqual(withLineNumbers(['a', 'b'], 3), ['3|a', '4|b']);
  });
});

describe('capLines', () => {
  it('caps lines to the char budget keeping the head', () => {
    const { lines, dropped } = capLines(['a', 'bb', 'ccc'], 5);
    assert.deepEqual(lines, ['a', 'bb']);
    assert.equal(dropped, 1);
  });
});

describe('buildNesUserPrompt', () => {
  it('includes file, history, cursor marker and edit window', () => {
    const doc = 'const a = 1;\nconst b = 2;';
    const prompt = buildNesUserPrompt({
      documentText: doc,
      position: { lineNumber: 2, column: 4 },
      contextLines: 5,
      historyText: 'line 1: const a = 1;',
    });

    assert.ok(prompt.includes('current_file_content:'));
    assert.ok(prompt.includes('1|const a = 1;'));
    assert.ok(prompt.includes('edit_diff_history:'));
    assert.ok(prompt.includes('line 1: const a = 1;'));
    assert.ok(prompt.includes(NES_EDIT_WINDOW_START));
    assert.ok(prompt.includes(NES_EDIT_WINDOW_END));
    // 光标标记插在第 2 行第 4 列。
    assert.ok(prompt.includes(`2|con${NES_CURSOR}st b = 2;`));
  });

  it('reuses a provided window for prompt and parser consistency', () => {
    const doc = 'a\nb\nc\nd\ne';
    const window = windowDocument(doc, { lineNumber: 3, column: 1 }, 1);
    const prompt = buildNesUserPrompt(
      {
        documentText: doc,
        position: { lineNumber: 3, column: 1 },
        contextLines: 5,
        historyText: 'none',
      },
      window
    );
    assert.ok(prompt.includes('2|b'));
    assert.ok(prompt.includes('4|d'));
    // current_file_content 含整份文件，但编辑窗口段只含窗口内行。
    const windowSection = prompt
      .split(NES_EDIT_WINDOW_START)[1]
      .split(NES_EDIT_WINDOW_END)[0];
    assert.ok(!windowSection.includes('5|e'));
    assert.ok(!windowSection.includes('1|a'));
  });
});
