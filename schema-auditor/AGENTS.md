# AGENTS.md — Platform Auditor

## 项目概述

Schema Auditor 是一个本地工作台，通过本机 Node 服务从指定的 Agent Platform `chats` 目录读取主会话 JSONL，按会话执行 JSON Schema 校验和跨记录规则审计。

## 技术栈

| 类别 | 技术 |
|------|------|
| 框架 | React 18（函数组件 + Hooks） |
| 语言 | TypeScript 5（strict 模式） |
| 构建 | Vite 5，端口 5182，HMR |
| Schema 校验 | AJV 8（JSON Schema draft-07） |
| 测试 | Vitest 2 + jsdom |
| 样式 | 纯 CSS（米黄色纸质主题），无第三方 UI 库 |
| 包管理 | npm |

## 项目结构

```
schema-auditor/
├── index.html                       # SPA 入口 HTML
├── package.json                     # 依赖和 scripts
├── tsconfig.json                    # TypeScript 配置
├── vite.config.ts                   # Vite + Vitest 配置
├── public/schemas/                  # 运行时通过 fetch 加载的 Schema 文件
│   ├── manifest.json                # Schema 注册清单（格式/类型/Schema 映射）
│   ├── common/common.schema.json    # 公共 schema 片段（usage/contextWindow/estimatedCost 等）
│   ├── jsonl/                       # JSONL 各 _type 的 Schema（14 种）
│   │   ├── query.schema.json
│   │   ├── react.schema.json
│   │   ├── react-tool.schema.json
│   │   ├── plan-execute.schema.json
│   │   ├── submit.schema.json
│   │   ├── event.schema.json
│   │   ├── steer.schema.json
│   │   ├── planning.schema.json
│   │   ├── system.schema.json
│   │   ├── compact.schema.json
│   │   └── step.schema.json
│   ├── ws/                          # WebSocket frame 的 Schema（5 种）
│   │   ├── request.schema.json
│   │   ├── response.schema.json
│   │   ├── stream.schema.json
│   │   ├── push.schema.json
│   │   └── error.schema.json
│   └── rules/jsonl-rules.json       # JSONL 审计规则定义（纯配置，无需改代码）
├── server/                          # 本机目录 API、流式检索及读取
├── src/
│   ├── main.tsx                     # React 入口
│   ├── App.tsx                      # 根组件（状态管理 + 布局组合）
│   ├── styles.css                   # 全局样式（含米黄色纸质主题变量）
│   ├── workers/                     # 单会话审计线程
│   ├── domain/                      # 核心领域逻辑（纯 TS，无 UI 依赖）
│   │   ├── chatDirectory.ts         # 主日志发现、元数据提取、正文搜索与排序
│   │   ├── types.ts                 # 所有类型定义
│   │   ├── parsers.ts               # 格式检测 + 解析器（JSONL/SSE/WS/LiveEvents）
│   │   ├── auditor.ts               # 审计主流程 + 时间线构建 + 摘要统计
│   │   ├── schemaRegistry.ts        # Schema 加载、编译、查询
│   │   ├── schemaValidator.ts       # AJV 校验适配（JSONL + WS）
│   │   ├── rulesEngine.ts           # 规则引擎（record + cross-record 规则）
│   │   ├── utils.ts                 # 工具函数（isPlainObject/compactText/valueAtPath/makeIssue）
│   │   ├── schema.ts                # 硬编码常量（类型列表、event 类型、payload schema）
│   │   └── auditor.test.ts          # 核心逻辑测试（~600 行，覆盖所有路径）
│   └── components/                  # UI 组件（纯展示 + 事件回调）
│       ├── TopBar.tsx               # 紧凑应用标题栏
│       ├── InputPanel.tsx           # 本机路径输入
│       ├── ChatReview.tsx           # 当前会话的审计生命周期与面板
│       ├── OverviewPanel.tsx        # 统计概览（记录数、错误/警告/提示计数）
│       ├── IssuesPanel.tsx          # 问题面板（按严重度过滤 + 搜索）
│       ├── TimelinePanel.tsx        # 时间线（按时间排序，点击选中）
│       └── DetailTabs.tsx           # 详情面板（属性树/原始 JSON/关联问题）
└── test/fixtures/                   # 测试 fixture 数据
    ├── jsonl/
    │   ├── valid-all-types.jsonl
    │   ├── invalid-schema.jsonl
    │   ├── invalid-rules.jsonl
    │   ├── invalid-event-steer.jsonl
    │   └── missing-liveseq-by-type.jsonl
    └── ws/har-websocket.json
```

