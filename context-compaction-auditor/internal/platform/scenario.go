package platform

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"context-compaction-auditor/internal/audit"
)

type compactResponse struct {
	HTTP int             `json:"http"`
	Body json.RawMessage `json:"body"`
}

func Run(ctx context.Context, binary string, c audit.Case) (result audit.Observation) {
	result.Origin = "platform"
	result.ChatID = chatID
	fail := func(err error) audit.Observation { result.Error = err.Error(); return result }
	add := func(a audit.Artifact) { result.Artifacts = append(result.Artifacts, a) }
	capture := &provider{phase: "seed", scenario: c.Scenario}
	gated := c.Scenario == "history-busy" || c.Scenario == "history-prefix-rewritten" || c.Scenario == "history-disk-failure"
	if gated {
		capture.entered = make(chan struct{}, 1)
		capture.release = make(chan struct{})
	}
	model, url, err := listen(capture)
	if err != nil {
		return fail(err)
	}
	defer func() {
		_ = model.Close()
		result.Artifacts = append(result.Artifacts, capture.artifacts(result.Error == "")...)
	}()

	p, err := newInstance(binary, url, 32000)
	if err != nil {
		return fail(err)
	}
	defer p.close()
	defer func() {
		if data, err := os.ReadFile(p.logPath); err == nil && len(data) > 0 && result.Error != "" {
			if len(data) > 32000 {
				data = data[len(data)-32000:]
			}
			result.Artifacts = append(result.Artifacts, audit.Artifact{ID: "platform-log", Label: "Platform 日志", Format: "text", Text: string(data)})
		}
	}()
	if err := p.start(ctx); err != nil {
		return fail(err)
	}

	tape := filepath.Join(p.chats, chatID+".jsonl")
	queries := []string{initial, correction, "AUDIT_TAIL_1: confirm outline", "AUDIT_TAIL_2: confirm references"}
	if c.Scenario == "history-no-l1" {
		queries = []string{initial}
	}
	if c.Scenario == "active-provider-overflow" || c.Scenario == "active-threshold-90" {
		for i := 1; i <= 5; i++ {
			queries = append(queries, fmt.Sprintf("RECENT_%d", i))
		}
	}
	if c.Scenario == "history-l1" {
		queries = nil
		for i := 1; i <= 7; i++ {
			queries = append(queries, fmt.Sprintf("L1_TURN_%d", i))
		}
	}
	if c.Scenario == "active-threshold-90" {
		for i := 0; i < 4; i++ {
			queries[i] += distinctText(250)
		}
	}
	for i, message := range queries {
		capture.setRequest(fmt.Sprintf("seed-%d", i+1))
		raw, err := p.query(ctx, fmt.Sprintf("seed-%d", i+1), message)
		capture.linkRun(fmt.Sprintf("seed-%d", i+1), raw)
		if err != nil {
			add(audit.Artifact{ID: "query-error", Label: "初始对话响应", Format: "text", Text: string(raw)})
			return fail(err)
		}
	}
	readTape := func(id, label string) ([]byte, error) {
		data, err := os.ReadFile(tape)
		if err == nil {
			add(audit.Artifact{ID: id, Label: label, Format: "jsonl", Text: string(data)})
		}
		return data, err
	}
	before, err := readTape("before", "压缩前 · JSONL")
	if err != nil {
		return fail(err)
	}
	if c.Scenario == "active-provider-overflow" || c.Scenario == "active-no-candidates" || c.Scenario == "active-threshold-90" {
		capture.setPhase("resume")
		capture.setRequest("active-overflow")
		message := "OVERFLOW_CASE: Continue the current task."
		if c.Scenario == "active-threshold-90" {
			message = "THRESHOLD_CASE: Continue with reference material." + distinctText(3350)
		}
		sse, _ := p.query(ctx, "active-overflow", message)
		capture.linkRun("active-overflow", sse)
		if !strings.Contains(string(sse), "data: [DONE]") {
			return fail(fmt.Errorf("活动压缩未收到 SSE 终态"))
		}
		if err := p.waitIdle(ctx); err != nil {
			return fail(err)
		}
		add(sseArtifact("active-events", "活动 Run SSE", sse))
		if _, err := readTape("after", "活动 Run 结束 · JSONL"); err != nil {
			return fail(err)
		}
		status, body, err := p.request(ctx, http.MethodGet, "/api/chat?chatId="+chatID+"&detail=detailed&includeRawMessages=true", nil)
		if err != nil {
			return fail(err)
		}
		if status != 200 || !json.Valid(body) {
			return fail(fmt.Errorf("活动 Run 回放 HTTP %d", status))
		}
		add(audit.Artifact{ID: "events", Label: "聊天回放 · 公开 API", Format: "json", Text: pretty(body)})
		return result
	}
	level := "summary"
	capture.setRequest("audit-compact")
	if c.Scenario == "history-no-l1" || c.Scenario == "history-l1" {
		level = "l1_tools"
	}
	var response compactResponse
	if gated {
		type completion struct {
			result compactResponse
			err    error
		}
		done := make(chan completion, 1)
		go func() {
			r, e := p.compact(ctx, "audit-compact", level)
			done <- completion{r, e}
		}()
		select {
		case <-capture.entered:
		case ended := <-done:
			if ended.err == nil {
				add(audit.JSONArtifact("receipt", "压缩 HTTP 终态", ended.result))
			}
			return fail(fmt.Errorf("压缩在摘要请求之前结束: %v", ended.err))
		case <-ctx.Done():
			return fail(ctx.Err())
		}
		err = func() error {
			switch c.Scenario {
			case "history-busy":
				busy, e := p.compact(ctx, "audit-competing-compact", level)
				if e != nil {
					return e
				}
				add(audit.JSONArtifact("busy", "并发压缩响应", busy))
				status, raw, e := p.request(ctx, http.MethodPost, "/api/query", map[string]any{"chatId": chatID, "requestId": "competing-query", "message": "Competing query"})
				if e != nil {
					return e
				}
				add(audit.JSONArtifact("query-busy", "并发续聊响应", compactResponse{status, raw}))
				return nil
			case "history-prefix-rewritten":
				changed := bytes.ReplaceAll(before, []byte("OUTPUT_FORMAT_PDF"), []byte("REWRITE_TEST_MARK"))
				if bytes.Equal(before, changed) {
					return fmt.Errorf("没有找到快照改写探针")
				}
				if err := os.WriteFile(tape, changed, 0600); err != nil {
					return err
				}
				_, err := readTape("mutation", "故障注入后的物理原文")
				return err
			case "history-disk-failure":
				dir := filepath.Join(p.chats, chatID)
				if err := os.MkdirAll(dir, 0700); err != nil {
					return err
				}
				return os.WriteFile(filepath.Join(dir, ".compact-backups"), []byte("synthetic backup directory obstruction"), 0600)
			}
			return nil
		}()
		close(capture.release)
		ended := <-done
		if err != nil {
			return fail(err)
		}
		response, err = ended.result, ended.err
	} else {
		response, err = p.compact(ctx, "audit-compact", level)
	}
	if err != nil {
		return fail(err)
	}
	add(audit.JSONArtifact("receipt", "压缩 HTTP 终态", response))
	if c.Scenario == "history-chain" {
		if _, err := readTape("after-first", "首轮压缩后 · JSONL"); err != nil {
			return fail(err)
		}
		for i := 1; i <= 2; i++ {
			req := fmt.Sprintf("chain-seed-%d", i)
			capture.setRequest(req)
			body, err := p.query(ctx, req, fmt.Sprintf("CHAIN_TAIL_%d", i))
			capture.linkRun(req, body)
			if err != nil {
				return fail(err)
			}
		}
		if _, err := readTape("before-second", "第二次压缩前 · JSONL"); err != nil {
			return fail(err)
		}
		capture.setRequest("audit-compact-second")
		response, err = p.compact(ctx, "audit-compact-second", level)
		if err != nil {
			return fail(err)
		}
		add(audit.JSONArtifact("receipt-second", "第二次压缩 HTTP 终态", response))
	}
	if _, err := readTape("after", "压缩后 · 物理 JSONL"); err != nil {
		return fail(err)
	}
	var envelope struct {
		Data struct {
			CompactID string
			Status    string
		}
	}
	_ = json.Unmarshal(response.Body, &envelope)
	compactID := envelope.Data.CompactID
	if compactID != "" && filepath.Base(compactID) == compactID && compactID != "." && compactID != ".." {
		if data, err := os.ReadFile(filepath.Join(p.chats, chatID, ".compact-backups", compactID+".jsonl")); err == nil {
			add(audit.Artifact{ID: "backup", Label: "Platform 写入的压缩备份", Format: "jsonl", Text: string(data)})
		}
	}

	if c.Scenario == "history-busy" {
		retry, err := p.compact(ctx, "audit-compact", level)
		if err != nil {
			return fail(err)
		}
		add(audit.JSONArtifact("retry", "相同 requestId 重试", retry))
		if _, err := readTape("after-retry", "重试后 · JSONL"); err != nil {
			return fail(err)
		}
	}
	if envelope.Data.Status == "completed" {
		if err := p.stop(); err != nil {
			return fail(err)
		}
		if err := p.start(ctx); err != nil {
			return fail(err)
		}
	}
	eventsCode, events, err := p.request(ctx, http.MethodGet, "/api/chat?chatId="+chatID+"&detail=detailed&includeRawMessages=true", nil)
	if err != nil {
		return fail(err)
	}
	if eventsCode == 200 && json.Valid(events) {
		add(audit.Artifact{ID: "events", Label: "聊天回放 · 公开 API", Format: "json", Text: pretty(events)})
	}
	if envelope.Data.Status == "completed" {
		status, body, err := p.request(ctx, http.MethodGet, "/api/chat/jsonl?chatId="+chatID, nil)
		if err != nil {
			return fail(err)
		}
		if status != 200 {
			return fail(fmt.Errorf("冷启动后的 JSONL 读取 HTTP %d: %s", status, body))
		}
		add(audit.Artifact{ID: "cold", Label: "冷启动回读 · JSONL", Format: "jsonl", Text: string(body)})
		capture.setPhase("resume")
		capture.setRequest("resume-1")
		sse, err := p.query(ctx, "resume-1", "AUDIT_RESUME: Continue the task using the current deliverable format.")
		add(sseArtifact("resume-events", "续聊 SSE", sse))
		capture.linkRun("resume-1", sse)
		if err != nil {
			return fail(err)
		}
		_, err = readTape("final", "续聊结束 · JSONL")
		if err != nil {
			return fail(err)
		}
	}
	return result
}

