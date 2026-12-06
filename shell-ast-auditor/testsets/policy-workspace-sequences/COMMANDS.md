# Bash 工作区串行命令审批回归

六条 agent-webclient 命令覆盖 Jest、npm、Git 状态和本机只读诊断。

本文件由 `npm run catalog` 生成，修改命令请编辑同目录 JSONL，不手工维护此目录。

## bash.jsonl · 6 条

### policy.workspace.jest-script

macos · bash · bash-3.2 · 预期 valid

```text
node ./node_modules/jest/bin/jest.js --passWithNoTests --watchman=false src/features/composer/components/ComposerInput.holdToSpeak.test.tsx # 当前肯定在 workspace
```

精确命令参数预期：`[["node","./node_modules/jest/bin/jest.js","--passWithNoTests","--watchman=false","src/features/composer/components/ComposerInput.holdToSpeak.test.tsx"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：独立预审不含 Agent 级 Workspace 执行信任。Node 直接运行 Jest 脚本，按通用脚本规则判断。

### policy.workspace.npm-typecheck

macos · bash · bash-3.2 · 预期 valid

```text
npm run typecheck
```

精确命令参数预期：`[["npm","run","typecheck"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | allow |
| auto_approve | allow |
| full_access | allow |

预期依据：Host Bash 已核验 npm 11.12.1 和可编辑 Workspace 内的 package.json，typecheck 命中项目脚本授权。

### policy.workspace.npm-checks-and

macos · bash · bash-3.2 · 预期 valid

```text
npm run check:i18n && npm run check:boundaries
```

精确命令参数预期：`[["npm","run","check:i18n"],["npm","run","check:boundaries"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | allow |
| auto_approve | allow |
| full_access | allow |

预期依据：两个 npm 调用均通过项目脚本核验。简单前台字面命令由 Host Bash 逐段复核和启动，&& 保留短路。

### policy.workspace.npm-check-then-git-status

macos · bash · bash-3.2 · 预期 valid

```text
npm run check:boundaries; git status --porcelain
```

精确命令参数预期：`[["npm","run","check:boundaries"],["git","status","--porcelain"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | allow |
| auto_approve | allow |
| full_access | allow |

预期依据：npm 检查和 Git 状态查询分别核验。Git 的工作树、配置和可能刷新的索引都在已通过审查的范围内。

### policy.workspace.jest-then-npm

macos · bash · bash-3.2 · 预期 valid

```text
node ./node_modules/jest/bin/jest.js --passWithNoTests --watchman=false src/features/composer/components/ComposerInput.holdToSpeak.test.tsx src/features/composer/components/ComposerInput.test.ts && npm run typecheck
```

精确命令参数预期：`[["node","./node_modules/jest/bin/jest.js","--passWithNoTests","--watchman=false","src/features/composer/components/ComposerInput.holdToSpeak.test.tsx","src/features/composer/components/ComposerInput.test.ts"],["npm","run","typecheck"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：独立预审不含 Agent 级 Workspace 执行信任。直接执行 Jest 仍走通用脚本规则；带信任的生产 Run 可分别审查两段。

### policy.workspace.host-diagnostics

macos · bash · bash-3.2 · 预期 valid

```text
node -v; ls -a; lsof -nP -iTCP:5177 -sTCP:LISTEN || true
```

精确命令参数预期：`[["node","-v"],["ls","-a"],["lsof","-nP","-iTCP:5177","-sTCP:LISTEN"],["true"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | allow |
| auto_approve | allow |
| full_access | allow |

预期依据：系统 Node 的版本查询、Workspace 目录列表和系统 lsof 的 TCP 监听查询各自满足只读规则。
