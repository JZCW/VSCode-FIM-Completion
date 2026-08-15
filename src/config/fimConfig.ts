import { ProviderPreset } from './providerPresets';

/**
 * 解析后的运行时配置。一切下游（provider、service、client）只读这个形状，
 * 不直接碰 `vscode.workspace.getConfiguration`。
 */
export interface FimConfig {
  enabled: boolean;
  providerId: string;
  /** 最终生效的 Base URL（含预设回退）。 */
  baseUrl: string;
  /** 最终生效的模型 ID（含预设回退）。 */
  model: string;
  apiKey: string;
  maxTokens: number;
  temperature: number;
  debounceMs: number;
  timeoutMs: number;
  maxPrefixChars: number;
  maxSuffixChars: number;
  customHeaders: Record<string, string>;
}

/** 设置文件中的原始值（未经预设回退）。 */
export interface RawFimSettings {
  enabled: boolean;
  providerId: string;
  baseUrl: string;
  model: string;
  maxTokens: number;
  temperature: number;
  debounceMs: number;
  timeoutMs: number;
  maxPrefixChars: number;
  maxSuffixChars: number;
}

/**
 * 从设置原始值 + 厂商预设解析出运行时配置（纯逻辑，可单测）。
 * baseUrl 留空时回退到预设；model 留空时回退到预设默认模型。
 */
export function resolveFimConfig(
  raw: RawFimSettings,
  preset: ProviderPreset,
  apiKey: string,
  customHeaders: Record<string, string>
): FimConfig {
  return {
    enabled: raw.enabled,
    providerId: raw.providerId,
    baseUrl: raw.baseUrl.trim() || preset.baseUrl,
    model: raw.model.trim() || preset.defaultModel,
    apiKey,
    maxTokens: raw.maxTokens,
    temperature: raw.temperature,
    debounceMs: raw.debounceMs,
    timeoutMs: raw.timeoutMs,
    maxPrefixChars: raw.maxPrefixChars,
    maxSuffixChars: raw.maxSuffixChars,
    customHeaders,
  };
}
