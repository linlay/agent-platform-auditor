package server

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// This fixture runs the ordinary Chat Validator process against real HTTP handlers.
func TestAuditorValidatorEvidence(t *testing.T) {
	marker := regexp.MustCompile(`(CV_(MEMORY|MAIL)_|FLOW_)[a-f0-9]{32}`)
	fixture := newTestFixtureWithModelHandler(t, func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Messages []struct {
				Role    string
				Content json.RawMessage
			}
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			http.Error(w, "invalid fixture request", 400)
			return
		}
		for i := len(body.Messages) - 1; i >= 0; i-- {
			msg := body.Messages[i]
			if msg.Role != "user" && msg.Role != "tool" {
				continue
			}
			if id := marker.Find(msg.Content); len(id) > 0 {
				writeProviderSSE(t, w, fmt.Sprintf(`{"choices":[{"delta":{"content":%q},"finish_reason":"stop"}]}`, string(id)), "[DONE]")
				return
			}
			if strings.Contains(string(msg.Content), "项目代号") {
				writeProviderSSE(t, w, `{"choices":[{"delta":{"tool_calls":[{"index":0,"id":"tool_auditor_question","type":"function","function":{"name":"ask_user_question","arguments":"{\"mode\":\"question\",\"questions\":[{\"question\":\"项目代号？\",\"type\":\"text\"}]}"}}]},"finish_reason":"tool_calls"}]}`, "[DONE]")
				return
			}
		}
		http.Error(w, "fixture expected a synthetic marker", 400)
	})
	srv := newLoopbackServer(t, fixture.server)
	defer srv.Close()
	reports := os.Getenv("AUDITOR_REPORT")
	cli := exec.Command(os.Getenv("AUDITOR_NODE"), os.Getenv("AUDITOR_CLI"), "--only", "C11,C15,I04", "--keep-chats", "--report-dir", reports)
	cli.Env = append(os.Environ(), "PLATFORM_URL="+srv.URL, "PLATFORM_AGENT_KEY=mock-agent", "PLATFORM_TOKEN=", "PLATFORM_TOKEN_FILE=", "PLATFORM_TIMEOUT_MS=10000")
	out, err := cli.CombinedOutput()
	t.Log(string(out))
	if err != nil {
		t.Fatal(err)
	}
	// Export a consistent read-only-database source and the synthetic Chat logs after completion.
	snapshot := filepath.Join(reports, "chats")
	if err := os.Mkdir(snapshot, 0700); err != nil {
		t.Fatal(err)
	}
	root := fixture.cfg.Paths.ChatsDir
	uri := url.URL{Scheme: "file", Path: filepath.Join(root, "chats.db"), RawQuery: "mode=ro"}
	db, err := sql.Open("sqlite", uri.String())
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err = db.Exec("VACUUM INTO ?", filepath.Join(snapshot, "chats.db")); err != nil {
		t.Fatal(err)
	}
	logs, err := filepath.Glob(filepath.Join(root, "cv_*.jsonl"))
	if err != nil || len(logs) == 0 {
		t.Fatalf("missing fixture JSONL: %v", err)
	}
	for _, log := range logs {
		b, err := os.ReadFile(log)
		if err != nil {
			t.Fatal(err)
		}
		if err = os.WriteFile(filepath.Join(snapshot, filepath.Base(log)), b, 0600); err != nil {
			t.Fatal(err)
		}
	}
}
