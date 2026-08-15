import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EditHistory, truncate } from '../editHistory';

describe('EditHistory', () => {
  it('records and formats entries oldest→newest', () => {
    const h = new EditHistory(10);
    h.record('file:/a.ts', 3, 'const x = 1;');
    h.record('file:/a.ts', 7, 'return x;');
    assert.equal(h.entries('file:/a.ts').length, 2);
    assert.equal(
      h.format('file:/a.ts'),
      'line 3: const x = 1;\nline 7: return x;'
    );
  });

  it('coalesces consecutive edits on the same line', () => {
    const h = new EditHistory(10);
    h.record('file:/a.ts', 5, 'const x = 1');
    h.record('file:/a.ts', 5, 'const x = 12');
    assert.equal(h.entries('file:/a.ts').length, 1);
    assert.equal(h.entries('file:/a.ts')[0].text, 'const x = 12');
  });

  it('caps per-document entries', () => {
    const h = new EditHistory(2);
    for (let i = 1; i <= 4; i++) {
      h.record('file:/a.ts', i, `line ${i}`);
    }
    assert.equal(h.entries('file:/a.ts').length, 2);
    assert.equal(h.entries('file:/a.ts')[0].lineNumber, 3);
  });

  it('keeps documents separate and supports clear', () => {
    const h = new EditHistory();
    h.record('file:/a.ts', 1, 'a');
    h.record('file:/b.ts', 2, 'b');
    h.clear('file:/a.ts');
    assert.equal(h.entries('file:/a.ts').length, 0);
    assert.equal(h.entries('file:/b.ts').length, 1);
    h.clear();
    assert.equal(h.entries('file:/b.ts').length, 0);
  });

  it('formats empty history', () => {
    const h = new EditHistory();
    assert.equal(h.format('file:/a.ts'), 'No recent edits in this file yet.');
  });

  it('truncates long entries', () => {
    assert.ok(truncate('x'.repeat(200)).endsWith('…'));
    assert.equal(truncate('short').length, 5);
  });
});
