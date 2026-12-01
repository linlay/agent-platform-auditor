package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"cli-auditor/internal/audit"
)

const maxHistoryRead = 64 << 20

// readLocalRun records the matching rows from the private CLI transcript.
func readLocalRun(runtimeDir string, identity audit.Identity, secret string) any {
	out := map[string]any{"source": "runtime JSONL", "chatId": identity.ChatID, "runId": identity.RunID, "persisted": false}
	fail := func(err error) any { out["error"] = err.Error(); return out }
	if !audit.ValidID(identity.ChatID) || !audit.ValidID(identity.RunID) {
		return fail(fmt.Errorf("无效的 Chat 或 Run ID"))
	}
	root, err := os.OpenRoot(runtimeDir)
	if err != nil {
		return fail(err)
	}
	defer root.Close()
	path := filepath.Join("chats", identity.ChatID+".jsonl")
	out["path"] = filepath.ToSlash(path)
	file, err := root.Open(path)
	if err != nil {
		return fail(err)
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return fail(err)
	}
	if !info.Mode().IsRegular() || info.Size() > maxHistoryRead {
		return fail(fmt.Errorf("本地会话文件超出采集范围"))
	}

	var text strings.Builder
	var kinds []string
	lines := bufio.NewScanner(io.LimitReader(file, maxHistoryRead))
	lines.Buffer(make([]byte, 4096), captureLimit)
	for lines.Scan() {
		var row struct {
			Type     string `json:"_type"`
			ChatID   string `json:"chatId"`
			RunID    string `json:"runId"`
			Messages []struct {
				Role    string
				Content []struct{ Type, Text string }
			}
		}
		if json.Unmarshal(lines.Bytes(), &row) != nil || row.RunID != identity.RunID || row.ChatID != identity.ChatID {
			continue
		}
		kinds = append(kinds, row.Type)
		for _, message := range row.Messages {
			if message.Role != "assistant" {
				continue
			}
			for _, part := range message.Content {
				if part.Type == "text" {
					text.WriteString(part.Text)
				}
			}
		}
	}
	if err = lines.Err(); err != nil {
		return fail(err)
	}
	out["persisted"] = len(kinds) > 0
	out["records"] = kinds
	out["assistantText"] = redact(text.String(), secret)
	return out
}
