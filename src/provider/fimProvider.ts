import * as vscode from 'vscode';
import { ChatClient } from '../api/chatClient';
import { FimClient } from '../api/client';
import {
  FimConfig,
  getFimModel,
  getNesModel,
  ModelConfig,
  NES_EAGERNESS_DELAY_MS,
  NesConfig,
} from '../config/fimConfig';
import { ConfigService } from '../config/configService';
import { InlineCompletionService } from '../completions/inlineCompletionService';
import {
  GhostTextBackend,
  JointCompletionsProvider,
} from '../inlineEdits/jointInlineCompletionProvider';
import {
  DocumentId,
  NextEditRequestContext,
  StreamedEdit,
} from '../inlineEdits/dataTypes';
import { EditHistory } from '../inlineEdits/editHistory';
import { NextEditProvider } from '../inlineEdits/nextEditProvider';
import { NextEditCache } from '../inlineEdits/nextEditCache';
import { RejectionCollector } from '../inlineEdits/rejectionCollector';
import { SecretsManager } from './secretsManager';

/** 请求生命周期事件，供状态栏等监听。 */
export type RequestStateEvent =
  | { kind: 'start' }
  | { kind: 'complete'; durationMs: number }
  | { kind: 'error'; message: string }
  /** 仅触发状态栏重绘（配置/Copilot 开关变化）。 */
  | { kind: 'refresh' };

/**
 * 外观门面：组合 ConfigService（设置+校验+模型注册表+双路由）、
 * SecretsManager（按模型密钥）、FimClient（FIM HTTP）、ChatClient（NES HTTP）、
 * InlineCompletionService（FIM 编排）、NextEditProvider（NES 编排）。
 *
 * 内联补全统一入口为 {@link JointCompletionsProvider}（官方风格：FIM 幽灵文本
 * 与 NES 竞速），经 createInlineCompletionProvider() 创建并以 proposed API
 * （metadata 重载）注册。
 *
 * 模型管理：{@link getModels} / saveModels / setActiveModel / setActiveNesModel /
 * setModelKey 供 Webview 面板调用；providerOptions / modelInfo 供内联补全
 * 小组件运行时切换。
 */
export class FimProvider implements GhostTextBackend {
  private config: FimConfig;
  private readonly client: FimClient;
  private readonly chatClient: ChatClient;
  private readonly configService: ConfigService;
  private readonly secrets: SecretsManager;
  private readonly inlineCompletions: InlineCompletionService;
  private readonly nextEditProvider: NextEditProvider;
  private readonly nextEditCache: NextEditCache;
  private readonly editHistory: EditHistory;
  private readonly rejections: RejectionCollector;
  private readonly outputChannel: vscode.OutputChannel;
  private inlineProvider?: JointCompletionsProvider;

  private readonly _onDidChangeRequestState =
    new vscode.EventEmitter<RequestStateEvent>();
  readonly onDidChangeRequestState = this._onDidChangeRequestState.event;

