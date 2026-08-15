import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isSubword, toInlineSuggestion } from '../isInlineSuggestion';
import { toRange } from '../dataTypes';

describe('isSubword', () => {
  it('checks subsequence', () => {
    assert.ok(isSubword('efg', 'efgh'));
    assert.ok(isSubword('', 'anything'));
    assert.ok(!isSubword('efg', 'qrs'));
    assert.ok(!isSubword('abc', 'ab'));
  });
});

describe('toInlineSuggestion', () => {
  it('pure insert at cursor renders as ghost text', () => {
    const cursor = { lineNumber: 2, column: 5 };
    const edit = toInlineSuggestion(
      cursor,
      'abcd',
      toRange(2, 5, 2, 5),
      'XYZ'
    );
    assert.deepEqual(edit, {
      range: toRange(2, 5, 2, 5),
      newText: 'XYZ',
    });
  });

  it('same-line replacement at cursor renders as ghost text', () => {
    const cursor = { lineNumber: 2, column: 5 };
    const edit = toInlineSuggestion(
      cursor,
      'abcdefg',
      toRange(2, 5, 2, 8),
      'efgh'
    );
    assert.ok(edit);
    assert.equal(edit.newText, 'efgh');
  });

  it('cursor inside replaced text renders as ghost text', () => {
    const cursor = { lineNumber: 2, column: 7 };
    const edit = toInlineSuggestion(
      cursor,
      'abcdefg',
      toRange(2, 5, 2, 8),
      'efg!'
    );
    assert.ok(edit);
    assert.equal(edit.newText, 'efg!');
  });

  it('rejects edits on another line', () => {
    const edit = toInlineSuggestion(
      { lineNumber: 2, column: 5 },
      'abcd',
      toRange(3, 5, 3, 5),
      'XYZ'
    );
    assert.equal(edit, undefined);
  });

  it('rejects replacements that are not subwords (e.g. deletions)', () => {
    const edit = toInlineSuggestion(
      { lineNumber: 2, column: 5 },
      'abcdefg',
      toRange(2, 5, 2, 8),
      'e'
    );
    assert.equal(edit, undefined);
  });

  it('rebases an edit before the cursor into a cursor insertion (typed char)', () => {
    // 经典 NES：模型建议在光标前插入用户刚敲的字符 → rebase 成光标处插入。
    const cursor = { lineNumber: 2, column: 2 };
    const edit = toInlineSuggestion(cursor, 'a', toRange(2, 1, 2, 1), 'a');
    assert.ok(edit);
    assert.deepEqual(edit, {
      range: toRange(2, 2, 2, 2),
      newText: 'a',
    });
  });

  it('pulls up a next-line empty insertion when the cursor is at end of line', () => {
    const cursor = { lineNumber: 2, column: 5 };
    const edit = toInlineSuggestion(
      cursor,
      'abcd',
      toRange(3, 1, 3, 1),
      'XYZ\n'
    );
    assert.ok(edit);
    assert.deepEqual(edit, {
      range: toRange(2, 5, 2, 5),
      newText: '\nXYZ',
    });
  });

  it('does not pull up next-line insertions when the cursor is not at end of line', () => {
    const edit = toInlineSuggestion(
      { lineNumber: 2, column: 3 },
      'abcd',
      toRange(3, 1, 3, 1),
      'XYZ\n'
    );
    assert.equal(edit, undefined);
  });
});
