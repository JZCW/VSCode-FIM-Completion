import * as vscode from 'vscode';
import { ChatClient } from '../api/chatClient';
import { FimClient } from '../api/client';
import { FimConfig, NesConfig } from '../config/fimConfig';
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
import { NextEditProvider } from '../inlineEdits/nextEditProvider';
import { NextEditCache } from '../inlineEdits/nextEditCache';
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
  private readonly outputChannel: vscode.OutputChannel;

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
    this.nextEditProvider = new NextEditProvider({
      chat: this.chatClient,
      cache: this.nextEditCache,
      getConfig: () => this.config.nes,
      log: (message) => this.log(message),
    });

    context.subscriptions.push(
      this.outputChannel,
      this._onDidChangeRequestState,
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration('fim')) {
          this.reloadConfig();
        }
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
  }

  public getConfig(): FimConfig {
    return this.config;
  }

  public getNesConfig(): NesConfig {
    return this.config.nes;
  }

  /** 创建统一内联补全 provider（官方风格：FIM 幽灵文本 + NES）。 */
  public createInlineCompletionProvider(): vscode.InlineCompletionItemProvider {
    return new JointCompletionsProvider({
      ghostText: this,
      nextEdit: {
        isEnabled: () => this.isNesEnabled(),
        provideNextEdit: (context, token) =>
          this.provideNextEdit(context, token),
      },
      log: (message) => this.log(message),
    });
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
   * NES 编排入口（P1：由 NextEditProvider 骨架承接，不产出建议；P2 填充）。
   * 触发位置由 VS Code 表面映射为 {@link NextEditRequestContext}。
   */
  public async *provideNextEdit(
    context: NextEditRequestContext,
    _token: vscode.CancellationToken
  ): AsyncGenerator<StreamedEdit> {
    if (!this.isNesEnabled()) {
      return;
    }
    yield* this.nextEditProvider.provideNextEdit(context);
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
