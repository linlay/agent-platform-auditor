# Git 工作区审批回归

六组历史 Ask、一次拆分后的自动批准、两条工作区命令和三条权限对照。

本文件由 `npm run catalog` 生成，修改命令请编辑同目录 JSONL，不手工维护此目录。

## git.jsonl · 12 条

### policy.git.ext-diff-summary

macos / linux · bash · bash-3.2 · 预期 valid

```text
git -C "/project/artifacts/git-review/source/agwui-protocol" status; echo "---"; git -C "/project/artifacts/git-review/source/agwui-protocol" diff --stat; echo "---"; git -C "/project/artifacts/git-review/source/agwui-protocol" diff --cached --stat
```

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | requires_approval |
| full_access | allow |

预期依据：普通 status 可能写外部仓库的 index 和 index.lock；同一调用的两个 diff 不抵消根外写要求。

### policy.git.ext-document-diff

macos / linux · bash · bash-3.2 · 预期 valid

```text
git -C "/project/artifacts/git-review/source/agwui-protocol" status --porcelain -uall; echo "---"; git -C "/project/artifacts/git-review/source/agwui-protocol" diff -- docs/15-协议数据-WebSocket传输协议.md
```

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | requires_approval |
| full_access | allow |

预期依据：--porcelain 和 -uall 改变状态输出，status 仍要求根外索引写入；文档路径也须可读。

### policy.git.ext-fetch-preview

macos / linux · bash · bash-3.2 · 预期 valid

```text
git -C "/project/artifacts/git-review/source/agwui-protocol" fetch --dry-run; echo "---"; git -C "/project/artifacts/git-review/source/agwui-protocol" remote
```

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | requires_approval |
| full_access | allow |

预期依据：fetch --dry-run 仍按 RepoWrite 展开。仅根外索引写要求已足以询问；无参数 remote 是本地列举。Git 预演仍可能接收缺少的对象。

### policy.git.ext-status-refs-stash

macos / linux · bash · bash-3.2 · 预期 valid

```text
git -C "/project/artifacts/git-review/source/agwui-protocol" status --short -uall; echo "---"; git -C "/project/artifacts/git-review/source/agwui-protocol" rev-list --left-right --count origin/main...main; echo "---"; git -C "/project/artifacts/git-review/source/agwui-protocol" stash list; echo "---"; git -C "/project/artifacts/git-review/source/agwui-protocol" status --porcelain --ignored -uall
```

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | requires_approval |
| full_access | allow |

预期依据：两个 status 各自可能刷新外部仓库的 index。rev-list 与 stash list 的读取要求和它们合并，整批取严格决定。

### policy.git.ext-status-short

macos / linux · bash · bash-3.2 · 预期 valid

```text
git -C "/project/artifacts/git-review/source/agwui-protocol" status --short -uall
```

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | requires_approval |
| full_access | allow |

预期依据：单独的 status --short -uall 仍要求根外索引写入。

### policy.git.ext-status-ignored

macos / linux · bash · bash-3.2 · 预期 valid

```text
git -C "/project/artifacts/git-review/source/agwui-protocol" status --porcelain --ignored -uall
```

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | requires_approval |
| full_access | allow |

预期依据：--ignored 增加枚举范围，普通 status 保留根外索引写要求。

### policy.git.ext-refs-stash

macos / linux · bash · bash-3.2 · 预期 valid

```text
git -C "/project/artifacts/git-review/source/agwui-protocol" rev-list --left-right --count origin/main...main; echo "---"; git -C "/project/artifacts/git-review/source/agwui-protocol" stash list
```

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：拆出 rev-list 和 stash list 后只需读取外部仓库。

### policy.git.ws-status-branch

macos / linux · bash · bash-3.2 · 预期 valid

```text
git status --short --branch
```

精确命令参数预期：`[["git","status","--short","--branch"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | allow |
| auto_approve | allow |
| full_access | allow |

预期依据：普通 status 的可选索引写入落在可编辑 Workspace 内，默认根内写入策略放行。

### policy.git.ws-add-commit

macos / linux · bash · bash-3.2 · 预期 valid

```text
git add src/shared/i18n/dictionaries/zhCN.ts src/shared/i18n/dictionaries/enUS.ts && git commit -m "修正办公室导航栏设置的中英文文案"
```

精确命令参数预期：`[["git","add","src/shared/i18n/dictionaries/zhCN.ts","src/shared/i18n/dictionaries/enUS.ts"],["git","commit","-m","修正办公室导航栏设置的中英文文案"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | allow |
| auto_approve | allow |
| full_access | allow |

预期依据：可编辑 Workspace 包含两个文件、Git 工作树和 gitdir，且 Git 配置及钩子可核验。add 与 commit 逐段审查，分别通过时直接放行。

### policy.git.status-no-optional-locks

macos / linux · bash · bash-3.2 · 预期 valid

```text
git -C "/project/artifacts/git-review/source/agwui-protocol" --no-optional-locks status --short -uall
```

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | requires_approval |
| auto_approve | auto_approved |
| full_access | allow |

预期依据：关闭可选锁后仍须读取外部仓库，auto_approve 档自动批准根外读。

### policy.git.ws-status-branch-readonly

macos / linux · bash · bash-3.2 · 预期 valid

```text
git status --short --branch
```

精确命令参数预期：`[["git","status","--short","--branch"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | block |
| auto_approve | block |
| full_access | block |

预期依据：只读 Workspace 禁止刷新索引，各档位均硬阻断。

### policy.git.ws-status-branch-readonly-no-locks

macos / linux · bash · bash-3.2 · 预期 valid

```text
git --no-optional-locks status --short --branch
```

精确命令参数预期：`[["git","--no-optional-locks","status","--short","--branch"]]`

| 权限档位 | 预期决定 |
| --- | --- |
| ask_for_approval | allow |
| auto_approve | allow |
| full_access | allow |

预期依据：在只读 Workspace 关闭可选索引刷新。系统 Git 与仓库依赖可核验时直接放行。
