package audit

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"
)

func fixtureCase(id string) Case {
	return Case{ID: id, Title: id, Steps: []Step{{Argv: []string{"query", "--format", "json", "message"}, Checks: []Check{{Label: "exit", Path: "process.exit", Op: "eq", Value: float64(0)}}}}}
}

func fixtureObservation(step Step, code int, stdout string) Observation {
	o := Observation{Process: Process{Argv: step.Argv, Exit: &code, Stdout: Channel{Text: stdout}}, Requests: []Request{}}
	Observe(&o, step)
	o.Checks = Evaluate(o, step.Checks)
	return o
}

func create(t *testing.T, m *Manager, operation string, cases ...Case) Run {
	t.Helper()
	r, err := m.Start(Option{Operation: operation, SuiteID: "fixture", Title: "suite", Cases: cases, Target: Target{ID: "fixture", Available: true}})
	if err != nil {
		t.Fatal(err)
	}
	return r
}
func await(t *testing.T, m *Manager, id string) Run {
	t.Helper()
	for until := time.Now().Add(3 * time.Second); time.Now().Before(until); {
		run, err := m.Get(id)
		if err != nil {
			t.Fatal(err)
		}
		if run.Finished != nil {
			return run
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("run did not finish")
	return Run{}
}

func TestAssertionsRespectMissingFalseAndLimit(t *testing.T) {
	o := Observation{Requests: []Request{{Path: "/api/query", Body: json.RawMessage(`{"editingMode":false,"skills":[]}`)}}}
	for i, check := range []Check{
		{Label: "absent", Path: "requests.0.body.planningMode", Op: "absent"},
		{Label: "false", Path: "requests.0.body.editingMode", Op: "eq", Value: false},
		{Label: "empty array", Path: "requests.0.body.skills", Op: "eq", Value: []any{}},
		{Label: "negative", Path: "counts.upload", Op: "eq", Value: 0},
	} {
		if got := Evaluate(o, []Check{check})[0].Status; got != "pass" {
			t.Fatalf("%d %s", i, got)
		}
	}
	o.Process.Stdout = Channel{Text: `{"marker":"ok"}`, Truncated: true}
	Observe(&o, Step{Argv: []string{"execute", "--format", "json"}})
	if got := Evaluate(o, []Check{{Label: "truncated", Path: "json.marker", Op: "eq", Value: "ok"}})[0].Status; got != "insufficient" {
		t.Fatal(got)
	}
}

func TestLocalHumanInputExitsWithoutPendingRun(t *testing.T) {
	step := Step{Argv: []string{"query", "--format", "json", "--agent", "reviewer", "question"}}
	receipt := `{"status":"awaiting","chatId":"chat","runId":"run","awaitingId":"input"}`
	legacy := fixtureObservation(step, 4, receipt)
	if legacy.PlatformState != "awaiting" || len(summarize(Result{Steps: []Observation{legacy}}).Pending) != 1 {
		t.Fatalf("legacy awaiting: %+v", legacy)
	}
	local := legacy
	local.Process.Argv = append([]string{"query", "--runtime-dir=/owned"}, step.Argv[1:]...)
	Observe(&local, step)
	if local.PlatformState != "human-input-exit" || len(summarize(Result{Steps: []Observation{local}}).Pending) != 0 {
		t.Fatalf("local waiting exit: %+v", local)
	}
}

func TestRunnerIdempotencyCancellationAndRecovery(t *testing.T) {
	dir := t.TempDir()
	started := make(chan struct{})
	var once sync.Once
	m, err := NewManager(dir, func(ctx context.Context, _ Binary, _ Target, _ Case, step Step) Observation {
		once.Do(func() { close(started) })
		<-ctx.Done()
		o := fixtureObservation(step, 130, `{"chatId":"c","runId":"r"}`)
		o.Process.Interrupted = true
		return o
	})
	if err != nil {
		t.Fatal(err)
	}
	r := create(t, m, "same", fixtureCase("first"), fixtureCase("second"))
	<-started
	if retry := create(t, m, "same", fixtureCase("first"), fixtureCase("second")); retry.ID != r.ID {
		t.Fatal(retry.ID)
	}
	if _, err := m.Start(Option{Operation: "same", Target: r.Target, SuiteID: "other", Cases: r.Cases}); !errors.Is(err, ErrConflict) {
		t.Fatal(err)
	}
	if _, err = m.Cancel(r.ID); err != nil {
		t.Fatal(err)
	}
	final := await(t, m, r.ID)
	if final.Status != "cancelled" || final.Results["first"].Status != "insufficient" || len(final.Results) != 1 {
		t.Fatal(final)
	}
	// Simulate interruption after evidence reached disk but before the run index.
	final.Status = "running"
	final.Results = map[string]Summary{}
	if err = WriteJSON(filepath.Join(dir, "runs", r.ID, "run.json"), final); err != nil {
		t.Fatal(err)
	}
	restored, err := NewManager(dir, nil)
	if err != nil {
		t.Fatal(err)
	}
	recovered, _ := restored.Get(r.ID)
	if recovered.Status != "interrupted" || recovered.Results["first"].Status != "insufficient" {
		t.Fatal(recovered)
	}
}

func TestComparisonAndFrozenReports(t *testing.T) {
	m, err := NewManager(t.TempDir(), func(_ context.Context, _ Binary, _ Target, _ Case, step Step) Observation {
		return fixtureObservation(step, 1, `{"chatId":"audit-aaa","runId":"audit-bbb"}`)
	})
	if err != nil {
		t.Fatal(err)
	}
	item := fixtureCase("compared")
	item.Samples = []Sample{{Path: "合同.txt", Data: []byte("fixture")}}
	if err = ValidateCase(&item); err != nil {
		t.Fatal(err)
	}
	a := await(t, m, create(t, m, "base", item).ID)
	b := await(t, m, create(t, m, "same", item).ID)
	cmp, err := m.Compare(a.ID, b.ID)
	if err != nil || cmp.Rows[0].Kind != "same-failure" {
		t.Fatal(cmp, err)
	}
	restored, err := m.Comparison(cmp.ID)
	if err != nil || restored.ID != cmp.ID {
		t.Fatal(restored, err)
	}
	item.Steps[0].Checks[0].Value = 0
	item.Steps[0].Stdin = "new input"
	c := await(t, m, create(t, m, "changed", item).ID)
	cmp, err = m.Compare(a.ID, c.ID)
	if err != nil || cmp.Rows[0].Kind != "input-changed" || cmp.Rows[0].Changes[0] != "stdin" {
		t.Fatal(cmp, err)
	}
	archive, _, err := m.Export(a.ID, "zip")
	if err != nil {
		t.Fatal(err)
	}
	files, err := zip.NewReader(bytes.NewReader(archive), int64(len(archive)))
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"report.json", "report.html", "samples/compared/合同.txt"} {
		file, err := files.Open(name)
		if err != nil {
			t.Fatal(err)
		}
		file.Close()
	}
	html, _, err := m.Export(a.ID, "html")
	if err != nil || !bytes.Contains(html, []byte(a.ID)) {
		t.Fatal(err)
	}
}

func TestDefinitionsRejectFileTraversalAndUnboundSteps(t *testing.T) {
	item := fixtureCase("one")
	item.Steps[0].Argv = []string{"query", "--file", "../../id.txt", "go"}
	if ValidateCase(&item) == nil {
		t.Fatal("accepted path traversal")
	}
	item.Steps[0].Argv = []string{"query", "--chat", "{{last}}", "go"}
	if ValidateCase(&item) == nil {
		t.Fatal("accepted an unknown binding")
	}
	sets, err := LoadSuites("../../testsets")
	if err != nil || len(sets) != 4 {
		t.Fatal(sets, err)
	}
	for _, set := range sets {
		if len(set.Cases) == 0 {
			t.Fatal(set)
		}
	}
	if _, err = os.Stat("../../testsets/cli-protocol/samples"); err != nil {
		t.Fatal(err)
	}
}

func TestComparisonIgnoresFixtureConnectionDiagnosticsClockAndPort(t *testing.T) {
	makeResult := func(clock, port string) Result {
		process := Process{Stderr: Channel{Text: clock + " outbound HTTP source=loopback proxy=direct stage=connect: connection refused\nGet \"http://127.0.0.1:" + port + "/api/agents\": outbound HTTP source=loopback proxy=direct stage=connect: connection refused\n"}}
		return Result{Status: "pass", Steps: []Observation{{Process: process}}}
	}
	a, _ := json.Marshal(compareActual(makeResult("2026/11/28 09:20:22", "49555")))
	b, _ := json.Marshal(compareActual(makeResult("2026/11/28 09:21:49", "49559")))
	if !bytes.Equal(a, b) {
		t.Fatalf("%s\n%s", a, b)
	}
}

func TestComparisonNormalizesDynamicIdentityAndTimestamps(t *testing.T) {
	makeResult := func(chat, run string, ts int) Result {
		step := Step{Argv: []string{"query", "--format", "jsonl", "message"}}
		event, _ := json.Marshal(map[string]any{"type": "run.start", "chatId": chat, "runId": run, "timestamp": ts})
		return Result{Status: "pass", Steps: []Observation{fixtureObservation(step, 0, string(event)+"\n")}}
	}
	a, _ := json.Marshal(compareActual(makeResult("chat-a", "run-a", 1)))
	b, _ := json.Marshal(compareActual(makeResult("c-b", "r-b", 2)))
	if !bytes.Equal(a, b) {
		t.Fatalf("%s\n%s", a, b)
	}
}
