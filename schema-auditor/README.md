# Schema Auditor

输入本机目录路径，逐个审阅 Agent Platform 的 JSONL 聊天。本机服务直接读取磁盘，浏览器按页获取会话列表，打开会话时才读取该文件的内容。

## 运行

在本项目目录执行以下命令，然后打开 [本地工作台](http://127.0.0.1:5182/)。

```sh
npm ci
npm run dev
```

## 审阅会话

1. 在“本机目录路径”中输入平台的 `chats` 路径，按回车或点击“打开目录”。支持绝对路径、`~/` 和相对本项目目录的路径。列表读取目录直属的 `<chatId>.jsonl`。子目录中的分支日志、附件、数据库和归档文件均跳过。
2. 按从新到旧或从旧到新排列会话。每个文件优先取最大的有效 `updatedAt` 毫秒值，依次回退到消息或事件时间、文件修改时间。未知时间排在末尾，同一时间按文件名排序。
3. 输入 Chat ID、文件名、标题或对话片段。后台逐个提取标题和时间。输入搜索词后按需流式检索正文，命中结果逐步显示。服务只保留会话摘要和当前命中的文件编号。标题优先取日志中已有的 `chatName` 或 `title`，否则显示首条用户消息摘要。平台数据库中单独保存的重命名不可从 JSONL 恢复。
4. 点击一条会话，查看统计、问题、时间线和原始 JSON。上一条、下一条按当前筛选及排序移动。每条会话自动执行全部 JSONL 校验。

项目自带合成目录 `test/fixtures/chats/`。直接输入该相对路径可看到两个主会话，搜索“白鹭”可定位助手回复，打开 `demo-review.jsonl` 可检查缺失时间字段的问题。

## JSONL 契约

每行一个 JSON 对象，通过 `_type` 字段区分记录类型。支持的类型：

| 类别 | `_type` 值 | 说明 |
|------|------------|------|
| 请求 | `query` | 用户查询请求 |
| 响应 | `react` | Agent 推理/响应 |
| | `react-tool` | Agent 工具调用结果 |
| | `submit` | 提交/应答 |
| 计划 | `planning` | 规划生成 |
| | `plan-execute` | 计划执行记录 |
| 事件 | `event` | 通用事件 |
| | `steer` | 用户干预/引导 |
| | `system` | 系统消息 |
| 检查点 | `compact.checkpoint` | 历史或运行时摘要检查点 |
| | `compact.run.checkpoint` | Run 私有消息快照 |
| | `compact.tool` | 工具压缩的兼容记录 |
| 审计 | `compact` | 单次压缩尝试的结果及诊断 |
| 兼容 | `step` | 旧格式（兼容） |

`_type:"query"` 的 `query` 保存调用方原始输入，支持 HTTP/WS、`chat_start`、`agent_invoke`/`agent_delegate` 任务条目和 Automation。输入中省略的 ID、role、默认值不会补写；显式 `null` 保留，`role` 仅作为原始输入记录。平台决定放在行顶层：`requestId/agentKey/lane/origin/accessGrant/planRunId/accessLevel/hidden/planningMode/editingMode/model/references`；任务字段为 `taskId/taskName/taskToolId/taskAgentKey`。`lane` 仅旁路记录 `btw` 或 `explain`，分支号 `sideId` 留在原始输入中。

`query` 和 `messages` 均可省略：纯系统快照只携带 `system`，不要求 `liveSeq`；批准计划后的执行首行以 `planRunId` 关联规划 Run。只有 `messages` 的历史行继续接受，普通请求的游标检查保留。旧 Query 布局、`subAgentKey/taskSubAgentKey` 和 `kind:"system-init"` 继续兼容。

所有 JSONL 行类型均允许可选的顶层 `_compact`。旧格式为非空且首尾无空白的字符串 ID；当前格式为 `{ "level": "L1", "id": "compact-123", "keep": ["content"] }`，`level` 支持 `L0/L1/L2`，`id` 同样要求非空且首尾无空白。`keep` 可省略或为空数组，元素仅允许 `content/reasoning/tool` 且不能重复。压缩标记不会跳过该行原有的结构和规则审计。

独立的 `_type:"compact"` 行记录一次压缩尝试。必填字段为 `_type/chatId/compactId/status/startedAt/updatedAt/durationMs`；`status` 支持 `completed/failed/skipped`，可选 `level` 使用 `l1_tools/summary`，`scope` 使用 `run/history`，`trigger` 使用 `auto/manual`。历史压缩可省略 `runId/liveSeq`；活动 Run 的审计行可以复用紧邻事件的 `liveSeq`。模型、窗口、估算与清理统计、`compactionUsage/diagnostics/error` 按原样校验和展示；时间点采用安全整数 epoch 毫秒，耗时和计数必须为非负整数。失败结果本身是合法审计数据。

平台不将 compact 审计行用于上下文或聊天回放；auditor 在原始 JSONL 时间线展示它的层级、范围、状态及失败原因。新增格式依据相邻 `agent-platform` 的 `CompactRecordLine`、`compact_record.go` 和历史压缩写入代码核对，当前来自尚未提交的工作区改动。

`_type:"steer"` 使用专用 `steer` payload；`requestId` 可省略，`chatId/runId/steerId/message/role` 必填，`role` 固定为 `user`。`message` 可为空字符串（当前存储校验允许“继续执行”输入），支持 `references` 和 Agent 来源 `origin`；来源必须包含 `type:"agent"` 与非空 `agentKey/chatId/runId/toolId`。旧 `source` 名称及单条用户 `messages` 快照继续兼容。`steer` 内不接受 `type/timestamp/seq/liveSeq`。旧的 `_type:"steer" + event` 以及 `_type:"event" + event.type:"request.steer"` 仍按硬切协议报错。

#### 2026-10-16 契约核对

按相邻 `agent-platform` 本地 `main`（HEAD `1c468e41`）最近 10 次提交逐条核对，以 `internal/chat/types.go`、`query_line.go`、`jsonl_schema.go`、StepWriter 及相关测试的实际行为为准。

| 提交（由新到旧） | JSONL 影响与处理 |
|------|------|
| `1c468e41` 彩色连接器图标 | 无格式变化 |
| `d18af52a` MCP 地址导入 | 无行结构变化，导入及诊断返回使用既有开放 payload |
| `fe719e9d` MCP 授权发现与登录竞态 | 无格式变化 |
| `c382b9f8` MCP 标准授权 | 工具结果内容变化，既有开放正文结构已支持 |
| `35877b17` 线条图标 | 无格式变化 |
| `c2974bf6` v0.5.3 版本号 | 无格式变化 |
| `df075222` 固化 Query 有效值 | 接受顶层 `hidden/taskName`，允许无 query/messages 的快照和计划执行行，校验原始输入的规范字段名称 |
| `d6c9b66b` 原始 Query 与元数据分离 | 更新 Query 顶层元数据、三种 origin、旁路输入、任务 `taskAgentKey`、steer.origin 及历史兼容 |
| `bd084673` MCP 搜索与调用 | JSONL 正文已支持；同步实时事件的 `tool.result.target/toolLabel` 字段 |
| `ad471fcc` CLI 登录准备与错误码 | 错误码值变化，无行结构变化 |

该次 Schema 与规则版本为 `2026-10-16.compact-record-v3`；回归数据见 `test/fixtures/jsonl/valid-query-origin.jsonl` 和 `valid-compact.jsonl`。除上述提交涉及的契约及通用 `_compact` 字段外，已同步后续新增的独立 compact 审计行；表中既有兼容类型仍保留。

### 审计规则

规则配置在 `public/schemas/rules/jsonl-rules.json` 中，主要包含：

- **Token 校验**：`usage.totalTokens` = `promptTokens + completionTokens`
- **Context Window**：`currentSize` ≤ `maxSize`
- **liveSeq 审计**：同一 `runId` 下 liveSeq 默认严格递增且不重复；`react-tool` 可复用当前公开游标（与前一条相等）以持久化隐藏工具结果，但仍不得倒退
- **react-tool seq 审计**：`react-tool.seq` 须等于同 `runId` 最近一条 `react.seq`
- **chatId 一致性**：同一 `runId` 的记录 chatId 须一致
- **steer 身份一致性**：`steer.chatId/runId` 须分别等于顶层 `chatId/runId`
- **旧格式检测**：`_type=step` 提示升级
- **awaiting 旧字段**：检测 `awaiting` 数组中的嵌套 `liveSeq`/`seq`

## 验证与构建

```sh
npm test && npm run build
```

离线回归使用合成记录及 `test/fixtures/jsonl/`。构建后可在本项目目录运行 `npm run preview`，由本机服务同时提供页面和目录读取接口，默认端口为 5182。
