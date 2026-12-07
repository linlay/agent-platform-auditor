# Windows 桌面开发命令审批回归

[命令目录](COMMANDS.md)覆盖与 [macOS 桌面开发集](../policy-desktop-commands/README.md) 对应的 25 个场景。Windows PowerShell 5.1 和 PowerShell 7.6 各 25 条。每条保留来源 caseId，并对程序、参数和管道各段写出字面 argv 预期。

| 场景 | Windows 适配 |
| --- | --- |
| Git 暂存补丁、两次 diff，以及 commit、log、status | 5.1 逐次检查 `$LASTEXITCODE`，7.6 使用 `&&`。保留两段提交说明和路径分隔参数 `--`。 |
| Node 检查与测试 | 覆盖两个语法检查文件、显式测试文件、合并标准错误、TAP 文件写入和回读，以及目录入口 `node test`。 |
| npm 脚本和测试 | 保留 npm run、npm test、npx jest 和 npx tsc，通过 Select-Object -Last 读取指定行数。 |
| 检索后运行测试、游戏测试输出 | findstr.exe 在 test 和 qa 中递归列出匹配文件，随后运行三个显式测试。游戏测试分别保留前 60 行或末尾 40 行输出。 |
| SVG、图标比较和两张 PNG 打印 | 假定另装 `xmllint.exe`，使用系统 `fc.exe /B` 逐字节比较，打印调用依赖 PNG 文件关联的 `PrintTo` 动词与命名队列。纸张、边距和缩放取决于 Windows 打印程序与驱动。 |

条件链、二进制比较和文件关联的依据见 [PowerShell 条件管道](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_pipeline_chain_operators)、[fc.exe](https://learn.microsoft.com/en-us/windows-server/administration/windows-commands/fc) 和 [Windows 打印动词](https://learn.microsoft.com/en-us/windows/win32/shell/context)。

## 运行条件

在 Auditor 根目录运行 `node testsets/policy-desktop-commands/setup.mjs`。页面中将 `/project` 映射到 Auditor 根目录，沿用用例设置。两个平台共用相同夹具目录。相邻的 `chat` 目录用于验证工作区外读写，整个夹具应位于额外授权根以外。样本只送入解析器和预审器。

40 条 Node、TAP、npm 和 npx 用例有三档目标预期，前提为系统 Node、常规 npm 安装、可编辑夹具、默认权限和独立预审。独立预审没有 Agent 的工作区执行信任。其余 10 条 Git、XML、二进制比较和打印用例校验参数并保存 Windows Host 的实际审批判断。Git 仓库、有效配置、程序解析结果和本机关联均可能改变裁决。

macOS 可选择「只解析」复核全部语法与参数。Windows 原生审批验收需记录实际 Shell 可执行文件和版本。Auditor 的 7.6 用例映射到当前 CLI 的 `pwsh-7.4+` 语法 profile。`--profile` 只选择解析语法，独立 CLI 在 Windows 默认选择 `powershell.exe`。核验 Core 7.6 的审批时，请使用实际安装的 7.6 `pwsh.exe`，在传给 `shell-ast --tools-config` 的工具配置中显式设置 `bash.shell-executable`，并传入同一工作区和 cwd。

setup.mjs 会在 artifacts/desktop-commands/npx-local 中离线安装两个仅供预审的本地测试包，由 npm 生成当前平台的实际入口；workspace 作为缺少本地依赖的对照。对两条 npx 命令分别使用用例自带的 Workspace 和 cwd。切换审批档位时请按夹具选取用例，以免覆盖工作区。已安装场景的三档放行是回归目标，未达到时报告会显示 mismatch。
