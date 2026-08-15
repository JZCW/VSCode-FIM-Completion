import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCompletionRequestBody,
  cleanCompletionText,
  COMPLETION_TEMPERATURE,
  extractCompletionText,
  extractFimContext,
  isSuffixUnsupportedError,
  shouldRequestCompletion,
} from '../inlineCompletion';

describe('extractFimContext', () => {
  it('keeps the whole text when within budget', () => {
    const ctx = extractFimContext('before', 'after', 100, 100);
    assert.deepEqual(ctx, { prefix: 'before', suffix: 'after' });
  });

  it('keeps the prefix tail when it overflows', () => {
    const before = 'a'.repeat(50);
    const ctx = extractFimContext(before, 's', 10, 10);
    assert.equal(ctx.prefix, 'a'.repeat(10));
    assert.equal(ctx.suffix, 's');
  });

  it('keeps the suffix head when it overflows', () => {
    const after = 'b'.repeat(50);
    const ctx = extractFimContext('p', after, 10, 10);
    assert.equal(ctx.prefix, 'p');
    assert.equal(ctx.suffix, 'b'.repeat(10));
  });

  it('applies custom budgets', () => {
    const ctx = extractFimContext('x'.repeat(30), 'y'.repeat(30), 5, 5);
    assert.equal(ctx.prefix.length, 5);
    assert.equal(ctx.suffix.length, 5);
  });
});

describe('shouldRequestCompletion', () => {
  it('false for a fully empty document', () => {
    assert.equal(shouldRequestCompletion({ prefix: '', suffix: '' }), false);
  });
  it('false when only whitespace suffix remains', () => {
    assert.equal(shouldRequestCompletion({ prefix: '', suffix: '   \n ' }), false);
  });
  it('true when prefix is non-empty', () => {
    assert.equal(shouldRequestCompletion({ prefix: 'a', suffix: '' }), true);
  });
  it('true when suffix is non-empty', () => {
    assert.equal(shouldRequestCompletion({ prefix: '', suffix: '}' }), true);
  });
});

describe('buildCompletionRequestBody', () => {
  const context = { prefix: 'function foo() {', suffix: '}' };

  it('builds a FIM request with prompt, suffix, and defaults', () => {
    const req = buildCompletionRequestBody({
      model: 'deepseek-coder',
      context,
      maxTokens: 256,
    });
    assert.equal(req.model, 'deepseek-coder');
    assert.equal(req.prompt, 'function foo() {');
    assert.equal(req.suffix, '}');
    assert.equal(req.max_tokens, 256);
    assert.equal(req.temperature, COMPLETION_TEMPERATURE);
    assert.equal(req.stream, false);
  });

  it('honors a custom temperature', () => {
    const req = buildCompletionRequestBody({
      model: 'm',
      context,
      maxTokens: 100,
      temperature: 0.5,
    });
    assert.equal(req.temperature, 0.5);
  });

  it('omits suffix when includeSuffix is false', () => {
    const req = buildCompletionRequestBody({
      model: 'm',
      context,
      maxTokens: 100,
      includeSuffix: false,
    });
    assert.equal(req.suffix, undefined);
  });

  it('omits suffix when the context has none', () => {
    const req = buildCompletionRequestBody({
      model: 'm',
      context: { prefix: 'abc', suffix: '' },
      maxTokens: 100,
    });
    assert.equal(req.suffix, undefined);
  });
});

describe('isSuffixUnsupportedError', () => {
  it('matches vLLM-style message', () => {
    assert.equal(
      isSuffixUnsupportedError(
        400,
        '{"error":{"message":"suffix is not currently supported"}}'
      ),
      true
    );
  });
  it('matches LiteLLM-style message', () => {
    assert.equal(
      isSuffixUnsupportedError(400, 'suffix: Extra inputs are not permitted'),
      true
    );
  });
  it('does not match an unrelated 400', () => {
    assert.equal(
      isSuffixUnsupportedError(400, '{"error":"bad request"}'),
      false
    );
  });
  it('does not match a 500', () => {
    assert.equal(isSuffixUnsupportedError(500, 'internal error'), false);
  });
});

describe('extractCompletionText', () => {
  it('extracts choices[0].text', () => {
    const text = extractCompletionText({
      choices: [{ text: 'return 1;' }],
    });
    assert.equal(text, 'return 1;');
  });
  it('returns empty string when shape is missing', () => {
    assert.equal(extractCompletionText(undefined), '');
    assert.equal(extractCompletionText({}), '');
    assert.equal(extractCompletionText({ choices: [] }), '');
  });
});

describe('cleanCompletionText', () => {
  it('keeps meaningful text', () => {
    assert.equal(cleanCompletionText('  return x;'), '  return x;');
  });
  it('drops whitespace-only results', () => {
    assert.equal(cleanCompletionText('  \n\t '), '');
  });
  it('trims a single trailing newline', () => {
    assert.equal(cleanCompletionText('return x;\n'), 'return x;');
  });
  it('trims multiple trailing newlines', () => {
    assert.equal(cleanCompletionText('a\n\n\n'), 'a');
  });
  it('keeps internal newlines', () => {
    assert.equal(cleanCompletionText('a\nb\n'), 'a\nb');
  });
});
