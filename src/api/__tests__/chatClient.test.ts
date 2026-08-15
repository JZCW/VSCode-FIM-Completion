import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ChatClient } from '../chatClient';
import { CompletionHttpError } from '../httpError';
import type { CancellationTokenLike } from '../chatClient';

interface Call {
  url: string;
  init: RequestInit;
}

function makeToken(cancelled = false): CancellationTokenLike {
  const listeners = new Set<() => void>();
  return {
    isCancellationRequested: cancelled,
    onCancellationRequested(listener: () => void) {
      listeners.add(listener);
      if (cancelled) {
        listener();
      }
      return {
        dispose: () => listeners.delete(listener),
      };
    },
  };
}

function fakeResponse(
  status: number,
  body: unknown,
  ok = status >= 200 && status < 300
): Response {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok,
    status,
    statusText: status === 200 ? 'OK' : 'Error',
    text: async () => text,
    json: async () => JSON.parse(text),
  } as unknown as Response;
}

describe('ChatClient', () => {
  const options = {
    baseUrl: 'https://api.deepseek.com',
    apiKey: 'sk-test',
    customHeaders: { 'x-custom': '1' },
    timeoutMs: 5000,
  };

  it('POSTs to /v1/chat/completions with auth headers and parses the response', async () => {
    const calls: Call[] = [];
    const client = new ChatClient(
      () => {},
      (async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return fakeResponse(200, {
          id: 'chatcmpl-1',
          model: 'deepseek-chat',
          choices: [
            { index: 0, message: { role: 'assistant', content: 'return 1;' } },
          ],
        });
      }) as unknown as typeof fetch
    );

    const response = await client.fetchChatCompletion(
      {
        model: 'deepseek-chat',
        messages: [{ role: 'user', content: 'hi' }],
        stream: false,
      },
      options,
      makeToken()
    );

    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://api.deepseek.com/v1/chat/completions');
    const headers = calls[0].init.headers as Record<string, string>;
    assert.equal(headers['Authorization'], 'Bearer sk-test');
    assert.equal(headers['x-custom'], '1');
    const body = JSON.parse(String(calls[0].init.body)) as {
      model: string;
      stream: boolean;
    };
    assert.equal(body.model, 'deepseek-chat');
    // 客户端透传请求体（非流式由调用方指定，P1 统一 stream:false）。
    assert.equal(body.stream, false);
    assert.equal(response.choices?.[0]?.message?.content, 'return 1;');
  });

  it('throws CompletionHttpError with status and body on non-2xx', async () => {
    const client = new ChatClient(
      () => {},
      (async () =>
        fakeResponse(400, { error: { message: 'bad request' } })) as unknown as typeof fetch
    );

    await assert.rejects(
      client.fetchChatCompletion(
        { model: 'm', messages: [] },
        options,
        makeToken()
      ),
      (error: unknown) => {
        assert.ok(error instanceof CompletionHttpError);
        assert.equal(error.status, 400);
        assert.match(error.message, /400/);
        assert.ok(error.body.includes('bad request'));
        return true;
      }
    );
  });

  it('aborts the request when the token is cancelled', async () => {
    let abortedSignal: AbortSignal | undefined;
    const client = new ChatClient(
      () => {},
      (async (_url: string, init: RequestInit) => {
        abortedSignal = init.signal as AbortSignal;
        // 取消导致 abort 后，fetch 通常以 abort 错误 reject。
        throw new Error('This operation was aborted');
      }) as unknown as typeof fetch
    );

    await assert.rejects(
      client.fetchChatCompletion(
        { model: 'm', messages: [] },
        options,
        makeToken(true)
      ),
      /Chat request failed/
    );
    // makeToken(true) 在订阅取消时同步触发 → controller.abort() 先于 fetch 执行。
    assert.ok(abortedSignal?.aborted);
  });

  it('streams SSE deltas until [DONE]', async () => {
    function streamingResponse(chunks: string[]): Response {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const c of chunks) {
            controller.enqueue(new TextEncoder().encode(c));
          }
          controller.close();
        },
      });
      return { ok: true, status: 200, body: stream } as unknown as Response;
    }

    const client = new ChatClient(
      () => {},
      (async () =>
        streamingResponse([
          'data: {"choices":[{"delta":{"content":"He"}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"llo"}}]}\n\n',
          'data: [DONE]\n\n',
        ])) as unknown as typeof fetch
    );

    const out: string[] = [];
    for await (const payload of client.streamChatCompletion(
      { model: 'm', messages: [] },
      options,
      makeToken()
    )) {
      out.push(payload);
    }
    assert.deepEqual(out, [
      '{"choices":[{"delta":{"content":"He"}}]}',
      '{"choices":[{"delta":{"content":"llo"}}]}',
    ]);
  });

  it('streams across SSE chunk boundaries', async () => {
    const client = new ChatClient(
      () => {},
      (async () => {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            // 一条 data 被拆在两个 chunk 里。
            controller.enqueue(new TextEncoder().encode('data: {"delta":'));
            controller.enqueue(new TextEncoder().encode('{"content":"x"}}\n\n'));
            controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
            controller.close();
          },
        });
        return { ok: true, status: 200, body: stream } as unknown as Response;
      }) as unknown as typeof fetch
    );

    const out: string[] = [];
    for await (const payload of client.streamChatCompletion(
      { model: 'm', messages: [] },
      options,
      makeToken()
    )) {
      out.push(payload);
    }
    assert.deepEqual(out, ['{"delta":{"content":"x"}}']);
  });
});
