package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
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
	c, err := f.definition(audit.Target{ID: "fixture", Agent: "review"})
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
	f.Agent = "unsafe"
	if _, err = f.definition(audit.Target{ID: "real", Agent: "designated"}); err == nil {
		t.Fatal("accepted an undesignated instance Agent")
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
