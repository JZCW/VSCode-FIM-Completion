import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DocumentId,
  isEmptyRange,
  lineDelta,
  rebaseEdit,
  toRange,
} from '../dataTypes';

describe('DocumentId', () => {
  it('formats and compares', () => {
    const a = new DocumentId('file', '/x/a.ts');
    const b = new DocumentId('file', '/x/a.ts');
    const c = new DocumentId('file', '/x/b.ts');
    assert.equal(a.toString(), 'file:/x/a.ts');
    assert.ok(a.equals(b));
    assert.ok(!a.equals(c));
  });

  it('constructs from a uri-like object', () => {
    const id = DocumentId.fromUri({ scheme: 'untitled', fsPath: '/t/1.ts' });
    assert.equal(id.toString(), 'untitled:/t/1.ts');
    const fallback = DocumentId.fromUri('plain-string');
    assert.equal(fallback.toString(), 'file:plain-string');
  });
});

describe('toRange / isEmptyRange', () => {
  it('creates ranges and detects empty ones', () => {
    const empty = toRange(1, 1, 1, 1);
    const nonEmpty = toRange(1, 1, 1, 5);
    const multiLine = toRange(1, 1, 2, 1);
    assert.ok(isEmptyRange(empty));
    assert.ok(!isEmptyRange(nonEmpty));
    assert.ok(!isEmptyRange(multiLine));
  });
});

describe('lineDelta / rebaseEdit', () => {
  const edit1 = {
    range: toRange(2, 1, 2, 99),
    newText: 'a\nb',
    applied: false,
  }; // 删除 1 行、新增 2 行 → +1
  const edit2 = {
    range: toRange(5, 1, 5, 99),
    newText: 'x',
    applied: false,
  }; // 1 行替换 1 行 → 0

  it('computes the net line change of an edit', () => {
    assert.equal(lineDelta(edit1), 1);
    assert.equal(lineDelta(edit2), 0);
  });

  it('rebases later edits by the cumulative line shift', () => {
    const rebased = rebaseEdit(edit2, [edit1]);
    assert.equal(rebased.range.startLineNumber, 6);
    assert.equal(rebased.range.endLineNumber, 6);
    assert.equal(rebased.newText, 'x');
  });

  it('returns the edit unchanged when there is no shift', () => {
    assert.equal(rebaseEdit(edit2, []), edit2);
  });
});

