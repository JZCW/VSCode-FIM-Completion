import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DocumentId,
  isEmptyRange,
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
