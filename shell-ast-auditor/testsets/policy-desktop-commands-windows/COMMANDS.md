# Windows 桌面开发命令审批回归

Git、Node、npm、npx Jest/tsc、SVG 校验、二进制比较及图片打印的 23 组开发命令，含本地与缺失依赖两个 npx 对照场景，共 25 组。每组含 PowerShell 5.1 和 7.6 两条预审用例。

本文件由 `npm run catalog` 生成，修改命令请编辑同目录 JSONL，不手工维护此目录。

## powershell.jsonl · 50 条

### policy.desktop-windows.git-index.ps51

windows · powershell · windows-powershell-5.1 · 预期 valid

```text
git apply --cached '..\chat\sidebar-indent-fix.patch'; if ($LASTEXITCODE -eq 0) { git diff --cached --stat; if ($LASTEXITCODE -eq 0) { git diff --cached '--' '.\src\renderer\styles\navigation.css' } }
```

精确命令参数预期：`[["git","apply","--cached","..\\chat\\sidebar-indent-fix.patch"],["git","diff","--cached","--stat"],["git","diff","--cached","--",".\\src\\renderer\\styles\\navigation.css"]]`

### policy.desktop-windows.git-index.ps76

windows · powershell · pwsh-7.6 · 预期 valid

```text
git apply --cached '..\chat\sidebar-indent-fix.patch' && git diff --cached --stat && git diff --cached '--' '.\src\renderer\styles\navigation.css'
```

精确命令参数预期：`[["git","apply","--cached","..\\chat\\sidebar-indent-fix.patch"],["git","diff","--cached","--stat"],["git","diff","--cached","--",".\\src\\renderer\\styles\\navigation.css"]]`

### policy.desktop-windows.git-commit.ps51

windows · powershell · windows-powershell-5.1 · 预期 valid

```text
git commit -m 'fix(sidebar): 恢复项目与站点标题及项目行的缩进对齐' -m '主窗口壳层在 66718c2b 改为懒加载后，Collapse/index.css 晚于 navigation.css 注入， .Collapse-trigger 的 padding: 0 覆盖了同权重的分组标题与项目行内边距， 只有带专用高权重规则的对话标题幸免。这里用更高权重重新声明两处内边距。'; if ($LASTEXITCODE -eq 0) { git log --oneline -1; if ($LASTEXITCODE -eq 0) { git status --porcelain '--' '.\src\renderer\styles\navigation.css' } }
```

精确命令参数预期：`[["git","commit","-m","fix(sidebar): 恢复项目与站点标题及项目行的缩进对齐","-m","主窗口壳层在 66718c2b 改为懒加载后，Collapse/index.css 晚于 navigation.css 注入， .Collapse-trigger 的 padding: 0 覆盖了同权重的分组标题与项目行内边距， 只有带专用高权重规则的对话标题幸免。这里用更高权重重新声明两处内边距。"],["git","log","--oneline","-1"],["git","status","--porcelain","--",".\\src\\renderer\\styles\\navigation.css"]]`

### policy.desktop-windows.git-commit.ps76

windows · powershell · pwsh-7.6 · 预期 valid

```text
git commit -m 'fix(sidebar): 恢复项目与站点标题及项目行的缩进对齐' -m '主窗口壳层在 66718c2b 改为懒加载后，Collapse/index.css 晚于 navigation.css 注入， .Collapse-trigger 的 padding: 0 覆盖了同权重的分组标题与项目行内边距， 只有带专用高权重规则的对话标题幸免。这里用更高权重重新声明两处内边距。' && git log --oneline -1 && git status --porcelain '--' '.\src\renderer\styles\navigation.css'
```

