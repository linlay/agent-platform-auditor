package server

import (
	"agent-platform/internal/contracts"
	"agent-platform/internal/runtime/runstate"
	"agent-platform/internal/stream"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestAuditorBusyQuery(t *testing.T) {
	entered, release := make(chan struct{}), make(chan struct{})
	var once sync.Once
	var calls atomic.Int32
	f := newTestFixtureWithModelHandler(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		once.Do(func() { close(entered) })
		select {
		case <-release:
		case <-r.Context().Done():
			return
		}
		writeProviderSSE(t, w, `{"choices":[{"delta":{"content":"audit-result"},"finish_reason":"stop"}]}`, `[DONE]`)
	})
	var unblock sync.Once
	finish := func() { unblock.Do(func() { close(release) }) }
	defer finish()
	request := func(id string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		f.server.ServeHTTP(w, httptest.NewRequest("POST", "/api/query", strings.NewReader(fmt.Sprintf(`{"requestId":%q,"chatId":"audit-race","agentKey":"mock-agent","message":"audit"}`, id))))
		return w
	}
	done := make(chan *httptest.ResponseRecorder, 1)
	go func() { done <- request("audit-first") }()
	select {
	case <-entered:
	case <-time.After(10 * time.Second):
		t.Fatal("first query never reached provider")
	}
	secondDone := make(chan *httptest.ResponseRecorder, 1)
	go func() { secondDone <- request("audit-second") }()
	var second *httptest.ResponseRecorder
	select {
	case second = <-secondDone:
	case <-time.After(5 * time.Second):
		t.Fatal("second query did not return while first was busy")
	}
	finish()
	var first *httptest.ResponseRecorder
	select {
	case first = <-done:
	case <-time.After(10 * time.Second):
		t.Fatal("first query did not finish")
	}
	rows, err := f.chats.ListRuns("audit-race")
	if err != nil {
		t.Fatal(err)
	}
	terminal := 0
	for _, e := range decodeSSEMessages(t, first.Body.String()) {
		if e["type"] == "run.complete" {
			terminal++
		}
	}
	t.Logf("AUDIT %s", auditRunFacts(t, map[string]any{"firstHTTP": first.Code, "secondHTTP": second.Code, "providerCalls": calls.Load(), "storedRuns": len(rows), "completedEvents": terminal}))
	if first.Code != 200 || second.Code != 409 || calls.Load() != 1 || len(rows) != 1 || terminal != 1 {
		t.Fatal("admission, completion and persisted run counts disagree")
	}
}
func auditRunFacts(t *testing.T, fields map[string]any) string {
	t.Helper()
	b, err := json.Marshal(fields)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}
func TestAuditorRunCursor(t *testing.T) {
	runs := runstate.NewManager()
	s := contracts.QuerySession{RunID: "audit-run", ChatID: "audit-chat", AgentKey: "audit-agent", RunOwner: contracts.AgentRunOwner("audit-agent"), Detail: stream.DetailSimple}
	runs.Register(context.Background(), s)
	bus, ok := runs.EventBus(s.RunID)
	if !ok {
		t.Fatal("missing bus")
	}
	a := stream.NewAssembler(stream.StreamRequest{RunID: s.RunID, ChatID: s.ChatID, AgentKey: s.AgentKey, Detail: s.Detail})
	publish := func(es []stream.EventEmission) {
		for _, e := range es {
			if e.Visible {
				bus.Publish(e.Event.Data())
			}
		}
	}
	publish(a.BootstrapEmissions())
	publish(a.ConsumeEmissions(stream.ContentDelta{ContentID: "body", Delta: "before"}))
	cursor := bus.LatestSeq()
	srv := &Server{deps: Dependencies{Runs: runs}}
	bindTestRunControl(t, srv, s.RunID, "http", "")
	rec := &attachFlushRecorder{ResponseRecorder: httptest.NewRecorder(), afterSubscribe: func() {
		publish(a.ConsumeEmissions(stream.ContentDelta{ContentID: "body", Delta: "after"}))
		publish(a.CompleteEmissions())
		bus.Freeze()
	}}
	srv.handleAttach(rec, httptest.NewRequest("GET", fmt.Sprintf("/api/attach?runId=audit-run&agentKey=audit-agent&lastSeq=%d", cursor), nil))
	seq := cursor
	var deltas strings.Builder
	terminals := 0
	for _, e := range decodeSSEMessages(t, rec.Body.String()) {
		if e["type"] == "run.activity" {
			continue
		}
		n, ok := e["seq"].(float64)
		if !ok || int64(n) <= seq {
			t.Fatalf("cursor order: previous=%d next=%v", seq, e["seq"])
		}
		seq = int64(n)
		if e["type"] == "content.delta" {
			deltas.WriteString(fmt.Sprint(e["delta"]))
		}
		if e["type"] == "run.complete" {
			terminals++
		}
	}
	t.Logf("AUDIT %s", auditRunFacts(t, map[string]any{"cursor": cursor, "lastSeq": seq, "http": rec.Code, "deltas": deltas.String(), "terminalEvents": terminals}))
	if rec.Code != 200 || deltas.String() != "after" || terminals != 1 || !strings.Contains(rec.Body.String(), "[DONE]") {
		t.Fatal("attach replay differs from the expected suffix")
	}
}
