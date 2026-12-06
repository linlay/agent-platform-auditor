# Git 工作区审批回归

在 shell-ast-auditor 目录运行 `node testsets/policy-git-regression/setup.mjs`。它在忽略的 `artifacts/git-review/` 下创建两个同名目录。任务目录没有自己的 `.git`，源码目录是独立 Git 仓库，包含本地 origin、main 分支、协议文档和两份已修改的字典。重复运行保留已有夹具。

在页面选择「Git 工作区审批回归」，将 `/project` 映射到 shell-ast-auditor 根目录并选「沿用用例设置」。项目应位于系统临时根与其他额外授权根之外。预审只分析用例命令；只有初始化夹具时会在夹具仓库中创建一次基线提交。

六组 Ask 与一组拆分后自动批准的命令保留了历史 callId。第 4 组的超时保存在同一条来源记录中。新增的两条工作区命令按用户给出的命令文本测试，其余三条比较外部读取、只读工作区及关闭可选锁后的策略。每条均可核对三个档位；默认选中 auto_approve。工作区内的 `git add && git commit` 在两个子命令分别通过时三档均放行。

预期采用发布默认策略、已识别的系统 Git 和干净 Git 配置。主机配置、外置 gitdir、hooks 或使用旧版解析器都会影响实测。外部仓库的无锁状态查询在此夹具仍有根外读取要求。生产 Run 显式授予的 hostAccess 读根超出了当前页面可设置的上下文。