func (p *instance) query(ctx context.Context, id, message string) ([]byte, error) {
	status, body, err := p.request(ctx, http.MethodPost, "/api/query", map[string]any{
		"chatId": chatID, "agentKey": agentKey, "requestId": id, "message": message, "stream": true,
	})
	if err != nil {
		return body, err
	}
	terminal := false
	for _, line := range strings.Split(string(body), "\n") {
		if !strings.HasPrefix(line, "data:") {
			continue
		}
		var event struct{ Type string }
		if json.Unmarshal([]byte(strings.TrimSpace(strings.TrimPrefix(line, "data:"))), &event) != nil {
			continue
		}
		if event.Type == "run.complete" {
			terminal = true
		}
		if event.Type == "run.error" || event.Type == "run.cancel" {
			return body, fmt.Errorf("对话 %s: %s", id, line)
		}
	}
	if status != 200 || !terminal || !strings.Contains(string(body), "data: [DONE]") {
		return body, fmt.Errorf("对话 %s 未取得成功终态 (HTTP %d)", id, status)
	}
	return body, p.waitIdle(ctx)
}

// The stream ends before RunControl necessarily releases the chat. Use the
// public activeRun projection, which shares the coordinator lookup, as the
// barrier before requesting the history route or starting another turn.
func (p *instance) waitIdle(ctx context.Context) error {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	ticker := time.NewTicker(20 * time.Millisecond)
	defer ticker.Stop()
	for {
		status, raw, err := p.request(ctx, http.MethodGet, "/api/chat?chatId="+chatID+"&detail=simple", nil)
		if err != nil {
			return fmt.Errorf("等候会话空闲: %w", err)
		}
		var response struct {
			Data *struct{ ActiveRun json.RawMessage }
		}
		if status != http.StatusOK || json.Unmarshal(raw, &response) != nil || response.Data == nil {
			return fmt.Errorf("等候会话空闲时公开 Chat 查询失败 (HTTP %d)", status)
		}
		if active := response.Data.ActiveRun; len(active) == 0 || string(active) == "null" {
			return nil
		}
		select {
		case <-ctx.Done():
			return fmt.Errorf("等候会话空闲: %w", ctx.Err())
		case <-ticker.C:
		}
	}
}

func (p *instance) compact(ctx context.Context, id, level string) (compactResponse, error) {
	status, data, err := p.request(ctx, http.MethodPost, "/api/compact", map[string]string{
		"chatId": chatID, "requestId": id, "level": level, "trigger": "manual",
	})
	if err == nil && !json.Valid(data) {
		err = fmt.Errorf("压缩 HTTP %d 返回非 JSON: %s", status, data)
	}
	return compactResponse{status, data}, err
}

func sseArtifact(id, label string, body []byte) audit.Artifact {
	return audit.Artifact{ID: id, Label: label, Format: "sse", Text: string(body)}
}
func pretty(raw []byte) string {
	var out bytes.Buffer
	if json.Indent(&out, raw, "", "  ") != nil {
		return string(raw)
	}
	return out.String()
}
