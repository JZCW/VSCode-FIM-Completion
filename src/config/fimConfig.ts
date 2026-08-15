import { PROVIDER_PRESETS } from './providerPresets';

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

/**
 * 模型注册表中的一条模型配置。FIM 与 NES 两条路由各自引用一个模型 id。
 * 密钥不在此结构中——按模型 id 存于 VS Code 安全存储。
 */
export interface ModelConfig {
  /** 稳定 id，被 activeModel / activeNesModel 引用。 */
  id: string;
  /** 展示名。 */
  label: string;
  /** OpenAI 兼容端点 Base URL。 */
  baseUrl: string;
  /** 模型 id。 */
  model: string;
}

/** 判断任意值是否为合法的 ModelConfig 形状。 */
export function isModelConfig(value: unknown): value is ModelConfig {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const m = value as Record<string, unknown>;
  return (
    typeof m.id === 'string' &&
    m.id.length > 0 &&
    typeof m.model === 'string' &&
    m.model.length > 0 &&
    typeof m.baseUrl === 'string'
  );
}

/** NES 路由在设置文件中的原始值（仅行为项；端点/模型来自注册表）。 */
export interface RawNesSettings {
  enabled: boolean;
  maxTokens: number;
  temperature: number;
  contextLines: number;
  eagerness: NesEagerness;
  streaming: boolean;
}

/** 设置文件中的原始值（未经解析）。 */
export interface RawFimSettings {
  enabled: boolean;
  maxTokens: number;
  temperature: number;
  debounceMs: number;
  timeoutMs: number;
  maxPrefixChars: number;
  maxSuffixChars: number;
  /** Copilot 内联补全开启时是否暂停 FIM（默认 true）。 */
  pauseWhenCopilotEnabled: boolean;
  /** 模型注册表。 */
  models: ModelConfig[];
  /** FIM 路由激活的模型 id。 */
  activeModel: string;
  /** NES 路由激活的模型 id。 */
  activeNesModel: string;
  nes: RawNesSettings;
}

/** NES（chat）路由的解析后配置（端点/模型/密钥由激活模型解析）。 */
export interface NesConfig {
  enabled: boolean;
  /** 最终生效的 Base URL（来自激活的 NES 模型）。 */
  baseUrl: string;
  /** 最终生效的模型 ID（来自激活的 NES 模型）。 */
  model: string;
  /** 该模型的密钥（按模型 id 查 SecretStorage）。 */
  apiKey: string;
  maxTokens: number;
  temperature: number;
  /** 进 prompt 的编辑窗口行数（光标上下各多少行）。 */
  contextLines: number;
  /** NES 触发激进程度。 */
  eagerness: NesEagerness;
  /** 是否使用流式（SSE）响应；关闭则非流式一次返回。 */
  streaming: boolean;
}

/**
 * 解析后的运行时配置。`baseUrl`/`model`/`apiKey` 与 `nes.baseUrl`/`nes.model`/
 * `nes.apiKey` 是**已解析的活动路由**（来自模型注册表 + 密钥），下游服务
 * （FIM 服务、NES 编排、测试连接）只读这些字段，无需感知注册表。
 */
export interface FimConfig {
  enabled: boolean;
  /** 已解析的 FIM 路由端点（来自 activeModel）。 */
  baseUrl: string;
  /** 已解析的 FIM 路由模型（来自 activeModel）。 */
  model: string;
  /** 已解析的 FIM 路由密钥（按模型 id）。 */
  apiKey: string;
  maxTokens: number;
  temperature: number;
  debounceMs: number;
  timeoutMs: number;
  maxPrefixChars: number;
  maxSuffixChars: number;
  /** Copilot 内联补全开启时是否暂停 FIM（默认 true）。 */
  pauseWhenCopilotEnabled: boolean;
  customHeaders: Record<string, string>;
  /** 模型注册表。 */
  models: ModelConfig[];
  /** FIM 路由激活的模型 id。 */
  activeModel: string;
  /** NES 路由激活的模型 id。 */
  activeNesModel: string;
  /** NES（chat）路由配置。 */
  nes: NesConfig;
}

