# Chat 存储完整性

按 chatId 和 runId 对照 SQLite、物理文件与公开历史。 在本机工作台勾选单项或整集运行，展开各项查看预期、判定、证据值及来源。历史保存于项目自己的 `results/`。

需要 Node.js 22.13+ 和与被测 Platform go.mod 匹配的 Go 工具链。工作目录为本项目目录，默认从相邻的 `../../agent-platform` 读取已信任的源码。可用 `PLATFORM_SOURCE` 显式指定另一个本地检出。首次 Go 构建可能需要取得该版本的模块依赖。

```sh
npm ci
npm test && npm run build
npm start
```

工作台地址为 http://127.0.0.1:5194 。通过 `AUDITOR_PORT` 更换端口，`AUDITOR_RESULTS` 指定报告目录。CLI 同样支持独立运行：

```sh
npm run list
npm run audit -- D01
npm run audit
```

独立探针以 Go overlay 装入被测包的临时测试进程，使用 Platform 服务实现、测试辅助装配和临时存储。其余用例按清单运行被测源码中现有的合同回归。每次禁用测试缓存，保存提交、工作区状态、用例源码摘要、Go 测试事件判定和探针实际观察值。对端和身份均为合成测试数据。屏幕的通过数仅计本次已完成并满足断言的用例。测试跳过、无法编译、用例被移除、探针缺观察值都单列。任一选中项未通过时 CLI 返回非零。

## 证据复核

工作台支持从本机导入 JSON 报告，保留本项目重新判定的结果和输入摘要。启动前设置 `AUDITOR_CHATS_SNAPSHOT` 指向同次运行的测试 Chat 副本，即可从页面核对 SQLite。

在 Chat Validator 中运行 `npm run validate -- --only audit-storage`。将报告传给 `npm run inspect -- /path/to/report.json /path/to/chats-snapshot`。缺少对应观察的旧报告会显示证据不足。 使用保留了对应 Chat 的停止实例快照，包含 chats.db、相关 WAL 和会话 JSONL。SQLite 按只读方式打开。D01 单独通过真实归档/恢复 API 对照 active 与 archive 数据库。

## 独立存储快照

`npm run snapshot -- /path/to/chats-copy chatId` 按 Chat 查找活动或归档数据库，对照最后一个根 Run 的摘要、物理行及所在存储。输入应为同一时点的停止实例副本。无完成 Run 或无法识别库版本时返回证据不足。该检查可独立于 Chat Validator 运行。

## 用例

| 编号 | 检查 | 预期 |
| --- | --- | --- |
| D01 | 归档及恢复的三方对账 | SQLite 中的 Run 与 JSONL、公开回放关联，归档迁移后恢复相同记录。 |
| D02 | 启动认领 chats.db | 精确匹配的旧标记在启动时认领。 |
| D03 | 启动认领 archive.db | 归档身份和结构在启动阶段验证。 |
| D04 | 运行期打开 | 运行期验证不会认领未标记的数据库。 |
| D05 | 不完整工具历史 | 公开 HTTP 历史返回冲突。 |
| D06 | 不完整历史的 WS 投影 | WS 也报告历史不完整。 |
| D07 | 附件与工具结果 | 归档后的附件和工具内容可读取。 |
| D08 | 部分写入后对账 | 重复重启对账不重复写入终态。 |
