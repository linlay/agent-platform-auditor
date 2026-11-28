package fixture

import (
	"cmp"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"cli-auditor/internal/audit"
)

const Token = "cli-auditor-controlled-token"
const Answer = "CLI_AUDIT_OK"
const Chat = "fixture-chat"
const Run = "fixture-run"
const Awaiting = "fixture-awaiting"

type Fixture struct {
	server   *httptest.Server
	URL      string
	Ready    chan struct{}
	mode     string
	mu       sync.Mutex
	requests []audit.Request
	chat     string
	run      string
}

func Start(mode string) (*Fixture, error) {
	f := &Fixture{mode: mode, Ready: make(chan struct{}), requests: []audit.Request{}, chat: Chat, run: Run}
	if mode == "connection-failure" {
		listener, err := net.Listen("tcp4", "127.0.0.1:0")
		if err != nil {
			return nil, err
		}
		f.URL = "http://" + listener.Addr().String()
		return f, listener.Close()
	}
	f.server = httptest.NewServer(http.HandlerFunc(f.serve))
	f.URL = f.server.URL
	return f, nil
}

func (f *Fixture) Finish() []audit.Request {
	if f.server != nil {
		f.server.CloseClientConnections()
		f.server.Close()
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.requests
}

func (f *Fixture) record(request audit.Request) (int, int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	count := 1
	for _, recorded := range f.requests {
		if recorded.Path == request.Path {
			count++
		}
	}
	f.requests = append(f.requests, request)
	return len(f.requests) - 1, count
}

func (f *Fixture) serve(w http.ResponseWriter, r *http.Request) {
	request := audit.Request{Method: r.Method, Path: r.URL.Path, Query: map[string]string{}, CredentialMatched: r.Header.Get("Authorization") == "Bearer "+Token}
	for key, values := range r.URL.Query() {
		if len(values) > 0 {
			request.Query[key] = values[0]
		}
	}
	r.Body = http.MaxBytesReader(w, r.Body, 8<<20)
	if strings.HasPrefix(r.Header.Get("Content-Type"), "multipart/form-data") {
		if err := r.ParseMultipartForm(1 << 20); err != nil {
			http.Error(w, "bad multipart", 400)
			return
		}
		defer r.MultipartForm.RemoveAll()
		request.Fields = map[string]string{}
		for key, values := range r.MultipartForm.Value {
			if len(values) > 0 {
				request.Fields[key] = values[0]
			}
		}
		if body := request.Fields["request"]; json.Valid([]byte(body)) {
			request.Body = json.RawMessage(body)
		}
		for field, files := range r.MultipartForm.File {
			for _, header := range files {
				file, err := header.Open()
				if err != nil {
					http.Error(w, "bad file", 400)
					return
				}
				hash := sha256.New()
				size, err := io.Copy(hash, file)
				file.Close()
				if err != nil {
					http.Error(w, "bad file", 400)
					return
				}
				request.Files = append(request.Files, audit.FileSummary{Field: field, Name: header.Filename, Size: size, SHA256: fmt.Sprintf("%x", hash.Sum(nil))})
			}
		}
		slices.SortStableFunc(request.Files, func(a, b audit.FileSummary) int { return cmp.Compare(a.Field, b.Field) })
	} else {
		body, _ := io.ReadAll(r.Body)
		if json.Valid(body) {
			request.Body = body
		}
	}
	index, count := f.record(request)
	save := func(status int, response any) {
		f.mu.Lock()
		f.requests[index].HTTPStatus, f.requests[index].Response = status, response
		f.mu.Unlock()
	}
	write := func(status int, response any) {
		save(status, response)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(response)
	}
	ok := func(data any) { write(200, map[string]any{"code": 0, "data": data}) }
	fail := func(status int, msg string, data any) {
		write(status, map[string]any{"code": status, "msg": msg, "data": data})
	}
	if f.mode == "auth-failure" || (f.mode == "profile" && !request.CredentialMatched) {
		fail(401, "unauthorized", nil)
		return
	}
	switch r.Method + " " + r.URL.Path {
	case "GET /api/agents":
		ok([]any{map[string]string{"key": "review", "name": "Fixture reviewer"}})
	case "GET /api/agent":
		if r.URL.Query().Get("agentKey") != "review" {
			fail(404, "agent not found", nil)
			return
		}
		ok(map[string]any{"key": "review", "name": "Fixture reviewer", "engine": "native", "mode": "CHAT", "tools": []string{"result_submit", "read"}, "skills": []string{"configured"}, "defaultAccessLevel": "ask_for_approval", "interactionConfig": map[string]any{"accessLevel": true, "attachment": map[string]bool{"skills": true}}})
	case "GET /api/model-options":
		ok(map[string]any{"models": []any{map[string]string{"key": "fixture-model"}}})
	case "GET /api/connectors":
		ok(map[string]any{"connectors": []any{map[string]string{"key": "fixture-connector"}}})
	case "GET /api/skills":
		ok(map[string]any{"skills": []any{map[string]any{"id": "configured", "configured": true}, map[string]any{"id": "extra", "configured": false}}})
	case "POST /api/upload":
		if f.mode == "upload-failure" && count == 2 {
			fail(400, "second upload rejected", nil)
			return
		}
		if len(request.Files) != 1 {
			fail(400, "expected a file", nil)
			return
		}
		chat := request.Fields["chatId"]
		if chat == "" {
			chat = Chat
		}
		id := strconv.Itoa(count)
		ok(map[string]any{"chatId": chat, "upload": map[string]string{"type": "file", "id": "upload-" + id, "url": "@chat/file-" + id}})
	case "POST /api/query":
		var q struct{ ChatID, RequestID string }
		_ = json.Unmarshal(request.Body, &q)
		chat, run := Chat, Run
		if q.ChatID != "" {
			chat = q.ChatID
			run = "fixture-next-run"
		}
		f.mu.Lock()
		f.chat, f.run = chat, run
		f.mu.Unlock()
		response := map[string]any{"transport": "SSE", "scenario": f.mode, "chatId": chat, "runId": run}
		save(200, response)
		w.Header().Set("Content-Type", "text/event-stream")
		w.WriteHeader(200)
		flusher := w.(http.Flusher)
		flusher.Flush()
		if f.mode == "timeout-before" {
			<-r.Context().Done()
			return
		}
		emit := func(seq int, kind string, payload map[string]any) {
			payload["seq"], payload["timestamp"], payload["type"] = seq, 1700000000000+seq, kind
			data, _ := json.Marshal(payload)
			fmt.Fprintf(w, "data: %s\n\n", data)
			flusher.Flush()
		}
		emit(1, "run.start", map[string]any{"chatId": chat, "runId": run, "requestId": q.RequestID})
		switch {
		case f.mode == "drop":
			return
		case f.mode == "sentinel":
			fmt.Fprint(w, "data: [DONE]\n\n")
			return
		case f.mode == "timeout-after" || f.mode == "signal" || f.mode == "hold":
			close(f.Ready)
			<-r.Context().Done()
		case strings.HasPrefix(f.mode, "await-") || f.mode == "bad-receipt":
			payload := map[string]any{"mode": strings.TrimPrefix(f.mode, "await-"), "chatId": chat, "runId": run, "awaitingId": Awaiting}
			if f.mode == "bad-receipt" {
				payload["mode"] = "approval"
				delete(payload, "awaitingId")
			}
			emit(2, "awaiting.ask", payload)
		case f.mode == "run.error" || f.mode == "run.cancel":
			emit(2, f.mode, map[string]any{"chatId": chat, "runId": run, "error": "fixture terminal"})
		default:
			emit(2, "run.complete", map[string]any{"chatId": chat, "runId": run})
			fmt.Fprint(w, "data: [DONE]\n\n")
		}
	case "GET /api/chat":
		f.mu.Lock()
		chat, run := f.chat, f.run
		f.mu.Unlock()
		runs := []any{map[string]any{"runId": "fixture-old-run", "completedAt": int64(1767225600000), "assistantText": "older answer"}}
		if f.mode != "delayed" || count >= 3 {
			answer := Answer
			if f.mode == "large-output" {
				answer += strings.Repeat(" CLI_AUDIT_LONG_UNBROKEN_VALUE", 2800)
			}
			runs = append(runs, map[string]any{"runId": run, "completedAt": int64(1767225601000), "assistantText": answer})
		}
		ok(map[string]any{"chatId": chat, "runs": runs})
	case "POST /api/execute":
		switch f.mode {
		case "execute-failure":
			ok(map[string]any{"chatId": Chat, "status": "failure", "reason": "missing page"})
		case "execute-approval":
			fail(403, "approval_required", map[string]any{"chatId": Chat, "error": map[string]string{"code": "approval_required", "message": "review needed"}})
		default:
			var req struct{ ChatID string }
			_ = json.Unmarshal(request.Body, &req)
			if req.ChatID == "" {
				req.ChatID = Chat
			}
			ok(map[string]any{"chatId": req.ChatID, "status": "success", "output": map[string]string{"marker": Answer}})
		}
	case "POST /api/interrupt":
		ok(map[string]bool{"accepted": true})
	default:
		fail(404, "fixture route not configured", nil)
	}
}

func (f *Fixture) AwaitSignal() <-chan time.Time {
	timer := make(chan time.Time, 1)
	go func() {
		select {
		case <-f.Ready:
			timer <- <-time.After(160 * time.Millisecond)
		case <-time.After(8 * time.Second):
		}
	}()
	return timer
}
