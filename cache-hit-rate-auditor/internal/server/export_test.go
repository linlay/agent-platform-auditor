package server

import (
	"strings"
	"testing"

	"cache-hit-rate-auditor/internal/audit"
)

func TestRenderRunHTMLLive(t *testing.T) {
	run := RunRecord{
		ID:         "20261208-120000.000-live-abc123",
		TestName:   "全部模型缓存探测",
		Status:     "failed",
		StartedAt:  1000,
		FinishedAt: 61000,
		Live: &LiveReport{
			PlatformBase: "http://127.0.0.1:17078",
			ChatMode:     "reuse",
			Message:      "测试缓存",
			Summary: LiveSummary{
				Models: 2, Passed: 1, Failed: 1, AverageHitRate: 0.5,
			},
			Models: []LiveModelResult{
				{
					ModelKey: "th-deepseek-flash", ReasoningEffort: "MAX", Status: "passed",
					Second:  LiveUsage{PromptTokens: 100, CacheHitTokens: 90, Present: true},
					HitRate: 0.9, CumulativeHitRate: 0.5, CumulativePresent: true,
				},
				{
					ModelKey: "our-glm5_3", ReasoningEffort: "XHIGH", Status: "error",
					Error: "query status 500: database is locked",
				},
			},
			CumulativeSource: &CumulativeSource{RunID: "h1", Path: "/tmp/chats", Models: 26, Matched: true},
		},
	}

	page, err := RenderRunHTML(run)
	if err != nil {
		t.Fatalf("render: %v", err)
	}
	for _, want := range []string{
		"<!DOCTYPE html>",
		"全部模型缓存探测",
		"th-deepseek-flash",
		"最高",
		"超高",
		"90.0%",
		"累计命中率来自",
		"database is locked",
		"</html>",
	} {
		if !strings.Contains(page, want) {
			t.Fatalf("expected %q in html", want)
		}
	}
}

func TestRenderRunHTMLHistoryAndEscaping(t *testing.T) {
	run := RunRecord{
		ID:       "20261208-120000.000-history-abc123",
		TestName: "全部历史缓存命中率",
		Target:   "/tmp/chats",
		Status:   "warning",
		Report: &audit.Report{
			Summary: audit.Summary{Files: 117, Lines: 5108, ModelCalls: 2004, UsageCalls: 2004, Warnings: 1},
			Models: []audit.ModelSummary{
				{ModelKey: "th-minimax-m4", ReasoningEffort: "HIGH", Calls: 1507, PromptTokens: 100, CacheHitTokens: 96, HitRate: 0.96},
			},
			Findings: []audit.Finding{
				{Rule: "usage-negative", Severity: audit.SeverityWarning, ModelKey: "th-minimax-m4", Title: "<script>alert(1)</script>", Line: 12, ChatID: "c1"},
			},
		},
	}

	page, err := RenderRunHTML(run)
	if err != nil {
		t.Fatalf("render: %v", err)
	}
	for _, want := range []string{"全部历史缓存命中率", "/tmp/chats", "高", "96.0%", "警告"} {
		if !strings.Contains(page, want) {
			t.Fatalf("expected %q in html", want)
		}
	}
	if strings.Contains(page, "<script>alert(1)</script>") {
		t.Fatalf("finding title must be escaped")
	}
	if !strings.Contains(page, "&lt;script&gt;") {
		t.Fatalf("expected escaped script tag in html")
	}
}

func TestRenderRunHTMLErrorRun(t *testing.T) {
	page, err := RenderRunHTML(RunRecord{ID: "r1", TestName: "探测", Status: "error", Error: "服务重启，本次执行已中断"})
	if err != nil {
		t.Fatalf("render: %v", err)
	}
	if !strings.Contains(page, "执行中断") || !strings.Contains(page, "服务重启，本次执行已中断") {
		t.Fatalf("expected error section in html")
	}
}
