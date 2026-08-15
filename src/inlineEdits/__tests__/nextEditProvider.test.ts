import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { NextEditProvider } from '../nextEditProvider';
import { NextEditCache } from '../nextEditCache';
import { EditHistory } from '../editHistory';
import { RejectionCollector } from '../rejectionCollector';
import {
  DocumentId,
  NextEditRequestContext,
  StreamedEdit,
} from '../dataTypes';
import type { ChatClient } from '../../api/chatClient';
import { NES_EDIT_TAG, NES_EDIT_END_TAG } from '../nesPrompt';

const documentText = 'line1\nline2\nline3';

const context: NextEditRequestContext = {
  documentId: new DocumentId('file', '/x/a.ts'),
  documentText,
  position: { lineNumber: 2, column: 3 },
};

function fakeChat(text: string): ChatClient {
  const client = {
    fetchChatCompletion: async () => ({
      id: 'chatcmpl-1',
      model: 'm',
      choices: [{ index: 0, message: { role: 'assistant', content: text } }],
    }),
  };
  return client as unknown as ChatClient;
}

function makeProvider(config: {
  enabled: boolean;
  response: string;
}): NextEditProvider {
  return new NextEditProvider({
    chat: fakeChat(config.response),
    cache: new NextEditCache(),
    editHistory: new EditHistory(),
    rejections: new RejectionCollector(),
    getConfig: () => ({
      enabled: config.enabled,
      providerId: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      apiKey: 'sk-x',
      maxTokens: 512,
      temperature: 0.2,
      contextLines: 60,
      eagerness: 'normal',
      streaming: true,
    }),
    getCustomHeaders: () => ({}),
    timeoutMs: 5000,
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

describe('NextEditProvider (P2 main path)', () => {
  it('yields nothing when NES is disabled', async () => {
    const p = makeProvider({ enabled: false, response: '' });
    assert.equal((await collect(p)).length, 0);
  });

  it('yields nothing when the model says NO_CHANGE', async () => {
    const p = makeProvider({ enabled: true, response: '<NO_CHANGE>' });
    assert.equal((await collect(p)).length, 0);
  });

  it('parses an edit-window response into one StreamedEdit', async () => {
    const p = makeProvider({
      enabled: true,
      response: `${NES_EDIT_TAG}line1\nline2 changed\nline3${NES_EDIT_END_TAG}`,
    });
    const edits = await collect(p);
    assert.equal(edits.length, 1);
    assert.equal(edits[0].applied, false);
    assert.equal(edits[0].edit.newText, 'line2 changed');
    assert.equal(edits[0].edit.range.startLineNumber, 2);
    assert.equal(edits[0].edit.range.endLineNumber, 2);
  });

  it('yields nothing on a chat error', async () => {
    const client = {
      fetchChatCompletion: async () => {
        throw new Error('boom');
      },
    } as unknown as ChatClient;
    const p = new NextEditProvider({
      chat: client,
      cache: new NextEditCache(),
      editHistory: new EditHistory(),
      rejections: new RejectionCollector(),
      getConfig: () => ({
        enabled: true,
        providerId: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        apiKey: 'sk-x',
        maxTokens: 512,
        temperature: 0.2,
        contextLines: 60,
        eagerness: 'normal',
        streaming: true,
      }),
      getCustomHeaders: () => ({}),
      timeoutMs: 5000,
      log: () => {
        /* no-op */
      },
    });
    assert.equal((await collect(p)).length, 0);
  });

  it('serves cached suggestions on repeat triggers without re-querying', async () => {
    let calls = 0;
    const client = {
      fetchChatCompletion: async () => {
        calls++;
        return {
          choices: [
            {
              message: {
                role: 'assistant',
                content: `${NES_EDIT_TAG}line1\nline2 changed\nline3${NES_EDIT_END_TAG}`,
              },
            },
          ],
        };
      },
    } as unknown as ChatClient;
    const p = new NextEditProvider({
      chat: client,
      cache: new NextEditCache(),
      editHistory: new EditHistory(),
      rejections: new RejectionCollector(),
      getConfig: () => ({
        enabled: true,
        providerId: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        apiKey: 'sk-x',
        maxTokens: 512,
        temperature: 0.2,
        contextLines: 60,
        eagerness: 'normal',
        streaming: true,
      }),
      getCustomHeaders: () => ({}),
      timeoutMs: 5000,
      log: () => {
        /* no-op */
      },
    });

    const first = await collect(p);
    assert.equal(first.length, 1);
    assert.equal(calls, 1);
    // 相同位置重复触发：命中缓存，不再请求 chat。
    const second = await collect(p);
    assert.equal(second.length, 1);
    assert.equal(calls, 1);
  });

  it('filters rejected suggestions from cache and fresh responses', async () => {
    const client = {
      fetchChatCompletion: async () => ({
        choices: [
          {
            message: {
              role: 'assistant',
              content: `${NES_EDIT_TAG}line1\nline2 changed\nline3${NES_EDIT_END_TAG}`,
            },
          },
        ],
      }),
    } as unknown as ChatClient;
    const rejections = new RejectionCollector();
    const p = new NextEditProvider({
      chat: client,
      cache: new NextEditCache(),
      editHistory: new EditHistory(),
      rejections,
      getConfig: () => ({
        enabled: true,
        providerId: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        apiKey: 'sk-x',
        maxTokens: 512,
        temperature: 0.2,
        contextLines: 60,
        eagerness: 'normal',
        streaming: true,
      }),
      getCustomHeaders: () => ({}),
      timeoutMs: 5000,
      log: () => {
        /* no-op */
      },
    });

    const first = await collect(p);
    assert.equal(first.length, 1);
    p.rejectBySignature(RejectionCollector.signature(first[0].edit));
    // 缓存命中被拒过滤 → 回退到新请求 → 新请求结果同样被拒过滤。
    assert.equal((await collect(p)).length, 0);
  });
});
