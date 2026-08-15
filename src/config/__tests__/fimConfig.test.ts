import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { RawNesSettings, resolveFimConfig, resolveNesConfig } from '../fimConfig';
import { getPresetById } from '../providerPresets';

const rawNesBase: RawNesSettings = {
  enabled: false,
  providerId: 'deepseek',
  baseUrl: '',
  model: '',
  maxTokens: 512,
  temperature: 0.2,
  contextLines: 60,
  eagerness: 'normal',
};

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
  nes: rawNesBase,
};

describe('resolveFimConfig', () => {
  it('falls back to the preset baseUrl and default model', () => {
    const cfg = resolveFimConfig(rawBase, getPresetById('deepseek'), 'sk-x', {}, '');
    assert.equal(cfg.baseUrl, 'https://api.deepseek.com');
    assert.equal(cfg.model, 'deepseek-coder');
    assert.equal(cfg.apiKey, 'sk-x');
  });

  it('prefers explicit baseUrl and model over the preset', () => {
    const cfg = resolveFimConfig(
      { ...rawBase, baseUrl: 'https://example.com/v1', model: 'my-model' },
      getPresetById('deepseek'),
      '',
      {},
      ''
    );
    assert.equal(cfg.baseUrl, 'https://example.com/v1');
    assert.equal(cfg.model, 'my-model');
  });

  it('passes through numeric knobs and headers', () => {
    const cfg = resolveFimConfig(
      { ...rawBase, maxTokens: 512, temperature: 0.1 },
      getPresetById('deepseek'),
      '',
      { 'x-test': '1' },
      ''
    );
    assert.equal(cfg.maxTokens, 512);
    assert.equal(cfg.temperature, 0.1);
    assert.deepEqual(cfg.customHeaders, { 'x-test': '1' });
  });

  it('keeps custom provider empty until user fills baseUrl/model', () => {
    const cfg = resolveFimConfig(rawBase, getPresetById('custom'), '', {}, '');
    assert.equal(cfg.baseUrl, '');
    assert.equal(cfg.model, '');
  });

  it('resolves the NES route with its own preset defaults', () => {
    const cfg = resolveFimConfig(
      { ...rawBase, nes: { ...rawNesBase, enabled: true } },
      getPresetById('deepseek'),
      'sk-fim',
      {},
      ''
    );
    assert.equal(cfg.nes.enabled, true);
    // NES 路由默认模型独立于 FIM 路由（deepseek-chat 而非 deepseek-coder）。
    assert.equal(cfg.nes.model, 'deepseek-chat');
    assert.equal(cfg.nes.baseUrl, 'https://api.deepseek.com');
    assert.equal(cfg.nes.contextLines, 60);
    // NES 专用密钥未设时回退到共享密钥。
    assert.equal(cfg.nes.apiKey, 'sk-fim');
  });

  it('prefers a route-specific NES apiKey over the shared key', () => {
    const cfg = resolveFimConfig(rawBase, getPresetById('deepseek'), 'sk-shared', {}, 'sk-nes');
    assert.equal(cfg.nes.apiKey, 'sk-nes');
  });

  it('getPresetById falls back to the first preset for unknown ids', () => {
    const preset = getPresetById('nope');
    assert.equal(preset.id, 'deepseek');
  });
});

describe('resolveNesConfig', () => {
  it('uses the nes preset defaults and shared key fallback', () => {
    const nes = resolveNesConfig(rawNesBase, '', 'sk-shared');
    assert.equal(nes.model, 'deepseek-chat');
    assert.equal(nes.apiKey, 'sk-shared');
    assert.equal(nes.enabled, false);
  });

  it('honors explicit baseUrl/model and route key', () => {
    const nes = resolveNesConfig(
      { ...rawNesBase, baseUrl: 'https://x.example', model: 'm1' },
      'sk-nes',
      'sk-shared'
    );
    assert.equal(nes.baseUrl, 'https://x.example');
    assert.equal(nes.model, 'm1');
    assert.equal(nes.apiKey, 'sk-nes');
  });

  it('maps eagerness and falls back to normal for invalid values', () => {
    assert.equal(resolveNesConfig(rawNesBase, '', '').eagerness, 'normal');
    assert.equal(
      resolveNesConfig({ ...rawNesBase, eagerness: 'eager' }, '', '').eagerness,
      'eager'
    );
    assert.equal(
      resolveNesConfig(
        { ...rawNesBase, eagerness: 'bogus' as never },
        '',
        ''
      ).eagerness,
      'normal'
    );
  });
});
