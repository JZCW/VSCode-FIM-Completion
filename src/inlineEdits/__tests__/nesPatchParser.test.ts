import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseNesResponse, stripLineNumberPrefixes } from '../nesPatchParser';
import { NES_EDIT_TAG, NES_EDIT_END_TAG } from '../nesPrompt';

const window = ['line1', 'line2', 'line3'];
const opts = { originalWindow: window, windowStartLineNumber: 1 };

function edit(text: string): string {
  return `${NES_EDIT_TAG}${text}${NES_EDIT_END_TAG}`;
}

describe('parseNesResponse', () => {
  it('returns one edit for an <EDIT> window', () => {
    const edits = parseNesResponse(edit('line1\nline2 changed\nline3'), opts);
    assert.equal(edits.length, 1);
    assert.equal(edits[0].newText, 'line2 changed');
    assert.equal(edits[0].range.startLineNumber, 2);
    assert.equal(edits[0].range.endLineNumber, 2);
  });

  it('is case-insensitive about tags', () => {
    const edits = parseNesResponse('<edit>line1\nline2 changed\nline3</edit>', opts);
    assert.equal(edits.length, 1);
    assert.equal(edits[0].newText, 'line2 changed');
  });

  it('returns empty for NO_CHANGE', () => {
    assert.deepEqual(parseNesResponse('<NO_CHANGE>', opts), []);
  });

  it('returns empty for an empty response', () => {
    assert.deepEqual(parseNesResponse('', opts), []);
  });

  it('returns empty when there is no actual change', () => {
    assert.deepEqual(parseNesResponse(edit('line1\nline2\nline3'), opts), []);
  });

  it('strips line-number prefixes from model output', () => {
    const edits = parseNesResponse(
      edit('1|line1\n2|line2 changed\n3|line3'),
      opts
    );
    assert.equal(edits.length, 1);
    assert.equal(edits[0].newText, 'line2 changed');
  });

  it('treats bare code (no tags) as a revised window', () => {
    const edits = parseNesResponse('line1\nline2 changed\nline3', opts);
    assert.equal(edits.length, 1);
  });

  it('detects a pure insertion at the end of the window', () => {
    const edits = parseNesResponse(edit('line1\nline2\nNEW'), {
      originalWindow: ['line1', 'line2'],
      windowStartLineNumber: 1,
    });
    assert.equal(edits.length, 1);
    assert.equal(edits[0].newText, 'NEW');
    assert.equal(edits[0].range.startLineNumber, 3);
    assert.equal(edits[0].range.endLineNumber, 3);
  });

  it('detects a deletion (empty new text)', () => {
    const edits = parseNesResponse(edit('line1\nline3'), opts);
    assert.equal(edits.length, 1);
    assert.equal(edits[0].newText, '');
    assert.equal(edits[0].range.startLineNumber, 2);
    assert.equal(edits[0].range.endLineNumber, 2);
  });

  it('ignores whitespace-only changes', () => {
    assert.deepEqual(parseNesResponse(edit('line1 \nline2\nline3'), opts), []);
  });
});

describe('stripLineNumberPrefixes', () => {
  it('strips N| prefixes', () => {
    assert.deepEqual(stripLineNumberPrefixes(['1|a', '2|b']), ['a', 'b']);
    assert.deepEqual(stripLineNumberPrefixes(['a', 'b']), ['a', 'b']);
  });
});
