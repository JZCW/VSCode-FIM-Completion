import { ChatClient } from '../api/chatClient';
import { NesConfig } from '../config/fimConfig';
import { NextEditRequestContext, StreamedEdit } from './dataTypes';
import { NextEditCache } from './nextEditCache';
import { IStatelessNextEditProvider } from './statelessNextEditProvider';

export interface NextEditProviderDeps {
  /** P1：NES chat 客户端尚未接入（undefined）；P2 接入后该骨架即被填充启用。 */
  chat?: ChatClient;
  cache: NextEditCache;
  getConfig: () => NesConfig;
  log: (message: string) => void;
}

/**
 * NES 编排核心（对齐官方 `nextEditProvider`）：持有缓存/配置，在触发时
 * 构建 prompt → 调用模型 → 解析 patch → 过滤 → 产出 StreamedEdit。
 *
 * 当前里程碑（P0–P1）只搭骨架：开关未开、或 chat 客户端未接入（P1）时
 * 返回空，不产出任何建议。P2 在此填充完整链路（历史→prompt→chat→
 * patch→filter→isInlineSuggestion 判定→cache 写入→yield）。
 */
export class NextEditProvider implements IStatelessNextEditProvider {
  constructor(private readonly deps: NextEditProviderDeps) {}

  public async *provideNextEdit(
    options: NextEditRequestContext
  ): AsyncGenerator<StreamedEdit> {
    const config = this.deps.getConfig();
    if (!config.enabled) {
      return;
    }
    // P0–P1：chat 客户端未接入，NES 主路径为骨架，不产出建议。
    if (!this.deps.chat) {
      return;
    }

    // TODO(P2): 单文件编辑历史 → promptCrafting → chat 请求 → patch 解析
    // → filter → toInlineSuggestion 判定 → 写入 cache → yield StreamedEdit。
    void options;
    return;
  }
}
