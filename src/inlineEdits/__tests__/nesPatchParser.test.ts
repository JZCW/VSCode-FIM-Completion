import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseEditBlock,
  parseNesEdits,
  readStartLine,
  stripLineNumberPrefixes,
} from '../nesPatchParser';
import { NES_EDIT_TAG, NES_EDIT_END_TAG } from '../nesPrompt';

const windowText = 'line1\nline2\nline3';
const opts = {
  documentText: windowText,
  windowStartLineNumber: 1,
  windowLines: windowText.split('\n'),
};

function edit(text: string): string {
  return `${NES_EDIT_TAG}${text}${NES_EDIT_END_TAG}`;
}

describe('parseNesEdits', () => {
  it('returns one edit for an <EDIT> window', () => {
    const edits = parseNesEdits(edit('line1\nline2 changed\nline3'), opts);
    assert.equal(edits.length, 1);
    assert.equal(edits[0].newText, 'line2 changed');
    assert.equal(edits[0].range.startLineNumber, 2);
    assert.equal(edits[0].range.endLineNumber, 2);
  });

  it('is case-insensitive about tags', () => {
    const edits = parseNesEdits('<edit>line1\nline2 changed\nline3</edit>', opts);
    assert.equal(edits.length, 1);
    assert.equal(edits[0].newText, 'line2 changed');
  });

  it('returns empty for NO_CHANGE', () => {
    assert.deepEqual(parseNesEdits('<NO_CHANGE>', opts), []);
  });

  it('returns empty for an empty response', () => {
    assert.deepEqual(parseNesEdits('', opts), []);
  });

  it('returns empty when there is no actual change', () => {
    assert.deepEqual(parseNesEdits(edit('line1\nline2\nline3'), opts), []);
  });

  it('strips line-number prefixes from model output', () => {
    const edits = parseNesEdits(
      edit('1|line1\n2|line2 changed\n3|line3'),
      opts
    );
    assert.equal(edits.length, 1);
    assert.equal(edits[0].newText, 'line2 changed');
  });

  it('treats bare code (no tags) as a revised window', () => {
    const edits = parseNesEdits('line1\nline2 changed\nline3', opts);
    assert.equal(edits.length, 1);
  });

  it('detects a pure insertion at the end of the window', () => {
    const edits = parseNesEdits(edit('line1\nline2\nNEW'), {
      documentText: 'line1\nline2',
      windowStartLineNumber: 1,
      windowLines: ['line1', 'line2'],
    });
    assert.equal(edits.length, 1);
    assert.equal(edits[0].newText, 'NEW');
    assert.equal(edits[0].range.startLineNumber, 3);
    assert.equal(edits[0].range.endLineNumber, 3);
  });

  it('detects a deletion (empty new text)', () => {
    const edits = parseNesEdits(edit('line1\nline3'), opts);
    assert.equal(edits.length, 1);
    assert.equal(edits[0].newText, '');
    assert.equal(edits[0].range.startLineNumber, 2);
    assert.equal(edits[0].range.endLineNumber, 2);
  });

  it('ignores whitespace-only changes', () => {
    assert.deepEqual(parseNesEdits(edit('line1 \nline2\nline3'), opts), []);
  });

  it('parses multiple self-locating <EDIT> blocks into multiple edits', () => {
    const doc = 'a\nb\nc\nd\ne\nf';
    const text =
      edit('1|a\n2|b2\n3|c') + edit('5|e2\n6|f');
    const edits = parseNesEdits(text, {
      documentText: doc,
      windowStartLineNumber: 1,
      windowLines: ['a', 'b', 'c'],
    });
    assert.equal(edits.length, 2);
    // 第一处：第 2 行 b → b2。
    assert.equal(edits[0].range.startLineNumber, 2);
    assert.equal(edits[0].newText, 'b2');
    // 第二处：第 5 行 e → e2。
    assert.equal(edits[1].range.startLineNumber, 5);
    assert.equal(edits[1].newText, 'e2');
  });
});

describe('parseEditBlock / readStartLine / stripLineNumberPrefixes', () => {
  it('reads the start line from the first N| prefix', () => {
    assert.equal(readStartLine(['5|a', '6|b'], 1), 5);
    assert.equal(readStartLine(['a', '7|b'], 1), 1); // 首行无前缀 → 回退
  });

  it('diffs a self-locating block against document lines', () => {
    const doc = 'a\nb\nc\nd';
    const edit = parseEditBlock(['3|C'], doc.split('\n'), 1);
    assert.ok(edit);
    assert.equal(edit.range.startLineNumber, 3);
    assert.equal(edit.newText, 'C');
  });

  it('strips N| prefixes', () => {
    assert.deepEqual(stripLineNumberPrefixes(['1|a', '2|b']), ['a', 'b']);
    assert.deepEqual(stripLineNumberPrefixes(['a', 'b']), ['a', 'b']);
  });
});
