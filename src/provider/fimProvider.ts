import * as vscode from 'vscode';
import { ChatClient } from '../api/chatClient';
import { FimClient } from '../api/client';
import { FimConfig, NES_EAGERNESS_DELAY_MS, NesConfig } from '../config/fimConfig';
import { ConfigService } from '../config/configService';
import { getPresetById } from '../config/providerPresets';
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
  | { kind: 'error'; message: string };

/**
 * 外观门面：组合 ConfigService（设置+校验+双路由）、SecretsManager、
 * FimClient（FIM HTTP）、ChatClient（NES HTTP）、InlineCompletionService
 * （FIM 编排）、NextEditProvider（NES 编排骨架），对外暴露 VS Code 表面所需
 * 的最小接口，并持有事件与输出日志。
 *
 * 内联补全统一入口为 {@link JointCompletionsProvider}（官方风格：FIM 幽灵文本
 * 与 NES 竞速），经 createInlineCompletionProvider() 创建并以 proposed API
 * （metadata 重载）注册。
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
      getApiKey: () => this.secrets.getApiKey(),
      getNesApiKey: () => this.secrets.getNesApiKey(),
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

  /** 先加载 SecretStorage 缓存再组装配置，避免早期请求未鉴权（竞态）。 */
  public async loadSecrets(): Promise<void> {
    await this.secrets.load();
    this.reloadConfig();
  }

  public reloadConfig(): void {
    this.config = this.configService.load();
    this.inlineCompletions.resetSuffixProbe();
    this.nextEditCache.clear();
    // 通知模型切换小组件：配置/模型已变。
    this.inlineProvider?.refreshProviderOptions();
  }

  public getConfig(): FimConfig {
    return this.config;
  }

  public getNesConfig(): NesConfig {
    return this.config.nes;
  }

  /** NES 模型选项（当前 + 预设建议列表），供编辑器小组件切换。 */
  public getNesModelOptions(): { current: string; values: string[] } {
    const nes = this.config.nes;
    const preset = getPresetById(nes.providerId);
    const values = [...preset.suggestedNesModels];
    if (nes.model && !values.includes(nes.model)) {
      values.unshift(nes.model);
    }
    return { current: nes.model, values };
  }

  /** 通过小组件切换 NES 模型：写回设置并重载。 */
  public async setNesModel(model: string): Promise<void> {
    const cfg = vscode.workspace.getConfiguration('fim');
    await cfg.update('nes.model', model, vscode.ConfigurationTarget.Global);
    this.reloadConfig();
  }

  /** 当前模型信息（FIM + NES），供编辑器小组件显示。 */
  public getModelInfo(): vscode.InlineCompletionModelInfo | undefined {
    return {
      models: [
        { id: 'fim', name: this.config.model || '(未配置)' },
        { id: 'nes', name: this.config.nes.model || '(未配置)' },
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
    providerId: string;
    model: string;
    baseUrl: string;
    enabled: boolean;
    nes: {
      providerId: string;
      model: string;
      baseUrl: string;
      enabled: boolean;
    };
  } {
    return {
      providerId: this.config.providerId,
      model: this.config.model,
      baseUrl: this.config.baseUrl,
      enabled: this.config.enabled,
      nes: {
        providerId: this.config.nes.providerId,
        model: this.config.nes.model,
        baseUrl: this.config.nes.baseUrl,
        enabled: this.config.nes.enabled,
      },
    };
  }

  // ---- GhostTextBackend（FIM 幽灵文本） ----

  public isEnabled(): boolean {
    return (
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
    const cts = new vscode.CancellationTokenSource();
    try {
      const models = await this.client.testConnection(
        {
          baseUrl: this.config.baseUrl,
          apiKey: this.config.apiKey,
          customHeaders: this.config.customHeaders,
          timeoutMs: this.config.timeoutMs,
        },
        cts.token
      );
      const count = models?.data?.length ?? 0;
      return {
        ok: true,
        message:
          `Connected to ${this.config.baseUrl} (${count} model(s) advertised). ` +
          `Configured model: ${this.config.model || '(none)'}`,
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

  public async testNesConnection(): Promise<{ ok: boolean; message: string }> {
    const cts = new vscode.CancellationTokenSource();
    try {
      const models = await this.client.testConnection(
        {
          baseUrl: this.config.nes.baseUrl,
          apiKey: this.config.nes.apiKey,
          customHeaders: this.config.customHeaders,
          timeoutMs: this.config.timeoutMs,
        },
        cts.token
      );
      const count = models?.data?.length ?? 0;
      return {
        ok: true,
        message:
          `NES route: connected to ${this.config.nes.baseUrl} ` +
          `(${count} model(s) advertised). Configured model: ` +
          `${this.config.nes.model || '(none)'}`,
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

  public setApiKey(key: string): void {
    void this.secrets.setApiKey(key);
  }

  public setNesApiKey(key: string): void {
    void this.secrets.setNesApiKey(key);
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
