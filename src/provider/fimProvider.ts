import * as vscode from 'vscode';
import { FimClient } from '../api/client';
import { FimConfig } from '../config/fimConfig';
import { ConfigService } from '../config/configService';
import { InlineCompletionBackend } from '../completions/inlineCompletionProvider';
import { InlineCompletionService } from '../completions/inlineCompletionService';
import { SecretsManager } from './secretsManager';

/** 请求生命周期事件，供状态栏等监听。 */
export type RequestStateEvent =
  | { kind: 'start' }
  | { kind: 'complete'; durationMs: number }
  | { kind: 'error'; message: string };

/**
 * 外观门面：组合 ConfigService（设置+校验）、SecretsManager（SecretStorage）、
 * FimClient（HTTP）、InlineCompletionService（FIM 编排），对外暴露 VS Code
 * 表面所需的最小接口，并持有事件与输出日志。
 */
export class FimProvider implements InlineCompletionBackend {
  private config: FimConfig;
  private readonly client: FimClient;
  private readonly configService: ConfigService;
  private readonly secrets: SecretsManager;
  private readonly inlineCompletions: InlineCompletionService;
  private readonly outputChannel: vscode.OutputChannel;

  private readonly _onDidChangeRequestState =
    new vscode.EventEmitter<RequestStateEvent>();
  readonly onDidChangeRequestState = this._onDidChangeRequestState.event;

  constructor(context: vscode.ExtensionContext) {
    this.outputChannel = vscode.window.createOutputChannel('FIM Completion');
    this.secrets = new SecretsManager(context);
    this.client = new FimClient((message) => this.log(message));
    this.configService = new ConfigService({
      getApiKey: () => this.secrets.getApiKey(),
      getCustomHeaders: () => this.secrets.getCustomHeaders(),
      log: (message) => this.log(message),
    });
    this.config = this.configService.load();
    this.inlineCompletions = new InlineCompletionService({
      client: this.client,
      getConfig: () => this.config,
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
  }

  public getConfig(): FimConfig {
    return this.config;
  }

  public getStatusSummary(): {
    providerId: string;
    model: string;
    baseUrl: string;
    enabled: boolean;
  } {
    return {
      providerId: this.config.providerId,
      model: this.config.model,
      baseUrl: this.config.baseUrl,
      enabled: this.config.enabled,
    };
  }

  // ---- InlineCompletionBackend ----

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

  public async provideInlineCompletion(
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

  public setApiKey(key: string): void {
    void this.secrets.setApiKey(key);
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
