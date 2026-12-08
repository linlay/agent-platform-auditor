# AGENTS.md — Cache Hit Rate Auditor

## 项目边界

- 本项目是独立 Go 模块（`module cache-hit-rate-auditor`），只维护本目录的源码、夹具、测试和构建产物。
- 审计目标为 Agent Platform 的会话 JSONL 文件，只读，不修改被测数据。
- 不引用其他审计子项目源码，不复制真实凭据；报告只包含 token 数字、模型 key、chat/run 标识和脱敏证据。
- 离线审计不发起网络请求。真实平台集成验证使用独立命令，不混入默认测试。

## 开发命令

```bash
go test ./...
go build -o bin/cache-hit-rate-auditor ./cmd/cache-hit-rate-auditor
go run ./cmd/cache-hit-rate-auditor serve
```

## 规则口径

- 缓存命中判断只使用 JSONL 中已持久化的 `usage` 与逐行消息，不自行调模型 tokenizer。
- 不能把没有实现并执行的验证标记为通过。
- 新规则先写正向/负向夹具，再写规则逻辑。
- 管理页 API 与执行结果存储位于 `internal/server`；测试用例默认持久化到 `web/tests.json`，执行报告写入 `web/runs.json` 与 `results/web-runs/`。
- 在线模型缓存命中验证只读取本机 Desktop JWT，不打印、不持久化 token；真实请求通过独立按钮或 API 触发，不混入离线单元测试。
