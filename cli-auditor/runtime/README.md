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

内置 Provider 在 `127.0.0.1:5189` 提供确定性回复。真实 Platform 负责 Agent／模型选择、技能和连接器目录、会话与结果提交。Provider 不调用外部模型。添加自己的 Provider 时，将包含凭据的配置保存为 `registries/providers/<名称>.local.yml`，并自行配置引用该 Provider 的模型。
