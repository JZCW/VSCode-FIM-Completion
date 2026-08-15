import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { RejectionCollector } from '../rejectionCollector';
import { toRange } from '../dataTypes';

const edit = { range: toRange(2, 1, 2, 99), newText: 'x' };

describe('RejectionCollector', () => {
  it('records and checks signatures', () => {
    const c = new RejectionCollector();
    assert.ok(!c.has(edit));
    c.add(edit);
    assert.ok(c.has(edit));
    assert.equal(c.size, 1);
  });

  it('deduplicates identical edits', () => {
    const c = new RejectionCollector();
    c.add(edit);
    c.add(edit);
    assert.equal(c.size, 1);
  });

  it('caps to the newest entries', () => {
    const c = new RejectionCollector(2);
    c.add({ range: toRange(1, 1, 1, 1), newText: 'a' });
    c.add({ range: toRange(2, 1, 2, 1), newText: 'b' });
    c.add({ range: toRange(3, 1, 3, 1), newText: 'c' });
    assert.equal(c.size, 2);
    assert.ok(!c.has({ range: toRange(1, 1, 1, 1), newText: 'a' }));
    assert.ok(c.has({ range: toRange(3, 1, 3, 1), newText: 'c' }));
  });

  it('supports addSignature / hasSignature and clear', () => {
    const c = new RejectionCollector();
    const sig = RejectionCollector.signature(edit);
    c.addSignature(sig);
    assert.ok(c.hasSignature(sig));
    c.clear();
    assert.equal(c.size, 0);
  });
});
