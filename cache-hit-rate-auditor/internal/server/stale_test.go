package server

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestLoadStoreMarksInterruptedRuns(t *testing.T) {
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "web"), 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	payload := struct {
		Runs []RunRecord `json:"runs"`
	}{Runs: []RunRecord{
		{ID: "a", TestID: "__live_probe__", Status: "running"},
		{ID: "b", TestID: "__history__", Status: "passed"},
	}}
	data, err := json.Marshal(payload)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	if err := os.WriteFile(filepath.Join(root, "web", "runs.json"), data, 0o644); err != nil {
		t.Fatalf("write runs: %v", err)
	}

	store, err := LoadStore(root)
	if err != nil {
		t.Fatalf("load store: %v", err)
	}
	interrupted := store.runByIDOrFail(t, "a")
	if interrupted.Status != "error" || interrupted.Error == "" || interrupted.FinishedAt == 0 {
		t.Fatalf("expected interrupted run, got %+v", interrupted)
	}
	if kept := store.runByIDOrFail(t, "b"); kept.Status != "passed" {
		t.Fatalf("finished run must stay untouched, got %+v", kept)
	}

	reloaded, err := LoadStore(root)
	if err != nil {
		t.Fatalf("reload: %v", err)
	}
	if again := reloaded.runByIDOrFail(t, "a"); again.Status != "error" {
		t.Fatalf("interrupted state must persist, got %+v", again)
	}
}

func (s *Store) runByIDOrFail(t *testing.T, id string) RunRecord {
	t.Helper()
	record, ok := s.runByID(id)
	if !ok {
		t.Fatalf("run %s not found", id)
	}
	return record
}
