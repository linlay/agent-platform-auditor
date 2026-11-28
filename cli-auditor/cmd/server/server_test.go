package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"cli-auditor/internal/audit"
)

func TestLocalHTTPPolicyAndRoutes(t *testing.T) {
	s := server{}
	h := s.handler()
	for _, c := range []struct {
		method, path, host, origin string
		status                     int
	}{
		{"GET", "/api/health", "127.0.0.1:5187", "", 200},
		{"GET", "/api/missing", "127.0.0.1:5187", "", 404},
		{"GET", "/api/health", "different.example", "", 403},
		{"POST", "/api/free", "127.0.0.1:5187", "", 403},
		{"POST", "/api/free", "127.0.0.1:5187", "https://different.example", 403},
		{"POST", "/api/free", "127.0.0.1:5187", "http://127.0.0.1:5187", 404},
	} {
		w := httptest.NewRecorder()
		r := httptest.NewRequest(c.method, "http://"+c.host+c.path, strings.NewReader("{}"))
		r.Header.Set("Origin", c.origin)
		r.Header.Set("Content-Type", "application/json")
		h.ServeHTTP(w, r)
		if w.Code != c.status {
			t.Fatalf("%s %s: got %d, want %d", c.method, c.path, w.Code, c.status)
		}
	}
}

func TestFreeArgumentConstruction(t *testing.T) {
	f := freeInput{Command: "query", Agent: "review", Format: "json", Message: "--this is input", MessageMode: "position", Stdin: "pipe", Planning: "false", References: "[]"}
	c, err := f.definition(audit.Target{ID: workspaceID, Agent: "review"})
	if err != nil {
		t.Fatal(err)
	}
	got, _ := json.Marshal(c.Steps[0].Argv)
	if string(got) != `["query","--agent=review","--references=[]","--format=json","--planning=false","--","--this is input"]` {
		t.Fatal(string(got))
	}
	if c.Steps[0].Stdin != "pipe" || len(c.Steps[0].Checks) != 0 {
		t.Fatal(c)
	}

}

func TestOutputCaptureAndRedaction(t *testing.T) {
	var c capture
	raw := []byte(`{"token":"secret-token","message":"a Bearer user-token"}`)
	c.Write(raw)
	out := c.channel("secret-token")
	if out.Bytes != len(raw) || strings.Contains(out.Text, "secret-token") || strings.Contains(out.Text, "user-token") {
		t.Fatal(out)
	}
	var large capture
	large.Write(make([]byte, captureLimit+3))
	if out = large.channel(""); !out.Truncated || out.Bytes != captureLimit+3 {
		t.Fatal(out.Truncated, out.Bytes)
	}
	req := httptest.NewRequest(http.MethodGet, "http://127.0.0.1/", nil)
	if req.Host != "127.0.0.1" {
		t.Fatal(req.Host)
	}
}

func TestManagedRuntimeArgument(t *testing.T) {
	for _, test := range []struct{ input, want []string }{
		{[]string{"query", "--agent", "test", "Message"}, []string{"query", "--runtime-dir=/owned", "--agent", "test", "Message"}},
		{[]string{"catalog", "agent", "show", "test", "--timeout", "4s"}, []string{"catalog", "agent", "show", "test", "--runtime-dir=/owned", "--timeout", "4s"}},
		{[]string{"catalog", "agent", "list"}, []string{"catalog", "agent", "list", "--runtime-dir=/owned"}},
		{[]string{"catalog", "--help"}, []string{"catalog", "--help"}},
	} {
		if got := localArgv(test.input, "/owned"); !reflect.DeepEqual(got, test.want) {
			t.Fatalf("%v: %v", test.input, got)
		}
	}
}

func TestLocalTranscriptIsScopedToTheRun(t *testing.T) {
	root := t.TempDir()
	if err := os.Mkdir(filepath.Join(root, "chats"), 0700); err != nil {
		t.Fatal(err)
	}
	data := `{"_type":"query","chatId":"chat","runId":"wanted"}
{"_type":"react","chatId":"chat","runId":"other","messages":[{"role":"assistant","content":[{"type":"text","text":"wrong"}]}]}
{"_type":"react","chatId":"chat","runId":"wanted","messages":[{"role":"assistant","content":[{"type":"text","text":"expected"}]}]}
`
	if err := os.WriteFile(filepath.Join(root, "chats", "chat.jsonl"), []byte(data), 0600); err != nil {
		t.Fatal(err)
	}
	result := readLocalRun(root, audit.Identity{ChatID: "chat", RunID: "wanted"}).(map[string]any)
	if result["persisted"] != true || result["assistantText"] != "expected" {
		t.Fatal(result)
	}
}