## 核心架构

### 数据流

```
输入本机 chats 路径 → 筛出直属 <chatId>.jsonl
  → localDirectory.ts 从磁盘提取摘要并按需检索正文，返回列表页
  → 用户选择会话
  → audit.worker.ts 读取当前文件，按 JSONL 解析并执行 auditRecords()
  → ChatReview.tsx 展示概览、问题、时间线和记录详情
```

### 关键设计决策

1. **领域逻辑与 UI 分离**：`src/domain/` 下所有代码是纯 TypeScript，不引用 React，可独立测试。测试文件直接 import 领域函数，不渲染组件。

2. **Schema 运行时加载**：`public/schemas/` 通过 `fetch` 在运行时加载，不由 Vite 打包。这要求应用通过 HTTP 服务运行，不能直接双击 `dist/index.html`。`manifest.json` 定义了格式→类型→Schema 文件的映射。

3. **JSONL 审计**：对每个会话执行全部 Schema 校验和跨记录规则，问题按规则定义的严重度展示。

4. **规则引擎可配置**：JSONL 审计规则定义在 `public/schemas/rules/jsonl-rules.json` 中，支持 `recordRules`（单记录规则）和 `crossRecordRules`（跨记录规则，如 liveSeq 递增/去重）。规则 ops：`sumEquals`、`lessThanOrEqual`、`forbiddenAny`、`legacyStep`、`liveSeqByRun`、`reactToolSeqMatchesPreviousReact`。

5. **会话隔离**：更换目录时销毁旧索引，切换会话时销毁旧审计线程，目录摘要和命中 ID 存在本机服务内存，浏览器仅加载当前会话。

### 支持的类型

- **JSONL**：`_type` 字段区分，支持 `query`、`react`、`react-tool`、`plan-execute`、`submit`、`planning`、`event`、`steer`、`system`、`compact`（压缩审计）、`step`（旧格式）

## 开发命令

```bash
npm install          # 安装依赖
npm run dev          # 启动开发服务器（http://127.0.0.1:5182，HMR）
npm run build        # 类型检查（tsc --noEmit）+ 生产构建（vite build）→ dist/
npm test             # 运行全量 Vitest 测试（单次）
npx vitest           # watch 模式
```

## 开发约定

- **TypeScript strict 模式**，所有新代码必须有完整类型标注
- **无 any 类型**（除显式标注的 escape hatch）
- **领域逻辑不引入 React**，写在 `src/domain/` 下
- 每条新增 Schema 或审计规则先列明适用类型、判定依据和正反例，经维护者逐条同意后加入。
- **新增 JSONL 类型流程**：
  1. 在 `public/schemas/jsonl/` 创建 schema 文件（定义 `$id` 和字段约束）
  2. 在 `public/schemas/manifest.json` 的 `formats.jsonl.schemas` 中注册
  3. 在 `public/schemas/manifest.json` 的 `formats.jsonl.schemaPaths` 中添加路径
  4. 在 `test/fixtures/jsonl/` 添加有效/无效用例
  5. 运行 `npm test` 确认
- **新增审计规则**：直接在 `public/schemas/rules/jsonl-rules.json` 配置，无需改代码，规则引擎自动加载
- **提交前**：`npm test && npm run build` 必须通过

## 部署

构建后在本项目目录运行 `npm run preview`，通过 127.0.0.1:5182 提供工作台页面和本地目录 API。

## 注意事项

- Schema 通过 `fetch` 加载，必须通过 HTTP 服务访问，不能直接打开 `dist/index.html`（`file://` 协议不支持 fetch）
- 修改 `manifest.json` 或 schema 文件后刷新页面即可生效，无需重新构建
- 测试使用 `hydrateSchemaRegistry` 在 beforeEach 中注入 schema，避免网络依赖
