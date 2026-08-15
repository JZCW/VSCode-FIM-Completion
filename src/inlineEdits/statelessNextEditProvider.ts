import { NextEditRequestContext, StreamedEdit } from './dataTypes';

/**
 * 对齐官方 `IStatelessNextEditProvider`：无状态地产生"下一处编辑"建议。
 * 不维护内部状态（文档历史/缓存由编排层持有），每次调用基于传入上下文独立计算。
 */
export interface IStatelessNextEditProvider {
  provideNextEdit(
    options: NextEditRequestContext
  ): AsyncGenerator<StreamedEdit>;
}

/**
 * 组合多个无状态 provider（对齐官方 `StatelessNextEditProviders`）：
 * 依次询问，一旦有 provider 产出已应用的 edit 即整体终止。
 */
export class StatelessNextEditProviders implements IStatelessNextEditProvider {
  constructor(
    private readonly providers: readonly IStatelessNextEditProvider[]
  ) {}

  public async *provideNextEdit(
    options: NextEditRequestContext
  ): AsyncGenerator<StreamedEdit> {
    for (const provider of this.providers) {
      for await (const streamedEdit of provider.provideNextEdit(options)) {
        yield streamedEdit;
        if (streamedEdit.applied) {
          return;
        }
      }
    }
  }
}

/**
 * 始终不产出任何建议的占位 provider —— P0–P1 阶段 NES 路径尚未接入
 * chat 客户端，用此占位保证组合链路可编译、可测。
 */
export class EmptyNextEditProvider implements IStatelessNextEditProvider {
  public async *provideNextEdit(): AsyncGenerator<StreamedEdit> {
    // P2 之前 NES 主路径未启用：不产出建议。
    return;
  }
}
