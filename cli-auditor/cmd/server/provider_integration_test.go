//go:build integration

package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"cli-auditor/internal/audit"
)

// Runs the built Platform executable with a local scripted provider. It covers
// the same POST, run lifecycle, assertions and evidence as the browser.
func TestProviderSuites(t *testing.T) {
	root, err := filepath.Abs("../..")
	if err != nil {
		t.Fatal(err)
	}
	s := &server{root: root, cliGate: make(chan struct{}, 1)}
	s.suites, err = audit.LoadSuites(filepath.Join(root, "testsets"))
	if err != nil {
		t.Fatal(err)
	}
	results := t.TempDir()
	s.binary, s.cli = inspect(cliPath(root, ""), results)
	if s.binary.Error != "" {
		t.Fatal(s.binary.Error)
	}
	s.targets = []audit.Target{{ID: workspaceID, Agent: "workspace-general", Available: true, Mode: "local"}}
	s.manager, err = audit.NewManager(results, s.execute)
	if err != nil {
		t.Fatal(err)
	}
	const key = "synthetic-provider-token"
	for _, suite := range s.suites {
		if suite.Category != "provider" {
			continue
		}
		for _, c := range suite.Cases {
			t.Run(c.ID, func(t *testing.T) {
				for _, wrong := range []bool{false, true} {
					if wrong && c.ID != "query-arithmetic" && c.ID != "execute-inline" {
						continue
					}
					model := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
						if r.Header.Get("Authorization") != "Bearer "+key || r.URL.Path != "/model/chat/completions" {
							http.Error(w, "invalid destination or auth", 401)
							return
						}
						var request struct {
							Model    string
							Messages []struct {
								Role    string
								Content json.RawMessage
							}
						}
						if err := json.NewDecoder(r.Body).Decode(&request); err != nil || request.Model != "integration-model" || len(request.Messages) == 0 {
							http.Error(w, "invalid request", 400)
							return
						}
						last := request.Messages[len(request.Messages)-1]
						delta := map[string]any{"content": "done"}
						finish := "stop"
						if last.Role != "tool" {
							switch c.Steps[0].Argv[0] {
							case "query":
								answers := map[string]string{"query-arithmetic": "36", "query-extract": "T-409", "query-classify": "OK", "query-stdin": "48", "query-recall": "AZ-741", "query-update": "27", "query-choose": "B-9"}
								answer := answers[c.ID]
								if strings.Contains(string(last.Content), "本轮只回答 ACK") {
									answer = "ACK"
								}
								if wrong {
									answer = "wrong answer " + key
								}
								delta = map[string]any{"content": answer}
							case "execute":
								values := map[string]any{"execute-inline": map[string]int{"total": 13}, "execute-file": map[string]string{"invoiceId": "F-107"}, "execute-stdin": map[string]bool{"exceeded": true}, "execute-list": map[string][]int{"even": {4, 8}}, "execute-record": map[string]any{"sku": "BK3", "total": 28}, "execute-empty": map[string][]string{"ids": {}}}
								output := values[c.ID]
								if wrong {
									output = map[string]int{"total": 999}
								}
								args, _ := json.Marshal(map[string]any{"status": "success", "output": output})
								delta = map[string]any{"tool_calls": []any{map[string]any{"index": 0, "id": "call_result", "type": "function", "function": map[string]string{"name": "result_submit", "arguments": string(args)}}}}
								finish = "tool_calls"
							}
						}
						frame, _ := json.Marshal(map[string]any{"choices": []any{map[string]any{"index": 0, "delta": delta, "finish_reason": finish}}})
						w.Header().Set("Content-Type", "text/event-stream")
						fmt.Fprintf(w, "data: %s\n\ndata: [DONE]\n\n", frame)
					}))
					defer model.Close()
					input, _ := json.Marshal(map[string]any{"testsetId": suite.ID, "targetId": workspaceID, "operationId": audit.NewID(), "caseIds": []string{c.ID}, "provider": providerInput{Endpoint: model.URL + "/model/chat/completions", Model: "integration-model", APIKey: key}})
					resp := httptest.NewRecorder()
					s.startRun(resp, httptest.NewRequest("POST", "/api/runs", strings.NewReader(string(input))))
					if resp.Code != 202 {
						t.Fatal(resp.Body.String())
					}
					var run audit.Run
					if err := json.Unmarshal(resp.Body.Bytes(), &run); err != nil {
						t.Fatal(err)
					}
					deadline := time.Now().Add(30 * time.Second)
					for run.Finished == nil && time.Now().Before(deadline) {
						time.Sleep(50 * time.Millisecond)
						run, _ = s.manager.Get(run.ID)
					}
					detail, err := s.manager.Result(run.ID, c.ID)
					if err != nil {
						t.Fatal(err)
					}
					expected := "pass"
					if wrong {
						expected = "fail"
						if code := detail.Steps[0].Process.Exit; code == nil || *code != 0 {
							t.Fatal("wrong-answer control did not finish successfully")
						}
						failedBusinessValue := false
						for _, j := range detail.Steps[0].Checks {
							if j.Status == "fail" && (j.Path == "json.content" || j.Path == "json.output") {
								failedBusinessValue = true
							}
						}
						if !failedBusinessValue {
							t.Fatal("wrong-answer control did not reject the final business value")
						}
					}
					if detail.Status != expected {
						for _, step := range detail.Steps {
							t.Log(step.Process.Stderr.Text, step.Process.Stdout.Text)
							for _, j := range step.Checks {
								if j.Status != "pass" {
									t.Log(j.Label, j.Status, j.Actual)
								}
							}
						}
						t.Fatalf("got %v want %v", detail.Status, expected)
					}
					private := strings.TrimPrefix(detail.Steps[0].Process.Argv[1], "--runtime-dir=")
					if _, err := os.Stat(private); !os.IsNotExist(err) {
						t.Fatalf("temporary runtime still exists: %s", private)
					}
					evidence, _, err := s.manager.Export(run.ID, "json")
					if err != nil || strings.Contains(string(evidence), key) {
						t.Fatal("export error or unredacted credential")
					}
				}
			})
		}
	}
}