精确命令参数预期：`[["git","commit","-m","fix(sidebar): 恢复项目与站点标题及项目行的缩进对齐","-m","主窗口壳层在 66718c2b 改为懒加载后，Collapse/index.css 晚于 navigation.css 注入， .Collapse-trigger 的 padding: 0 覆盖了同权重的分组标题与项目行内边距， 只有带专用高权重规则的对话标题幸免。这里用更高权重重新声明两处内边距。"],["git","log","--oneline","-1"],["git","status","--porcelain","--",".\\src\\renderer\\styles\\navigation.css"]]`

### policy.desktop-windows.node-test-grep.ps51

windows · powershell · windows-powershell-5.1 · 预期 valid

```text
node --test --test-concurrency=1 '.\test\chat-work-panel.test.mjs' '.\test\renderer-build.test.mjs' 2>&1 | Select-String -Pattern '^# (tests|pass|fail)|^not ok|^ok [0-9]+ - .\*(external|webview|panel)' | Select-Object -First 60
```

精确命令参数预期：`[["node","--test","--test-concurrency=1",".\\test\\chat-work-panel.test.mjs",".\\test\\renderer-build.test.mjs"],["Select-String","-Pattern","^# (tests|pass|fail)|^not ok|^ok [0-9]+ - .\\*(external|webview|panel)"],["Select-Object","-First","60"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：系统 Node 的显式测试文件位于工作区内。PowerShell 对未证明的解释器输出管道和流合并适用复杂命令策略。

### policy.desktop-windows.node-test-grep.ps76

windows · powershell · pwsh-7.6 · 预期 valid

```text
node --test --test-concurrency=1 '.\test\chat-work-panel.test.mjs' '.\test\renderer-build.test.mjs' 2>&1 | Select-String -Pattern '^# (tests|pass|fail)|^not ok|^ok [0-9]+ - .\*(external|webview|panel)' | Select-Object -First 60
```

精确命令参数预期：`[["node","--test","--test-concurrency=1",".\\test\\chat-work-panel.test.mjs",".\\test\\renderer-build.test.mjs"],["Select-String","-Pattern","^# (tests|pass|fail)|^not ok|^ok [0-9]+ - .\\*(external|webview|panel)"],["Select-Object","-First","60"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：系统 Node 的显式测试文件位于工作区内。PowerShell 对未证明的解释器输出管道和流合并适用复杂命令策略。

### policy.desktop-windows.node-test-tail.ps51

windows · powershell · windows-powershell-5.1 · 预期 valid

```text
node --test --test-concurrency=1 '.\test\chat-work-panel.test.mjs' '.\test\renderer-build.test.mjs' 2>&1 | Select-Object -Last 40
```

精确命令参数预期：`[["node","--test","--test-concurrency=1",".\\test\\chat-work-panel.test.mjs",".\\test\\renderer-build.test.mjs"],["Select-Object","-Last","40"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：系统 Node 的显式测试文件位于工作区内。PowerShell 对未证明的解释器输出管道和流合并适用复杂命令策略。

### policy.desktop-windows.node-test-tail.ps76

windows · powershell · pwsh-7.6 · 预期 valid

```text
node --test --test-concurrency=1 '.\test\chat-work-panel.test.mjs' '.\test\renderer-build.test.mjs' 2>&1 | Select-Object -Last 40
```

精确命令参数预期：`[["node","--test","--test-concurrency=1",".\\test\\chat-work-panel.test.mjs",".\\test\\renderer-build.test.mjs"],["Select-Object","-Last","40"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：系统 Node 的显式测试文件位于工作区内。PowerShell 对未证明的解释器输出管道和流合并适用复杂命令策略。

### policy.desktop-windows.node-test-tap.ps51

windows · powershell · windows-powershell-5.1 · 预期 valid

```text
node --test --test-concurrency=1 --test-reporter=tap '.\test\chat-work-panel.test.mjs' '.\test\renderer-build.test.mjs' > '..\chat\test-run.tap' 2>&1; Select-String -LiteralPath '..\chat\test-run.tap' -Pattern '^(not ok|# (tests|pass|fail))' | Select-Object -First 40
```

精确命令参数预期：`[["node","--test","--test-concurrency=1","--test-reporter=tap",".\\test\\chat-work-panel.test.mjs",".\\test\\renderer-build.test.mjs"],["Select-String","-LiteralPath","..\\chat\\test-run.tap","-Pattern","^(not ok|# (tests|pass|fail))"],["Select-Object","-First","40"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | requires_approval |
| full_access | allow |

预期依据：目标预期依据授权根外写入策略。TAP 位于相邻 Chat，工作区没有该目录的读写授权。复杂重定向导致的偏离应在 Windows 预审中可见。

### policy.desktop-windows.node-test-tap.ps76

windows · powershell · pwsh-7.6 · 预期 valid

```text
node --test --test-concurrency=1 --test-reporter=tap '.\test\chat-work-panel.test.mjs' '.\test\renderer-build.test.mjs' > '..\chat\test-run.tap' 2>&1; Select-String -LiteralPath '..\chat\test-run.tap' -Pattern '^(not ok|# (tests|pass|fail))' | Select-Object -First 40
```

精确命令参数预期：`[["node","--test","--test-concurrency=1","--test-reporter=tap",".\\test\\chat-work-panel.test.mjs",".\\test\\renderer-build.test.mjs"],["Select-String","-LiteralPath","..\\chat\\test-run.tap","-Pattern","^(not ok|# (tests|pass|fail))"],["Select-Object","-First","40"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | requires_approval |
| full_access | allow |

预期依据：目标预期依据授权根外写入策略。TAP 位于相邻 Chat，工作区没有该目录的读写授权。复杂重定向导致的偏离应在 Windows 预审中可见。

### policy.desktop-windows.svg-check.ps51

windows · powershell · windows-powershell-5.1 · 预期 valid

```text
xmllint.exe --noout '..\chat\project-service-indicator.svg'; if ($LASTEXITCODE -eq 0) { Write-Output SVG_OK }
```

精确命令参数预期：`[["xmllint.exe","--noout","..\\chat\\project-service-indicator.svg"],["Write-Output","SVG_OK"]]`

### policy.desktop-windows.svg-check.ps76

windows · powershell · pwsh-7.6 · 预期 valid

```text
xmllint.exe --noout '..\chat\project-service-indicator.svg' && Write-Output SVG_OK
```

精确命令参数预期：`[["xmllint.exe","--noout","..\\chat\\project-service-indicator.svg"],["Write-Output","SVG_OK"]]`

### policy.desktop-windows.node-check-backend.ps51

windows · powershell · windows-powershell-5.1 · 预期 valid

```text
node --check '.\backend\market.mjs'
```

精确命令参数预期：`[["node","--check",".\\backend\\market.mjs"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：独立预审没有 Agent 级工作区执行信任。已核验的系统 Node 对现存普通工作区文件使用通用脚本审批。

### policy.desktop-windows.node-check-backend.ps76

windows · powershell · pwsh-7.6 · 预期 valid

```text
node --check '.\backend\market.mjs'
```

精确命令参数预期：`[["node","--check",".\\backend\\market.mjs"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：独立预审没有 Agent 级工作区执行信任。已核验的系统 Node 对现存普通工作区文件使用通用脚本审批。

### policy.desktop-windows.node-check-frontend.ps51

windows · powershell · windows-powershell-5.1 · 预期 valid

```text
node --check '.\frontend\app.js'
```

精确命令参数预期：`[["node","--check",".\\frontend\\app.js"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：独立预审没有 Agent 级工作区执行信任。已核验的系统 Node 对现存普通工作区文件使用通用脚本审批。

### policy.desktop-windows.node-check-frontend.ps76

windows · powershell · pwsh-7.6 · 预期 valid

```text
node --check '.\frontend\app.js'
```

精确命令参数预期：`[["node","--check",".\\frontend\\app.js"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：独立预审没有 Agent 级工作区执行信任。已核验的系统 Node 对现存普通工作区文件使用通用脚本审批。

### policy.desktop-windows.print.ps51

windows · powershell · windows-powershell-5.1 · 预期 valid

```text
Start-Process -FilePath '.\print_p1.png' -Verb PrintTo -ArgumentList EPSON_L805_Series; Start-Process -FilePath '.\print_p2.png' -Verb PrintTo -ArgumentList EPSON_L805_Series
```

精确命令参数预期：`[["Start-Process","-FilePath",".\\print_p1.png","-Verb","PrintTo","-ArgumentList","EPSON_L805_Series"],["Start-Process","-FilePath",".\\print_p2.png","-Verb","PrintTo","-ArgumentList","EPSON_L805_Series"]]`

### policy.desktop-windows.print.ps76

windows · powershell · pwsh-7.6 · 预期 valid

```text
Start-Process -FilePath '.\print_p1.png' -Verb PrintTo -ArgumentList EPSON_L805_Series; Start-Process -FilePath '.\print_p2.png' -Verb PrintTo -ArgumentList EPSON_L805_Series
```

精确命令参数预期：`[["Start-Process","-FilePath",".\\print_p1.png","-Verb","PrintTo","-ArgumentList","EPSON_L805_Series"],["Start-Process","-FilePath",".\\print_p2.png","-Verb","PrintTo","-ArgumentList","EPSON_L805_Series"]]`

### policy.desktop-windows.cmp.ps51

windows · powershell · windows-powershell-5.1 · 预期 valid

```text
fc.exe /B '.\frontend\icon.svg' '.\assets\icon.svg' | Out-Null; if ($LASTEXITCODE -eq 0) { Write-Output same } else { Write-Output different }
```

精确命令参数预期：`[["fc.exe","/B",".\\frontend\\icon.svg",".\\assets\\icon.svg"],["Out-Null"],["Write-Output","same"],["Write-Output","different"]]`

### policy.desktop-windows.cmp.ps76

windows · powershell · pwsh-7.6 · 预期 valid

```text
fc.exe /B '.\frontend\icon.svg' '.\assets\icon.svg' | Out-Null; if ($LASTEXITCODE -eq 0) { Write-Output same } else { Write-Output different }
```

精确命令参数预期：`[["fc.exe","/B",".\\frontend\\icon.svg",".\\assets\\icon.svg"],["Out-Null"],["Write-Output","same"],["Write-Output","different"]]`

### policy.desktop-windows.node-entry.ps51

windows · powershell · windows-powershell-5.1 · 预期 valid

```text
node test
```

精确命令参数预期：`[["node","test"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：test 在夹具内是目录。PowerShell 审查要求脚本入口为现存普通文件，未证明时采用复杂命令策略。

### policy.desktop-windows.node-entry.ps76

windows · powershell · pwsh-7.6 · 预期 valid

```text
node test
```

精确命令参数预期：`[["node","test"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：test 在夹具内是目录。PowerShell 审查要求脚本入口为现存普通文件，未证明时采用复杂命令策略。

### policy.desktop-windows.npm-build-main-types.ps51

windows · powershell · windows-powershell-5.1 · 预期 valid

```text
npm run build:main:types 2>&1 | Select-Object -Last 30
```

精确命令参数预期：`[["npm","run","build:main:types"],["Select-Object","-Last","30"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：普通 Windows npm 安装、工作区 package.json 和可编辑根。带 2>&1 的 npm 输出管道按 PowerShell 未证明的原生命令或复杂语法处理。

### policy.desktop-windows.npm-build-main-types.ps76

windows · powershell · pwsh-7.6 · 预期 valid

```text
npm run build:main:types 2>&1 | Select-Object -Last 30
```

精确命令参数预期：`[["npm","run","build:main:types"],["Select-Object","-Last","30"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：普通 Windows npm 安装、工作区 package.json 和可编辑根。带 2>&1 的 npm 输出管道按 PowerShell 未证明的原生命令或复杂语法处理。

### policy.desktop-windows.npm-typecheck-renderer.ps51

windows · powershell · windows-powershell-5.1 · 预期 valid

```text
npm run typecheck:renderer 2>&1 | Select-Object -Last 30
```

精确命令参数预期：`[["npm","run","typecheck:renderer"],["Select-Object","-Last","30"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：普通 Windows npm 安装、工作区 package.json 和可编辑根。带 2>&1 的 npm 输出管道按 PowerShell 未证明的原生命令或复杂语法处理。

### policy.desktop-windows.npm-typecheck-renderer.ps76

windows · powershell · pwsh-7.6 · 预期 valid

```text
npm run typecheck:renderer 2>&1 | Select-Object -Last 30
```

精确命令参数预期：`[["npm","run","typecheck:renderer"],["Select-Object","-Last","30"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：普通 Windows npm 安装、工作区 package.json 和可编辑根。带 2>&1 的 npm 输出管道按 PowerShell 未证明的原生命令或复杂语法处理。

### policy.desktop-windows.npm-i18n-keys.ps51

windows · powershell · windows-powershell-5.1 · 预期 valid

```text
npm run i18n:keys 2>&1 | Select-Object -Last 30
```

精确命令参数预期：`[["npm","run","i18n:keys"],["Select-Object","-Last","30"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：普通 Windows npm 安装、工作区 package.json 和可编辑根。带 2>&1 的 npm 输出管道按 PowerShell 未证明的原生命令或复杂语法处理。

### policy.desktop-windows.npm-i18n-keys.ps76

windows · powershell · pwsh-7.6 · 预期 valid

```text
npm run i18n:keys 2>&1 | Select-Object -Last 30
```

精确命令参数预期：`[["npm","run","i18n:keys"],["Select-Object","-Last","30"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：普通 Windows npm 安装、工作区 package.json 和可编辑根。带 2>&1 的 npm 输出管道按 PowerShell 未证明的原生命令或复杂语法处理。

### policy.desktop-windows.node-sidebar-inspection.ps51

windows · powershell · windows-powershell-5.1 · 预期 valid

```text
node --test '.\test\sidebar-drop-inspection.test.mjs' 2>&1 | Select-Object -Last 40
```

精确命令参数预期：`[["node","--test",".\\test\\sidebar-drop-inspection.test.mjs"],["Select-Object","-Last","40"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：系统 Node 或常规 npm 安装、可编辑夹具及默认权限。带流合并的原生命令管道沿用对应 PowerShell profile 的复杂命令审批目标，实测需要 Windows Host。

### policy.desktop-windows.node-sidebar-inspection.ps76

windows · powershell · pwsh-7.6 · 预期 valid

```text
node --test '.\test\sidebar-drop-inspection.test.mjs' 2>&1 | Select-Object -Last 40
```

精确命令参数预期：`[["node","--test",".\\test\\sidebar-drop-inspection.test.mjs"],["Select-Object","-Last","40"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：系统 Node 或常规 npm 安装、可编辑夹具及默认权限。带流合并的原生命令管道沿用对应 PowerShell profile 的复杂命令审批目标，实测需要 Windows Host。

### policy.desktop-windows.npm-architecture.ps51

windows · powershell · windows-powershell-5.1 · 预期 valid

```text
npm run architecture:check 2>&1 | Select-Object -Last 15
```

精确命令参数预期：`[["npm","run","architecture:check"],["Select-Object","-Last","15"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：系统 Node 或常规 npm 安装、可编辑夹具及默认权限。带流合并的原生命令管道沿用对应 PowerShell profile 的复杂命令审批目标，实测需要 Windows Host。

### policy.desktop-windows.npm-architecture.ps76

windows · powershell · pwsh-7.6 · 预期 valid

```text
npm run architecture:check 2>&1 | Select-Object -Last 15
```

精确命令参数预期：`[["npm","run","architecture:check"],["Select-Object","-Last","15"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：系统 Node 或常规 npm 安装、可编辑夹具及默认权限。带流合并的原生命令管道沿用对应 PowerShell profile 的复杂命令审批目标，实测需要 Windows Host。

### policy.desktop-windows.npm-i18n-check.ps51

windows · powershell · windows-powershell-5.1 · 预期 valid

```text
npm run i18n:check 2>&1 | Select-Object -Last 20
```

精确命令参数预期：`[["npm","run","i18n:check"],["Select-Object","-Last","20"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：系统 Node 或常规 npm 安装、可编辑夹具及默认权限。带流合并的原生命令管道沿用对应 PowerShell profile 的复杂命令审批目标，实测需要 Windows Host。

### policy.desktop-windows.npm-i18n-check.ps76

windows · powershell · pwsh-7.6 · 预期 valid

```text
npm run i18n:check 2>&1 | Select-Object -Last 20
```

精确命令参数预期：`[["npm","run","i18n:check"],["Select-Object","-Last","20"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：系统 Node 或常规 npm 安装、可编辑夹具及默认权限。带流合并的原生命令管道沿用对应 PowerShell profile 的复杂命令审批目标，实测需要 Windows Host。

### policy.desktop-windows.grep-sidebar-suite.ps51

windows · powershell · windows-powershell-5.1 · 预期 valid

```text
findstr.exe /S /M /L /C:importDrop /C:inspectDrop /C:sidebar-drop 'test\*' 'qa\*' 2>$null; Write-Output '--- run ---'; node --test '.\test\marketplace.test.mjs' '.\test\sidebar-file-drop.test.mjs' '.\test\sidebar-drop-inspection.test.mjs' 2>&1 | Select-Object -Last 25
```

精确命令参数预期：`[["findstr.exe","/S","/M","/L","/C:importDrop","/C:inspectDrop","/C:sidebar-drop","test\\*","qa\\*"],["Write-Output","--- run ---"],["node","--test",".\\test\\marketplace.test.mjs",".\\test\\sidebar-file-drop.test.mjs",".\\test\\sidebar-drop-inspection.test.mjs"],["Select-Object","-Last","25"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：系统 Node 或常规 npm 安装、可编辑夹具及默认权限。带流合并的原生命令管道沿用对应 PowerShell profile 的复杂命令审批目标，实测需要 Windows Host。

### policy.desktop-windows.grep-sidebar-suite.ps76

windows · powershell · pwsh-7.6 · 预期 valid

```text
findstr.exe /S /M /L /C:importDrop /C:inspectDrop /C:sidebar-drop 'test\*' 'qa\*' 2>$null; Write-Output '--- run ---'; node --test '.\test\marketplace.test.mjs' '.\test\sidebar-file-drop.test.mjs' '.\test\sidebar-drop-inspection.test.mjs' 2>&1 | Select-Object -Last 25
```

精确命令参数预期：`[["findstr.exe","/S","/M","/L","/C:importDrop","/C:inspectDrop","/C:sidebar-drop","test\\*","qa\\*"],["Write-Output","--- run ---"],["node","--test",".\\test\\marketplace.test.mjs",".\\test\\sidebar-file-drop.test.mjs",".\\test\\sidebar-drop-inspection.test.mjs"],["Select-Object","-Last","25"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：系统 Node 或常规 npm 安装、可编辑夹具及默认权限。带流合并的原生命令管道沿用对应 PowerShell profile 的复杂命令审批目标，实测需要 Windows Host。

### policy.desktop-windows.npm-test.ps51

windows · powershell · windows-powershell-5.1 · 预期 valid

```text
npm test 2>&1 | Select-Object -Last 40
```

精确命令参数预期：`[["npm","test"],["Select-Object","-Last","40"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：系统 Node 或常规 npm 安装、可编辑夹具及默认权限。带流合并的原生命令管道沿用对应 PowerShell profile 的复杂命令审批目标，实测需要 Windows Host。

### policy.desktop-windows.npm-test.ps76

windows · powershell · pwsh-7.6 · 预期 valid

```text
npm test 2>&1 | Select-Object -Last 40
```

精确命令参数预期：`[["npm","test"],["Select-Object","-Last","40"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：系统 Node 或常规 npm 安装、可编辑夹具及默认权限。带流合并的原生命令管道沿用对应 PowerShell profile 的复杂命令审批目标，实测需要 Windows Host。

### policy.desktop-windows.node-game.ps51

windows · powershell · windows-powershell-5.1 · 预期 valid

```text
node --test '.\tests\game.test.mjs' 2>&1 | Select-Object -First 60
```

精确命令参数预期：`[["node","--test",".\\tests\\game.test.mjs"],["Select-Object","-First","60"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：系统 Node 或常规 npm 安装、可编辑夹具及默认权限。带流合并的原生命令管道沿用对应 PowerShell profile 的复杂命令审批目标，实测需要 Windows Host。

### policy.desktop-windows.node-game.ps76

windows · powershell · pwsh-7.6 · 预期 valid

```text
node --test '.\tests\game.test.mjs' 2>&1 | Select-Object -First 60
```

精确命令参数预期：`[["node","--test",".\\tests\\game.test.mjs"],["Select-Object","-First","60"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：系统 Node 或常规 npm 安装、可编辑夹具及默认权限。带流合并的原生命令管道沿用对应 PowerShell profile 的复杂命令审批目标，实测需要 Windows Host。

### policy.desktop-windows.node-game-tail.ps51

windows · powershell · windows-powershell-5.1 · 预期 valid

```text
node --test '.\tests\game.test.mjs' 2>&1 | Select-Object -Last 40
```

精确命令参数预期：`[["node","--test",".\\tests\\game.test.mjs"],["Select-Object","-Last","40"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：系统 Node 或常规 npm 安装、可编辑夹具及默认权限。带流合并的原生命令管道沿用对应 PowerShell profile 的复杂命令审批目标，实测需要 Windows Host。

### policy.desktop-windows.node-game-tail.ps76

windows · powershell · pwsh-7.6 · 预期 valid

```text
node --test '.\tests\game.test.mjs' 2>&1 | Select-Object -Last 40
```

精确命令参数预期：`[["node","--test",".\\tests\\game.test.mjs"],["Select-Object","-Last","40"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：系统 Node 或常规 npm 安装、可编辑夹具及默认权限。带流合并的原生命令管道沿用对应 PowerShell profile 的复杂命令审批目标，实测需要 Windows Host。

### policy.desktop-windows.npx-jest-composer.ps51

windows · powershell · windows-powershell-5.1 · 预期 valid

```text
npx jest '.\src\features\composer\hooks\useComposerSend.test.ts' '.\src\features\composer\hooks\useSteerLifecycle.test.ts' --silent 2>&1 | Select-Object -Last 20
```

精确命令参数预期：`[["npx","jest",".\\src\\features\\composer\\hooks\\useComposerSend.test.ts",".\\src\\features\\composer\\hooks\\useSteerLifecycle.test.ts","--silent"],["Select-Object","-Last","20"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | allow |
| auto_approve | allow |
| full_access | allow |

预期依据：免审目标：在可编辑工作区解析到由本地依赖安装的指定入口，参数和管道均可核验，无需取包。实际程序识别不足时应显式报告审批差异。

### policy.desktop-windows.npx-jest-composer.ps76

windows · powershell · pwsh-7.6 · 预期 valid

```text
npx jest '.\src\features\composer\hooks\useComposerSend.test.ts' '.\src\features\composer\hooks\useSteerLifecycle.test.ts' --silent 2>&1 | Select-Object -Last 20
```

精确命令参数预期：`[["npx","jest",".\\src\\features\\composer\\hooks\\useComposerSend.test.ts",".\\src\\features\\composer\\hooks\\useSteerLifecycle.test.ts","--silent"],["Select-Object","-Last","20"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | allow |
| auto_approve | allow |
| full_access | allow |

预期依据：免审目标：在可编辑工作区解析到由本地依赖安装的指定入口，参数和管道均可核验，无需取包。实际程序识别不足时应显式报告审批差异。

### policy.desktop-windows.npx-tsc-noemit.ps51

windows · powershell · windows-powershell-5.1 · 预期 valid

```text
npx tsc --noEmit 2>&1 | Select-Object -Last 20
```

精确命令参数预期：`[["npx","tsc","--noEmit"],["Select-Object","-Last","20"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | allow |
| auto_approve | allow |
| full_access | allow |

预期依据：免审目标：在可编辑工作区解析到由本地依赖安装的指定入口，参数和管道均可核验，无需取包。实际程序识别不足时应显式报告审批差异。

### policy.desktop-windows.npx-tsc-noemit.ps76

windows · powershell · pwsh-7.6 · 预期 valid

```text
npx tsc --noEmit 2>&1 | Select-Object -Last 20
```

精确命令参数预期：`[["npx","tsc","--noEmit"],["Select-Object","-Last","20"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | allow |
| auto_approve | allow |
| full_access | allow |

预期依据：免审目标：在可编辑工作区解析到由本地依赖安装的指定入口，参数和管道均可核验，无需取包。实际程序识别不足时应显式报告审批差异。

### policy.desktop-windows.npx-jest-composer-missing-local.ps51

windows · powershell · windows-powershell-5.1 · 预期 valid

```text
npx jest '.\src\features\composer\hooks\useComposerSend.test.ts' '.\src\features\composer\hooks\useSteerLifecycle.test.ts' --silent 2>&1 | Select-Object -Last 20
```

精确命令参数预期：`[["npx","jest",".\\src\\features\\composer\\hooks\\useComposerSend.test.ts",".\\src\\features\\composer\\hooks\\useSteerLifecycle.test.ts","--silent"],["Select-Object","-Last","20"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：工作区没有安装该工具。npx 可能选择区外程序或下载到缓存，按档位审批。

### policy.desktop-windows.npx-jest-composer-missing-local.ps76

windows · powershell · pwsh-7.6 · 预期 valid

```text
npx jest '.\src\features\composer\hooks\useComposerSend.test.ts' '.\src\features\composer\hooks\useSteerLifecycle.test.ts' --silent 2>&1 | Select-Object -Last 20
```

精确命令参数预期：`[["npx","jest",".\\src\\features\\composer\\hooks\\useComposerSend.test.ts",".\\src\\features\\composer\\hooks\\useSteerLifecycle.test.ts","--silent"],["Select-Object","-Last","20"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：工作区没有安装该工具。npx 可能选择区外程序或下载到缓存，按档位审批。

### policy.desktop-windows.npx-tsc-noemit-missing-local.ps51

windows · powershell · windows-powershell-5.1 · 预期 valid

```text
npx tsc --noEmit 2>&1 | Select-Object -Last 20
```

精确命令参数预期：`[["npx","tsc","--noEmit"],["Select-Object","-Last","20"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：工作区没有安装该工具。npx 可能选择区外程序或下载到缓存，按档位审批。

### policy.desktop-windows.npx-tsc-noemit-missing-local.ps76

windows · powershell · pwsh-7.6 · 预期 valid

```text
npx tsc --noEmit 2>&1 | Select-Object -Last 20
```

精确命令参数预期：`[["npx","tsc","--noEmit"],["Select-Object","-Last","20"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：工作区没有安装该工具。npx 可能选择区外程序或下载到缓存，按档位审批。
