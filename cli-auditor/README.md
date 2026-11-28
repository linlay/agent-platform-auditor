# Platform CLI 审核台

在浏览器中选择用例，启动真实的 `agent-platform` 进程，查看 `catalog`、`query`、`execute` 的参数、标准流、退出码和逐项断言。默认目标为临时本机 HTTP/SSE 服务。

## 启动

需要 Go 1.26、Node.js 22.22 或更新版本，以及本机可执行的 Platform CLI。

```sh
npm ci
npm test && npm run build
npm start
```

打开 http://127.0.0.1:5187/。使用 `npm run status` 查看服务，`npm stop` 停止本项目服务。默认查找相邻 Platform 的 `build/local/backend/agent-platform`，其次查找 PATH。可通过 `CLI_AUDITOR_BINARY` 指定二进制绝对路径，通过 `CLI_AUDITOR_PORT` 指定空闲端口。更新二进制、连接或用例后重启服务。

建议先运行列表最前面的两条用例。多附件用例在「事件与请求」中展示两次上传、同一 Chat 的回执及一条含有序引用的 Query。第二份上传失败用例预期退出 1，独立断言证明 Query 请求数为零。

## 审核工作流

| 入口 | 操作 |
| --- | --- |
| 用例测试 | 选用例查看右侧证据，运行单条或勾选多条。筛选按命令、判断、文本和精确 ID。 |
| 自由测试 | 选择命令和参数，上传本地样本，预览 argv，运行或导出草稿。未编写预期的结果显示为「仅观察」。 |
| 整集测试 | 按冻结用例顺序执行，筛选仅改变列表显示。可取消运行，等待 CLI 清理后记录实际退出状态。 |
| 历史与对比 | 查看当次快照与证据，选择基准和目标按 caseId 对齐。点击对比行可查看两侧输入、预期、环境和实际。 |
| 导出 | 从批次下载离线 HTML、版本化 JSON 和反馈 ZIP。已存对比可另行下载 JSON。 |

受控报告保存完整已采集输出，反馈 ZIP 附带受控样本。真实实例导出包含脱敏证据节选和附件摘要。结果位于 `results/runs/`，对比位于 `results/comparisons/`。每条用例独立持久化。重启会把未完成批次标为中断并保留已落盘用例。各服务实例使用各自的 `CLI_AUDITOR_RESULTS` 目录。

## 目标实例

以 [示例](connections.example.json) 创建同级 `connections.json`，或用 `CLI_AUDITOR_CONNECTIONS` 指向本地连接文件。只填地址、实例别名、测试 Agent 和凭据环境变量的名称。启动审核台时从现有 Shell 或秘密管理器提供该变量的值。公开的本机测试实例可以省略 `tokenEnv`。只读 Catalog 可以省略 `agent`。

在页面选择「真实实例 Smoke」与目标并确认运行范围，或者在服务已加载连接时执行：

```sh
CLI_AUDITOR_TARGET=local-dev CLI_AUDITOR_CONFIRM_INSTANCE=1 npm run test:instance
```

Smoke 先运行只读 Catalog，再以默认权限创建一条 Query Chat 并续聊，随后探测指定 Agent 的 `result_submit` 能力并创建一条 Execute Chat。当前 Smoke 无附件，Query 回读使用本例 Chat 和 Run 的实例 API。生成的真实会话保留供定位。

## 验证命令

| 命令 | 范围 |
| --- | --- |
| `npm test && npm run build` | 离线断言、调度、持久化、对比、导出、参数与 HTTP 合同，及前后端构建。 |
| `npm run test:integration` | 主机上的真实 CLI、受控整集、预期失败与取消验证。先启动本项目服务。 |
| `npm run test:integration:linux` | 使用本机已存在的 Linux ARM64 CLI 和 BusyBox 镜像，在无外网的临时容器执行受控整集。可用 `CLI_AUDITOR_LINUX_BINARY` 指定二进制。 |
| `npm run test:instance:isolated` | 启动实际 Platform 服务和独立测试 Agent，使用本机固定模型响应验收目录、Query 落盘与续聊、Execute 交卷。临时实例结束后清理自己的运行数据。 |
| `npm run test:instance` | 使用明确选择的真实连接和 Agent 运行 Smoke。 |
| `npm run test:browser` | Chrome 端到端测试、离线下载、六种视口、浅深色、键盘和粗指针。先启动本项目服务。 |

验收报告和截图默认生成至 `artifacts/`。浏览器默认使用 macOS Google Chrome，其他环境可指定 `CLI_AUDITOR_BROWSER`，或安装 Playwright Chromium。可以通过 `CLI_AUDITOR_URL` 指定测试所用的审核台地址。

macOS 受控整集会将命名 profile 标为待验收，因为该系统的 CLI 从用户应用配置目录读取 profile。Linux 验收使用容器内独立 XDG 配置目录。主动进程信号在 Unix 上采集，Windows 原生交互仍需实测。

## 用例维护

每个测试集有 `testset.json`、`cases.jsonl` 和可选 `samples/`。以稳定 ID 标识用例。断言在 runner 中按独立 JSON 路径求值。常用来源为 `process`、`json`、`events`、`requests`、`counts`、`identity`、`platformState` 和 `readback`。跨步骤引用仅使用该用例已绑定身份；`{{request}}` 每步生成独立请求标识。范例见 [实施方案](PLAN.md) 和 [协议用例集](testsets/cli-protocol/cases.jsonl)。
