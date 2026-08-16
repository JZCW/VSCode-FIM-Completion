# FIM Completion (vscode-fim)

Fill-in-the-middle（FIM）内联补全 + Next Edit Suggestions（NES）扩展，由第三方 OpenAI 兼容端点驱动。

## 功能

- **FIM 幽灵文本**：基于前缀/后缀的 fill-in-the-middle 内联补全
- **NES（Next Edit Suggestions）**：聊天模型预测下一处编辑，支持流式多 edit 连续编辑
- **模型管理面板**：端点/模型/密钥统一管理，FIM 与 NES 各激活一个模型
- 状态栏显示请求状态与最近一次响应耗时
- 与 GitHub Copilot 共存开关（默认在 Copilot 启用时暂停，避免竞争）

## 命令

| 命令 | 说明 |
|---|---|
| `FIM Completion: 模型管理` | 打开模型管理面板（端点/模型/密钥） |
| `FIM Completion: Test Connection` | 测试当前模型连通性 |
| `FIM Completion: Set API Key` | 设置活动模型 API Key |
| `FIM Completion: Set NES API Key` | 设置 NES 活动模型 API Key |
| `FIM Completion: Enable/Disable Completions` | 启用/禁用补全 |
| `FIM Completion: Show Output Log` | 打开输出日志 |
| `FIM Completion: Edit Custom Headers` | 编辑自定义请求头 |

## 安装

### 方式一：本地 .vsix 安装

```bash
# 1) 打包（自动运行 typecheck + 测试，产出 vscode-fim-*.vsix）
npm run package:local

# 2) 安装
code --install-extension --force vscode-fim-0.1.0.vsix
```

> 安装完成后通常可直接使用；仅个别环境下出现「proposed API」激活错误时，参见下方「关于 proposed API」章节。

### 方式二：扩展开发宿主（F5 调试）

在 VS Code 中打开本项目按 F5 运行扩展开发宿主即可（开发模式自动启用 proposed API）。

## 关于 proposed API（重要）

本扩展使用 VS Code **proposed API**（`inlineCompletionsAdditions`，用于 NES 的
`isInlineEdit` / `displayLocation` / `jumpToPosition` / `enableForwardStability` 等能力）。

- 在支持的稳定版 VS Code 中**通常可直接运行，无需额外启动参数**。
- 若个别环境下扩展报 *"Extension ... CANNOT use API proposal: inlineCompletionsAdditions"*
  激活错误，可用以下参数启动 VS Code 兜底授权：

```bash
code --enable-proposed-api JZCW.vscode-fim
```

- 请注意：proposed API 不稳定、可能随 VS Code 版本变更；且含 proposed API 的扩展
  **不能上架官方 Marketplace**，因此本项目采用 .vsix 本地/私有分发。

## 配置

在设置中搜索 `FIM Completion`（或 `@ext:JZCW.vscode-fim`）：

| 设置 | 默认 | 说明 |
|---|---|---|
| `fim.enabled` | `true` | FIM 总开关 |
| `fim.maxTokens` | `256` | FIM 最大生成 token 数 |
| `fim.temperature` | `0.2` | 采样温度 |
| `fim.debounceMs` | `300` | 输入防抖延迟 |
| `fim.timeoutMs` | `5000` | 请求超时 |
| `fim.maxPrefixChars` | `4000` | 光标前最大前缀字符数 |
| `fim.maxSuffixChars` | `1000` | 光标后最大后缀字符数 |
| `fim.pauseWhenCopilotEnabled` | `true` | Copilot 内联补全启用时暂停 FIM |
| `fim.nes.enabled` | `false` | NES 总开关 |
| `fim.nes.contextLines` | `60` | NES 上下文行数 |
| `fim.nes.eagerness` | `normal` | NES 触发积极性（eager/normal/conservative） |
| `fim.nes.streaming` | `true` | 流式响应（支持连续多 edit NES） |

模型端点、模型与 API Key 请在「模型管理」面板中配置（API Key 经 SecretStorage 安全存储）。

## 开发

```bash
npm install
npm run typecheck        # 类型检查
npm test                 # 运行测试
npm run esbuild          # 构建（带 sourcemap）
npm run package:local    # 类型检查 + 测试 + 打包 .vsix
```

## License

MIT
