import * as vscode from 'vscode';
import { FimProvider, RequestStateEvent } from '../provider/fimProvider';

/**
 * 状态栏：显示连接状态与模型。空闲显示模型 + 最近一次耗时；请求中显示
 * 旋转图标；未配置/未启用给出提示。点击打开模型管理面板（模型/端点/密钥）。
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
    this.item.command = 'fim.openModelManager';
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
      case 'refresh':
        // 仅重绘（配置/Copilot 开关变化）。
        break;
    }
    this.render();
  }

  private render(): void {
    const s = this.provider.getStatusSummary();

    if (this.provider.isPausedByCopilot()) {
      this.item.text = '$(circle-slash) FIM 暂停';
      this.item.tooltip =
        'FIM Completion — 已暂停\n' +
        '检测到 GitHub Copilot 内联补全开启，为避免竞争 FIM 不工作。\n' +
        '启用 FIM：把设置 github.copilot.enable 改为 { "*": false }，\n' +
        '或关闭 fim.pauseWhenCopilotEnabled。';
      return;
    }
    if (!s.enabled && !s.nes.enabled) {
      this.item.text = '$(circle-slash) FIM off';
      this.item.tooltip =
        'FIM Completion — 已禁用（fim.enabled=false 且 fim.nes.enabled=false）';
      return;
    }
    if (!s.baseUrl || !s.model) {
      this.item.text = '$(warning) FIM 未配置';
      this.item.tooltip =
        'FIM Completion — 未配置。点击打开模型管理面板，添加模型并设密钥。';
      return;
    }

    if (this.busy) {
      this.item.text = '$(sync~spin) FIM';
    } else {
      const suffix =
        this.lastDurationMs !== undefined ? ` ${this.lastDurationMs}ms` : '';
      const nesPart = s.nes.enabled ? ` | NES:${s.nes.model}` : '';
      this.item.text = `$(sparkle) ${s.model}${nesPart}${suffix}`;
    }
    this.item.tooltip =
      'FIM Completion\n' +
      `FIM Model: ${s.model}\n` +
      `FIM Base URL: ${s.baseUrl}\n` +
      (s.nes.enabled
        ? `NES Model: ${s.nes.model}\n` +
          `NES Base URL: ${s.nes.baseUrl}\n`
        : 'NES: disabled\n') +
      '点击打开模型管理（模型/端点/密钥）\n' +
      "设置面板：命令面板执行 'Preferences: Open Settings (UI)' 并搜索 fim";
  }

  public dispose(): void {
    this.item.dispose();
  }
}
