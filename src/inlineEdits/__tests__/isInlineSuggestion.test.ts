import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { toInlineSuggestion } from '../isInlineSuggestion';
import { toRange } from '../dataTypes';

const cursor = { lineNumber: 2, column: 5 };

describe('toInlineSuggestion', () => {
  it('returns insert text for a pure insert at the cursor on one line', () => {
    const edit = {
      range: toRange(2, 5, 2, 5),
      newText: 'return foo;',
      applied: false,
    };
    assert.equal(toInlineSuggestion(edit, cursor), 'return foo;');
  });

  it('rejects edits that do not start at the cursor', () => {
    const edit = {
      range: toRange(2, 6, 2, 6),
      newText: 'foo',
      applied: false,
    };
    assert.equal(toInlineSuggestion(edit, cursor), undefined);
  });

  it('rejects edits on a different line', () => {
    const edit = {
      range: toRange(3, 5, 3, 5),
      newText: 'foo',
      applied: false,
    };
    assert.equal(toInlineSuggestion(edit, cursor), undefined);
  });

  it('rejects edits spanning multiple lines', () => {
    const edit = {
      range: toRange(2, 5, 3, 1),
      newText: 'foo',
      applied: false,
    };
    assert.equal(toInlineSuggestion(edit, cursor), undefined);
  });

  it('rejects empty inserts', () => {
    const edit = {
      range: toRange(2, 5, 2, 5),
      newText: '',
      applied: false,
    };
    assert.equal(toInlineSuggestion(edit, cursor), undefined);
  });

  it('rejects text that introduces newlines (multi-line ghost text)', () => {
    const edit = {
      range: toRange(2, 5, 2, 5),
      newText: 'a\nb',
      applied: false,
    };
    assert.equal(toInlineSuggestion(edit, cursor), undefined);
  });

  it('rejects edits that delete existing text', () => {
    const edit = {
      range: toRange(2, 5, 2, 8),
      newText: 'x',
      applied: false,
    };
    assert.equal(toInlineSuggestion(edit, cursor), undefined);
  });
});
