import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  EmptyNextEditProvider,
  StatelessNextEditProviders,
} from '../statelessNextEditProvider';
import {
  IStatelessNextEditProvider,
} from '../statelessNextEditProvider';
import { DocumentId, NextEditRequestContext, StreamedEdit, toRange } from '../dataTypes';

const context: NextEditRequestContext = {
  documentId: new DocumentId('file', '/x/a.ts'),
  documentText: 'hello',
  position: { lineNumber: 1, column: 1 },
};

function providerReturning(
  edits: readonly (Omit<StreamedEdit, 'applied'> & { applied?: boolean })[]
): IStatelessNextEditProvider {
  return {
    async *provideNextEdit() {
      for (const e of edits) {
        yield { applied: false, ...e };
      }
    },
  };
}

async function collect(
  p: IStatelessNextEditProvider
): Promise<StreamedEdit[]> {
  const out: StreamedEdit[] = [];
  for await (const e of p.provideNextEdit(context)) {
    out.push(e);
  }
  return out;
}

describe('StatelessNextEditProviders', () => {
  it('concatenates output from all providers', async () => {
    const p = new StatelessNextEditProviders([
      providerReturning([{ edit: { range: toRange(1, 1, 1, 1), newText: 'a', applied: false }, displayLocation: toRange(1, 1, 1, 1) }]),
      providerReturning([{ edit: { range: toRange(1, 1, 1, 1), newText: 'b', applied: false }, displayLocation: toRange(1, 1, 1, 1) }]),
    ]);
    const edits = await collect(p);
    assert.equal(edits.length, 2);
    assert.equal(edits[0].edit.newText, 'a');
    assert.equal(edits[1].edit.newText, 'b');
  });

  it('stops iterating after an applied edit', async () => {
    const called: string[] = [];
    const p = new StatelessNextEditProviders([
      {
        async *provideNextEdit() {
          called.push('first');
          yield {
            edit: { range: toRange(1, 1, 1, 1), newText: 'a', applied: true },
            applied: true,
            displayLocation: toRange(1, 1, 1, 1),
          };
        },
      },
      {
        async *provideNextEdit() {
          called.push('second');
          yield {
            edit: { range: toRange(1, 1, 1, 1), newText: 'b', applied: false },
            applied: false,
            displayLocation: toRange(1, 1, 1, 1),
          };
        },
      },
    ]);
    const edits = await collect(p);
    assert.equal(edits.length, 1);
    assert.equal(edits[0].edit.newText, 'a');
    assert.deepEqual(called, ['first']);
  });

  it('EmptyNextEditProvider yields nothing', async () => {
    const p = new EmptyNextEditProvider();
    const edits = await collect(p);
    assert.equal(edits.length, 0);
  });
});
