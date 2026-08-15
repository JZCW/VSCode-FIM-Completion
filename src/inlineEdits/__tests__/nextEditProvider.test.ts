import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { NextEditProvider } from '../nextEditProvider';
import { NextEditCache } from '../nextEditCache';
import { DocumentId, NextEditRequestContext, StreamedEdit } from '../dataTypes';

const context: NextEditRequestContext = {
  documentId: new DocumentId('file', '/x/a.ts'),
  documentText: 'const a = 1;',
  position: { lineNumber: 1, column: 10 },
};

function makeProvider(config: {
  enabled: boolean;
  chatWired: boolean;
}): NextEditProvider {
  return new NextEditProvider({
    chat: config.chatWired ? ({} as never) : undefined,
    cache: new NextEditCache(),
    getConfig: () => ({
      enabled: config.enabled,
      providerId: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      apiKey: 'sk-x',
      maxTokens: 512,
      temperature: 0.2,
    }),
    log: () => {
      /* no-op */
    },
  });
}

async function collect(p: NextEditProvider): Promise<StreamedEdit[]> {
  const out: StreamedEdit[] = [];
  for await (const e of p.provideNextEdit(context)) {
    out.push(e);
  }
  return out;
}

describe('NextEditProvider (P0-P1 skeleton)', () => {
  it('yields nothing when NES is disabled', async () => {
    const p = makeProvider({ enabled: false, chatWired: true });
    assert.equal((await collect(p)).length, 0);
  });

  it('yields nothing when the chat client is not wired yet (P1)', async () => {
    const p = makeProvider({ enabled: true, chatWired: false });
    assert.equal((await collect(p)).length, 0);
  });

  it('yields nothing even when enabled and wired (skeleton, P2 fills logic)', async () => {
    const p = makeProvider({ enabled: true, chatWired: true });
    assert.equal((await collect(p)).length, 0);
  });
});
