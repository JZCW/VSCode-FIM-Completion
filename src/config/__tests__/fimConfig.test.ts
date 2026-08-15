import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveFimConfig } from '../fimConfig';
import { getPresetById } from '../providerPresets';

const rawBase = {
  enabled: true,
  providerId: 'deepseek',
  baseUrl: '',
  model: '',
  maxTokens: 256,
  temperature: 0.2,
  debounceMs: 300,
  timeoutMs: 5000,
  maxPrefixChars: 4000,
  maxSuffixChars: 1000,
};

describe('resolveFimConfig', () => {
  it('falls back to the preset baseUrl and default model', () => {
    const cfg = resolveFimConfig(rawBase, getPresetById('deepseek'), 'sk-x', {});
    assert.equal(cfg.baseUrl, 'https://api.deepseek.com');
    assert.equal(cfg.model, 'deepseek-coder');
    assert.equal(cfg.apiKey, 'sk-x');
  });

  it('prefers explicit baseUrl and model over the preset', () => {
    const cfg = resolveFimConfig(
      { ...rawBase, baseUrl: 'https://example.com/v1', model: 'my-model' },
      getPresetById('deepseek'),
      '',
      {}
    );
    assert.equal(cfg.baseUrl, 'https://example.com/v1');
    assert.equal(cfg.model, 'my-model');
  });

  it('passes through numeric knobs and headers', () => {
    const cfg = resolveFimConfig(
      { ...rawBase, maxTokens: 512, temperature: 0.1 },
      getPresetById('deepseek'),
      '',
      { 'x-test': '1' }
    );
    assert.equal(cfg.maxTokens, 512);
    assert.equal(cfg.temperature, 0.1);
    assert.deepEqual(cfg.customHeaders, { 'x-test': '1' });
  });

  it('keeps custom provider empty until user fills baseUrl/model', () => {
    const cfg = resolveFimConfig(rawBase, getPresetById('custom'), '', {});
    assert.equal(cfg.baseUrl, '');
    assert.equal(cfg.model, '');
  });

  it('getPresetById falls back to the first preset for unknown ids', () => {
    const preset = getPresetById('nope');
    assert.equal(preset.id, 'deepseek');
  });
});
