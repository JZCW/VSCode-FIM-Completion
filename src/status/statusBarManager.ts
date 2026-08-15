import * as vscode from 'vscode';
import { FimProvider, RequestStateEvent } from '../provider/fimProvider';

/**
 * 状态栏：显示连接状态与模型。空闲显示模型 + 最近一次耗时；请求中显示
 * 旋转图标；未配置/未启用给出提示。点击进入配置向导。
 */
export class StatusBarManager implements vscode.Disposable {
  private readonly item: vscode.StatusBarItem;
  private busy = false;
  private lastDurationMs?: number;

  constructor(private readonly provider: FimProvider) {
    this.item = vscode.window.createStatusBarItem(
      vscode.StatusBarAlignment.Right,
      100
    );
    this.item.name = 'FIM Completion';
    this.item.command = 'fim.configureProvider';
    this.render();
    this.item.show();
  }

  public onRequest(event: RequestStateEvent): void {
    switch (event.kind) {
      case 'start':
        this.busy = true;
        break;
      case 'complete':
        this.busy = false;
        this.lastDurationMs = event.durationMs;
        break;
      case 'error':
        this.busy = false;
        break;
    }
    this.render();
  }

  private render(): void {
    const s = this.provider.getStatusSummary();

    if (!s.enabled) {
      this.item.text = '$(circle-slash) FIM off';
      this.item.tooltip = 'FIM Completion — 已禁用（fim.enabled=false）';
      return;
    }
    if (!s.baseUrl || !s.model) {
      this.item.text = '$(warning) FIM 未配置';
      this.item.tooltip = 'FIM Completion — 请先运行 “FIM Completion: Configure Provider”';
      return;
    }

    if (this.busy) {
      this.item.text = '$(sync~spin) FIM';
    } else {
      const suffix = this.lastDurationMs !== undefined ? ` ${this.lastDurationMs}ms` : '';
      this.item.text = `$(sparkle) ${s.model}${suffix}`;
    }
    this.item.tooltip =
      'FIM Completion\n' +
      `Provider: ${s.providerId}\n` +
      `Model: ${s.model}\n` +
      `Base URL: ${s.baseUrl}\n` +
      '点击配置';
  }

  public dispose(): void {
    this.item.dispose();
  }
}
