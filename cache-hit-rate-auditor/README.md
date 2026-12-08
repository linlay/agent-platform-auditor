# Cache Hit Rate Auditor

离线审计 Agent Platform 会话 JSONL，验证模型返回的缓存命中数据是否与历史对话、新发起对话一致。

它不替代 `model-auditor` 的实时缓存路径验证；本项目核对已经持久化到会话日志中的缓存命中结果，因此不需要真实凭据或网络请求。

## 用法

```bash
go build -o bin/cache-hit-rate-auditor ./cmd/cache-hit-rate-auditor

# 审计单个或整个 chats 目录
./bin/cache-hit-rate-auditor audit /path/to/chat-xxx.jsonl
./bin/cache-hit-rate-auditor audit /path/to/chats

# 输出 JSON
./bin/cache-hit-rate-auditor audit /path/to/chats --json

# 启动测试管理与执行报告页面
./bin/cache-hit-rate-auditor serve
# http://127.0.0.1:8098
```

默认 `--fail-on warning`，存在 warning 或 error 时返回非零码；可用 `--fail-on error`、`--fail-on none` 调整。

## 审计内容

- `usage.promptTokens` 与 `promptTokensDetails.cacheHitTokens/cacheMissTokens` 的数值一致性。
- 缓存命中是否超过 prompt tokens。
- 正数缓存命中是否至少存在可复用的历史消息前缀。
- 同一模型、同一 system cache 上下文中，完整相同请求是否出现与预期明显相反的结果。
- 按模型汇总调用数、prompt tokens、缓存命中 tokens、命中率与问题数。
- 一键审计所有历史对话 JSONL 的缓存命中率。
- 一键调用本地 CuteJ Platform，对全部聊天模型各发送两次相同消息，检查第二次缓存命中率。

## 输入格式

支持平台会话 JSONL 中的 `query`、`react`、`react-tool`、`steer`、`compact.checkpoint`、`compact.run.checkpoint` 等记录。缓存命中证据来自 `react` 行的 `usage` 字段。

管理页默认从 `web/tests.json` 读取测试用例，执行结果写入 `web/runs.json` 和 `results/web-runs/`。

在线模型验证使用本地 Desktop JWT（`~/.cutej/.desktop/secrets/local-jwt/identity.json`）访问 `http://127.0.0.1:17078`，不会把 token 写入报告或页面。