/** 注册表为空时种下的默认模型（来自首个厂商预设）。 */
export function buildDefaultModels(): ModelConfig[] {
  const preset = PROVIDER_PRESETS[0];
  return [
    {
      id: 'default-fim',
      label: `${preset.label} (FIM)`,
      baseUrl: preset.baseUrl,
      model: preset.defaultModel,
    },
    {
      id: 'default-nes',
      label: `${preset.label} (NES)`,
      baseUrl: preset.baseUrl,
      model: preset.nesModel,
    },
  ];
}

/** 从原始值规范化模型注册表：去非法项、去重（保序）、补 label。 */
export function normalizeModels(raw: unknown): ModelConfig[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const seen = new Set<string>();
  const out: ModelConfig[] = [];
  for (const entry of raw) {
    if (!isModelConfig(entry)) {
      continue;
    }
    if (seen.has(entry.id)) {
      continue;
    }
    seen.add(entry.id);
    out.push({
      id: entry.id,
      label: entry.label?.trim() || entry.model,
      baseUrl: entry.baseUrl.trim(),
      model: entry.model,
    });
  }
  return out;
}

/** 在注册表中按 id 查找模型。 */
export function findModel(
  models: readonly ModelConfig[],
  id: string
): ModelConfig | undefined {
  return models.find((m) => m.id === id);
}

/** 当前激活的 FIM 模型。 */
export function getFimModel(config: FimConfig): ModelConfig | undefined {
  return findModel(config.models, config.activeModel);
}

/** 当前激活的 NES 模型。 */
export function getNesModel(config: FimConfig): ModelConfig | undefined {
  return findModel(config.models, config.activeNesModel);
}

/** 解析 NES 路由（纯逻辑，可单测）。 */
export function resolveNesRoute(
  raw: RawNesSettings,
  nesModel: ModelConfig | undefined,
  getModelKey: (id: string) => string
): NesConfig {
  return {
    enabled: raw.enabled,
    baseUrl: nesModel?.baseUrl ?? '',
    model: nesModel?.model ?? '',
    apiKey: nesModel ? getModelKey(nesModel.id) : '',
    maxTokens: raw.maxTokens,
    temperature: raw.temperature,
    contextLines: raw.contextLines,
    eagerness: isNesEagerness(raw.eagerness) ? raw.eagerness : 'normal',
    streaming: raw.streaming,
  };
}

/**
 * 从设置原始值 + 模型注册表解析出运行时配置（纯逻辑，可单测）。
 * `getModelKey` 按模型 id 返回密钥（来自 SecretStorage，缺省回退共享旧密钥）。
 *
 * 注册表为空时种下默认模型；active id 为空时默认取第一个模型。
 */
export function resolveFimConfig(
  raw: RawFimSettings,
  getModelKey: (id: string) => string,
  customHeaders: Record<string, string>
): FimConfig {
  let models = normalizeModels(raw.models);
  if (models.length === 0) {
    models = buildDefaultModels();
  }
  const activeModel = raw.activeModel || models[0].id;
  const activeNesModel = raw.activeNesModel || models[0].id;
  const fimModel = findModel(models, activeModel);
  const nesModel = findModel(models, activeNesModel);

  return {
    enabled: raw.enabled,
    baseUrl: fimModel?.baseUrl ?? '',
    model: fimModel?.model ?? '',
    apiKey: fimModel ? getModelKey(fimModel.id) : '',
    maxTokens: raw.maxTokens,
    temperature: raw.temperature,
    debounceMs: raw.debounceMs,
    timeoutMs: raw.timeoutMs,
    maxPrefixChars: raw.maxPrefixChars,
    maxSuffixChars: raw.maxSuffixChars,
    pauseWhenCopilotEnabled: raw.pauseWhenCopilotEnabled,
    customHeaders,
    models,
    activeModel,
    activeNesModel,
    nes: resolveNesRoute(raw.nes, nesModel, getModelKey),
  };
}
