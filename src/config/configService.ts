import * as vscode from 'vscode';
import {
  FimConfig,
  isModelConfig,
  isNesEagerness,
  ModelConfig,
  NesEagerness,
  RawFimSettings,
  RawNesSettings,
  resolveFimConfig,
} from './fimConfig';

interface ConfigServiceDeps {
  /** 按模型 id 返回密钥（SecretStorage 缓存；缺省回退共享旧密钥）。 */
  getModelKey: (modelId: string) => string;
  /** 自定义 Header 快照（来自 SecretStorage 缓存）。 */
  getCustomHeaders: () => Record<string, string>;
  log: (message: string) => void;
}

/**
 * 读取扩展的 workspace 设置，组装成校验后的 `FimConfig`（含模型注册表与
 * 已解析的活动路由）。密钥按模型来自 SecretStorage 缓存，不落盘明文。
 */
export class ConfigService {
  constructor(private readonly deps: ConfigServiceDeps) {}

  /** 读取注册表中的模型 id（供加载模型密钥，SecretStorage 无法枚举）。 */
  public static readModelIds(): string[] {
    const cfg = vscode.workspace.getConfiguration('fim');
    const models = cfg.get<unknown>('models', []);
    if (!Array.isArray(models)) {
      return [];
    }
    return models
      .filter(isModelConfig)
      .map((m) => m.id);
  }

  public load(): FimConfig {
    const cfg = vscode.workspace.getConfiguration('fim');
    const raw: RawFimSettings = {
      enabled: cfg.get<boolean>('enabled', true),
      maxTokens: cfg.get<number>('maxTokens', 256),
      temperature: cfg.get<number>('temperature', 0.2),
      debounceMs: cfg.get<number>('debounceMs', 300),
      timeoutMs: cfg.get<number>('timeoutMs', 5000),
      maxPrefixChars: cfg.get<number>('maxPrefixChars', 4000),
      maxSuffixChars: cfg.get<number>('maxSuffixChars', 1000),
      pauseWhenCopilotEnabled: cfg.get<boolean>(
        'pauseWhenCopilotEnabled',
        true
      ),
      models: this.readModels(cfg),
      activeModel: cfg.get<string>('activeModel', ''),
      activeNesModel: cfg.get<string>('activeNesModel', ''),
      nes: this.loadNesRaw(cfg),
    };
    const config = resolveFimConfig(
      raw,
      (id) => this.deps.getModelKey(id),
      this.deps.getCustomHeaders()
    );

    if (!config.baseUrl || !config.model) {
      this.deps.log(
        'WARNING: no FIM model configured. Open "FIM Completion: 模型管理" ' +
          'to add a model and set fim.activeModel.'
      );
    }
    if (config.nes.enabled && (!config.nes.baseUrl || !config.nes.model)) {
      this.deps.log(
        "WARNING: NES is enabled but no NES model is configured. " +
          'Open "FIM Completion: 模型管理" and set fim.activeNesModel.'
      );
    }
    return config;
  }

  private readModels(cfg: vscode.WorkspaceConfiguration): ModelConfig[] {
    const models = cfg.get<unknown>('models', []);
    if (!Array.isArray(models)) {
      return [];
    }
    return models.filter(isModelConfig);
  }

  private loadNesRaw(cfg: vscode.WorkspaceConfiguration): RawNesSettings {
    const rawEagerness = cfg.get<string>('nes.eagerness', 'normal');
    const eagerness: NesEagerness = isNesEagerness(rawEagerness)
      ? rawEagerness
      : 'normal';
    return {
      enabled: cfg.get<boolean>('nes.enabled', false),
      maxTokens: cfg.get<number>('nes.maxTokens', 512),
      temperature: cfg.get<number>('nes.temperature', 0.2),
      contextLines: cfg.get<number>('nes.contextLines', 60),
      eagerness,
      streaming: cfg.get<boolean>('nes.streaming', true),
    };
  }
}
