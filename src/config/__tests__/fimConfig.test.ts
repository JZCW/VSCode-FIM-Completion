import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDefaultModels,
  findModel,
  getFimModel,
  getNesModel,
  ModelConfig,
  normalizeModels,
  RawFimSettings,
  resolveFimConfig,
  resolveNesRoute,
} from '../fimConfig';

const models: ModelConfig[] = [
  {
    id: 'fim-a',
    label: 'A (FIM)',
    baseUrl: 'https://a.example',
    model: 'model-a',
  },
  {
    id: 'nes-b',
    label: 'B (NES)',
    baseUrl: 'https://b.example',
    model: 'model-b',
  },
];

const raw: RawFimSettings = {
  enabled: true,
  maxTokens: 256,
  temperature: 0.2,
  debounceMs: 300,
  timeoutMs: 5000,
  maxPrefixChars: 4000,
  maxSuffixChars: 1000,
  pauseWhenCopilotEnabled: true,
  models,
  activeModel: 'fim-a',
  activeNesModel: 'nes-b',
  nes: {
    enabled: true,
    maxTokens: 512,
    temperature: 0.2,
    contextLines: 60,
    eagerness: 'normal',
    streaming: true,
  },
};

const keys: Record<string, string> = { 'fim-a': 'sk-fim', 'nes-b': 'sk-nes' };
const getModelKey = (id: string): string => keys[id] ?? '';

describe('normalizeModels', () => {
  it('filters invalid entries, dedupes, and fills labels', () => {
    const out = normalizeModels([
      { id: 'x', baseUrl: 'u', model: 'm' },
      { id: 'bad' },
      { id: 'x', baseUrl: 'u', model: 'm' }, // dup
      42,
    ]);
    assert.equal(out.length, 1);
    assert.equal(out[0].label, 'm');
    assert.equal(out[0].baseUrl, 'u');
  });

  it('rejects non-array input', () => {
    assert.deepEqual(normalizeModels(undefined), []);
    assert.deepEqual(normalizeModels({}), []);
  });
});

describe('resolveFimConfig', () => {
  it('resolves active routes from the registry with per-model keys', () => {
    const cfg = resolveFimConfig(raw, getModelKey, {});
    assert.equal(cfg.baseUrl, 'https://a.example');
    assert.equal(cfg.model, 'model-a');
    assert.equal(cfg.apiKey, 'sk-fim');
    assert.equal(cfg.nes.baseUrl, 'https://b.example');
    assert.equal(cfg.nes.model, 'model-b');
    assert.equal(cfg.nes.apiKey, 'sk-nes');
    assert.equal(cfg.activeModel, 'fim-a');
    assert.equal(cfg.activeNesModel, 'nes-b');
  });

  it('seeds defaults when the registry is empty', () => {
    const cfg = resolveFimConfig(
      { ...raw, models: [], activeModel: '', activeNesModel: '' },
      getModelKey,
      {}
    );
    assert.ok(cfg.models.length >= 2);
    assert.ok(cfg.baseUrl.length > 0);
    assert.equal(cfg.activeModel, cfg.models[0].id);
    assert.equal(cfg.activeNesModel, cfg.models[0].id);
  });

  it('falls back to empty route when the active id is missing', () => {
    const cfg = resolveFimConfig(
      { ...raw, activeModel: 'nope', activeNesModel: 'nope' },
      getModelKey,
      {}
    );
    assert.equal(cfg.baseUrl, '');
    assert.equal(cfg.nes.baseUrl, '');
  });

  it('passes through knobs and headers', () => {
    const cfg = resolveFimConfig(
      { ...raw, maxTokens: 512, temperature: 0.1 },
      getModelKey,
      { 'x-test': '1' }
    );
    assert.equal(cfg.maxTokens, 512);
    assert.equal(cfg.temperature, 0.1);
    assert.deepEqual(cfg.customHeaders, { 'x-test': '1' });
    assert.equal(cfg.pauseWhenCopilotEnabled, true);
  });
});

describe('findModel / getFimModel / getNesModel', () => {
  it('looks up models and active routes', () => {
    assert.equal(findModel(models, 'fim-a')?.model, 'model-a');
    assert.equal(findModel(models, 'nope'), undefined);
    const cfg = resolveFimConfig(raw, getModelKey, {});
    assert.equal(getFimModel(cfg)?.id, 'fim-a');
    assert.equal(getNesModel(cfg)?.id, 'nes-b');
  });
});

describe('resolveNesRoute', () => {
  it('resolves the nes route from a model + key', () => {
    const nes = resolveNesRoute(raw.nes, models[1], getModelKey);
    assert.equal(nes.baseUrl, 'https://b.example');
    assert.equal(nes.apiKey, 'sk-nes');
    assert.equal(nes.eagerness, 'normal');
    assert.equal(nes.enabled, true);
  });

  it('falls back to empty when no model', () => {
    const nes = resolveNesRoute(raw.nes, undefined, getModelKey);
    assert.equal(nes.baseUrl, '');
    assert.equal(nes.apiKey, '');
  });
});

describe('buildDefaultModels', () => {
  it('produces a non-empty registry', () => {
    assert.ok(buildDefaultModels().length >= 1);
  });
});
