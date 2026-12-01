# Run 生命周期与续接

按 Run 对齐准入、实时事件、续接游标和终态。 在本机工作台勾选单项或整集运行，展开各项查看预期、判定、证据值及来源。历史保存于项目自己的 `results/`。

需要 Node.js 22.13+ 和与被测 Platform go.mod 匹配的 Go 工具链。工作目录为本项目目录，默认从相邻的 `../../agent-platform` 读取已信任的源码。可用 `PLATFORM_SOURCE` 显式指定另一个本地检出。首次 Go 构建可能需要取得该版本的模块依赖。

```sh
npm ci
npm test && npm run build
npm start
```

工作台地址为 http://127.0.0.1:5191 。通过 `AUDITOR_PORT` 更换端口，`AUDITOR_RESULTS` 指定报告目录。CLI 同样支持独立运行：

```sh
npm run list
npm run audit -- R01
npm run audit
```

独立探针以 Go overlay 装入被测包的临时测试进程，使用 Platform 服务实现、测试辅助装配和临时存储。其余用例按清单运行被测源码中现有的合同回归。每次禁用测试缓存，保存提交、工作区状态、用例源码摘要、Go 测试事件判定和探针实际观察值。对端和身份均为合成测试数据。屏幕的通过数仅计本次已完成并满足断言的用例。测试跳过、无法编译、用例被移除、探针缺观察值都单列。任一选中项未通过时 CLI 返回非零。

## 证据复核

工作台支持从本机导入 JSON 报告，保留本项目重新判定的结果和输入摘要。

在 Chat Validator 中运行 `npm run validate -- --only audit-run`。将报告传给 `npm run inspect -- /path/to/report.json`。缺少对应观察的旧报告会显示证据不足。

## 用例

| 编号 | 检查 | 预期 |
| --- | --- | --- |
| R01 | 从中间游标接入 | 返回的公开序号均晚于游标，正文正确并只结束一次。 |
| R02 | 同时对一个 Chat 发出两个 Query | 第二次申请返回 409，运行中只有原 Run，接收端只执行一次。 |
| R03 | WS 释放和重新订阅 | detach 释放观察者，后台 Run 保持活动。 |
| R04 | 终态之后的 steer | 补充输入返回 unmatched。 |
| R05 | 最后一刻的 steer | 已受理的补充进入同一 Run。 |
| R06 | 重启对账 | 未完成 Run 与其工具批次有确定的取消记录。 |
| R07 | 游标过期 | 超出留存窗口的事件不能被当作完整回放。 |
| R08 | 等待时续跑 | 空 steer 唤醒当前 Run。 |
| R09 | 旁路 detach、attach 与 interrupt | 旁路控制按原 Run 归属。 |
| R10 | 重启后重新准入 | 旧等待被取消，新 Query 可以启动。 |
