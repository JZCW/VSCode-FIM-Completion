import * as vscode from 'vscode';
import {
  FimConfig,
  isNesEagerness,
  NesEagerness,
  RawFimSettings,
  RawNesSettings,
  resolveFimConfig,
} from './fimConfig';
import { getPresetById } from './providerPresets';

interface ConfigServiceDeps {
  /** 已解析的 API Key（来自 SecretStorage 缓存）。 */
  getApiKey: () => string;
  /** NES 路由专用 API Key（来自 SecretStorage 缓存；可为空）。 */
  getNesApiKey: () => string;
  /** 自定义 Header 快照（来自 SecretStorage 缓存）。 */
  getCustomHeaders: () => Record<string, string>;
  log: (message: string) => void;
}

/**
 * 读取扩展的 workspace 设置，组装成校验后的 `FimConfig`。
 *
 * `apiKey` / `nesApiKey` / `customHeaders` 来自内存 secret 缓存（由 secrets
 * manager 填充），不在 settings.json 里。直到 secrets 加载完成，缓存都为空——
 * 此时早期请求只是未鉴权，不会崩溃。
 */
export class ConfigService {
  constructor(private readonly deps: ConfigServiceDeps) {}

  public load(): FimConfig {
    const cfg = vscode.workspace.getConfiguration('fim');
    const raw: RawFimSettings = {
      enabled: cfg.get<boolean>('enabled', true),
      providerId: cfg.get<string>('provider', 'deepseek'),
      baseUrl: cfg.get<string>('baseUrl', ''),
      model: cfg.get<string>('model', ''),
      maxTokens: cfg.get<number>('maxTokens', 256),
      temperature: cfg.get<number>('temperature', 0.2),
      debounceMs: cfg.get<number>('debounceMs', 300),
      timeoutMs: cfg.get<number>('timeoutMs', 5000),
      maxPrefixChars: cfg.get<number>('maxPrefixChars', 4000),
      maxSuffixChars: cfg.get<number>('maxSuffixChars', 1000),
      nes: this.loadNesRaw(cfg),
    };
    const preset = getPresetById(raw.providerId);
    const config = resolveFimConfig(
      raw,
      preset,
      this.deps.getApiKey(),
      this.deps.getCustomHeaders(),
      this.deps.getNesApiKey()
    );

    if (!config.baseUrl) {
      this.deps.log(
        `WARNING: no base URL for provider '${raw.providerId}'. ` +
          'Set fim.baseUrl or pick a preset provider.'
      );
    }
    if (!config.model) {
      this.deps.log(
        'WARNING: no model configured. Set fim.model or pick a preset provider.'
      );
    }
    if (config.nes.enabled && (!config.nes.baseUrl || !config.nes.model)) {
      this.deps.log(
        "WARNING: NES is enabled but its provider isn't fully configured. " +
          'Set fim.nes.baseUrl / fim.nes.model or pick a preset provider.'
      );
    }
    return config;
  }

  private loadNesRaw(cfg: vscode.WorkspaceConfiguration): RawNesSettings {
    const rawEagerness = cfg.get<string>('nes.eagerness', 'normal');
    const eagerness: NesEagerness = isNesEagerness(rawEagerness)
      ? rawEagerness
      : 'normal';
    return {
      enabled: cfg.get<boolean>('nes.enabled', false),
      providerId: cfg.get<string>('nes.provider', 'deepseek'),
      baseUrl: cfg.get<string>('nes.baseUrl', ''),
      model: cfg.get<string>('nes.model', ''),
      maxTokens: cfg.get<number>('nes.maxTokens', 512),
      temperature: cfg.get<number>('nes.temperature', 0.2),
      contextLines: cfg.get<number>('nes.contextLines', 60),
      eagerness,
    };
  }
}