  constructor(context: vscode.ExtensionContext) {
    this.outputChannel = vscode.window.createOutputChannel('FIM Completion');
    this.secrets = new SecretsManager(context);
    this.client = new FimClient((message) => this.log(message));
    this.chatClient = new ChatClient((message) => this.log(message));
    this.configService = new ConfigService({
      getModelKey: (id) => this.secrets.getModelKey(id),
      getCustomHeaders: () => this.secrets.getCustomHeaders(),
      log: (message) => this.log(message),
    });
    this.config = this.configService.load();
    this.inlineCompletions = new InlineCompletionService({
      client: this.client,
      getConfig: () => this.config,
      log: (message) => this.log(message),
    });
    this.nextEditCache = new NextEditCache();
    this.editHistory = new EditHistory();
    this.rejections = new RejectionCollector();
    this.nextEditProvider = new NextEditProvider({
      chat: this.chatClient,
      cache: this.nextEditCache,
      editHistory: this.editHistory,
      rejections: this.rejections,
      getConfig: () => this.config.nes,
      getCustomHeaders: () => this.secrets.getCustomHeaders(),
      timeoutMs: this.config.timeoutMs,
      log: (message) => this.log(message),
    });

    context.subscriptions.push(
      this.outputChannel,
      this._onDidChangeRequestState,
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration('fim')) {
          this.reloadConfig();
        } else if (event.affectsConfiguration('github.copilot.enable')) {
          // Copilot 内联补全开关变化：刷新模型小组件并重绘状态栏。
          this.inlineProvider?.refreshProviderOptions();
          this._onDidChangeRequestState.fire({ kind: 'refresh' });
        }
      }),
      // 单文件编辑历史：记录行内容（供 NES prompt 的 edit_diff_history），
      // 并让该文档的 NES 缓存失效（避免过期建议复活）。
      vscode.workspace.onDidChangeTextDocument((event) => {
        const docKey = DocumentId.fromUri(event.document.uri).toString();
        for (const change of event.contentChanges) {
          const line = event.document.lineAt(change.range.start.line);
          this.editHistory.record(docKey, line.lineNumber + 1, line.text);
        }
        this.nextEditCache.clear(docKey);
      })
    );
  }

  /** 先加载 SecretStorage 缓存（含各模型密钥）再组装配置，避免未鉴权竞态。 */
  public async loadSecrets(): Promise<void> {
    await this.secrets.load();
    // SecretStorage 无法枚举 → 按注册表中的模型 id 逐个加载密钥。
    await this.secrets.loadModelKeys(ConfigService.readModelIds());
    this.reloadConfig();
  }

  public reloadConfig(): void {
    this.config = this.configService.load();
    this.inlineCompletions.resetSuffixProbe();
    this.nextEditCache.clear();
    // 通知模型切换小组件：配置/模型已变。
    this.inlineProvider?.refreshProviderOptions();
    // 让状态栏立即反映最新状态（模型/暂停等）。
    this._onDidChangeRequestState.fire({ kind: 'refresh' });
  }

  public getConfig(): FimConfig {
    return this.config;
  }

  public getNesConfig(): NesConfig {
    return this.config.nes;
  }

  // ---- 模型注册表（供 Webview 模型管理面板） ----

  public getModels(): ModelConfig[] {
    return this.config.models.map((m) => ({ ...m }));
  }

  public getActiveModelId(): string {
    return this.config.activeModel;
  }

  public getActiveNesModelId(): string {
    return this.config.activeNesModel;
  }

  public getModelKey(modelId: string): string {
    return this.secrets.getModelKey(modelId);
  }

  /** 保存整个注册表（面板"添加/编辑/删除"后调用）。 */
  public async saveModels(models: ModelConfig[]): Promise<void> {
    const cfg = vscode.workspace.getConfiguration('fim');
    await cfg.update('models', models, vscode.ConfigurationTarget.Global);
    // 模型可能新增/删除 → 重新加载其密钥。
    await this.secrets.loadModelKeys(models.map((m) => m.id));
    this.reloadConfig();
  }

  public async setActiveModel(modelId: string): Promise<void> {
    const cfg = vscode.workspace.getConfiguration('fim');
    await cfg.update('activeModel', modelId, vscode.ConfigurationTarget.Global);
    this.reloadConfig();
  }

  public async setActiveNesModel(modelId: string): Promise<void> {
    const cfg = vscode.workspace.getConfiguration('fim');
    await cfg.update(
      'activeNesModel',
      modelId,
      vscode.ConfigurationTarget.Global
    );
    this.reloadConfig();
  }

  public async setModelKey(modelId: string, key: string): Promise<void> {
    await this.secrets.setModelKey(modelId, key);
    this.reloadConfig();
  }

  /** 便捷：设置 FIM 活动模型的密钥（命令/旧入口用）。 */
  public async setApiKey(key: string): Promise<void> {
    await this.setModelKey(this.config.activeModel, key);
  }

  /** 便捷：设置 NES 活动模型的密钥（命令/旧入口用）。 */
  public async setNesApiKey(key: string): Promise<void> {
    await this.setModelKey(this.config.activeNesModel, key);
  }

  /** 测试注册表中任一模型的连接。 */
  public async testModelConnection(
    modelId: string
  ): Promise<{ ok: boolean; message: string }> {
    const model = this.config.models.find((m) => m.id === modelId);
    if (!model) {
      return { ok: false, message: `模型不存在：${modelId}` };
    }
    const cts = new vscode.CancellationTokenSource();
    try {
      const models = await this.client.testConnection(
        {
          baseUrl: model.baseUrl,
          apiKey: this.secrets.getModelKey(model.id),
          customHeaders: this.config.customHeaders,
          timeoutMs: this.config.timeoutMs,
        },
        cts.token
      );
      const count = models?.data?.length ?? 0;
      return {
        ok: true,
        message:
          `Connected to ${model.baseUrl} (${count} model(s) advertised). ` +
          `Model: ${model.model}`,
      };
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : String(error),
      };
    } finally {
      cts.dispose();
    }
  }

  // ---- 模型切换 UI（proposed providerOptions / modelInfo） ----

  /** NES 模型选项（注册表），供编辑器小组件切换。 */
  public getNesModelOptions(): { current: string; values: string[] } {
    const values = this.config.models.map((m) => m.id);
    return { current: this.config.activeNesModel, values };
  }

  /** 通过小组件切换 NES 活动模型。 */
  public async setNesModel(modelId: string): Promise<void> {
    await this.setActiveNesModel(modelId);
  }

  /** 当前模型信息（FIM + NES），供编辑器小组件显示。 */
  public getModelInfo(): vscode.InlineCompletionModelInfo | undefined {
    const fim = getFimModel(this.config);
    const nes = getNesModel(this.config);
    return {
      models: [
        { id: 'fim', name: fim?.label ?? '(未配置)' },
        { id: 'nes', name: nes?.label ?? '(未配置)' },
      ],
      currentModelId: this.config.nes.enabled ? 'nes' : 'fim',
    };
  }

  /** 创建统一内联补全 provider（官方风格：FIM 幽灵文本 + NES）。 */
  public createInlineCompletionProvider(): vscode.InlineCompletionItemProvider {
    this.inlineProvider = new JointCompletionsProvider({
      ghostText: this,
      nextEdit: {
        isEnabled: () => this.isNesEnabled(),
        provideNextEdit: (document, position, context, token) =>
          this.provideNextEdit(document, position, context, token),
        rejectBySignature: (signature) =>
          this.nextEditProvider.rejectBySignature(signature),
      },
      getNesEagernessDelayMs: () =>
        NES_EAGERNESS_DELAY_MS[this.config.nes.eagerness] ?? 0,
      getNesModelOptions: () => this.getNesModelOptions(),
      setNesModel: (model) => this.setNesModel(model),
      getModelInfo: () => this.getModelInfo(),
      log: (message) => this.log(message),
    });
    return this.inlineProvider;
  }

  public getStatusSummary(): {
    enabled: boolean;
    model: string;
    baseUrl: string;
    nes: { enabled: boolean; model: string; baseUrl: string };
  } {
    const fim = getFimModel(this.config);
    const nes = getNesModel(this.config);
    return {
      enabled: this.config.enabled,
      model: fim?.model ?? '',
      baseUrl: fim?.baseUrl ?? '',
      nes: {
        enabled: this.config.nes.enabled,
        model: nes?.model ?? '',
        baseUrl: nes?.baseUrl ?? '',
      },
    };
  }

  // ---- Copilot 共存 ----

  /** Copilot 内联补全是否开启（github.copilot.enable 未将 "*" 设为 false）。 */
  public isCopilotCompletionsEnabled(): boolean {
    const github = vscode.workspace.getConfiguration('github');
    const enable = github.get<Record<string, boolean>>('copilot.enable', {});
    return enable['*'] !== false;
  }

  /** 因 Copilot 内联补全开启而暂停 FIM（fim.pauseWhenCopilotEnabled 时）。 */
  public isPausedByCopilot(): boolean {
    return (
      this.config.pauseWhenCopilotEnabled && this.isCopilotCompletionsEnabled()
    );
  }

  // ---- GhostTextBackend（FIM 幽灵文本） ----

  public isEnabled(): boolean {
    return (
      !this.isPausedByCopilot() &&
      this.config.enabled &&
      this.config.baseUrl.length > 0 &&
      this.config.model.length > 0
    );
  }

  public getDebounceMs(): number {
    return this.config.debounceMs;
  }

  public async provideCompletion(
    textBefore: string,
    textAfter: string,
    token: vscode.CancellationToken
  ): Promise<string | undefined> {
    if (!this.isEnabled()) {
      return undefined;
    }
    this._onDidChangeRequestState.fire({ kind: 'start' });
    const startedAt = Date.now();
    try {
      const completion = await this.inlineCompletions.provideCompletion(
        textBefore,
        textAfter,
        token
      );
      this._onDidChangeRequestState.fire({
        kind: 'complete',
        durationMs: Date.now() - startedAt,
      });
      return completion;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.log(`Unexpected inline completion error: ${message}`);
      this._onDidChangeRequestState.fire({ kind: 'error', message });
      return undefined;
    }
  }

  // ---- NextEditBackend（NES） ----

  public isNesEnabled(): boolean {
    return (
      !this.isPausedByCopilot() &&
      this.config.nes.enabled &&
      this.config.nes.baseUrl.length > 0 &&
      this.config.nes.model.length > 0
    );
  }

  /**
   * NES 编排入口（P2：完整链路 历史→prompt→chat→patch→filter→StreamedEdit）。
   * 把 VS Code 文档/位置/上下文组装为 {@link NextEditRequestContext} 并透传取消。
   */
  public async *provideNextEdit(
    document: vscode.TextDocument,
    position: vscode.Position,
    context: vscode.InlineCompletionContext,
    token: vscode.CancellationToken
  ): AsyncGenerator<StreamedEdit> {
    if (!this.isNesEnabled()) {
      return;
    }
    const nesContext: NextEditRequestContext = {
      ...FimProvider.createNextEditContext(document, position, context),
      cancellationToken: token,
    };
    yield* this.nextEditProvider.provideNextEdit(nesContext);
  }

  /** 从 vscode 文档/位置构造 NES 请求上下文（P2 使用）。 */
  public static createNextEditContext(
    document: vscode.TextDocument,
    position: vscode.Position,
    context: vscode.InlineCompletionContext
  ): NextEditRequestContext {
    return {
      documentId: DocumentId.fromUri(document.uri),
      documentText: document.getText(),
      position: {
        lineNumber: position.line + 1,
        column: position.character + 1,
      },
      userPrompt: context.userPrompt,
      requestUuid: context.requestUuid,
    };
  }

  // ---- 对外命令支持 ----

  public async testConnection(): Promise<{ ok: boolean; message: string }> {
    return this.testModelConnection(this.config.activeModel);
  }

  public async testNesConnection(): Promise<{ ok: boolean; message: string }> {
    return this.testModelConnection(this.config.activeNesModel);
  }

  public setCustomHeaders(headers: Record<string, string>): void {
    void this.secrets.setCustomHeaders(headers);
  }

  public getOutputChannel(): vscode.OutputChannel {
    return this.outputChannel;
  }

  private log(message: string): void {
    this.outputChannel.appendLine(`[${new Date().toISOString()}] ${message}`);
  }
}
