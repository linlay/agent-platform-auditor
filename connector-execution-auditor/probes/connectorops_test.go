package connectorops

import (
	"agent-platform/internal/connector"
	"agent-platform/internal/connectorauth"
	"context"
	"encoding/json"
	sdk "github.com/modelcontextprotocol/go-sdk/mcp"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"
)

func TestAuditorLostConnectorResponse(t *testing.T) {
	var dispatches atomic.Int32
	observed := make(chan struct{}, 1)
	release := make(chan struct{})
	upstream := sdk.NewServer(&sdk.Implementation{Name: "ledger", Version: "1"}, nil)
	upstream.AddTool(&sdk.Tool{Name: "write", InputSchema: json.RawMessage(`{"type":"object"}`)}, func(ctx context.Context, _ *sdk.CallToolRequest) (*sdk.CallToolResult, error) {
		dispatches.Add(1)
		select {
		case observed <- struct{}{}:
		default:
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-release:
		}
		return &sdk.CallToolResult{StructuredContent: map[string]any{"ok": true}}, nil
	})
	endpoint := httptest.NewServer(sdk.NewStreamableHTTPHandler(func(*http.Request) *sdk.Server { return upstream }, &sdk.StreamableHTTPOptions{JSONResponse: true}))
	defer endpoint.Close()
	defer close(release)
	sources := connector.Sources{ExternalRoot: t.TempDir(), StateRoot: t.TempDir()}
	dir := filepath.Join(sources.ExternalRoot, "ledger")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	for file, value := range map[string]any{
		"connector.json": map[string]any{"id": "ledger", "name": "Ledger", "version": "1.0.0", "type": "mcp", "authMode": "none"},
		"mcp.json":       map[string]any{"mcpServers": map[string]any{"main": map[string]any{"type": "streamableHttp", "url": endpoint.URL}}},
	} {
		b, err := json.Marshal(value)
		if err != nil {
			t.Fatal(err)
		}
		if err = os.WriteFile(filepath.Join(dir, file), b, 0600); err != nil {
			t.Fatal(err)
		}
	}
	auth := connectorauth.New(t.Context(), sources, nil)
	service := Service{Auth: auth, Sources: sources}
	scope := Scope{Subject: "fixture", IdempotencyNamespace: "ledger", Execution: []Permission{{ConnectorID: "ledger", Adapter: "mcp"}}, Check: func() error { return nil }}
	req := Request{ConnectorID: "ledger", Adapter: "mcp", Component: "main", ToolName: "write", Arguments: map[string]any{}, IdempotencyKey: "auditor-lost-response"}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	done := make(chan error, 1)
	go func() { _, err := service.Invoke(ctx, scope, req); done <- err }()
	select {
	case <-observed:
	case err := <-done:
		t.Fatalf("before dispatch: %v", err)
	case <-time.After(8 * time.Second):
		t.Fatal("upstream did not observe dispatch")
	}
	cancel()
	var lost error
	select {
	case lost = <-done:
	case <-time.After(8 * time.Second):
		t.Fatal("canceled invocation did not settle")
	}
	restarted := Service{Auth: auth, Sources: sources}
	_, retry := restarted.Invoke(t.Context(), scope, req)
	if lost == nil || retry == nil {
		t.Fatal("unknown execution reported success")
	}
	b, _ := json.Marshal(map[string]any{"initialOutcome": lost.Error(), "retryOutcome": retry.Error(), "upstreamEffects": dispatches.Load()})
	t.Logf("AUDIT %s", b)
	if lost.Error() != "invocation_outcome_unknown" || retry.Error() != "invocation_outcome_unknown" || dispatches.Load() != 1 {
		t.Fatal("lost response triggered a second side effect or an incorrect receipt")
	}
}
