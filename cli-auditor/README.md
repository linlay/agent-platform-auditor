# Platform CLI 审核台

审核台在每一步直接启动 `agent-platform catalog`、`query` 或 `execute`，显式传入项目 [runtime](runtime/README.md)。CLI 自行加载资源和会话。历史结果支持浏览、比较和导出。

## 启动

需要 Go 1.26、Node.js 22.22+ 和支持 `--runtime-dir` 的 Platform CLI。独立 CLI 验收还会用 `--runtime-chats-dir` 检查会话落盘。

```sh
npm ci
npm run build:cli
npm test && npm run build
npm start
```

打开 [本地审核台](http://127.0.0.1:5187/)。`npm run build:cli` 从相邻的 Platform 工作区构建到本项目 `bin/agent-platform-local`，相邻工作区只读。也可以在启动前用 `CLI_AUDITOR_BINARY` 指定已有二进制，或用 `CLI_AUDITOR_PLATFORM_SOURCE` 指定构建源目录。旧二进制缺少独立运行参数时，页面会显示不可用。使用 `npm stop` 停止审核台。

「查看目录」通过本地 CLI 列出 Agent、模型、技能和连接器。「进程」展示实际 argv 与标准流。「运行记录」从 `runtime/chats/` 读取对应 Run 的 JSONL。审核台自身使用浏览器本地服务，内置演示 Provider 只处理模型请求。使用自定义模型配置时可设置 `CLI_AUDITOR_SKIP_DEMO_MODEL=1`，关闭本地演示 Provider。

## 被测产物

`npm run build:cli` 进入相邻的 `agent-platform` 源码目录，对 `./cmd/agent-platform` 执行 Go 构建，直接输出到审核台的 `bin/agent-platform-local`。服务启动时按 SHA-256 将选定二进制复制到 `results/binaries/<sha256>/agent-platform`，后续每一步都执行该固定副本。「运行环境」可核对来源路径、版本、提交和摘要。选择顺序为启动参数 `-cli`、`CLI_AUDITOR_BINARY`、项目内二进制、相邻 Platform 构建目录、系统 PATH。

## 普通命令与智能体命令

| 分类 | 用例集 | 判定内容 |
| --- | --- | --- |
| 普通命令 | 参数与资源目录（10 条） | 版本、帮助、参数错误、资源列表与详情。 |
| 智能体 · Query | 单轮问答（4 条）、多轮上下文（3 条） | 核对 CLI 最终回答和本地 Run 记录。多轮还核对 Chat 复用、Run 更新及前文事实。 |
| 智能体 · Execute | 输入与交卷（3 条）、结构化结果（3 条） | 覆盖内联 JSON、文件和 stdin，核对交卷状态、Schema 和业务值。 |
| 智能体 · 本地演示 | 本地演示回归（2 条） | 用内置 Provider 验证工作区模型切换、续聊及交卷链路。 |

在「用例测试」或「整集测试」选择智能体用例集，点击运行后可以选择本机配置，也可以手动输入 **完整 Chat Completions 地址、模型 ID 和 Provider API key**。模型需支持 OpenAI 兼容流式协议，Execute 还需支持工具调用。「自由测试」中的 Query 和 Execute 也支持自定义 Provider，自由运行保留观察结果。

本机配置保存在 Git 忽略的 `provider.local.json`，字段 `registryDir` 指定注册表绝对路径，`modelFile` 指定 `models/` 下的文件名（省略 `.yml`）。若注册表中只有 Provider，可用 `providerFile`、`modelId` 和可选 `endpointPath` 替代 `modelFile`，请求路径相对于该 Provider 的地址。服务每次运行按模型的 `provider` 引用读取对应凭据；页面只显示模型 ID 和请求地址。注册表中的密钥轮换后，下次运行即生效。

自定义 Provider 批次使用独立临时 runtime，同一批次的多轮用例共享会话，批次结束时清理。真实密钥只保存在本地服务的批次内存中，由回环转发器发往所填地址。历史记录保留地址、模型和脱敏后的进程证据。工作区演示继续使用项目自己的 `runtime/`。

## 验证

| 命令 | 验证内容 |
| --- | --- |
| `npm test && npm run build` | 离线测试与构建。 |
| `npm run test:integration` | 直接运行真实 CLI，验证本地目录、两个独立命令间的续聊、交卷和落盘。该命令自行创建临时 runtime 和演示模型，无需启动审核台。 |
| `npm run test:provider` | 用本机 CLI 和回环模拟 Provider 执行 13 条自定义 Provider 用例，验证错误答案和错误交卷值会判为失败。 |
| `npm run test:workspace` | 通过已启动的审核台，执行项目 runtime 中的用例。 |
| `npm run test:browser` | Chrome 端到端、不同窗口宽度、浮层和报告导出。 |

报告在 `artifacts/`，历史在 `results/`。原 HTTP 用例定义和已生成的运行证据可供审阅，当前运行入口使用独立 CLI 测试集。
