# macOS 桌面开发命令审批回归

[命令目录](COMMANDS.md)收录 2026 年 12 月 7 日的 15 行命令和 12 月 8 日的 9 行命令，共 23 条独立命令、25 个用例。重复的 `node --check frontend/app.js` 共用一个 caseId。对应的 Windows 命令见 [PowerShell 5.1 和 7.6 审批回归](../policy-desktop-commands-windows/README.md)。按每行一条 Shell 输入处理，保留行内的管道、条件、重定向及 grep 模式。Chat 路径已脱敏。

在 Auditor 根目录运行 `node testsets/policy-desktop-commands/setup.mjs`，然后将页面中的 `/project` 映射到 Auditor 根目录，选择「沿用用例设置」。夹具在忽略的 `artifacts/desktop-commands` 下建立可编辑的独立 Git 工作区和相邻的模拟 Chat。文件仅用于入口和路径核验。测试只运行 Platform 预审。

三档预期使用 macOS Host Bash、可核验的系统 Node 22–25、npm 与 Git，以及独立预审的默认权限。夹具应位于系统临时目录等额外授权根之外。三条命令引用模拟 Chat，独立预审将其作为工作区外路径。真实 Run 若拥有该 Chat 的读写权限，TAP 输出与补丁等路径检查可以通过。独立预审缺少 Agent 的 `trustWorkspaceExecutables`，对两条 `node --check` 保留普通脚本审批预期。Platform 自 `6d6ac21c` 起支持在已信任可编辑工作区核验这两条语法检查的文件入口。

`cmp -s` 沿用已有 [cmp 只读比较](../policy-chat-approval-macos/COMMANDS.md#policychat-approvalmacoscompare-bytes) 的放行目标，覆盖静默比较和两个输出分支。两个输入均可读时，三档均直接放行。

系统 `xmllint --noout` 可以直接校验已授权的普通 UTF-8 SVG。这里的模拟 Chat 位于工作区外，独立预审按外部文件的读权限判定。复测当前 Chat 场景时，可把 `artifacts/desktop-commands/chat` 的绝对路径传给 shell-ast 的 `--chat-dir`。

12 月 8 日新增显式 Node 测试、架构与翻译检查、检索后运行测试、npm test、npx jest、npx tsc 和游戏测试的两种输出范围（前 60 行、末尾 40 行）。已有夹具也可再次运行 setup.mjs 补齐。普通可编辑工作区内的显式 Node 测试和两个命名 npm 脚本在三档直接放行。npm test 和缺少工作区本地依赖的 npx 调用在按需审批档询问，自动审批档记录自动批准，完全访问档放行。

setup.mjs 会在 artifacts/desktop-commands/npx-local 中离线安装两个仅供预审的本地测试包，由 npm 生成当前平台的实际入口；workspace 作为缺少本地依赖的对照。对两条 npx 命令分别使用用例自带的 Workspace 和 cwd。切换审批档位时请按夹具选取用例，以免覆盖工作区。已安装场景的三档放行是回归目标，未达到时报告会显示 mismatch。
