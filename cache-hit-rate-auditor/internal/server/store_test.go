package server

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestStoreRunTests(t *testing.T) {
	root := t.TempDir()
	passPath := filepath.Join(root, "pass.jsonl")
	failPath := filepath.Join(root, "fail.jsonl")

	writeFixtureFile(t, passPath, `{"chatId":"pass","runId":"r","updatedAt":1,"_type":"query","messages":[{"role":"user","content":"ok"}]}
{"chatId":"pass","runId":"r","updatedAt":2,"_type":"react","seq":1,"messages":[{"role":"assistant","content":"ok"}],"usage":{"promptTokens":10,"promptTokensDetails":{"cacheHitTokens":4,"cacheMissTokens":6}},"modelKey":"m"}
`)
	writeFixtureFile(t, failPath, `{"chatId":"fail","runId":"r","updatedAt":1,"_type":"query","messages":[{"role":"user","content":"ok"}]}
{"chatId":"fail","runId":"r","updatedAt":2,"_type":"react","seq":1,"messages":[{"role":"assistant","content":"ok"}],"usage":{"promptTokens":4,"promptTokensDetails":{"cacheHitTokens":9}},"modelKey":"m"}
`)

	store, err := LoadStore(root)
	if err != nil {
		t.Fatalf("load store: %v", err)
	}
	store.tests = []TestCase{
		{ID: "pass", Name: "Pass", Target: passPath, Enabled: true, Expect: Expectation{Status: "passed"}},
		{ID: "fail", Name: "Fail", Target: failPath, Enabled: true, Expect: Expectation{Status: "failed"}},
	}
	if err := store.saveTests(); err != nil {
		t.Fatalf("save tests: %v", err)
	}

	records, err := store.RunTests(RunRequest{TestID: "all"})
	if err != nil {
		t.Fatalf("run tests: %v", err)
	}
	if len(records) != 1 {
		t.Fatalf("expected 1 batch record, got %d", len(records))
	}
	if records[0].Status != "passed" {
		t.Fatalf("unexpected status: %s", records[0].Status)
	}
	if records[0].Report == nil {
		t.Fatalf("expected combined report")
	}
	if _, err := os.Stat(filepath.Join(root, "results", "web-runs", records[0].ID+".json")); err != nil {
		t.Fatalf("expected run report file: %v", err)
	}
}

func TestStoreUpsertAndDelete(t *testing.T) {
	store, err := LoadStore(t.TempDir())
	if err != nil {
		t.Fatalf("load store: %v", err)
	}
	store.tests = nil
	if err := store.UpsertTest(TestCase{ID: "t1", Name: "One", Target: "fixtures/x.jsonl", Enabled: true, Expect: Expectation{Status: "passed"}}); err != nil {
		t.Fatalf("upsert: %v", err)
	}
	if len(store.tests) != 1 {
		t.Fatalf("expected 1 test, got %d", len(store.tests))
	}
	if err := store.DeleteTest("t1"); err != nil {
		t.Fatalf("delete: %v", err)
	}
	if len(store.tests) != 0 {
		t.Fatalf("expected 0 tests, got %d", len(store.tests))
	}
}

func writeFixtureFile(t *testing.T, path, content string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(strings.TrimSpace(content)+"\n"), 0o644); err != nil {
		t.Fatalf("write fixture: %v", err)
	}
}
