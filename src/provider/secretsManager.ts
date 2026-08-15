import * as vscode from 'vscode';

const SHARED_API_KEY_SECRET = 'fim.apiKey';
const CUSTOM_HEADERS_SECRET = 'fim.customHeaders';

/** 按模型 id 派生 SecretStorage 键。 */
export function modelKeySecret(modelId: string): string {
  return `fim.modelKey.${modelId}`;
}

/**
 * 管理 SecretStorage 中的敏感数据：每个模型的 API Key（`fim.modelKey.<id>`）、
 * 自定义 Header，以及历史遗留的共享密钥（`fim.apiKey`，作为模型未设密钥时的
 * 回退）。密钥永远不落盘明文。
 *
 * 注意：SecretStorage 无法枚举，因此模型密钥需在知道模型 id 后显式加载
 * （{@link loadModelKeys}）。加载完成前对应模型密钥为空，只导致未鉴权。
 */
export class SecretsManager {
  private sharedApiKey = '';
  private readonly modelKeys = new Map<string, string>();
  private customHeaders: Record<string, string> = {};

  constructor(private readonly context: vscode.ExtensionContext) {}

  public async load(): Promise<void> {
    try {
      const key = await this.context.secrets.get(SHARED_API_KEY_SECRET);
      if (key) {
        this.sharedApiKey = key;
      }
      const raw = await this.context.secrets.get(CUSTOM_HEADERS_SECRET);
      if (raw) {
        this.customHeaders = JSON.parse(raw) as Record<string, string>;
      }
    } catch (error) {
      // SecretStorage 读取失败不致命——降级为空值。
      console.warn('FIM: failed to load secrets', error);
    }
  }

  /** 按模型 id 加载各模型的密钥（SecretStorage 无法枚举，需显式调用）。 */
  public async loadModelKeys(modelIds: string[]): Promise<void> {
    for (const id of modelIds) {
      try {
        const key = await this.context.secrets.get(modelKeySecret(id));
        if (key) {
          this.modelKeys.set(id, key);
        }
      } catch {
        // 单个模型密钥读取失败不致命。
      }
    }
  }

  /** 模型密钥；未设置时回退到共享旧密钥。 */
  public getModelKey(modelId: string): string {
    return this.modelKeys.get(modelId) ?? this.sharedApiKey;
  }

  public async setModelKey(modelId: string, key: string): Promise<void> {
    const trimmed = key.trim();
    if (trimmed) {
      this.modelKeys.set(modelId, trimmed);
      await this.context.secrets.store(modelKeySecret(modelId), trimmed);
    } else {
      this.modelKeys.delete(modelId);
      await this.context.secrets.delete(modelKeySecret(modelId));
    }
  }

  /** 旧版共享密钥（兼容历史配置；模型未设密钥时兜底）。 */
  public getSharedApiKey(): string {
    return this.sharedApiKey;
  }

  public getCustomHeaders(): Record<string, string> {
    return { ...this.customHeaders };
  }

  public async setCustomHeaders(headers: Record<string, string>): Promise<void> {
    this.customHeaders = { ...headers };
    await this.context.secrets.store(
      CUSTOM_HEADERS_SECRET,
      JSON.stringify(this.customHeaders)
    );
  }
}
