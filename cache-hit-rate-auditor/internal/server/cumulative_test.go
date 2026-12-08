package server

import (
	"testing"

	"cache-hit-rate-auditor/internal/audit"
)

func historyRun(id, target string, models ...audit.ModelSummary) RunRecord {
	return RunRecord{
		ID:         id,
		TestID:     "__history__",
		Target:     target,
		Status:     "passed",
		FinishedAt: 1000,
		Report:     &audit.Report{Models: models},
	}
}

func TestCumulativeHitRatesPrefersCurrentHistoryPath(t *testing.T) {
	home := isolateHome(t)
	base := makeDir(t, home, "data")
	chats := makeDir(t, home, "data", "chats")
	other := makeDir(t, home, "other")

	store := &Store{
		root:     home,
		settings: Settings{CuteJHome: base},
		runs: []RunRecord{
			historyRun("old", other, audit.ModelSummary{ModelKey: "th-gpt-6-luna", HitRate: 0.1}),
			historyRun("new", chats,
				audit.ModelSummary{ModelKey: "TH-GPT-6-Luna", ReasoningEffort: "HIGH", HitRate: 0.5},
				audit.ModelSummary{ModelKey: "TH-GPT-6-Luna", ReasoningEffort: "NONE", HitRate: 0.2},
				audit.ModelSummary{ModelKey: "unknown", HitRate: 0.9},
			),
		},
	}

	rates, source := store.cumulativeHitRates()
	if source == nil || !source.Matched || source.RunID != "new" || source.Path != chats {
		t.Fatalf("expected matched source from current chats dir, got %+v", source)
	}
	if len(rates) != 2 {
		t.Fatalf("unknown model should be skipped, got %+v", rates)
	}
	if rate, ok := lookupCumulative(rates, "th-gpt-6-luna", "high"); !ok || rate != 0.5 {
		t.Fatalf("expected model+effort match, got %+v", rates)
	}
	if rate, ok := lookupCumulative(rates, "th-gpt-6-luna", "NONE"); !ok || rate != 0.2 {
		t.Fatalf("expected NONE effort rate, got %+v", rates)
	}
	if _, ok := lookupCumulative(rates, "th-gpt-6-luna", "MEDIUM"); ok {
		t.Fatalf("unexpected fallback when history has effort-level rows, got %+v", rates)
	}
}

func TestCumulativeHitRatesFallsBackToLatestWithData(t *testing.T) {
	home := isolateHome(t)
	base := makeDir(t, home, "data")
	makeDir(t, home, "data", "chats")
	other := makeDir(t, home, "other")

	store := &Store{
		root:     home,
		settings: Settings{CuteJHome: base},
		runs: []RunRecord{
			historyRun("old", other, audit.ModelSummary{ModelKey: "th-gpt-6-luna", HitRate: 0.3}),
			historyRun("empty", ""),
		},
	}

	rates, source := store.cumulativeHitRates()
	if source == nil || source.Matched || source.RunID != "old" {
		t.Fatalf("expected unmatched fallback source, got %+v", source)
	}
	if rate, ok := lookupCumulative(rates, "th-gpt-6-luna", "HIGH"); !ok || rate != 0.3 {
		t.Fatalf("expected model-level fallback for old history, got %+v", rates)
	}
}

func TestCumulativeHitRatesWithoutHistory(t *testing.T) {
	home := isolateHome(t)
	store := &Store{root: home, settings: Settings{CuteJHome: makeDir(t, home, "data")}}
	rates, source := store.cumulativeHitRates()
	if source != nil || len(rates) != 0 {
		t.Fatalf("expected empty result, got %+v %+v", rates, source)
	}
}
