package server

import (
	"agent-platform/internal/chat"
	"bytes"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"testing"
)

func TestAuditorArchiveRoundTrip(t *testing.T) {
	fixture := newTestFixture(t)
	_, active, archive := newArchiveHandlerTestServer(t, nil)
	srv, err := newRuntimeServer(Dependencies{Config: fixture.cfg, Registry: fixture.registry, Chats: active, Archives: archive, Archiver: chat.NewArchiver(active, archive), Runs: fixture.runs})
	if err != nil {
		t.Fatal(err)
	}
	const id = "audit-roundtrip"
	seedArchiveHandlerChat(t, active, id)
	run := "run-" + id
	root := filepath.Dir(active.ChatDir(id))
	request := func(method, path, body string) map[string]any {
		w := httptest.NewRecorder()
		srv.ServeHTTP(w, httptest.NewRequest(method, path, bytes.NewBufferString(body)))
		var reply struct {
			Code int
			Data map[string]any
		}
		if err := json.Unmarshal(w.Body.Bytes(), &reply); err != nil {
			t.Fatal(err)
		}
		if w.Code != 200 || reply.Code != 0 {
			t.Fatalf("%s: HTTP %d code %d", path, w.Code, reply.Code)
		}
		return reply.Data
	}
	lookup := func(dbpath, table string) int {
		u := url.URL{Scheme: "file", Path: dbpath, RawQuery: "mode=ro"}
		db, err := sql.Open("sqlite", u.String())
		if err != nil {
			t.Fatal(err)
		}
		defer db.Close()
		var n int
		err = db.QueryRow("SELECT COUNT(*) FROM "+table+" WHERE CHAT_ID_=? AND RUN_ID_=? AND FINISH_REASON_='complete'", id, run).Scan(&n)
		if err != nil {
			t.Fatal(err)
		}
		return n
	}
	activeDB := filepath.Join(root, "chats.db")
	archiveDB := filepath.Join(root, "archive", "archive.db")
	logPath := filepath.Join(root, id+".jsonl")
	read := func() []byte {
		b, err := os.ReadFile(logPath)
		if err != nil {
			t.Fatal(err)
		}
		found := false
		for _, l := range bytes.Split(bytes.TrimSpace(b), []byte("\n")) {
			var row map[string]any
			if err = json.Unmarshal(l, &row); err != nil {
				t.Fatal(err)
			}
			if row["runId"] == run && row["chatId"] == id {
				found = true
			}
		}
		if !found {
			t.Fatal("missing run in physical JSONL")
		}
		return b
	}
	verifyView := func(data map[string]any) {
		runs, ok := data["runs"].([]any)
		if !ok || len(runs) != 1 {
			t.Fatal("public view lost run")
		}
		r, ok := runs[0].(map[string]any)
		if !ok || r["runId"] != run || r["assistantText"] != "archived response" || r["finishReason"] != "complete" {
			t.Fatalf("public response does not match stored run: %v", data)
		}
	}
	first := read()
	before := lookup(activeDB, "RUNS")
	verifyView(request("GET", "/api/chat?chatId="+id, ""))
	body := `{"chatIds":["audit-roundtrip"]}`
	request("POST", "/api/chat/archive", body)
	if _, err := os.Stat(logPath); !os.IsNotExist(err) {
		t.Fatal("active log still present after archive")
	}
	archived := lookup(archiveDB, "ARCHIVED_RUNS")
	activeDuring := lookup(activeDB, "RUNS")
	verifyView(request("GET", "/api/archive?chatId="+id, ""))
	request("POST", "/api/archive/restore", body)
	restored := read()
	after := lookup(activeDB, "RUNS")
	archiveAfter := lookup(archiveDB, "ARCHIVED_RUNS")
	verifyView(request("GET", "/api/chat?chatId="+id, ""))
	b, _ := json.Marshal(map[string]any{"chatId": id, "runId": run, "activeBefore": before, "activeDuringArchive": activeDuring, "archiveRows": archived, "restoredRows": after, "archiveAfter": archiveAfter, "beforeSHA256": fmt.Sprintf("%x", sha256.Sum256(first)), "restoredSHA256": fmt.Sprintf("%x", sha256.Sum256(restored))})
	t.Logf("AUDIT %s", b)
	if before != 1 || activeDuring != 0 || archived != 1 || after != 1 || archiveAfter != 0 || !bytes.Equal(first, restored) {
		t.Fatal("storage round trip changed identity, row count or JSONL bytes")
	}
}
