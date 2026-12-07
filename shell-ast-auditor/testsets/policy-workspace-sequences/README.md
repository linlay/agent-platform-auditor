# Bash 工作区串行命令审批回归

[命令目录](COMMANDS.md)保留六条 `agent-webclient` 工作区命令，覆盖 npm 单条和串行调用、npm 后读取 Git 状态、直接运行 Jest、Jest 后执行 npm，以及本机只读诊断。三档预期使用发布默认权限与已支持逐段审查的 Platform `shell-ast`。

在 macOS 上启动 Auditor，将 `/project` 映射到本机 `agent-webclient` 仓库根目录，选择「沿用用例设置」。使用默认 Host Bash 启动模板，Workspace 可编辑，安装项目依赖，并让 Platform 的 PATH 解析到已核验的系统 `node`、`npm`、`git` 和 `lsof`。本机预审使用 Node 25.9.0 与 npm 11.12.1。npm 需要能核验安装和配置，Git 需要能核验本地仓库和依赖。预审只读取命令和环境证据。

独立 `shell-ast` 没有输入 Agent 级 `trustWorkspaceExecutables` 的参数，因此两条直接运行 Jest 的用例记录通用脚本审批。新建原生编程智能体默认开启该开关。在生产 Run 中，实际 Jest 入口在可编辑 Workspace 内且通过身份核验时，可直接放行；后续 npm 调用按自身条件审查。

另外两条命令沿用已有用例的稳定 ID。

- `git add … && git commit …` 使用 Git 夹具中的 [policy.git.ws-add-commit](../policy-git-regression/COMMANDS.md#policygitws-add-commit)。两段分别通过时，三档均放行。
- `git push origin main` 使用核心集中的 [bash.git-push.macos32](../shell-core/COMMANDS.md#bashgit-pushmacos32) 覆盖同一远端修改规则。默认询问和自动批准档均要求人工确认。

## Windows 语法对照

Windows 核心集的 [Jest 对照用例](../windows-core/COMMANDS.md#powershellhost-reviewnode-jestps51)包含单条 Jest 命令的两版对照，以及 Jest 后运行 `npm run typecheck` 的三条对照。PowerShell 7.6 支持 `&&`，5.1 的同一输入预期为语法无效，另有使用 `if ($LASTEXITCODE -eq 0)` 的有效写法。现有 Windows HITL 集已覆盖两版 `node --version`，沿用该版本查询用例。

Windows 对照只断言诊断解析和字面参数，实际审批和执行需 Windows 实机验证。
