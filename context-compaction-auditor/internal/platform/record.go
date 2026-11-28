package platform

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"

	"context-compaction-auditor/internal/audit"
)

type recordedCall struct {
	RequestID  string          `json:"requestId,omitempty"`
	RunID      string          `json:"runId,omitempty"`
	At         time.Time       `json:"at"`
	Path       string          `json:"path"`
	WireBody   string          `json:"wireBody"`
	Body       json.RawMessage `json:"body"`
	Response   string          `json:"response"`
	HTTPStatus int             `json:"httpStatus"`
	Phase      string          `json:"phase"`
}

type provider struct {
	requestID string
	runIDs    map[string]string
	mu        sync.Mutex
	phase     string
	scenario  string
	calls     []recordedCall
	entered   chan struct{}
	release   chan struct{}
}

const (
	initial    = "OUTPUT_FORMAT_PDF: Produce the audit report as PDF."
	correction = "CORRECTION_MARKDOWN: Change the audit report to Markdown instead of PDF. Markdown is the only final deliverable."
	effective  = "FINAL_DELIVERABLE=MARKDOWN"
	reversed   = "FINAL_DELIVERABLE=PDF"
	summaryKey = "Summarize the conversation so a later turn can continue the work."
)

func (p *provider) setPhase(phase string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.phase = phase
}

func (p *provider) setRequest(id string) { p.mu.Lock(); defer p.mu.Unlock(); p.requestID = id }
func (p *provider) linkRun(id string, sse []byte) {
	p.mu.Lock()
	defer p.mu.Unlock()
	for _, line := range strings.Split(string(sse), "\n") {
		if !strings.HasPrefix(line, "data:") {
			continue
		}
		var event struct{ Type, RunID, RequestID string }
		if json.Unmarshal([]byte(strings.TrimPrefix(line, "data:")), &event) == nil && event.Type == "request.query" && event.RequestID == id {
			if p.runIDs == nil {
				p.runIDs = make(map[string]string)
			}
			p.runIDs[id] = event.RunID
			return
		}
	}
}

func (p *provider) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "expected POST", http.StatusMethodNotAllowed)
		return
	}
	const maxRequest = 12 << 20
	data, err := io.ReadAll(io.LimitReader(r.Body, maxRequest+1))
	if err != nil || len(data) > maxRequest || !json.Valid(data) {
		http.Error(w, "invalid model request", 400)
		return
	}
	var body struct {
		Messages []struct {
			Role    string
			Content any
		}
	}
	if json.Unmarshal(data, &body) != nil || len(body.Messages) == 0 {
		http.Error(w, "expected model messages", http.StatusBadRequest)
		return
	}
	summary := body.Messages[0].Role == "system" && strings.Contains(fmt.Sprint(body.Messages[0].Content), summaryKey)
	p.mu.Lock()
	phase := p.phase
	answer, finish, status := "Synthetic turn completed.", "stop", http.StatusOK
	if summary {
		phase = "summary"
		answer = "The user initially asked for PDF, then explicitly corrected it. " + effective + ". No PDF delivery."
		switch p.scenario {
		case "history-omission":
			answer = "The user requested an audit report. The team completed the outline."
		case "history-empty":
			answer = ""
		case "history-truncated":
			finish = "length"
		case "history-provider-error":
			status = http.StatusBadRequest
		case "history-provider-window":
			status = http.StatusBadRequest
		case "history-output-over":
			answer = distinctText(20000)
		}
	}
	if !summary && (p.scenario == "active-provider-overflow" || p.scenario == "active-no-candidates") && phase == "resume" {
		status = http.StatusBadRequest
	}
	if !summary && p.scenario == "history-l1" {
		last := body.Messages[len(body.Messages)-1]
		answer = "L1_RESPONSE " + fmt.Sprint(last.Content)
	}
	var response string
	if status != http.StatusOK {
		response = `{"error":{"message":"Synthetic provider rejected the request","type":"invalid_request_error","code":"invalid_request_error"}}`
		if p.scenario == "history-provider-window" || (p.scenario == "active-provider-overflow" || p.scenario == "active-no-candidates") {
			response = `{"error":{"message":"This model's maximum context length was exceeded","type":"invalid_request_error","code":"context_length_exceeded"}}`
		}
	} else {
		delta := map[string]string{"content": answer}
		if !summary && p.scenario == "history-l1" {
			delta["reasoning_content"] = "L1_REASON_" + p.requestID
		}
		chunk, _ := json.Marshal(map[string]any{"id": "synthetic", "choices": []any{map[string]any{"index": 0, "delta": delta, "finish_reason": finish}}})
		response = "data: " + string(chunk) + "\n\ndata: [DONE]\n\n"
	}
	index := len(p.calls)
	p.calls = append(p.calls, recordedCall{At: time.Now().UTC(), Path: r.URL.Path, Body: data, WireBody: string(data), Phase: phase, RequestID: p.requestID})
	entered, release := p.entered, p.release
	p.mu.Unlock()
	if summary && entered != nil {
		select {
		case entered <- struct{}{}:
		case <-r.Context().Done():
			return
		}
		select {
		case <-release:
		case <-r.Context().Done():
			return
		}
	}
	if status != http.StatusOK {
		w.Header().Set("Content-Type", "application/json")
	} else {
		w.Header().Set("Content-Type", "text/event-stream")
	}
	w.WriteHeader(status)
	count, _ := io.WriteString(w, response)
	p.mu.Lock()
	p.calls[index].HTTPStatus = status
	p.calls[index].Response = response[:count]
	p.mu.Unlock()
}

func (p *provider) artifacts(includeEmpty bool) []audit.Artifact {
	p.mu.Lock()
	defer p.mu.Unlock()
	var out []audit.Artifact
	for _, phase := range []string{"seed", "summary", "resume"} {
		calls := make([]recordedCall, 0)
		for _, call := range p.calls {
			if call.Phase == phase {
				call.RunID = p.runIDs[call.RequestID]
				calls = append(calls, call)
			}
		}
		if includeEmpty || len(calls) > 0 {
			out = append(out, audit.JSONArtifact(phase, "模型捕获 · "+phase, calls))
		}
	}
	return out
}

func distinctText(n int) string {
	var text strings.Builder
	for i := 0; i < n; i++ {
		fmt.Fprintf(&text, " unique-audit-fragment-%05d", i)
	}
	return text.String()
}
