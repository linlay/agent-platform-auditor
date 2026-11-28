# Platform CLI 审核台

审核台在每一步直接启动 `agent-platform catalog`、`query` 或 `execute`，显式传入项目 [runtime](runtime/README.md)。CLI 自行加载资源和会话。历史结果支持浏览、比较和导出。

## 启动

需要 Go 1.26、Node.js 22.22+ 和支持 `--runtime-dir` 的 Platform CLI。

```sh
npm ci
npm run build:cli
npm test && npm run build
npm start
```

打开 [本地审核台](http://127.0.0.1:5187/)。`npm run build:cli` 从相邻的 Platform 工作区构建到本项目 `bin/agent-platform-local`，相邻工作区只读。也可以在启动前用 `CLI_AUDITOR_BINARY` 指定已有二进制，或用 `CLI_AUDITOR_PLATFORM_SOURCE` 指定构建源目录。旧二进制缺少独立运行参数时，页面会显示不可用。使用 `npm stop` 停止审核台。

「查看目录」通过本地 CLI 列出 Agent、模型、技能和连接器。「进程」展示实际 argv 与标准流。「运行记录」从 `runtime/chats/` 读取对应 Run 的 JSONL。审核台自身使用浏览器本地服务，内置演示 Provider 只处理模型请求。使用自定义模型配置时可设置 `CLI_AUDITOR_SKIP_DEMO_MODEL=1`，关闭本地演示 Provider。

## 验证

| 命令 | 验证内容 |
| --- | --- |
| `npm test && npm run build` | 离线测试与构建。 |
| `npm run test:integration` | 直接运行真实 CLI，验证本地目录、两个独立命令间的续聊、交卷和落盘。该命令自行创建临时 runtime 和演示模型，无需启动审核台。 |
| `npm run test:workspace` | 通过已启动的审核台，执行项目 runtime 中的用例。 |
| `npm run test:browser` | Chrome 端到端、不同窗口宽度、浮层和报告导出。 |

报告在 `artifacts/`，历史在 `results/`。原 HTTP 用例定义和已生成的运行证据可供审阅，当前运行入口使用独立 CLI 测试集。
