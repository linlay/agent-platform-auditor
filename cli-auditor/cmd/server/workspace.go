package main

import (
	"encoding/json"
	"fmt"
	"log"
	"net"
	"net/http"
	"strings"
	"time"

	"cli-auditor/internal/audit"
)

const workspaceID = "workspace"
const workspaceModelAddress = "127.0.0.1:5189"

// The demo speaks the model provider protocol. CLI operations run in a
// subprocess against its own filesystem runtime.
func startDemoModel() (func(), error) {
	listener, err := net.Listen("tcp4", workspaceModelAddress)
	if err != nil {
		return nil, err
	}
	model := &http.Server{Handler: http.HandlerFunc(serveWorkspaceModel), ReadHeaderTimeout: 5 * time.Second}
	go func() {
		if err := model.Serve(listener); err != nil && err != http.ErrServerClosed {
			log.Printf("demo model: %v", err)
		}
	}()
	return func() { _ = model.Close() }, nil
}

type workspaceCatalogEntry struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Mode  string `json:"mode,omitempty"`
	Model string `json:"model,omitempty"`
}

func (s *server) workspaceCatalog(w http.ResponseWriter, r *http.Request) {
	target, err := s.target(workspaceID)
	if err != nil {
		problem(w, err)
		return
	}
	if !target.Available {
		problem(w, fmt.Errorf("本地 Platform 工作区不可用: %s", target.Error))
		return
	}
	out := map[string][]workspaceCatalogEntry{}
	for _, item := range []struct{ resource, key string }{{"agent", "agents"}, {"model", "models"}, {"skill", "skills"}, {"connector", "connectors"}} {
		step := audit.Step{Argv: []string{"catalog", item.resource, "list", "--timeout", "4s"}}
		obs := s.execute(r.Context(), s.binary, target, audit.Case{}, step)
		if obs.Process.Exit == nil || *obs.Process.Exit != 0 || obs.Process.Stdout.Truncated {
			problem(w, fmt.Errorf("读取 %s 目录失败: %s %s", item.resource, obs.Process.Error, strings.TrimSpace(obs.Process.Stderr.Text)))
			return
		}
		raw := obs.JSON
		if object, ok := raw.(map[string]any); ok {
			raw = object[item.key]
		}
		items, ok := raw.([]any)
		if !ok {
			problem(w, fmt.Errorf("%s 目录的 CLI JSON 缺少列表", item.resource))
			return
		}
		list := make([]workspaceCatalogEntry, 0, len(items))
		for _, value := range items {
			entry, _ := value.(map[string]any)
			field := func(k string) string { v, _ := entry[k].(string); return v }
			id := field("key")
			if id == "" {
				id = field("id")
			}
			if id == "" {
				continue
			}
			list = append(list, workspaceCatalogEntry{ID: id, Name: field("name"), Mode: field("mode"), Model: field("defaultModelKey")})
		}
		out[item.key] = list
	}
	write(w, 200, out)
}

// serveWorkspaceModel provides a small OpenAI-compatible deterministic model for
// the real Platform. The Agent, catalog, tool dispatch and persistence stay in Platform.
func serveWorkspaceModel(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost || r.URL.Path != "/v1/chat/completions" {
		http.NotFound(w, r)
		return
	}
	var req struct {
		Model    string
		Messages []struct {
			Role    string
			Content json.RawMessage
		}
		Tools []struct {
			Function struct {
				Name       string
				Parameters map[string]any
			}
		}
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<20)).Decode(&req); err != nil || len(req.Messages) == 0 {
		http.Error(w, "invalid model request", 400)
		return
	}
	profiles := map[string]string{"audit-chat": "本地对话", "audit-review": "本地审阅", "audit-reason": "本地分析", "audit-structured": "本地结构化"}
	label := profiles[req.Model]
	if label == "" {
		http.Error(w, "unknown local model", 404)
		return
	}
	var message string
	for i := len(req.Messages) - 1; i >= 0; i-- {
		if req.Messages[i].Role == "user" {
			_ = json.Unmarshal(req.Messages[i].Content, &message)
			break
		}
	}
	summary := label + "已收到请求。"
	if strings.Contains(message, "CLI_AUDIT_OK") {
		summary = "CLI_AUDIT_OK（" + label + "）"
	}
	delta := map[string]any{"content": summary}
	finish := "stop"
	if req.Messages[len(req.Messages)-1].Role != "tool" {
		for _, tool := range req.Tools {
			if tool.Function.Name != "result_submit" {
				continue
			}
			properties, _ := tool.Function.Parameters["properties"].(map[string]any)
			schema, _ := properties["output"].(map[string]any)
			if len(schema) == 0 || (len(schema) <= 2 && schema["properties"] == nil && schema["required"] == nil && !strings.Contains(message, "result_submit")) {
				continue
			}
			result, ok := exampleValue(schema, summary, 0).(map[string]any)
			if !ok {
				continue
			}
			arguments, _ := json.Marshal(map[string]any{"status": "success", "output": result})
			delta = map[string]any{"tool_calls": []any{map[string]any{"index": 0, "id": "call_workspace_result", "type": "function", "function": map[string]any{"name": "result_submit", "arguments": string(arguments)}}}}
			finish = "tool_calls"
			break
		}
	}
	frame, _ := json.Marshal(map[string]any{
		"id": "workspace-model", "object": "chat.completion.chunk", "model": req.Model,
		"choices": []any{map[string]any{"index": 0, "delta": delta, "finish_reason": finish}},
	})
	w.Header().Set("Content-Type", "text/event-stream")
	fmt.Fprintf(w, "data: %s\n\ndata: [DONE]\n\n", frame)
}

// exampleValue handles the sample schemas used by the workspace model.
func exampleValue(schema map[string]any, summary string, depth int) any {
	if depth >= 6 {
		return nil
	}
	if value, ok := schema["const"]; ok {
		return value
	}
	if value, ok := schema["default"]; ok {
		return value
	}
	if options, ok := schema["enum"].([]any); ok && len(options) > 0 {
		return options[0]
	}
	switch schema["type"] {
	case "object":
		out := map[string]any{}
		properties, _ := schema["properties"].(map[string]any)
		for key, value := range properties {
			child, _ := value.(map[string]any)
			out[key] = exampleValue(child, summary, depth+1)
			if key == "marker" && child["const"] == nil && child["enum"] == nil && child["default"] == nil && child["type"] == "string" {
				out[key] = "CLI_AUDIT_OK"
			}
		}
		return out
	case "array":
		return []any{}
	case "string":
		return summary
	case "boolean":
		return false
	case "integer", "number":
		return 0
	default:
		return nil
	}
}
