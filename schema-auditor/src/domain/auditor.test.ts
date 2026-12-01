import { describe, expect, test, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { auditRecords, buildTimelineEntry } from "./auditor";
import { parseInput } from "./parsers";
import { getJsonlTypes, hydrateSchemaRegistry, resetSchemaRegistryForTest } from "./schemaRegistry";
import type { JsonObject, JsonValue, ParsedRecord } from "./types";

const root = path.resolve(__dirname, "../..");
const legacyActualContextSizeKey = ["actual", "Size"].join("");
const legacyEstimatedContextSizeKey = ["estimated", "Size"].join("");
const legacyCachedTokensKey = ["cached", "Tokens"].join("");
const legacyPromptCacheHitTokensKey = ["promptCacheHit", "Tokens"].join("");
const legacyPromptCacheMissTokensKey = ["promptCacheMiss", "Tokens"].join("");

beforeEach(() => {
  resetSchemaRegistryForTest();
  hydrateTestSchemas();
});

describe("JSONL auditing", () => {
  test.each(["compact.checkpoint", "compact.run.checkpoint", "compact.tool"])("%s identifies the missing compactId", (type) => {
    const issues = auditRaw(JSON.stringify({ _type: type, chatId: "chat", runId: "run", updatedAt: 1790000000000, messages: [], compactionUsage: {} }));
    expect(issues.some(issue => issue.path === "compactId" && issue.severity === "error")).toBe(true);
    expect(issues.some(issue => issue.code === "INVALID_TYPE")).toBe(false);
  });

  test.each(["balanced", "strict", "exploratory"] as const)("all JSONL types accept optional compaction metadata in %s mode", (strictness) => {
    const raw = fs.readFileSync(path.join(root, "test/fixtures/jsonl/valid-all-types.jsonl"), "utf8");
    const records: JsonObject[] = raw.trim().split(/\r?\n/).map((line) => JSON.parse(line) as JsonObject);
    expect([...new Set(records.map((record) => record._type))].sort()).toEqual([...getJsonlTypes()].sort());

    const markers: JsonValue[] = [
      "compact-legacy",
      { level: "L0", id: "compact-0" },
      { level: "L1", id: "compact-1", keep: ["content"] },
      { level: "L1", id: "compact-empty", keep: [] },
      { level: "L2", id: "compact-2", keep: ["reasoning", "tool", "content"] }
    ];
    for (const marker of markers) {
      const issues = auditRaw(records.map((record) => JSON.stringify({ ...record, _compact: marker })).join("\n"), strictness);
      expect(issues.filter((issue) => issue.severity === "error" || issue.severity === "warning")).toEqual([]);
    }
  });

  test.each([
    null, false, true, 1, [], "", " ", " compact-1", "compact-1 ", "compact-1\n",
    {}, { level: "L1" }, { id: "compact-1" }, { level: "L3", id: "compact-1" },
    { level: "L1", id: 1 }, { level: "L1", id: "" }, { level: "L1", id: " compact-1" },
    { level: "L1", id: "compact-1\n" }, { level: "L1", id: "compact-1", extra: true },
    { level: "L1", id: "compact-1", keep: null }, { level: "L1", id: "compact-1", keep: "content" },
    { level: "L1", id: "compact-1", keep: ["unknown"] }, { level: "L1", id: "compact-1", keep: [1] },
    { level: "L1", id: "compact-1", keep: ["content", "content"] }
  ].map((marker) => ({ marker })))("all JSONL types reject invalid _compact $marker", ({ marker }) => {
    const raw = fs.readFileSync(path.join(root, "test/fixtures/jsonl/valid-all-types.jsonl"), "utf8");
    const records: JsonObject[] = raw.trim().split(/\r?\n/).map((line) => JSON.parse(line) as JsonObject);
    const issues = auditRaw(records.map((record) => JSON.stringify({ ...record, _compact: marker })).join("\n"));
    const invalidRecords = new Set(issues.filter((issue) => issue.severity === "error" && issue.path.startsWith("_compact")).map((issue) => issue.recordIndex));
    expect(invalidRecords).toEqual(new Set(records.map((_, index) => index)));
  });

  test("compaction metadata preserves ordinary schema checks", () => {
    const issues = auditRaw(JSON.stringify({
      ...queryRecord("run-compact-invalid", "hello"),
      _compact: { level: "L1", id: "compact-1", keep: ["content"] },
      updatedAt: "bad",
      extraTop: true
    }));
    expect(issues.some((issue) => issue.code === "TYPE_MISMATCH" && issue.path === "updatedAt")).toBe(true);
    expect(issues.some((issue) => issue.code === "UNKNOWN_FIELD" && issue.path === "extraTop")).toBe(true);
  });

  test.each(["balanced", "strict", "exploratory"] as const)("compact audit records accept all outcomes and optional history fields in %s mode", (strictness) => {
    const raw = fs.readFileSync(path.join(root, "test/fixtures/jsonl/valid-compact.jsonl"), "utf8");
    const parsed = parseInput(raw);
    expect(parsed.detectedMode).toBe("jsonl");
    expect(parsed.parseIssues).toEqual([]);
    const result = auditRecords(parsed.records, { strictness });
    expect(result.allIssues).toEqual([]);
    expect(result.timeline.filter((entry) => entry.typeLabel === "compact")).toHaveLength(5);
    expect(result.timeline.some((entry) => entry.typeLabel === "compact" && entry.runId === null && entry.liveSeq === null)).toBe(true);
  });

  test("compact audit records reject missing fields and invalid scalar/map shapes", () => {
    const issues = auditFixture("invalid-compact.jsonl");
    const expectedPaths = [
      "chatId", "compactId", "status", "startedAt", "updatedAt", "durationMs", "status", "level", "scope", "trigger",
      "compactId", "startedAt", "updatedAt", "durationMs", "contextWindow", "tokensFreed", "error", "diagnostics", "compactionUsage", "liveSeq", "unknown"
    ];
    expectedPaths.forEach((issuePath, recordIndex) => {
      expect(issues.some((issue) => issue.recordIndex === recordIndex && issue.severity === "error" && issue.path === issuePath)).toBe(true);
    });
    expect(issues.some((issue) => issue.code === "INVALID_TYPE")).toBe(false);
  });

  test.each(["startedAt", "updatedAt"])("compact %s requires a safe integer epoch in milliseconds", (field) => {
    for (const value of [0, 1700000000, 1780837893831.5, "1780837893831", null, 9007199254740992]) {
      const issues = auditRaw(JSON.stringify(compactRecord({ [field]: value })));
      expect(issues.some((issue) => issue.path === field && issue.severity === "error")).toBe(true);
    }
  });

  test("compact cursor sharing preserves duplicate and decrease checks for other records", () => {
    const runId = "run-compact-cursors";
    const query = queryRecord(runId, "hello");
    const compact = compactRecord({ runId, liveSeq: 1 });
    const issues = auditRaw([
      JSON.stringify(query), JSON.stringify(compact),
      JSON.stringify({ _type: "event", chatId: "chat-1", runId, updatedAt: 1780837893871, liveSeq: 1, event: { type: "run.start", timestamp: 1780837893871 } })
    ].join("\n"));
    expect(issues.some((issue) => issue.recordIndex === 1)).toBe(false);
    expect(issues.some((issue) => issue.recordIndex === 2 && issue.code === "LIVESEQ_DUPLICATE")).toBe(true);

    const decreasing = auditRaw([JSON.stringify({ ...query, liveSeq: 2 }), JSON.stringify(compact)].join("\n"));
    expect(decreasing.some((issue) => issue.recordIndex === 1 && issue.code === "LIVESEQ_DECREASE")).toBe(true);
  });

  test.each(["balanced", "strict", "exploratory"] as const)("react accepts optional responseId in %s mode", (strictness) => {
    const record = reactRecord("run-responses", 1, 1);
    for (const value of [record, {
      ...record,
      responseId: "resp_0cd6b48dfd2c7a19016ab498494e9887d1821b08bc61d91984"
    }]) {
      const issues = auditRaw(JSON.stringify(value), strictness);
      expect(issues.filter((issue) => issue.severity === "error" || issue.severity === "warning")).toHaveLength(0);
    }
  });

  test.each([null, 42, "", " ", " resp_001", "resp_001 ", "resp_001\n"])("react rejects invalid responseId %j", (responseId) => {
    const issues = auditRaw(JSON.stringify({ ...reactRecord("run-responses", 1, 1), responseId }));
    expect(issues.some((issue) => issue.path === "responseId" && issue.severity === "error" && issue.code !== "UNKNOWN_FIELD")).toBe(true);
  });

  test("react-tool still rejects responseId", () => {
    const issues = auditRaw([
      JSON.stringify(reactRecord("run-responses", 1, 1)),
      JSON.stringify({ ...reactToolRecord("run-responses", 2, 1), responseId: "resp_001" })
    ].join("\n"));
    expect(issues.some((issue) => issue.recordIndex === 1 && issue.path === "responseId" && issue.code === "UNKNOWN_FIELD")).toBe(true);
  });

  test("valid JSONL fixtures compile and produce no error/warning issues", () => {
    const issues = auditFixture("valid-all-types.jsonl");
    expect(issues.filter((issue) => issue.severity === "error")).toHaveLength(0);
    expect(issues.filter((issue) => issue.severity === "warning")).toHaveLength(0);
    expect(issues.filter((issue) => issue.code === "LEGACY_STEP").length).toBeGreaterThanOrEqual(1);
  });

  test.each(["balanced", "strict", "exploratory"] as const)("current Query/origin fixtures and historical layouts pass in %s mode", (strictness) => {
    const issues = auditFixture("valid-query-origin.jsonl", strictness);
    expect(issues.filter((issue) => issue.severity === "error" || issue.severity === "warning")).toEqual([]);
  });

  test("raw Query keeps omitted IDs, ignored role and explicit nulls without requiring resolved metadata", () => {
    const issues = auditRaw(JSON.stringify({
      _type: "query", chatId: "chat-1", runId: "run-raw", updatedAt: 1780837893831, liveSeq: 1,
      query: { message: "hello", role: "ignored", detached: null, model: null, hidden: false, editingMode: null }
    }));
    expect(issues).toEqual([]);
  });

  test.each(["default", "ask_for_approval", "auto_approve", "full_access"])("Query accepts top-level accessLevel %s", (accessLevel) => {
    const record = { ...queryRecord("run-access-level", "hello"), accessLevel };
    expect(auditRaw(JSON.stringify(record))).toEqual([]);
  });

  test.each([
    ["origin", { type: "external" }, "origin.type", "INVALID_ENUM"],
    ["origin", { type: "user", userId: 42 }, "origin.userId", "TYPE_MISMATCH"],
    ["origin", { type: "automation", source: "daily" }, "origin.source", "UNKNOWN_FIELD"],
    ["lane", "main", "lane", "INVALID_ENUM"],
    ["editingMode", "false", "editingMode", "TYPE_MISMATCH"],
    ["hidden", "true", "hidden", "TYPE_MISMATCH"],
    ["planningMode", 1, "planningMode", "TYPE_MISMATCH"],
    ["accessLevel", "admin", "accessLevel", "INVALID_ENUM"],
    ["accessGrant", [], "accessGrant", "TYPE_MISMATCH"],
    ["model", "model-a", "model", "TYPE_MISMATCH"],
    ["references", [{ Type: "file" }], "references.0.Type", "UNKNOWN_FIELD"],
    ["taskAgentKey", 42, "taskAgentKey", "TYPE_MISMATCH"],
    ["query", { Message: "hello" }, "query.Message", "UNKNOWN_FIELD"],
    ["query", { model: { Key: "model-a" } }, "query.model.Key", "UNKNOWN_FIELD"],
    ["query", { references: [{ Type: "file" }] }, "query.references.0.Type", "UNKNOWN_FIELD"],
    ["query", { scene: { Title: "page" } }, "query.scene.Title", "UNKNOWN_FIELD"],
    ["query", [], "query", "TYPE_MISMATCH"]
  ] as const)("Query rejects invalid %s metadata %j", (field, value, issuePath, code) => {
    const issues = auditRaw(JSON.stringify({ ...queryRecord("run-invalid-current", "hello"), [field]: value }));
    expect(issues.some((issue) => issue.path === issuePath && issue.code === code)).toBe(true);
  });

  test("only storage-only system snapshots skip the missing liveSeq check", () => {
    const base = { _type: "query", chatId: "chat-1", updatedAt: 1780837893831, system: {} };
    const records = [
      { ...base, runId: "snapshot" },
      { ...base, runId: "legacy-snapshot", query: { kind: "system-init", role: "system" } },
      { ...base, runId: "plan-execution", planRunId: "planning-run" },
      { ...base, runId: "messages-only", messages: [{ role: "user", content: "legacy" }] },
      { ...base, runId: "caller-input", query: { message: "hello" } }
    ];
    const issues = auditRaw(records.map((record) => JSON.stringify(record)).join("\n"));
    expect(issues.filter((issue) => issue.code === "MISSING_LIVESEQ").map((issue) => issue.recordIndex)).toEqual([2, 3, 4]);
  });

  test.each(["origin", "source"])("steer validates current and historical %s objects", (field) => {
    const base = {
      _type: "steer", chatId: "chat-1", runId: "run-steer-origin", updatedAt: 1780837893831, liveSeq: 1,
      steer: { chatId: "chat-1", runId: "run-steer-origin", steerId: "steer-1", message: "", role: "user" }
    };
    const agentOrigin = { type: "agent", agentKey: "caller", chatId: "parent", runId: "parent-run", toolId: "call-1" };
    expect(auditRaw(JSON.stringify({ ...base, steer: { ...base.steer, [field]: agentOrigin } }))).toEqual([]);
    const { toolId, ...missingTool } = agentOrigin;
    expect(toolId).toBeDefined();
    for (const origin of [{ ...agentOrigin, type: "user" }, missingTool, { ...agentOrigin, toolId: " " }, { ...agentOrigin, unknown: true }]) {
      const issues = auditRaw(JSON.stringify({ ...base, steer: { ...base.steer, [field]: origin } }));
      expect(issues.some((issue) => issue.severity === "error" && issue.path.startsWith(`steer.${field}`))).toBe(true);
    }
    const issues = auditRaw(JSON.stringify({ ...base, steer: { ...base.steer, references: "notes.md" } }));
    expect(issues.some((issue) => issue.code === "TYPE_MISMATCH" && issue.path === "steer.references")).toBe(true);
  });

  test.each(["react", "react-tool", "plan-execute"])("%s validates taskAgentKey", (type) => {
    const record = { ...reactRecord("run-task-key", 1, 1), _type: type, taskId: "task-1", taskAgentKey: 42 };
    const issues = auditRaw(JSON.stringify(record));
    expect(issues.some((issue) => issue.code === "TYPE_MISMATCH" && issue.path === "taskAgentKey")).toBe(true);
  });

  test.each([
    { messages: [] },
    { messages: [{ role: "assistant", content: "wrong role" }] },
    { messages: [{ role: "user", content: null }] },
    { messages: [{ role: "user", content: "one" }, { role: "user", content: "two" }] }
  ])("steer rejects invalid historical messages snapshot $messages", ({ messages }) => {
    const issues = auditRaw(JSON.stringify({
      _type: "steer", chatId: "chat-1", runId: "run-steer-snapshot", updatedAt: 1780837893831, liveSeq: 1,
      steer: { chatId: "chat-1", runId: "run-steer-snapshot", steerId: "steer-1", message: "continue", role: "user" },
      messages
    }));
    expect(issues.some((issue) => issue.severity === "error" && issue.path.startsWith("messages"))).toBe(true);
  });

  test("query accepts the Run-level locale beside query but rejects it inside query", () => {
    const topLevel = auditRaw(JSON.stringify({ ...queryRecord("run-query-locale", "hello"), locale: "zh-CN" }));
    expect(topLevel.filter((issue) => issue.severity === "error")).toHaveLength(0);
    expect(topLevel.filter((issue) => issue.severity === "warning")).toHaveLength(0);

    const wrongType = auditRaw(JSON.stringify({ ...queryRecord("run-query-locale-type", "hello"), locale: 42 }));
    expect(wrongType.some((issue) => issue.code === "TYPE_MISMATCH" && issue.path === "locale")).toBe(true);

    const nested = queryRecord("run-query-locale-nested", "hello");
    (nested.query as JsonObject).locale = "zh-CN";
    const nestedIssues = auditRaw(JSON.stringify(nested));
    expect(nestedIssues.some((issue) => issue.code === "UNKNOWN_FIELD" && issue.path === "query.locale")).toBe(true);
  });

  test("query accepts raw messages and nested system LLM request metadata", () => {
    const validIssues = auditRaw(JSON.stringify(queryRecord("run-query-valid", "hello")));
    expect(validIssues.filter((issue) => issue.severity === "error")).toHaveLength(0);
    expect(validIssues.filter((issue) => issue.severity === "warning")).toHaveLength(0);

    const automationIssues = auditRaw(JSON.stringify(queryRecord("run-query-automation", "scheduled task", "automation")));
    expect(automationIssues.filter((issue) => issue.severity === "error")).toHaveLength(0);
    expect(automationIssues.filter((issue) => issue.severity === "warning")).toHaveLength(0);

    const complete = queryRecord("run-query-missing", "hello");
    const { messages, ...missingRecord } = complete;
    expect(messages).toBeDefined();

    const missingIssues = auditRaw(JSON.stringify(missingRecord));
    expect(missingIssues.some((issue) => issue.code === "MISSING_REQUIRED" && issue.path === "messages")).toBe(false);
    expect(missingIssues.some((issue) => issue.code === "MISSING_REQUIRED" && issue.path === "toolChoice")).toBe(false);
    expect(missingIssues.some((issue) => issue.code === "MISSING_REQUIRED" && issue.path === "requestOptions")).toBe(false);

    const nestedMetadataRecord = queryRecord("run-query-nested-metadata", "hello");

    const nestedIssues = auditRaw(JSON.stringify(nestedMetadataRecord));
    expect(nestedIssues.filter((issue) => issue.severity === "error")).toHaveLength(0);
    expect(nestedIssues.filter((issue) => issue.severity === "warning")).toHaveLength(0);

    const invalidIssues = auditRaw(JSON.stringify({
      ...queryRecord("run-query-invalid", "hello"),
      messages: [
        { role: "bot", content: "hello" },
        { role: "user", content: 42 }
      ],
      system: {
        toolChoice: "manual",
        requestOptions: {
          stream: "true",
          stream_options: { include_usage: "true" },
          temperature: "0"
        }
      }
    }));

    expect(invalidIssues.some((issue) => issue.code === "INVALID_ENUM" && issue.path === "messages.0.role")).toBe(true);
    expect(invalidIssues.some((issue) => issue.code === "TYPE_MISMATCH" && issue.path === "messages.1.content")).toBe(true);
    expect(invalidIssues.some((issue) => issue.code === "INVALID_ENUM" && issue.path === "system.toolChoice")).toBe(true);
    expect(invalidIssues.some((issue) => issue.code === "TYPE_MISMATCH" && issue.path === "system.requestOptions.stream")).toBe(true);
    expect(invalidIssues.some((issue) => issue.code === "TYPE_MISMATCH" && issue.path === "system.requestOptions.stream_options.include_usage")).toBe(true);
    expect(invalidIssues.some((issue) => issue.code === "TYPE_MISMATCH" && issue.path === "system.requestOptions.temperature")).toBe(true);
  });

  test.each(["balanced", "strict", "exploratory"] as const)("query accepts Responses request options in %s mode", (strictness) => {
    const record = queryRecord("run-query-responses", "hello");
    const system = record.system as JsonObject;
    system.model = { key: "th-gpt-6-luna", protocol: "OPENAI_RESPONSES" };
    system.requestOptions = {
      include: ["reasoning.encrypted_content"],
      reasoning: { effort: "medium", summary: "auto" },
      store: false,
      stream: true
    };
    const issues = auditRaw(JSON.stringify(record), strictness);
    expect(issues.filter((issue) => issue.severity === "error" || issue.severity === "warning")).toHaveLength(0);
  });

  test("query accepts Gemini request options without stream", () => {
    const record = queryRecord("run-query-gemini", "hello");
    const system = record.system as JsonObject;
    system.model = { key: "gemini-model", protocol: "GEMINI" };
    system.requestOptions = { generationConfig: { temperature: 0 } };
    expect(auditRaw(JSON.stringify(record))).toEqual([]);
  });

  test("protocol-dependent request options are optional but remain type checked", () => {
    const record = queryRecord("run-query-options", "hello");
    const system = record.system as JsonObject;
    system.model = { key: "responses-model", protocol: "OPENAI_RESPONSES" };
    const validOptions: JsonObject[] = [
      { stream: true },
      { stream: true, temperature: 0 },
      { stream: true, stream_options: { include_usage: true } }
    ];
    for (const options of validOptions) {
      system.requestOptions = options;
      expect(auditRaw(JSON.stringify(record)).filter((issue) => issue.severity === "error")).toHaveLength(0);
    }
    system.requestOptions = { temperature: "0", stream_options: { include_usage: "true" } };
    const issues = auditRaw(JSON.stringify(record));
    expect(issues.some((issue) => issue.path === "system.requestOptions.stream")).toBe(false);
    expect(issues.some((issue) => issue.code === "TYPE_MISMATCH" && issue.path === "system.requestOptions.temperature")).toBe(true);
    expect(issues.some((issue) => issue.code === "TYPE_MISMATCH" && issue.path === "system.requestOptions.stream_options.include_usage")).toBe(true);
  });

  test("query payload accepts mustUseSkills and rejects non-array values", () => {
    const validRecord = queryRecord("run-query-must-use-skills", "hello");
    (validRecord.query as JsonObject).mustUseSkills = ["webapp-builder"];
    const validIssues = auditRaw(JSON.stringify(validRecord));
    expect(validIssues.filter((issue) => issue.severity === "error")).toHaveLength(0);
    expect(validIssues.filter((issue) => issue.severity === "warning")).toHaveLength(0);

    const invalidRecord = queryRecord("run-query-must-use-skills-invalid", "hello");
    (invalidRecord.query as JsonObject).mustUseSkills = "webapp-builder";
    const invalidIssues = auditRaw(JSON.stringify(invalidRecord));
    expect(invalidIssues.some((issue) => issue.code === "TYPE_MISMATCH" && issue.path === "query.mustUseSkills")).toBe(true);
  });

  test("react usage and contextWindow accept complete and minimal core shapes", () => {
    const issues = auditRaw([
      JSON.stringify({
        chatId: "chat-1",
        runId: "run-react-usage",
        updatedAt: 1780837893831,
        liveSeq: 1,
        messages: [{ role: "assistant", content: [] }],
        usage: {
          completionTokens: 147,
          completionTokensDetails: { reasoningTokens: 38 },
          llmChatCompletionCount: 1,
          promptTokens: 19737,
          promptTokensDetails: {
            cacheHitTokens: 10240,
            cacheMissTokens: 9497
          },
          toolCallCount: 3,
          totalTokens: 19884,
          upstreamRequestId: "relay-1",
          estimatedCost: {
            currency: "CNY",
            inputCacheHit: 0,
            inputCacheMiss: 0.014451,
            output: 0.001158,
            total: 0.015609
          },
          timing: {
            firstTokenLatencyMs: 2717,
            generationDurationMs: 837
          }
        },
        contextWindow: {
          maxSize: 1048576,
          currentSize: 19737,
          estimatedNextCallSize: 19884
        },
        modelKey: "th-deepseek-v4-pro",
        reasoningEffort: "HIGH",
        _type: "react",
        seq: 1
      }),
      JSON.stringify({
        chatId: "chat-1",
        runId: "run-react-usage",
        updatedAt: 1780837894831,
        liveSeq: 2,
        messages: [{ role: "assistant", content: [] }],
        usage: {
          promptTokens: 1,
          completionTokens: 2,
          totalTokens: 3
        },
        contextWindow: {
          currentSize: 3,
          maxSize: 10
        },
        _type: "react",
        seq: 2
      })
    ].join("\n"));

    expect(issues.filter((issue) => issue.severity === "error")).toHaveLength(0);
    expect(issues.filter((issue) => issue.severity === "warning")).toHaveLength(0);
  });

  test("react-tool accepts tool messages without usage or contextWindow when seq matches previous react", () => {
    const issues = auditRaw([
      JSON.stringify(reactRecord("run-react-tool", 1, 6)),
      JSON.stringify({
        chatId: "chat-1",
        runId: "run-react-tool",
        updatedAt: 1780837894331,
        liveSeq: 2,
        _type: "submit",
        submit: { ok: true }
      }),
      JSON.stringify(reactToolRecord("run-react-tool", 3, 6))
    ].join("\n"));

    expect(issues.filter((issue) => issue.severity === "error")).toHaveLength(0);
    expect(issues.filter((issue) => issue.severity === "warning")).toHaveLength(0);
  });

  test("react-tool accepts top-level plan and sources payloads", () => {
    const issues = auditRaw([
      JSON.stringify(reactRecord("run-react-tool-plan-sources", 1, 8)),
      JSON.stringify({
        ...reactToolRecord("run-react-tool-plan-sources", 2, 8),
        plan: {
          planId: "mr3ku2sf_plan",
          tasks: [
            {
              taskId: "task_1783001211548_1",
              description: "合并重复的 make build 小节，在测试之后统一为一个构建小节",
              status: "in_progress"
            },
            {
              taskId: "task_1783001211548_2",
              description: "压缩专题文档索引，将 33 条逐项列表改为概述 + docs/ 链接",
              status: "init"
            }
          ]
        },
        sources: [
          {
            id: "source-1",
            title: "Schema 架构说明",
            url: "https://example.test/schema"
          }
        ]
      }),
      JSON.stringify({
        ...reactToolRecord("run-react-tool-plan-sources", 3, 8),
        sources: {
          kind: "search",
          items: [{ title: "审计错误码参考" }]
        }
      })
    ].join("\n"));

    expect(issues.filter((issue) => issue.severity === "error")).toHaveLength(0);
    expect(issues.filter((issue) => issue.severity === "warning")).toHaveLength(0);
    expect(issues.some((issue) => issue.code === "UNKNOWN_FIELD" && issue.path === "plan")).toBe(false);
    expect(issues.some((issue) => issue.code === "UNKNOWN_FIELD" && issue.path === "sources")).toBe(false);
  });

  test("react-tool accepts per-publication artifact audit sidecars", () => {
    const issues = auditRaw([
      JSON.stringify(reactRecord("run-react-tool-artifacts", 1, 8)),
      JSON.stringify({
        ...reactToolRecord("run-react-tool-artifacts", 2, 8),
        artifacts: {
          items: [
            {
              toolId: "call_artifact",
              runId: "run-react-tool-artifacts",
              taskId: "task-1",
              artifactCount: 1,
              artifacts: [{ artifactId: "artifact-1", name: "report.md" }],
              timestamp: 1783001211548,
              liveSeq: 2
            }
          ]
        }
      })
    ].join("\n"));

    expect(issues.filter((issue) => issue.severity === "error")).toHaveLength(0);
    expect(issues.filter((issue) => issue.severity === "warning")).toHaveLength(0);
    expect(issues.some((issue) => issue.code === "UNKNOWN_FIELD" && issue.path === "artifacts")).toBe(false);
  });

  test("only react-tool records allow artifacts and sources sidecars", () => {
    const issues = auditRaw([
      JSON.stringify({
        ...reactRecord("run-react-artifacts", 1, 1),
        artifacts: { items: [] }
      }),
      JSON.stringify({
        ...reactRecord("run-react-sources", 1, 1),
        sources: []
      }),
      JSON.stringify({
        chatId: "chat-1",
        runId: "run-plan-execute-artifacts",
        updatedAt: 1783001211548,
        liveSeq: 1,
        messages: [{ role: "assistant", content: [] }],
        _type: "plan-execute",
        stage: "plan",
        seq: 1,
        artifacts: { items: [] }
      })
    ].join("\n"));

    expect(issues.some((issue) => issue.recordIndex === 0 && issue.code === "UNKNOWN_FIELD" && issue.path === "artifacts")).toBe(true);
    expect(issues.some((issue) => issue.recordIndex === 1 && issue.code === "UNKNOWN_FIELD" && issue.path === "sources")).toBe(true);
    expect(issues.some((issue) => issue.recordIndex === 2 && issue.code === "UNKNOWN_FIELD" && issue.path === "artifacts")).toBe(true);
  });

  test("react-tool accepts non-negative tool message durationMs in milliseconds", () => {
    const validIssues = auditRaw([
      JSON.stringify(reactRecord("run-react-tool-duration", 1, 6)),
      JSON.stringify(reactToolRecord("run-react-tool-duration", 2, 6, { durationMs: 3 }))
    ].join("\n"));

    expect(validIssues.filter((issue) => issue.severity === "error")).toHaveLength(0);
    expect(validIssues.filter((issue) => issue.severity === "warning")).toHaveLength(0);

    const invalidIssues = auditRaw([
      JSON.stringify(reactRecord("run-react-tool-negative-duration", 1, 6)),
      JSON.stringify(reactToolRecord("run-react-tool-negative-duration", 2, 6, { durationMs: -1 }))
    ].join("\n"));

    expect(invalidIssues.some((issue) => issue.code === "VALUE_OUT_OF_RANGE" && issue.path === "messages.0.durationMs")).toBe(true);
  });

  test("react-tool seq must match the previous react in the same run", () => {
    const issues = auditRaw([
      JSON.stringify(reactRecord("run-react-tool-mismatch", 1, 6)),
      JSON.stringify(reactToolRecord("run-react-tool-mismatch", 2, 5))
    ].join("\n"));

    expect(issues.some((issue) => issue.code === "REACT_TOOL_SEQ_MISMATCH" && issue.path === "seq" && issue.recordIndex === 1)).toBe(true);
  });

  test("react-tool requires a previous react in the same run", () => {
    const issues = auditRaw(JSON.stringify(reactToolRecord("run-react-tool-orphan", 1, 1)));

    expect(issues.some((issue) => issue.code === "REACT_TOOL_SEQ_MISMATCH" && issue.path === "seq" && issue.recordIndex === 0)).toBe(true);
  });

  test("react-tool missing liveSeq is reported by existing liveSeq rule", () => {
    const issues = auditRaw([
      JSON.stringify(reactRecord("run-react-tool-missing-live", 1, 1)),
      JSON.stringify(reactToolRecord("run-react-tool-missing-live", undefined, 1))
    ].join("\n"));

    expect(issues.some((issue) => issue.code === "MISSING_LIVESEQ" && issue.path === "liveSeq" && issue.recordIndex === 1)).toBe(true);
    expect(issues.some((issue) => issue.code === "REACT_TOOL_SEQ_MISMATCH")).toBe(false);
  });

  test("react-tool may reuse the current liveSeq for hidden tool persistence", () => {
    const issues = auditRaw([
      JSON.stringify(reactRecord("run-react-tool-reuse-live", 70, 1)),
      JSON.stringify({
        chatId: "chat-1",
        runId: "run-react-tool-reuse-live",
        updatedAt: 1780837894831,
        liveSeq: 71,
        _type: "submit",
        submit: { type: "request.submit" },
        answer: { type: "awaiting.answer" }
      }),
      JSON.stringify(reactToolRecord("run-react-tool-reuse-live", 71, 1))
    ].join("\n"));

    expect(issues.some((issue) => issue.code === "LIVESEQ_DUPLICATE")).toBe(false);
    expect(issues.some((issue) => issue.code === "LIVESEQ_DECREASE")).toBe(false);
  });

  test("react-tool still reports a liveSeq that moves behind the current cursor", () => {
    const issues = auditRaw([
      JSON.stringify(reactRecord("run-react-tool-decreased-live", 70, 1)),
      JSON.stringify({
        chatId: "chat-1",
        runId: "run-react-tool-decreased-live",
        updatedAt: 1780837894831,
        liveSeq: 71,
        _type: "submit",
        submit: { type: "request.submit" },
        answer: { type: "awaiting.answer" }
      }),
      JSON.stringify(reactToolRecord("run-react-tool-decreased-live", 70, 1))
    ].join("\n"));

    expect(issues.some((issue) => issue.code === "LIVESEQ_DUPLICATE" && issue.recordIndex === 2)).toBe(true);
    expect(issues.some((issue) => issue.code === "LIVESEQ_DECREASE" && issue.recordIndex === 2)).toBe(true);
  });

  test("plan-execute usage accepts final details and rejects old aliases through the common schema", () => {
    const issues = auditRaw(JSON.stringify({
      chatId: "chat-1",
      runId: "run-plan-usage",
      updatedAt: 1780837895831,
      liveSeq: 1,
      messages: [{ role: "assistant", content: [] }],
      usage: {
        promptTokens: 1,
        promptTokensDetails: {
          cacheHitTokens: 0.5,
          cacheMissTokens: 0.5
        },
        completionTokens: 2,
        completionTokensDetails: {
          reasoningTokens: 1
        },
        totalTokens: 3,
        estimatedCost: {
          currency: "CNY",
          inputCacheHit: 0.00012480000000000002,
          inputCacheMiss: 0.0192,
          output: 0.001158,
          total: 0.0204828
        }
      },
      modelKey: "th-deepseek-v4-pro",
      reasoningEffort: "HIGH",
      _type: "plan-execute",
      stage: "plan",
      seq: 1
    }));

    expect(issues.filter((issue) => issue.severity === "error")).toHaveLength(0);
    expect(issues.filter((issue) => issue.severity === "warning")).toHaveLength(0);

    const aliasIssues = auditRaw(JSON.stringify({
      chatId: "chat-1",
      runId: "run-plan-usage-alias",
      updatedAt: 1780837895831,
      liveSeq: 1,
      messages: [{ role: "assistant", content: [] }],
      usage: {
        promptTokens: 1,
        promptTokensDetails: {
          [legacyCachedTokensKey]: 1
        },
        completionTokens: 2,
        totalTokens: 3,
        [legacyPromptCacheHitTokensKey]: 1,
        [legacyPromptCacheMissTokensKey]: 0
      },
      _type: "plan-execute",
      stage: "plan",
      seq: 1
    }));

    expect(aliasIssues.some((issue) => issue.code === "UNKNOWN_FIELD" && issue.path === `usage.promptTokensDetails.${legacyCachedTokensKey}`)).toBe(true);
    expect(aliasIssues.some((issue) => issue.code === "UNKNOWN_FIELD" && issue.path === `usage.${legacyPromptCacheHitTokensKey}`)).toBe(true);
    expect(aliasIssues.some((issue) => issue.code === "UNKNOWN_FIELD" && issue.path === `usage.${legacyPromptCacheMissTokensKey}`)).toBe(true);
  });

  test("react requires top-level usage and contextWindow plus core nested fields", () => {
    const issues = auditRaw([
      JSON.stringify({
        chatId: "chat-1",
        runId: "run-react-required",
        updatedAt: 1780837893831,
        liveSeq: 1,
        messages: [{ role: "assistant", content: [] }],
        contextWindow: { currentSize: 1, maxSize: 10 },
        _type: "react",
        seq: 1
      }),
      JSON.stringify({
        chatId: "chat-1",
        runId: "run-react-required",
        updatedAt: 1780837894831,
        liveSeq: 2,
        messages: [{ role: "assistant", content: [] }],
        usage: { promptTokens: 1, completionTokens: 2, totalTokens: 3 },
        _type: "react",
        seq: 2
      }),
      JSON.stringify({
        chatId: "chat-1",
        runId: "run-react-required",
        updatedAt: 1780837895831,
        liveSeq: 3,
        messages: [{ role: "assistant", content: [] }],
        usage: { promptTokens: 1, completionTokens: 2 },
        contextWindow: { currentSize: 3 },
        _type: "react",
        seq: 3
      })
    ].join("\n"));

    expect(issues.some((issue) => issue.code === "MISSING_REQUIRED" && issue.path === "usage")).toBe(true);
    expect(issues.some((issue) => issue.code === "MISSING_REQUIRED" && issue.path === "contextWindow")).toBe(true);
    expect(issues.some((issue) => issue.code === "MISSING_REQUIRED" && issue.path === "usage.totalTokens")).toBe(true);
    expect(issues.some((issue) => issue.code === "MISSING_REQUIRED" && issue.path === "contextWindow.maxSize")).toBe(true);
  });

  test("react usage and contextWindow reject invalid numbers and unknown fields", () => {
    const issues = auditRaw([
      JSON.stringify({
        chatId: "chat-1",
        runId: "run-react-invalid",
        updatedAt: 1780837893831,
        liveSeq: 1,
        messages: [{ role: "assistant", content: [] }],
        usage: {
          promptTokens: -1,
          completionTokens: 1.5,
          totalTokens: "2",
          llmChatCompletionCount: -1,
          upstreamRequestId: 123,
          estimatedCost: {
            currency: "CNY",
            inputCacheHit: -0.01,
            inputCacheMiss: "0.01",
            output: 0,
            total: 0
          },
          timing: {
            firstTokenLatencyMs: -1,
            generationDurationMs: 1.5
          }
        },
        contextWindow: {
          currentSize: "3",
          estimatedNextCallSize: 2.5,
          maxSize: 0
        },
        _type: "react",
        seq: 1
      }),
      JSON.stringify({
        chatId: "chat-1",
        runId: "run-react-invalid",
        updatedAt: 1780837894831,
        liveSeq: 2,
        messages: [{ role: "assistant", content: [] }],
        usage: {
          modelKey: "th-deepseek-v4-pro",
          promptTokens: 1,
          promptTokensDetails: { cacheHitTokens: 1, extraPromptDetail: true },
          completionTokens: 2,
          completionTokensDetails: { reasoningTokens: 1, extraCompletionDetail: true },
          reasoningEffort: "HIGH",
          estimatedCost: {
            currency: "CNY",
            inputCacheHit: 0,
            inputCacheMiss: 0,
            output: 0,
            total: 0,
            extraField: true
          },
          timing: {
            firstTokenLatencyMs: 1,
            generationDurationMs: 2,
            extraTiming: true
          },
          totalTokens: 3,
          extraUsage: true
        },
        contextWindow: {
          currentSize: 3,
          maxSize: 10,
          [legacyActualContextSizeKey]: 3,
          [legacyEstimatedContextSizeKey]: 4,
          modelKey: "th-deepseek-v4-pro",
          reasoningEffort: "HIGH",
          extraContext: true
        },
        _type: "react",
        seq: 2
      })
    ].join("\n"));

    expect(issues.some((issue) => issue.code === "VALUE_OUT_OF_RANGE" && issue.path === "usage.promptTokens")).toBe(true);
    expect(issues.some((issue) => issue.code === "TYPE_MISMATCH" && issue.path === "usage.completionTokens")).toBe(true);
    expect(issues.some((issue) => issue.code === "TYPE_MISMATCH" && issue.path === "usage.totalTokens")).toBe(true);
    expect(issues.some((issue) => issue.code === "VALUE_OUT_OF_RANGE" && issue.path === "usage.llmChatCompletionCount")).toBe(true);
    expect(issues.some((issue) => issue.code === "TYPE_MISMATCH" && issue.path === "usage.upstreamRequestId")).toBe(true);
    expect(issues.some((issue) => issue.code === "VALUE_OUT_OF_RANGE" && issue.path === "usage.estimatedCost.inputCacheHit")).toBe(true);
    expect(issues.some((issue) => issue.code === "TYPE_MISMATCH" && issue.path === "usage.estimatedCost.inputCacheMiss")).toBe(true);
    expect(issues.some((issue) => issue.code === "VALUE_OUT_OF_RANGE" && issue.path === "usage.timing.firstTokenLatencyMs")).toBe(true);
    expect(issues.some((issue) => issue.code === "TYPE_MISMATCH" && issue.path === "usage.timing.generationDurationMs")).toBe(true);
    expect(issues.some((issue) => issue.code === "TYPE_MISMATCH" && issue.path === "contextWindow.currentSize")).toBe(true);
    expect(issues.some((issue) => issue.code === "TYPE_MISMATCH" && issue.path === "contextWindow.estimatedNextCallSize")).toBe(true);
    expect(issues.some((issue) => issue.code === "VALUE_OUT_OF_RANGE" && issue.path === "contextWindow.maxSize")).toBe(true);
    expect(issues.some((issue) => issue.code === "UNKNOWN_FIELD" && issue.path === "usage.extraUsage")).toBe(true);
    expect(issues.some((issue) => issue.code === "UNKNOWN_FIELD" && issue.path === "usage.modelKey")).toBe(true);
    expect(issues.some((issue) => issue.code === "UNKNOWN_FIELD" && issue.path === "usage.reasoningEffort")).toBe(true);
    expect(issues.some((issue) => issue.code === "UNKNOWN_FIELD" && issue.path === "usage.estimatedCost.extraField")).toBe(true);
    expect(issues.some((issue) => issue.code === "UNKNOWN_FIELD" && issue.path === "usage.timing.extraTiming")).toBe(true);
    expect(issues.some((issue) => issue.code === "UNKNOWN_FIELD" && issue.path === "usage.promptTokensDetails.extraPromptDetail")).toBe(true);
    expect(issues.some((issue) => issue.code === "UNKNOWN_FIELD" && issue.path === "usage.completionTokensDetails.extraCompletionDetail")).toBe(true);
    expect(issues.some((issue) => issue.code === "UNKNOWN_FIELD" && issue.path === `contextWindow.${legacyActualContextSizeKey}`)).toBe(true);
    expect(issues.some((issue) => issue.code === "UNKNOWN_FIELD" && issue.path === `contextWindow.${legacyEstimatedContextSizeKey}`)).toBe(true);
    expect(issues.some((issue) => issue.code === "UNKNOWN_FIELD" && issue.path === "contextWindow.modelKey")).toBe(true);
    expect(issues.some((issue) => issue.code === "UNKNOWN_FIELD" && issue.path === "contextWindow.reasoningEffort")).toBe(true);
    expect(issues.some((issue) => issue.code === "UNKNOWN_FIELD" && issue.path === "contextWindow.extraContext")).toBe(true);
  });

  test("schema validation reports required, type, enum, and unknown-field issues", () => {
    const issues = auditFixture("invalid-schema.jsonl", "balanced");
    expect(issues.some((issue) => issue.code === "MISSING_REQUIRED" && issue.path === "runId")).toBe(true);
    expect(issues.some((issue) => issue.code === "TYPE_MISMATCH" && issue.path === "updatedAt")).toBe(true);
    expect(issues.some((issue) => issue.code === "TYPE_MISMATCH" && issue.path === "query.role")).toBe(true);
    expect(issues.some((issue) => issue.code === "UNKNOWN_FIELD" && issue.path === "extraTop" && issue.severity === "error")).toBe(true);
    expect(issues.some((issue) => issue.code === "UNKNOWN_FIELD" && issue.path === "query.extraNested" && issue.severity === "error")).toBe(true);

    const exploratoryIssues = auditFixture("invalid-schema.jsonl", "exploratory");
    expect(exploratoryIssues.some((issue) => issue.code === "UNKNOWN_FIELD" && issue.path === "extraTop" && issue.severity === "error")).toBe(true);
  });

  test("JSONL rules report usage, context, awaiting, and liveSeq issues", () => {
    const issues = auditFixture("invalid-rules.jsonl", "balanced");
    expect(issues.some((issue) => issue.code === "USAGE_TOKEN_SUM")).toBe(true);
    expect(issues.some((issue) => issue.code === "CONTEXT_OVERFLOW")).toBe(true);
    expect(issues.some((issue) => issue.code === "MISSING_REQUIRED" && issue.path === "awaiting.0.questions")).toBe(true);
    expect(issues.some((issue) => issue.code === "NESTED_LIVESEQ")).toBe(true);
    expect(issues.some((issue) => issue.code === "LIVESEQ_DUPLICATE")).toBe(true);
    expect(issues.some((issue) => issue.code === "LIVESEQ_DECREASE")).toBe(true);
    expect(issues.some((issue) => issue.code === "MISSING_LIVESEQ")).toBe(true);
  });

  test("awaiting planning payload accepts option labels without timeout", () => {
    const issues = auditRaw([
      JSON.stringify(reactRecordWithAwaiting({
        awaitingId: "call_019f222e1de57fd392d073be",
        mode: "planning",
        type: "awaiting.ask",
        runId: "mr3b14lq",
        agentKey: "coder-thjhwf",
        timestamp: 1782984876265,
        view: {source: "builtin", key: "planning", renderer: "native"},
        planning: {
          id: "confirm",
          planningFile: "/Users/linlay/Project/zenmind/zenmind-env/chats/3712436e-6bda-467e-8eb8-400441def079/.tools/plans/mr3b14lq_planning_1.md",
          planningId: "mr3b14lq_planning_1",
          options: [
            { decision: "approve" },
            { decision: "reject" }
          ]
        }
      }, 1)),
      JSON.stringify(reactRecordWithAwaiting({
        awaitingId: "mq97x6ji_coder_plan_confirm_1",
        mode: "planning",
        type: "awaiting.ask",
        runId: "mq97x6ji",
        agentKey: "coder-1780997036997",
        timestamp: 1781165515440,
        view: {source: "builtin", key: "planning", renderer: "native"},
        planning: {
          id: "confirm",
          title: "实施此计划？",
          planningFile: "/Users/linlay/Project/zenmind/zenmind-env/chats/fd04b06a-57e8-4a46-8aa7-0b312ed8c5d1/.tools/plans/mq97x6ji_planning_1.md",
          planningId: "mq97x6ji_planning_1",
          options: [
            { decision: "approve", label: "是，实施此计划" },
            {
              decision: "reject",
              label: "否，请告知如何调整",
              input: {
                placeholder: "请告知如何调整",
                required: false,
                type: "text"
              }
            }
          ]
        }
      }, 2))
    ].join("\n"));

    expect(issues.filter((issue) => issue.severity === "error")).toHaveLength(0);
    expect(issues.filter((issue) => issue.severity === "warning")).toHaveLength(0);
  });

  test("current planning awaiting record does not report legacy schema errors", () => {
    const issues = auditRaw(JSON.stringify(reactRecordWithAwaiting({
      agentKey: "coder-tilxy6",
      awaitingId: "call_019f8cf55f7777b0bfafe15b",
      mode: "planning",
      planning: {
        id: "confirm",
        options: [
          { decision: "approve" },
          { decision: "reject" }
        ],
        planningFile: "/Users/linlay/Project/zenmind/zenmind-env/chats/dad6ce17-7758-4f4c-82de-089b9978e71c/.tools/planning/mrwxmgvv_planning_1.md",
        planningId: "mrwxmgvv_planning_1"
      },
      runId: "mrwxmgvv",
      timestamp: 1784776344354,
      type: "awaiting.ask",
      view: {source: "builtin", key: "planning", renderer: "native"}
    })));

    expect(issues.some((issue) => issue.code === "INVALID_ENUM" && issue.path === "awaiting.0.mode")).toBe(false);
    expect(issues.some((issue) => issue.code === "UNKNOWN_FIELD" && issue.path === "awaiting.0.planning")).toBe(false);
    expect(issues.some((issue) => issue.code === "MISSING_REQUIRED" && issue.path === "awaiting.0.timeout")).toBe(false);
    expect(issues.filter((issue) => issue.severity === "error")).toHaveLength(0);
    expect(issues.filter((issue) => issue.severity === "warning")).toHaveLength(0);
  });

  test("awaiting planning payload schema reports invalid planning shapes", () => {
    const issues = auditRaw([
      JSON.stringify(reactRecordWithAwaiting({
        awaitingId: "await-missing-planning",
        mode: "planning",
        type: "awaiting.ask",
        runId: "run-awaiting-schema",
        agentKey: "coder",
        timestamp: 1780837893831,
        view: {source: "builtin", key: "planning", renderer: "native"}
      }, 1)),
      JSON.stringify(reactRecordWithAwaiting({
        awaitingId: "await-options-type",
        mode: "planning",
        type: "awaiting.ask",
        runId: "run-awaiting-schema",
        agentKey: "coder",
        timestamp: 1780837894831,
        view: {source: "builtin", key: "planning", renderer: "native"},
        planning: {
          id: "confirm",
          title: "实施此计划？",
          options: "approve"
        }
      }, 2)),
      JSON.stringify(reactRecordWithAwaiting({
        awaitingId: "await-option-required",
        mode: "planning",
        type: "awaiting.ask",
        runId: "run-awaiting-schema",
        agentKey: "coder",
        timestamp: 1780837895831,
        view: {source: "builtin", key: "planning", renderer: "native"},
        planning: {
          id: "confirm",
          title: "实施此计划？",
          options: [
            { label: "是，实施此计划" },
            { decision: "reject" }
          ]
        }
      }, 3))
    ].join("\n"));

    expect(issues.some((issue) => issue.code === "MISSING_REQUIRED" && issue.path === "awaiting.0.planning")).toBe(true);
    expect(issues.some((issue) => issue.code === "TYPE_MISMATCH" && issue.path === "awaiting.0.planning.options")).toBe(true);
    expect(issues.some((issue) => issue.code === "MISSING_REQUIRED" && issue.path === "awaiting.0.planning.options.0.decision")).toBe(true);
    expect(issues.some((issue) => issue.code === "MISSING_REQUIRED" && issue.path.endsWith(".label"))).toBe(false);
  });

  test("non-planning awaiting modes still require timeout", () => {
    const issues = auditRaw([
      JSON.stringify(reactRecordWithAwaiting({
        awaitingId: "await-question",
        mode: "question",
        type: "awaiting.ask",
        runId: "run-awaiting-schema",
        agentKey: "coder",
        timestamp: 1780837893831,
        view: {source: "builtin", key: "main", renderer: "html"},
        questions: []
      }, 1)),
      JSON.stringify(reactRecordWithAwaiting({
        awaitingId: "await-approval",
        mode: "approval",
        type: "awaiting.ask",
        runId: "run-awaiting-schema",
        agentKey: "coder",
        timestamp: 1780837894832,
        view: {source: "builtin", key: "approval", renderer: "native"},
        approvals: []
      }, 2)),
      JSON.stringify(reactRecordWithAwaiting({
        awaitingId: "await-form",
        mode: "form",
        type: "awaiting.ask",
        runId: "run-awaiting-schema",
        agentKey: "coder",
        timestamp: 1780837893833,
        view: {source: "builtin", key: "form", renderer: "html"},
        forms: []
      }, 3))
    ].join("\n"));

    expect(issues.filter((issue) => issue.code === "MISSING_REQUIRED" && issue.path === "awaiting.0.timeout").map((issue) => issue.recordIndex)).toEqual([0, 1, 2]);
  });

  test("awaiting mode and event type are schema enums", () => {
    const issues = auditRaw([
      JSON.stringify(reactRecordWithAwaiting({
        awaitingId: "await-invalid-mode",
        mode: "review",
        type: "awaiting.ask",
        runId: "run-awaiting-schema",
        agentKey: "coder",
        timestamp: 1780837893831,
        timeout: 60,
        view: {source: "builtin", key: "main", renderer: "html"},
        questions: []
      }, 1)),
      JSON.stringify(reactRecordWithAwaiting({
        awaitingId: "await-invalid-type",
        mode: "question",
        type: "awaiting.answer",
        runId: "run-awaiting-schema",
        agentKey: "coder",
        timestamp: 1780837894831,
        timeout: 60,
        view: {source: "builtin", key: "main", renderer: "html"},
        questions: []
      }, 2)),
      JSON.stringify(reactRecordWithAwaiting({
        awaitingId: "await-legacy-plan",
        mode: "plan",
        type: "awaiting.ask",
        runId: "run-awaiting-schema",
        agentKey: "coder",
        timestamp: 1780837895831,
        view: {source: "builtin", key: "plan", renderer: "native"},
        plan: {
          id: "confirm",
          options: [
            { decision: "approve" },
            { decision: "reject" }
          ]
        }
      }, 3))
    ].join("\n"));

    expect(issues.some((issue) => issue.code === "INVALID_ENUM" && issue.path === "awaiting.0.mode")).toBe(true);
    expect(issues.some((issue) => issue.code === "INVALID_ENUM" && issue.path === "awaiting.0.type")).toBe(true);
    expect(issues.some((issue) => issue.recordIndex === 2 && issue.code === "INVALID_ENUM" && issue.path === "awaiting.0.mode")).toBe(true);
    expect(issues.some((issue) => issue.recordIndex === 2 && issue.code === "UNKNOWN_FIELD" && issue.path === "awaiting.0.plan")).toBe(true);
  });

  test("JSONL routing requires top-level _type and ignores top-level type fallback", () => {
    const issues = auditRaw(JSON.stringify({
      chatId: "chat-1",
      runId: "run-type-only",
      updatedAt: 1780837893831,
      liveSeq: 1,
      type: "query",
      query: {
        requestId: "req-1",
        chatId: "chat-1",
        role: "user",
        message: "hello",
        runId: "run-type-only"
      }
    }));

    expect(issues.some((issue) => issue.code === "INVALID_TYPE" && issue.path === "_type")).toBe(true);
  });

  test("steer JSONL hard-cuts to the dedicated payload while live event types stay separate", () => {
    const issues = auditFixture("invalid-event-steer.jsonl", "balanced");
    expect(issues.some((issue) => issue.recordIndex === 0 && issue.code === "MISSING_REQUIRED" && issue.path === "event")).toBe(true);
    expect(issues.some((issue) => issue.recordIndex === 0 && issue.code === "UNKNOWN_FIELD" && issue.path === "type" && issue.severity === "error")).toBe(true);
    expect(issues.some((issue) => issue.recordIndex === 1 && issue.code === "MISSING_REQUIRED" && issue.path === "steer")).toBe(true);
    expect(issues.some((issue) => issue.recordIndex === 2 && issue.code === "UNKNOWN_FIELD" && issue.path === "extraTop" && issue.severity === "error")).toBe(true);

    expect(issues.some((issue) => issue.recordIndex === 3 && issue.code === "MISSING_REQUIRED" && issue.path === "steer")).toBe(true);
    expect(issues.some((issue) => issue.recordIndex === 3 && issue.code === "UNKNOWN_FIELD" && issue.path === "event")).toBe(true);
    expect(issues.some((issue) => issue.recordIndex === 4 && issue.code === "NOT_ALLOWED" && issue.path === "event")).toBe(true);

    expect(issues.some((issue) => issue.recordIndex === 5 && issue.code === "UNKNOWN_FIELD" && issue.path === "steer.type")).toBe(true);
    expect(issues.some((issue) => issue.recordIndex === 5 && issue.code === "UNKNOWN_FIELD" && issue.path === "steer.timestamp")).toBe(true);
    expect(issues.some((issue) => issue.recordIndex === 5 && issue.code === "UNKNOWN_FIELD" && issue.path === "steer.seq")).toBe(true);
    expect(issues.some((issue) => issue.recordIndex === 5 && issue.code === "UNKNOWN_FIELD" && issue.path === "steer.liveSeq")).toBe(true);
    expect(issues.some((issue) => issue.recordIndex === 5 && issue.code === "VALUE_TOO_SHORT" && issue.path === "steer.requestId")).toBe(true);
    expect(issues.some((issue) => issue.recordIndex === 5 && issue.code === "VALUE_TOO_SHORT" && issue.path === "steer.steerId")).toBe(true);
    expect(issues.some((issue) => issue.recordIndex === 5 && issue.code === "VALUE_TOO_SHORT" && issue.path === "steer.message")).toBe(false);
    expect(issues.some((issue) => issue.recordIndex === 5 && issue.code === "INVALID_ENUM" && issue.path === "steer.role")).toBe(true);
    expect(issues.some((issue) => issue.recordIndex === 5 && issue.code === "STEER_CHATID_MISMATCH" && issue.path === "steer.chatId")).toBe(true);
    expect(issues.some((issue) => issue.recordIndex === 5 && issue.code === "STEER_RUNID_MISMATCH" && issue.path === "steer.runId")).toBe(true);
  });

  test("liveSeq missing is enforced by _type even when the run has no liveSeq", () => {
    const issues = auditFixture("missing-liveseq-by-type.jsonl", "balanced");
    const missingLiveSeq = issues.filter((issue) => issue.code === "MISSING_LIVESEQ");
    expect(missingLiveSeq.map((issue) => issue.recordIndex).sort()).toEqual([0, 1, 2, 3]);
  });

  test("cursor fields require positive integers", () => {
    const issues = auditRaw(JSON.stringify({
      chatId: "chat-1",
      runId: "run-cursors",
      updatedAt: 1780837893831,
      liveSeq: 0,
      messages: [{ role: "assistant", content: [], _liveSeq: 0 }],
      usage: { promptTokens: 1, completionTokens: 2, totalTokens: 3 },
      contextWindow: { currentSize: 3, maxSize: 10 },
      _type: "react",
      seq: 1.5
    }));

    expect(issues.some((issue) => issue.code === "VALUE_OUT_OF_RANGE" && issue.path === "liveSeq")).toBe(true);
    expect(issues.some((issue) => issue.code === "TYPE_MISMATCH" && issue.path === "seq")).toBe(true);
    expect(issues.some((issue) => issue.code === "VALUE_OUT_OF_RANGE" && issue.path === "messages.0._liveSeq")).toBe(true);
  });

  test("assistant tool_calls accept _toolId at tool-call level", () => {
    const issues = auditRaw(JSON.stringify({
      chatId: "chat-1",
      runId: "run-toolcall-toolid",
      updatedAt: 1780837893831,
      liveSeq: 1,
      query: {
        requestId: "req-1",
        chatId: "chat-1",
        role: "user",
        message: "call",
        runId: "run-toolcall-toolid",
        agentKey: "coder",
        accessLevel: "default",
        stream: true
      },
      messages: [
        { role: "user", content: "call" },
        {
          role: "assistant",
          content: [{ type: "text", text: "calling" }],
          tool_calls: [
            {
              id: "call_00_ArosXyz",
              type: "function",
              function: { name: "file_read", arguments: "{}" },
              _toolId: "call_00_ArosXyz"
            }
          ]
        }
      ],
      _type: "query"
    }));

    expect(issues.filter((issue) => issue.severity === "error")).toHaveLength(0);
    expect(issues.filter((issue) => issue.severity === "warning")).toHaveLength(0);
  });
});

describe("Live Events auditing", () => {
  test("Query decisions, steer origin, taskAgentKey and MCP target fields stay recognized", () => {
    const events = [
      { type: "request.query", requestId: "req-1", chatId: "chat-1", runId: "run-1", agentKey: "coder", message: "hello", lane: "explain", sideId: "side_1", origin: { type: "user" }, accessGrant: {}, planRunId: "planning-run", accessLevel: "default", hidden: true, planningMode: false, editingMode: false, model: { key: "model-a" }, includeUsage: true, includeFullText: true },
      { type: "request.steer", message: "", role: "user", references: [], origin: { type: "agent" } },
      { type: "task.start", taskId: "task-1", taskAgentKey: "researcher" },
      { type: "tool.result", toolId: "call-1", result: {}, target: { toolId: "connector/server/tool" }, toolLabel: "Target tool" }
    ];
    const issues = auditAnyRaw(events.map((event, index) => JSON.stringify({ ...event, seq: index + 1, timestamp: 1780837893831 + index })).join("\n"), "strict");
    expect(issues).toEqual([]);
  });

  test("request.steer remains a flat live event", () => {
    const issues = auditAnyRaw(JSON.stringify({
      seq: 15,
      type: "request.steer",
      requestId: "req-id",
      chatId: "chat-id",
      runId: "run-id",
      steerId: "steer-id",
      message: "补充要求",
      role: "user",
      liveSeq: 8,
      timestamp: 1785734522182
    }));

    expect(issues.filter((issue) => issue.severity === "error")).toHaveLength(0);
    expect(issues.filter((issue) => issue.severity === "warning")).toHaveLength(0);
  });

  test("awaiting ask and answer recognize planning payloads", () => {
    const issues = auditAnyRaw([
      JSON.stringify({
        seq: 1,
        type: "awaiting.ask",
        timestamp: 1784776344354,
        awaitingId: "await-planning",
        mode: "planning",
        view: {source: "builtin", key: "planning", renderer: "native"},
        runId: "run-planning",
        agentKey: "coder",
        planning: {
          id: "confirm",
          planningId: "run-planning_planning_1",
          options: [
            { decision: "approve" },
            { decision: "reject" }
          ]
        }
      }),
      JSON.stringify({
        seq: 2,
        type: "awaiting.answer",
        timestamp: 1784776345354,
        awaitingId: "await-planning",
        mode: "planning",
        status: "answered",
        submitId: "submit-planning",
        planning: {
          id: "confirm",
          planningId: "run-planning_planning_1",
          decision: "approve"
        }
      })
    ].join("\n"));

    expect(issues.filter((issue) => issue.code === "UNKNOWN_PAYLOAD_FIELD")).toHaveLength(0);
    expect(issues.filter((issue) => issue.severity === "error")).toHaveLength(0);
    expect(issues.filter((issue) => issue.severity === "warning")).toHaveLength(0);
  });
});

describe("WebSocket auditing", () => {
  test("HAR websocket messages parse only business data frames", () => {
    const raw = fs.readFileSync(path.join(root, "test/fixtures/ws/har-websocket.json"), "utf8");
    const parsed = parseInput(raw);
    expect(parsed.detectedMode).toBe("ws");
    expect(parsed.parseIssues).toHaveLength(0);
    expect(parsed.records.map((record) => record.frame)).toEqual(["request", "push", "response", "stream", "stream"]);
    expect(parsed.records).toHaveLength(5);
    expect(parsed.records[0].data).toMatchObject({
      frame: "request",
      type: "/api/query",
      id: "req-1",
      payload: { message: "hello" }
    });
    expect(parsed.records[0].wsDirection).toBe("send");
    expect(parsed.records[0].wsOpcode).toBe(1);
    expect(parsed.records[0].wsTime).toBe(1781103136100);
    expect(parsed.records[0].wsEntryIndex).toBe(0);
    expect(parsed.records[0].wsMessageIndex).toBe(1);

    const result = auditRecords(parsed.records, { parseIssues: parsed.parseIssues });
    expect(result.allIssues.filter((issue) => issue.severity === "error")).toHaveLength(0);
    expect(result.timeline.map((entry) => entry.typeLabel)).toEqual(["request", "push", "response", "stream", "stream"]);
    expect(result.timeline[0].time).toBe(1781103136100);
  });

  test("HAR websocket data parse errors are parse issues and non-business frames are skipped", () => {
    const raw = JSON.stringify({
      log: {
        entries: [
          {
            _webSocketMessages: [
              { type: "receive", time: 1, opcode: 1, data: "{\"type\":\"hot\"}" },
              { type: "receive", time: 2, opcode: 1, data: "{bad json" },
              { type: "receive", time: 3, opcode: 1, data: "{\"frame\":\"push\",\"type\":\"connected\",\"data\":{}}" }
            ]
          }
        ]
      }
    });

    const parsed = parseInput(raw);
    expect(parsed.detectedMode).toBe("ws");
    expect(parsed.records.map((record) => record.frame)).toEqual(["push"]);
    expect(parsed.parseIssues).toHaveLength(1);
    expect(parsed.parseIssues[0]).toMatchObject({ code: "WS_DATA_PARSE_JSON", path: "data" });
  });

  test("WS schema reports frame and core request payload problems", () => {
    const raw = [
      JSON.stringify({ frame: "bogus", type: "/api/query", id: "bad-frame" }),
      JSON.stringify({ frame: "response", type: "/api/query", id: "missing-msg", code: 0 }),
      JSON.stringify({ frame: "request", type: "/api/submit", id: "bad-submit", payload: { runId: "run-1", agentKey: "coder", awaitingId: "await-1", params: { answer: "nope" } } }),
      JSON.stringify({ frame: "request", type: "/api/access-level", id: "bad-access", payload: { runId: "run-1", agentKey: "coder", accessLevel: "admin" } })
    ].join("\n");

    const issues = auditAnyRaw(raw);
    expect(issues.some((issue) => issue.code === "INVALID_FRAME" && issue.path === "frame")).toBe(true);
    expect(issues.some((issue) => issue.code === "MISSING_REQUIRED" && issue.path === "msg")).toBe(true);
    expect(issues.some((issue) => issue.code === "TYPE_MISMATCH" && issue.path === "payload.params")).toBe(true);
    expect(issues.some((issue) => issue.code === "INVALID_ENUM" && issue.path === "payload.accessLevel")).toBe(true);
  });

  test("WS /api/query payload accepts mustUseSkills and rejects non-array values", () => {
    const validIssues = auditAnyRaw(JSON.stringify({
      frame: "request",
      type: "/api/query",
      id: "req-must-use-skills",
      payload: {
        message: "hello",
        agentKey: "coder",
        chatId: "chat-1",
        stream: true,
        mustUseSkills: ["webapp-builder"]
      }
    }));
    expect(validIssues.filter((issue) => issue.severity === "error")).toHaveLength(0);

    const invalidIssues = auditAnyRaw(JSON.stringify({
      frame: "request",
      type: "/api/query",
      id: "req-must-use-skills-invalid",
      payload: {
        message: "hello",
        agentKey: "coder",
        chatId: "chat-1",
        stream: true,
        mustUseSkills: "webapp-builder"
      }
    }));
    expect(invalidIssues.some((issue) => issue.code === "TYPE_MISMATCH" && issue.path === "payload.mustUseSkills")).toBe(true);
  });

  test("bare websocket arrays remain supported", () => {
    const parsed = parseInput(JSON.stringify([{ frame: "push", type: "connected", data: { sessionId: "ws_1" } }]), "ws");
    expect(parsed.records).toHaveLength(1);
    expect(parsed.records[0].frame).toBe("push");
  });
});

describe("timeline fields", () => {
  test("compact displays storage facts and failure cause without inventing a Run or cursor", () => {
    const entry = buildTimelineEntry(recordFrom(compactRecord({
      status: "failed", level: "summary", scope: "history", detail: "summary_model_failed", error: { code: "provider_timeout" }
    })))!;
    expect(entry.typeLabel).toBe("compact");
    expect(entry.time).toBe(1780837893871);
    expect(entry.runId).toBeNull();
    expect(entry.seq).toBeNull();
    expect(entry.liveSeq).toBeNull();
    expect(entry.summary).toBe("summary · history · failed · summary_model_failed · provider_timeout");
  });

  test("query exposes time, seq, liveSeq, type label, and summary separately", () => {
    const record = recordFrom({
      chatId: "chat-1",
      runId: "run-1",
      updatedAt: 1780837893831,
      liveSeq: 1,
      query: {
        requestId: "req-1",
        chatId: "chat-1",
        role: "user",
        message: "hello timeline",
        runId: "run-1"
      },
      _type: "query"
    });

    const entry = buildTimelineEntry(record)!;
    expect(entry.time).toBe(1780837893831);
    expect(entry.seq).toBeNull();
    expect(entry.liveSeq).toBe("1");
    expect(entry.typeLabel).toBe("query");
    expect(entry.summary).toBe("hello timeline");
  });

  test("react exposes seq and message liveSeq range outside the summary", () => {
    const record = recordFrom({
      chatId: "chat-1",
      runId: "run-1",
      updatedAt: 1780837959517,
      messages: [
        { role: "assistant", content: [{ type: "text", text: "first" }], _liveSeq: 17 },
        { role: "tool", tool_call_id: "tc-1", content: [{ type: "text", text: "done" }], _liveSeq: 31 }
      ],
      _type: "react",
      seq: 1
    });

    const entry = buildTimelineEntry(record)!;
    expect(entry.seq).toBe("1");
    expect(entry.liveSeq).toBe("17-31");
    expect(entry.typeLabel).toBe("react");
    expect(entry.summary).not.toContain("seq=1");
    expect(entry.summary).not.toContain("liveSeq");
  });

  test("react-tool exposes seq, liveSeq, type label, and message summary", () => {
    const record = recordFrom(reactToolRecord("run-react-tool-timeline", 11, 6));

    const entry = buildTimelineEntry(record)!;
    expect(entry.seq).toBe("6");
    expect(entry.liveSeq).toBe("11");
    expect(entry.typeLabel).toBe("react-tool");
    expect(entry.summary).toContain("messages 1");
    expect(entry.summary).toContain("tool x1");
    expect(entry.summary).toContain("ask_user_question");
  });
});

function auditFixture(fixture: string, strictness: "balanced" | "strict" | "exploratory" = "balanced") {
  const raw = fs.readFileSync(path.join(root, "test/fixtures/jsonl", fixture), "utf8");
  return auditRaw(raw, strictness);
}

function auditRaw(raw: string, strictness: "balanced" | "strict" | "exploratory" = "balanced") {
  const parsed = parseInput(raw, "jsonl");
  const result = auditRecords(parsed.records, { strictness, parseIssues: parsed.parseIssues });
  return result.allIssues;
}

function auditAnyRaw(raw: string, strictness: "balanced" | "strict" | "exploratory" = "balanced") {
  const parsed = parseInput(raw);
  const result = auditRecords(parsed.records, { strictness, parseIssues: parsed.parseIssues });
  return result.allIssues;
}

function recordFrom(data: JsonObject): ParsedRecord {
  const parsed = parseInput(JSON.stringify(data), "jsonl");
  return parsed.records[0];
}

function compactRecord(overrides: JsonObject = {}): JsonObject {
  return {
    _type: "compact", chatId: "chat-1", compactId: "compact-1", status: "completed",
    startedAt: 1780837893831, updatedAt: 1780837893871, durationMs: 40,
    ...overrides
  };
}

function queryRecord(runId: string, message: string, role = "user"): JsonObject {
  return {
    chatId: "chat-1",
    runId,
    updatedAt: 1780837893831,
    liveSeq: 1,
    query: {
      requestId: `req-${runId}`,
      chatId: "chat-1",
      role,
      message,
      runId,
      agentKey: "coder",
      accessLevel: "default",
      stream: true
    },
    messages: [{ role: "user", content: message }],
    system: {
      cacheKey: "react:main",
      fingerprint: "sha256:test",
      systemMessage: { role: "system", content: "You are helpful" },
      tools: [],
      model: { key: "th-minimax", protocol: "OPENAI" },
      toolChoice: "auto",
      requestOptions: {
        stream: true,
        stream_options: { include_usage: true },
        temperature: 0
      }
    },
    _type: "query"
  };
}

function reactRecordWithAwaiting(awaiting: JsonObject, seq = 1): JsonObject {
  return {
    chatId: "chat-1",
    runId: "run-awaiting-schema",
    updatedAt: 1780837893000 + seq,
    liveSeq: seq,
    messages: [{ role: "assistant", content: [] }],
    usage: { promptTokens: 1, completionTokens: 2, totalTokens: 3 },
    contextWindow: { currentSize: 3, maxSize: 10 },
    awaiting: [awaiting],
    _type: "react",
    seq
  };
}

function reactRecord(runId: string, liveSeq: number, seq: number): JsonObject {
  return {
    chatId: "chat-1",
    runId,
    updatedAt: 1780837893831 + liveSeq,
    liveSeq,
    messages: [{ role: "assistant", content: [{ type: "text", text: "working" }] }],
    usage: { promptTokens: 1, completionTokens: 2, totalTokens: 3 },
    contextWindow: { currentSize: 3, maxSize: 10 },
    _type: "react",
    seq
  };
}

function reactToolRecord(runId: string, liveSeq: number | undefined, seq: number, messageExtras: JsonObject = {}): JsonObject {
  return {
    chatId: "chat-1",
    runId,
    updatedAt: 1780837894831 + (liveSeq ?? 0),
    ...(liveSeq === undefined ? {} : { liveSeq }),
    messages: [
      {
        role: "tool",
        content: [{ type: "text", text: "[{\"id\":\"q1\",\"answers\":[\"测试指南\",\"Schema 架构说明\",\"审计错误码参考\"]}]" }],
        name: "ask_user_question",
        tool_call_id: "call_00_i2x6JApYatZaE9JdLMKn9423",
        ts: 1780837894831,
        ...messageExtras,
        _toolId: "call_00_i2x6JApYatZaE9JdLMKn9423"
      }
    ],
    _type: "react-tool",
    seq
  };
}

function hydrateTestSchemas() {
  const manifest = readJson("public/schemas/manifest.json");
  const schemaPaths = [...new Set(
    Object.values(manifest.formats)
      .flatMap((format: any) => format.schemaPaths ?? [])
  )] as string[];
  const schemas = schemaPaths.map((schemaPath: string) => readJson(`public/${schemaPath}`));
  const rules = { jsonl: readJson(`public/${manifest.rules.jsonl}`) };
  hydrateSchemaRegistry(manifest, schemas, rules);
}

function readJson(relPath: string) {
  return JSON.parse(fs.readFileSync(path.join(root, relPath), "utf8"));
}
