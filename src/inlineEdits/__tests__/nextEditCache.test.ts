import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { NextEditCache } from '../nextEditCache';
import { toRange } from '../dataTypes';

const editA = {
  edit: { range: toRange(2, 5, 2, 5), newText: 'a', applied: false },
  applied: false,
  displayLocation: toRange(2, 5, 2, 5),
};

const editB = {
  edit: { range: toRange(3, 1, 3, 1), newText: 'b', applied: false },
  applied: false,
  displayLocation: toRange(3, 1, 3, 1),
};

describe('NextEditCache', () => {
  it('stores and retrieves edits per document+line key', () => {
    const cache = new NextEditCache();
    const key = NextEditCache.key('file:/a.ts', 2);
    cache.set(key, [editA]);
    assert.equal(cache.get(key)?.length, 1);
    assert.deepEqual(cache.get(key)?.[0], editA);
    assert.equal(cache.get(NextEditCache.key('file:/a.ts', 3)), undefined);
  });

  it('clones arrays on set so callers cannot mutate the cache', () => {
    const cache = new NextEditCache();
    const key = NextEditCache.key('file:/a.ts', 2);
    const arr = [editA];
    cache.set(key, arr);
    arr.push(editB);
    assert.equal(cache.get(key)?.length, 1);
  });

  it('deletes and clears', () => {
    const cache = new NextEditCache();
    const key = NextEditCache.key('file:/a.ts', 2);
    cache.set(key, [editA]);
    cache.delete(key);
    assert.equal(cache.get(key), undefined);

    cache.set(key, [editA]);
    cache.set(NextEditCache.key('file:/b.ts', 1), [editB]);
    assert.equal(cache.size, 2);
    cache.clear();
    assert.equal(cache.size, 0);
  });

  it('clears only the given document by key prefix', () => {
    const cache = new NextEditCache();
    cache.set(NextEditCache.key('file:/a.ts', 1), [editA]);
    cache.set(NextEditCache.key('file:/a.ts', 5), [editA]);
    cache.set(NextEditCache.key('file:/b.ts', 1), [editB]);
    cache.clear('file:/a.ts');
    assert.equal(cache.get(NextEditCache.key('file:/a.ts', 1)), undefined);
    assert.equal(cache.get(NextEditCache.key('file:/a.ts', 5)), undefined);
    assert.equal(cache.get(NextEditCache.key('file:/b.ts', 1))?.length, 1);
    assert.equal(cache.size, 1);
  });
});
