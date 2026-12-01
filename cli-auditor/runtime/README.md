# CLI Auditor 本地 Platform runtime

这是审核台自有的 Platform runtime。每条命令通过 `--runtime-dir` 在同一 CLI 进程内加载目录、配置和会话。聊天数据在本目录持久化。

| 路径 | 内容 |
| --- | --- |
| `configs/` | CLI 本地运行配置 |
| `agents/` | 六个原生 Agent 的定义和提示词 |
| `registries/models/` | 四个模型条目 |
| `registries/providers/` | 本地 OpenAI 兼容 Provider 定义 |
| `skills-center/` | 四个本地技能 |
| `connectors-center/` | 两个本地展示连接器 |
| `chats/`、`.state/`、`ru-agents/` 等 | Platform 自动生成的本地数据和派生文件，Git 忽略 |

内置 Provider 在 `127.0.0.1:5189` 提供确定性回复。真实 Platform 负责 Agent／模型选择、技能和连接器目录、会话与结果提交。Provider 不调用外部模型。自定义 Provider 测试从审核台输入完整 Chat Completions 地址、模型 ID 和当次 API key。服务为该批次建立临时 runtime，并在结束后清理。
