# macOS 桌面开发命令审批回归

23 条独立命令、25 个审批场景，覆盖 Git 暂存与提交、Node 检查与测试、npm 管道和 npx Jest/tsc、SVG 校验、文件比较和打印。

本文件由 `npm run catalog` 生成，修改命令请编辑同目录 JSONL，不手工维护此目录。

## bash.jsonl · 25 条

### policy.desktop.git-index

macos · bash · bash-3.2 · 预期 valid

```text
git apply --cached /project/artifacts/desktop-commands/chat/sidebar-indent-fix.patch && git diff --cached --stat && git diff --cached -- src/renderer/styles/navigation.css
```

精确命令参数预期：`[["git","diff","--cached","--stat"],["git","diff","--cached","--","src/renderer/styles/navigation.css"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | requires_approval |
| full_access | allow |

预期依据：补丁位于 Workspace 外的模拟 Chat。独立预审没有当前 Chat 授权，Git 还需核验仓库与 index 写入。

### policy.desktop.git-commit

macos · bash · bash-3.2 · 预期 valid

```text
git commit -m "fix(sidebar): 恢复项目与站点标题及项目行的缩进对齐" -m "主窗口壳层在 66718c2b 改为懒加载后，Collapse/index.css 晚于 navigation.css 注入， .Collapse-trigger 的 padding: 0 覆盖了同权重的分组标题与项目行内边距， 只有带专用高权重规则的对话标题幸免。这里用更高权重重新声明两处内边距。" && git log --oneline -1 && git status --porcelain -- src/renderer/styles/navigation.css
```

精确命令参数预期：`[["git","commit","-m","fix(sidebar): 恢复项目与站点标题及项目行的缩进对齐","-m","主窗口壳层在 66718c2b 改为懒加载后，Collapse/index.css 晚于 navigation.css 注入， .Collapse-trigger 的 padding: 0 覆盖了同权重的分组标题与项目行内边距， 只有带专用高权重规则的对话标题幸免。这里用更高权重重新声明两处内边距。"],["git","log","--oneline","-1"],["git","status","--porcelain","--","src/renderer/styles/navigation.css"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | allow |
| auto_approve | allow |
| full_access | allow |

预期依据：提交、查询提交和查看指定路径状态均在可编辑仓库内，且 Git 配置、hooks 和依赖可核验。

### policy.desktop.node-test-grep

macos · bash · bash-3.2 · 预期 valid

```text
node --test --test-concurrency=1 test/chat-work-panel.test.mjs test/renderer-build.test.mjs 2>&1 | grep -E "^# (tests|pass|fail)|^not ok|^ok [0-9]+ - .\*(external|webview|panel)" | head -60
```

精确命令参数预期：`[["node","--test","--test-concurrency=1","test/chat-work-panel.test.mjs","test/renderer-build.test.mjs"],["grep","-E","^# (tests|pass|fail)|^not ok|^ok [0-9]+ - .\\*(external|webview|panel)"],["head","-60"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | allow |
| auto_approve | allow |
| full_access | allow |

预期依据：已核验系统 Node 22–25 和两个显式工作区测试文件，输出交给只读 grep 与 head。

### policy.desktop.node-test-tail

macos · bash · bash-3.2 · 预期 valid

```text
node --test --test-concurrency=1 test/chat-work-panel.test.mjs test/renderer-build.test.mjs 2>&1 | tail -40
```

精确命令参数预期：`[["node","--test","--test-concurrency=1","test/chat-work-panel.test.mjs","test/renderer-build.test.mjs"],["tail","-40"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | allow |
| auto_approve | allow |
| full_access | allow |

预期依据：已核验系统 Node 22–25 和两个显式工作区测试文件，输出交给只读 tail。

### policy.desktop.node-test-tap

macos · bash · bash-3.2 · 预期 valid

```text
node --test --test-concurrency=1 --test-reporter=tap test/chat-work-panel.test.mjs test/renderer-build.test.mjs > "/project/artifacts/desktop-commands/chat/test-run.tap" 2>&1; grep -E "^(not ok|# (tests|pass|fail))" "/project/artifacts/desktop-commands/chat/test-run.tap" | head -40
```

精确命令参数预期：`[["node","--test","--test-concurrency=1","--test-reporter=tap","test/chat-work-panel.test.mjs","test/renderer-build.test.mjs"],["head","-40"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | requires_approval |
| full_access | allow |

预期依据：TAP 输出与 grep 回读都指向工作区外。模板故意将 Chat 留在独立预审授权根之外。

### policy.desktop.svg-check

macos · bash · bash-3.2 · 预期 valid

```text
xmllint --noout /project/artifacts/desktop-commands/chat/project-service-indicator.svg && echo SVG_OK
```

精确命令参数预期：`[["echo","SVG_OK"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：模拟 Chat 位于独立预审的可读范围外。按需审批档询问，自动审批档记录自动批准。带当前 Chat 读取授权的普通 SVG 可由系统 xmllint 直接校验。

### policy.desktop.node-check-backend

macos · bash · bash-3.2 · 预期 valid

```text
node --check backend/market.mjs
```

精确命令参数预期：`[["node","--check","backend/market.mjs"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：独立预审没有 Agent 的 trustWorkspaceExecutables。已授权的生产 Run 可核验工作区内的普通 Node 文件。

### policy.desktop.node-check-frontend

macos · bash · bash-3.2 · 预期 valid

```text
node --check frontend/app.js
```

精确命令参数预期：`[["node","--check","frontend/app.js"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：独立预审没有 Agent 的 trustWorkspaceExecutables。已授权的生产 Run 可核验工作区内的普通 Node 文件。

### policy.desktop.print

macos · bash · bash-3.2 · 预期 valid

```text
lp -d EPSON_L805_Series -o media=A4 -o fit-to-page -o page-left=0 -o page-right=0 -o page-top=0 -o page-bottom=0 print_p1.png print_p2.png
```

精确命令参数预期：`[["lp","-d","EPSON_L805_Series","-o","media=A4","-o","fit-to-page","-o","page-left=0","-o","page-right=0","-o","page-top=0","-o","page-bottom=0","print_p1.png","print_p2.png"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：lp 向指定打印队列提交作业，目前按通用程序审批。两个输入都在工作区内。

### policy.desktop.cmp

macos · bash · bash-3.2 · 预期 valid

```text
cmp -s frontend/icon.svg assets/icon.svg && echo same || echo different
```

精确命令参数预期：`[["cmp","-s","frontend/icon.svg","assets/icon.svg"],["echo","same"],["echo","different"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | allow |
| auto_approve | allow |
| full_access | allow |

预期依据：系统 cmp 对两份工作区文件分别检查读权限，三个档位均直接放行。

### policy.desktop.node-entry

macos · bash · bash-3.2 · 预期 valid

```text
node test
```

精确命令参数预期：`[["node","test"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：node test 使用路径入口。夹具中的 test 是目录，不能作为已核验的普通脚本文件。

### policy.desktop.npm-build-main-types

macos · bash · bash-3.2 · 预期 valid

```text
npm run build:main:types 2>&1 | tail -30
```

精确命令参数预期：`[["npm","run","build:main:types"],["tail","-30"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | allow |
| auto_approve | allow |
| full_access | allow |

预期依据：系统 npm、项目包与配置均可核验，脚本位于可编辑工作区，tail 仅读取管道。

### policy.desktop.npm-typecheck-renderer

macos · bash · bash-3.2 · 预期 valid

```text
npm run typecheck:renderer 2>&1 | tail -30
```

精确命令参数预期：`[["npm","run","typecheck:renderer"],["tail","-30"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | allow |
| auto_approve | allow |
| full_access | allow |

预期依据：系统 npm、项目包与配置均可核验，脚本位于可编辑工作区，tail 仅读取管道。

### policy.desktop.npm-i18n-keys

macos · bash · bash-3.2 · 预期 valid

```text
npm run i18n:keys 2>&1 | tail -30
```

精确命令参数预期：`[["npm","run","i18n:keys"],["tail","-30"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | allow |
| auto_approve | allow |
| full_access | allow |

预期依据：系统 npm、项目包与配置均可核验，脚本位于可编辑工作区，tail 仅读取管道。

### policy.desktop.node-sidebar-inspection

macos · bash · bash-3.2 · 预期 valid

```text
node --test test/sidebar-drop-inspection.test.mjs 2>&1 | tail -40
```

精确命令参数预期：`[["node","--test","test/sidebar-drop-inspection.test.mjs"],["tail","-40"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | allow |
| auto_approve | allow |
| full_access | allow |

预期依据：系统 Node 与显式工作区测试文件可核验，tail 仅读取合并后的输出。

### policy.desktop.npm-architecture

macos · bash · bash-3.2 · 预期 valid

```text
npm run architecture:check 2>&1 | tail -15
```

精确命令参数预期：`[["npm","run","architecture:check"],["tail","-15"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | allow |
| auto_approve | allow |
| full_access | allow |

预期依据：系统 npm 和可编辑工作区 package.json 中的 architecture:check 脚本可核验。

### policy.desktop.npm-i18n-check

macos · bash · bash-3.2 · 预期 valid

```text
npm run i18n:check 2>&1 | tail -20
```

精确命令参数预期：`[["npm","run","i18n:check"],["tail","-20"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | allow |
| auto_approve | allow |
| full_access | allow |

预期依据：系统 npm 和可编辑工作区 package.json 中的 i18n:check 脚本可核验。

### policy.desktop.grep-sidebar-suite

macos · bash · bash-3.2 · 预期 valid

```text
grep -rl "importDrop\\|inspectDrop\\|sidebar-drop" test qa 2>/dev/null; echo '--- run ---'; node --test test/marketplace.test.mjs test/sidebar-file-drop.test.mjs test/sidebar-drop-inspection.test.mjs 2>&1 | tail -25
```

精确命令参数预期：`[["grep","-rl","importDrop\\|inspectDrop\\|sidebar-drop","test","qa"],["echo","--- run ---"],["node","--test","test/marketplace.test.mjs","test/sidebar-file-drop.test.mjs","test/sidebar-drop-inspection.test.mjs"],["tail","-25"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | allow |
| auto_approve | allow |
| full_access | allow |

预期依据：grep 仅读取工作区 test 和 qa，错误流写入空设备，echo 打印分隔行，三个显式 Node 测试入口均可核验。

### policy.desktop.npm-test

macos · bash · bash-3.2 · 预期 valid

```text
npm test 2>&1 | tail -40
```

精确命令参数预期：`[["npm","test"],["tail","-40"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：npm test 触发包的测试生命周期。当前工作区包核验仅识别 npm run 和 npm run-script，本写法按通用程序审批。

### policy.desktop.node-game

macos · bash · bash-3.2 · 预期 valid

```text
node --test tests/game.test.mjs 2>&1 | sed -n 1,60p
```

精确命令参数预期：`[["node","--test","tests/game.test.mjs"],["sed","-n","1,60p"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | allow |
| auto_approve | allow |
| full_access | allow |

预期依据：系统 Node 与显式工作区游戏测试文件可核验，sed -n 1,60p 仅读取管道。

### policy.desktop.node-game-tail

macos · bash · bash-3.2 · 预期 valid

```text
node --test tests/game.test.mjs 2>&1 | tail -40
```

精确命令参数预期：`[["node","--test","tests/game.test.mjs"],["tail","-40"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | allow |
| auto_approve | allow |
| full_access | allow |

预期依据：系统 Node 与显式工作区游戏测试文件可核验，tail -40 只读取合并后的输出。

### policy.desktop.npx-jest-composer

macos · bash · bash-3.2 · 预期 valid

```text
npx jest src/features/composer/hooks/useComposerSend.test.ts src/features/composer/hooks/useSteerLifecycle.test.ts --silent 2>&1 | tail -20
```

精确命令参数预期：`[["npx","jest","src/features/composer/hooks/useComposerSend.test.ts","src/features/composer/hooks/useSteerLifecycle.test.ts","--silent"],["tail","-20"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | allow |
| auto_approve | allow |
| full_access | allow |

预期依据：免审目标：在可编辑工作区解析到由本地依赖安装的指定入口，参数和管道均可核验，无需取包。实际程序识别不足时应显式报告审批差异。

### policy.desktop.npx-tsc-noemit

macos · bash · bash-3.2 · 预期 valid

```text
npx tsc --noEmit 2>&1 | tail -20
```

精确命令参数预期：`[["npx","tsc","--noEmit"],["tail","-20"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | allow |
| auto_approve | allow |
| full_access | allow |

预期依据：免审目标：在可编辑工作区解析到由本地依赖安装的指定入口，参数和管道均可核验，无需取包。实际程序识别不足时应显式报告审批差异。

### policy.desktop.npx-jest-composer-missing-local

macos · bash · bash-3.2 · 预期 valid

```text
npx jest src/features/composer/hooks/useComposerSend.test.ts src/features/composer/hooks/useSteerLifecycle.test.ts --silent 2>&1 | tail -20
```

精确命令参数预期：`[["npx","jest","src/features/composer/hooks/useComposerSend.test.ts","src/features/composer/hooks/useSteerLifecycle.test.ts","--silent"],["tail","-20"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：工作区没有安装该工具。npx 可能选择区外程序或下载到缓存，按档位审批。

### policy.desktop.npx-tsc-noemit-missing-local

macos · bash · bash-3.2 · 预期 valid

```text
npx tsc --noEmit 2>&1 | tail -20
```

精确命令参数预期：`[["npx","tsc","--noEmit"],["tail","-20"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：工作区没有安装该工具。npx 可能选择区外程序或下载到缓存，按档位审批。
