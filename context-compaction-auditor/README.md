# Context Compaction Auditor

本机上下文压缩诊断工作台。Go 服务通过 Platform 公开 API 驱动合成对话，并用本机可控的 OpenAI 兼容模型接收实际请求。React、strict TypeScript 和 Vite 提供用例运行、上下文检查、会话导入与跨次对比。

## 启动

需要 Go 1.26、Node.js 18 或更高版本。命令均在 `context-compaction-auditor/` 执行。

```sh
npm ci
npm test && npm run build
npm run server
```

打开 [http://127.0.0.1:5197](http://127.0.0.1:5197)。样本与会话导入可独立使用。真实 Platform 运行需要一个本机可执行文件。可在相邻 `agent-platform` 仓库读取源码构建，或指定已有二进制。

```sh
npm run platform:build
npm run server -- -platform=/absolute/path/to/agent-platform
```

`platform:build` 默认读取 `../../agent-platform`，可用 `PLATFORM_SOURCE` 改目录，产物写入本项目的 `bin/agent-platform`。不指定 `-platform` 时服务使用这一默认产物。前端开发可另启动 `npm run dev`，访问 [http://127.0.0.1:5198](http://127.0.0.1:5198)，Vite 将 API 请求代理到 5197。

## 工作台

- 从用例列表运行当前条目、选中条目或整集。来源有真实 Platform 与脱敏导入样本。预置负例必须检出指定断言才显示「检出预置故障」。
- 在检查器查看逐条预期、实际与规则依据。点击证据按钮跳到 JSONL/SSE 物理行或模型请求的 JSON 路径，可并排打开压缩前、摘要、checkpoint 所在文件及续跑请求。
- 周期时间线用 Chat、Run、Request、Cycle、Compact 标识关联物理审计、公开回放、活动 SSE 和实际模型请求。历史压缩没有独立活动 Run 时，公开回放提供的是关联历史 Run。标识未采集到时保留为空。
- 历史记录冻结二进制 SHA-256、用例、规则和输入指纹。对比按 caseId 对齐，单独显示输入变化和规则变化。导出 JSON 含预期快照、原始证据、逐条判断与人工复核。

真实每条用例创建专用临时配置和 runtime。进程绑定随机回环端口，只接收合成会话；执行环境不继承相邻仓库的配置、运行数据和凭据。压缩失败只保留实际状态与证据。Platform 响应、事件与请求捕获分别核对，收到响应回执不代表拿到最终对话结果。

## 会话只读取证

在「自由测试」选择通用 L1 或 L2 规则，将已有会话 JSONL 和可选证据复制到本应用。提供的文件可来自 Platform 公开 API 或已取得的只读快照。通用 L2 规则面向最新目标周期，模型调用附件只应包含目标压缩和紧接着的业务请求。

| 证据 | 输入 |
| --- | --- |
| 会话、压缩前、备份、冷启动 | 原始 JSONL。会话证据可通过 `GET /api/chat/jsonl?chatId=…` 取得 |
| 公开事件 | `GET /api/chat?chatId=…&detail=detailed&includeRawMessages=true` 的完整 JSON 响应 |
| 活动 Run、续跑事件 | 未改写的 SSE 文本 |
| 压缩 HTTP 响应 | `{"http":200,"body":{…}}`，其中 `body` 是 API 响应 |
| 摘要、续跑与压缩前模型请求 | JSON 数组，每项是 `{"body":{"messages":[…]},"response":"…","httpStatus":200}`。`body` 为实际 OpenAI 兼容请求，`response` 支持 SSE 原文或非流式 JSON 字符串 |
| 可选关联线索 | 捕获项可附 `at`（RFC 3339）、`requestId`、`runId` |

文件未提供时，相关断言显示「证据不足」。只有确认捕获范围覆盖目标时，才可用空数组 `[]` 表示实际零次调用。导入保留附件原文，需在提交前移除凭据和不应落盘的内容。

「真实模型语义质量」接受外部模型的请求和实际答复。可添加遗漏、反转、错误归属和捏造条目，为每项给出来源支持的期望原话或表明错误的原话。检测器按原话定位，等义表达与有歧义的项可逐条人工复核。输入最新用户纠正和新旧有效值后，还可追踪压缩前、摘要输入、模型输出、checkpoint 和实际续跑请求。合成模型的「PDF 改为 Markdown」用例用于验证这条检测链。

## 验证矩阵

| 类别 | 已在真实 Platform 执行的场景 | 脱敏导入样本 |
| --- | --- | --- |
| 自动策略 | 完整估算达到 90% 自动触发、活动 Run 超窗后一次重试、无候选终态 | 90% 边界、L1 后恰好 60% 与高于 60%、cycleId 与 compactId、Provider 重试 |
| L0 / L1 | 历史 L1 标记两条旧推理，检查零摘要、备份与冷读；历史 L1 无候选 | L0 与旧字符串标记、5/7/10 与覆盖值、推理兼容、工具批次、未完成互动、引用附件和 steer |
| L2 / TEAM | 历史手动 L2，实际摘要调用与续跑、最新 v4、user 摘要、独立 system、连续压缩、用户纠正及故意遗漏、活动自动 L2 | 当前 Run 实际加载范围、运行期提醒、TEAM 成员归属与隔离、跨边界工具组 |
| 失败与持久化 | 空、长度截断、Provider 失败和超窗、摘要输出超预算、磁盘失败、前缀冲突、并发 busy、幂等重试、冷启动 | 摘要输入超本地预算、晚到尾部追加、旧 checkpoint、预置失败后污染物理记录 |

用例依据存放在 `testsets/matrix.json`。原始导入样本存放于 `testsets/samples.json`，由协议、上游回归用例和历史压缩复盘提炼。它们用于验证断言和证据归因。运行目录的清单冻结预期，每条用例的 `*.observation.json` 与 `*.judgment.json` 独立保存，人工复核另存。API 导出时读取这些记录组成同一报告。

## 验收

```sh
npm test && npm run build
npm run test:integration
npm run test:browser
```

默认测试读取离线样本，不启动 Platform 或调用外部模型。集成运行使用冻结的本地二进制，结果保存到 `results/runs/`。使用 `npm run test:integration -- -cases=history-good,history-omission` 可选测。浏览器验收使用本机 Chrome 与独立结果目录，检查 1366、1280、1024、760、390、320px，浅深主题、键盘焦点、触屏点击尺寸，以及运行、导入、跳转、对比和导出。浏览器截图和检查记录保存在 `artifacts/`。

外部模型实际压缩会话需要用户提供请求、响应及上下文证据。TEAM、交互工具边界、精确 60% 和旧 checkpoint 的覆盖级别见上表。
