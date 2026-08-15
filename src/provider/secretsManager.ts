import * as vscode from 'vscode';

const API_KEY_SECRET = 'fim.apiKey';
const NES_API_KEY_SECRET = 'fim.nesApiKey';
const CUSTOM_HEADERS_SECRET = 'fim.customHeaders';
/** 历史遗留的明文设置（issue 参考：gateway 的 apiKey 迁移）。 */
const LEGACY_API_KEY_SETTING = 'apiKey';
/** NES 路由的历史遗留明文设置。 */
const LEGACY_NES_API_KEY_SETTING = 'nes.apiKey';

/**
 * 管理 SecretStorage 中的敏感数据（API Key、NES 路由 Key、自定义 Header）
 * 缓存，并负责把历史明文设置迁移进 SecretStorage 后清空。
 *
 * 在 `load()` 完成前，缓存为空——早期请求只会未鉴权，不会崩溃。API Key 和
 * 自定义 Header 永远不落盘明文。
 */
export class SecretsManager {
  private apiKey = '';
  private nesApiKey = '';
  private customHeaders: Record<string, string> = {};

  constructor(private readonly context: vscode.ExtensionContext) {}

  public async load(): Promise<void> {
    try {
      const key = await this.context.secrets.get(API_KEY_SECRET);
      if (key) {
        this.apiKey = key;
      }
      const nesKey = await this.context.secrets.get(NES_API_KEY_SECRET);
      if (nesKey) {
        this.nesApiKey = nesKey;
      }
      const raw = await this.context.secrets.get(CUSTOM_HEADERS_SECRET);
      if (raw) {
        this.customHeaders = JSON.parse(raw) as Record<string, string>;
      }
    } catch (error) {
      // SecretStorage 读取失败不致命——降级为空值。
      console.warn('FIM: failed to load secrets', error);
    }
    await this.migrateLegacyApiKey();
    await this.migrateLegacyNesApiKey();
  }

  public getApiKey(): string {
    return this.apiKey;
  }

  public getNesApiKey(): string {
    return this.nesApiKey;
  }

  public getCustomHeaders(): Record<string, string> {
    return { ...this.customHeaders };
  }

  public async setApiKey(key: string): Promise<void> {
    this.apiKey = key.trim();
    if (this.apiKey) {
      await this.context.secrets.store(API_KEY_SECRET, this.apiKey);
    } else {
      await this.context.secrets.delete(API_KEY_SECRET);
    }
  }

  public async setNesApiKey(key: string): Promise<void> {
    this.nesApiKey = key.trim();
    if (this.nesApiKey) {
      await this.context.secrets.store(NES_API_KEY_SECRET, this.nesApiKey);
    } else {
      await this.context.secrets.delete(NES_API_KEY_SECRET);
    }
  }

  public async setCustomHeaders(headers: Record<string, string>): Promise<void> {
    this.customHeaders = { ...headers };
    await this.context.secrets.store(CUSTOM_HEADERS_SECRET, JSON.stringify(this.customHeaders));
  }

  /** 迁移历史明文 `fim.apiKey` 设置到 SecretStorage 并清空。 */
  private async migrateLegacyApiKey(): Promise<void> {
    await this.migrateLegacySetting(LEGACY_API_KEY_SETTING, (value) => {
      if (!this.apiKey) {
        this.apiKey = value;
      }
    }, API_KEY_SECRET);
  }

  /** 迁移历史明文 `fim.nes.apiKey` 设置到 SecretStorage 并清空。 */
  private async migrateLegacyNesApiKey(): Promise<void> {
    await this.migrateLegacySetting(LEGACY_NES_API_KEY_SETTING, (value) => {
      if (!this.nesApiKey) {
        this.nesApiKey = value;
      }
    }, NES_API_KEY_SECRET);
  }

  private async migrateLegacySetting(
    settingName: string,
    apply: (value: string) => void,
    secretKey: string
  ): Promise<void> {
    const cfg = vscode.workspace.getConfiguration('fim');
    const legacy = cfg.get<string>(settingName, '');
    if (!legacy) {
      return;
    }
    apply(legacy.trim());
    await this.context.secrets.store(secretKey, legacy.trim());
    try {
      await cfg.update(settingName, '', vscode.ConfigurationTarget.Global);
    } catch {
      // 清理失败不致命，下次激活会重试。
    }
  }
}
