package audit

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func writeFixture(t *testing.T, content string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "chat.jsonl")
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatalf("write fixture: %v", err)
	}
	return path
}

func TestRunNumericalInvariants(t *testing.T) {
	content := strings.Join([]string{
		`{"chatId":"chat-1","runId":"run-1","updatedAt":1000,"_type":"query","messages":[{"role":"user","content":"hello"}]}`,
		`{"chatId":"chat-1","runId":"run-1","updatedAt":1001,"_type":"react","seq":1,"messages":[{"role":"assistant","content":"ok"}],"usage":{"promptTokens":10,"promptTokensDetails":{"cacheHitTokens":4,"cacheMissTokens":6},"completionTokens":2,"totalTokens":12}}`,
	}, "\n") + "\n"
	report := Run([]string{writeFixture(t, content)})

	if report.Summary.ModelCalls != 1 || report.Summary.UsageCalls != 1 {
		t.Fatalf("unexpected summary: %+v", report.Summary)
	}
	if report.Status != "passed" {
		t.Fatalf("expected passed, got %s: %+v", report.Status, report.Findings)
	}
	if report.Summary.Errors != 0 || report.Summary.Warnings != 0 {
		t.Fatalf("expected no errors/warnings, got %+v", report.Summary)
	}
	if report.Summary.Infos != 1 {
		t.Fatalf("expected one info for possible system cache hit, got %+v", report.Findings)
	}
	if got := report.Models[0].HitRate; got < 0.399 || got > 0.401 {
		t.Fatalf("unexpected hit rate %.3f", got)
	}
}

func TestRunHitExceedsPromptIsError(t *testing.T) {
	content := strings.Join([]string{
		`{"chatId":"chat-1","runId":"run-1","updatedAt":1000,"_type":"query","messages":[{"role":"user","content":"hello"}]}`,
		`{"chatId":"chat-1","runId":"run-1","updatedAt":1001,"_type":"react","seq":1,"messages":[{"role":"assistant","content":"ok"}],"usage":{"promptTokens":4,"promptTokensDetails":{"cacheHitTokens":9},"completionTokens":2,"totalTokens":6}}`,
	}, "\n") + "\n"
	report := Run([]string{writeFixture(t, content)})

	if report.Status != "failed" || report.Summary.Errors != 1 {
		t.Fatalf("expected failed with one error, got %+v %+v", report.Status, report.Findings)
	}
	if report.Findings[0].Rule != "cache-hit-exceeds-prompt" {
		t.Fatalf("unexpected finding %s", report.Findings[0].Rule)
	}
}

func TestRunHitMissSumMismatchIsError(t *testing.T) {
	content := strings.Join([]string{
		`{"chatId":"chat-1","runId":"run-1","updatedAt":1000,"_type":"query","messages":[{"role":"user","content":"hello"}]}`,
		`{"chatId":"chat-1","runId":"run-1","updatedAt":1001,"_type":"react","seq":1,"messages":[{"role":"assistant","content":"ok"}],"usage":{"promptTokens":10,"promptTokensDetails":{"cacheHitTokens":3,"cacheMissTokens":3},"completionTokens":2,"totalTokens":12}}`,
	}, "\n") + "\n"
	report := Run([]string{writeFixture(t, content)})

	if report.Status != "failed" || report.Summary.Errors != 1 {
		t.Fatalf("expected failed with one error, got %+v %+v", report.Status, report.Findings)
	}
	if report.Findings[0].Rule != "cache-hit-miss-sum-mismatch" {
		t.Fatalf("unexpected finding %s", report.Findings[0].Rule)
	}
}

func TestAuditCallWithoutSharedPrefix(t *testing.T) {
	state := newReplayState()
	state.previousByGroup["group"] = []Message{{Role: "user", Content: "previous"}}
	call := &ModelCall{
		ChatID:          "chat-1",
		RunID:           "run-1",
		ModelKey:        "model-a",
		Line:            2,
		GroupKey:        "group",
		Usage:           Usage{Present: true, PromptTokens: 10, CacheHitTokens: 4, HasCacheHit: true},
		RequestMessages: []Message{{Role: "user", Content: "new"}},
	}

	findings := auditCall(call, state)
	if len(findings) != 1 || findings[0].Rule != "cache-hit-without-shared-prefix" || findings[0].Severity != SeverityWarning {
		t.Fatalf("unexpected findings: %+v", findings)
	}
}

func TestAuditCallIdenticalRequestReportsInfo(t *testing.T) {
	state := newReplayState()
	state.previousByGroup["group"] = []Message{{Role: "user", Content: "same"}}
	call := &ModelCall{
		ChatID:          "chat-1",
		RunID:           "run-1",
		ModelKey:        "model-a",
		Line:            2,
		GroupKey:        "group",
		Usage:           Usage{Present: true, PromptTokens: 10, CacheHitTokens: 0, HasCacheHit: true},
		RequestMessages: []Message{{Role: "user", Content: "same"}},
	}

	findings := auditCall(call, state)
	if len(findings) != 1 || findings[0].Rule != "expected-full-cache-hit-missing" || findings[0].Severity != SeverityInfo {
		t.Fatalf("unexpected findings: %+v", findings)
	}
}

func TestCanonicalMessageFlattensParts(t *testing.T) {
	raw := map[string]any{
		"role": "assistant",
		"content": []any{
			map[string]any{"type": "text", "text": "hello"},
			map[string]any{"type": "text", "text": "world"},
		},
		"tool_calls": []any{
			map[string]any{"id": "call-1", "function": map[string]any{"name": "read", "arguments": `{"path":"a"}`}},
		},
	}
	got := canonicalMessage(raw)
	if got.Content != "hello\nworld" {
		t.Fatalf("unexpected content %q", got.Content)
	}
	if !strings.Contains(got.ToolCallsJSON, `"id":"call-1"`) {
		t.Fatalf("unexpected tool calls %q", got.ToolCallsJSON)
	}
}

func TestJSONReportShape(t *testing.T) {
	report := Run([]string{})
	report.StartedAt = 1000
	report.FinishedAt = 2000
	data, err := json.Marshal(report)
	if err != nil {
		t.Fatalf("marshal report: %v", err)
	}
	if !strings.Contains(string(data), `"schemaVersion":1`) {
		t.Fatalf("unexpected JSON: %s", data)
	}
}

func TestCollectFilesSkipsHiddenJSONL(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, ".uploads.jsonl"), []byte("{}\n"), 0o644); err != nil {
		t.Fatalf("write hidden fixture: %v", err)
	}
	if err := os.WriteFile(filepath.Join(dir, "chat.jsonl"), []byte("{}\n"), 0o644); err != nil {
		t.Fatalf("write chat fixture: %v", err)
	}
	files, err := CollectFiles([]string{dir}, 0)
	if err != nil {
		t.Fatalf("collect files: %v", err)
	}
	if len(files) != 1 || filepath.Base(files[0]) != "chat.jsonl" {
		t.Fatalf("unexpected files: %+v", files)
	}
}
