import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFimEndpoint,
  buildHeaders,
  buildModelsEndpoint,
  normalizeApiKey,
  normalizeBaseUrl,
} from '../requestBuilder';

describe('normalizeBaseUrl', () => {
  it('trims trailing slashes', () => {
    assert.equal(normalizeBaseUrl('https://api.deepseek.com///'), 'https://api.deepseek.com');
  });
  it('strips a trailing /v1', () => {
    assert.equal(normalizeBaseUrl('https://api.together.xyz/v1'), 'https://api.together.xyz');
  });
  it('strips a trailing /openai/v1', () => {
    assert.equal(
      normalizeBaseUrl('https://dashscope.aliyuncs.com/compatible-mode/openai/v1'),
      'https://dashscope.aliyuncs.com/compatible-mode'
    );
  });
  it('keeps a path without /v1 untouched', () => {
    assert.equal(normalizeBaseUrl('https://api.deepseek.com'), 'https://api.deepseek.com');
  });
});

describe('normalizeApiKey', () => {
  it('strips a leading Bearer prefix', () => {
    assert.equal(normalizeApiKey('Bearer sk-abc'), 'sk-abc');
    assert.equal(normalizeApiKey('bearer sk-abc'), 'sk-abc');
  });
  it('trims whitespace', () => {
    assert.equal(normalizeApiKey('  sk-abc  '), 'sk-abc');
  });
  it('handles empty/undefined', () => {
    assert.equal(normalizeApiKey(undefined), '');
    assert.equal(normalizeApiKey('   '), '');
  });
});

describe('buildHeaders', () => {
  it('adds Bearer auth when a key is present', () => {
    const headers = buildHeaders('sk-abc', undefined);
    assert.equal(headers['Authorization'], 'Bearer sk-abc');
  });
  it('omits auth when the key is empty', () => {
    const headers = buildHeaders('', undefined);
    assert.equal(headers['Authorization'], undefined);
  });
  it('merges custom headers and lets them override Authorization', () => {
    const headers = buildHeaders('sk-abc', { 'api-key': 'xyz', Authorization: 'ApiKey custom' });
    assert.equal(headers['api-key'], 'xyz');
    assert.equal(headers['Authorization'], 'ApiKey custom');
  });
  it('drops non-string and unnamed headers', () => {
    const headers = buildHeaders(undefined, { '': 'x', bad: 123 as unknown as string });
    assert.deepEqual(headers, {});
  });
});

describe('endpoint builders', () => {
  it('builds a FIM endpoint', () => {
    assert.equal(
      buildFimEndpoint('https://api.deepseek.com/v1'),
      'https://api.deepseek.com/v1/completions'
    );
  });
  it('builds a models endpoint', () => {
    assert.equal(
      buildModelsEndpoint('https://api.deepseek.com'),
      'https://api.deepseek.com/v1/models'
    );
  });
});
