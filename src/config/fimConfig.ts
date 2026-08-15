import { getPresetById, ProviderPreset } from './providerPresets';

/**
 * NES 触发激进程度（对齐官方 Eagerness 语义的精简版）：
 * - eager：每次触发后立即发起 NES（延迟 0）；
 * - normal：触发后稍作等待（默认，省去打字中的无效 NES 调用）；
 * - conservative：等待更久（仅在编辑器空闲时发起，配合 onDidChange 接管）。
 */
export type NesEagerness = 'eager' | 'normal' | 'conservative';

/** Eagerness → NES 额外触发延迟（ms）。 */
export const NES_EAGERNESS_DELAY_MS: Record<NesEagerness, number> = {
  eager: 0,
  normal: 250,
  conservative: 800,
};

export function isNesEagerness(value: unknown): value is NesEagerness {
  return value === 'eager' || value === 'normal' || value === 'conservative';
}

/** NES（chat）路由的解析后配置。与 FIM 路由完全独立，可选用不同端点/模型/密钥。 */
export interface NesConfig {
  enabled: boolean;
  providerId: string;
  /** 最终生效的 Base URL（含预设回退）。 */
  baseUrl: string;
  /** 最终生效的模型 ID（含预设回退）。 */
  model: string;
  /** NES 专用密钥；未设置时回退到共享 apiKey。 */
  apiKey: string;
  maxTokens: number;
  temperature: number;
  /** 进 prompt 的编辑窗口行数（光标上下各多少行）。 */
  contextLines: number;
  /** NES 触发激进程度。 */
  eagerness: NesEagerness;
}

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
  /** NES（chat）路由配置。 */
  nes: NesConfig;
}

/** NES 路由在设置文件中的原始值（未经预设回退）。 */
export interface RawNesSettings {
  enabled: boolean;
  providerId: string;
  baseUrl: string;
  model: string;
  maxTokens: number;
  temperature: number;
  contextLines: number;
  eagerness: NesEagerness;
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
  nes: RawNesSettings;
}

/**
 * 从设置原始值 + 厂商预设解析出运行时配置（纯逻辑，可单测）。
 * baseUrl 留空时回退到预设；model 留空时回退到预设默认模型。
 *
 * FIM 与 NES 两条路由分别用各自的 provider 预设解析，支持选择不同端点/模型。
 */
export function resolveFimConfig(
  raw: RawFimSettings,
  preset: ProviderPreset,
  apiKey: string,
  customHeaders: Record<string, string>,
  nesApiKey: string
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
    nes: resolveNesConfig(raw.nes, nesApiKey, apiKey),
  };
}

/** 解析 NES 路由（纯逻辑，可单测）。 */
export function resolveNesConfig(
  raw: RawNesSettings,
  nesApiKey: string,
  sharedApiKey: string
): NesConfig {
  const preset = getPresetById(raw.providerId);
  return {
    enabled: raw.enabled,
    providerId: raw.providerId,
    baseUrl: raw.baseUrl.trim() || preset.baseUrl,
    model: raw.model.trim() || preset.nesModel,
    apiKey: nesApiKey.trim() || sharedApiKey,
    maxTokens: raw.maxTokens,
    temperature: raw.temperature,
    contextLines: raw.contextLines,
    eagerness: isNesEagerness(raw.eagerness) ? raw.eagerness : 'normal',
  };
}

