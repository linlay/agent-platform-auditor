package audit

import (
	"strings"
)

type replayState struct {
	messages          []Message
	systemKey         string
	systemFingerprint string
	systemPromptSeen  bool
	previousByGroup   map[string][]Message
}

func newReplayState() *replayState {
	return &replayState{previousByGroup: map[string][]Message{}}
}

func (s *replayState) processLine(line jsonLine) *ModelCall {
	value := line.Value
	value = projectCompactLine(value)
	if lineIsCompacted(value) {
		return nil
	}

	lineType := stringValue(value["_type"])
	runID := stringValue(value["runId"])

	if lineType == "query" {
		if queryHasSystem(value) {
			s.systemKey = firstNonEmptyString(systemCacheKey(value), s.systemKey)
			s.systemFingerprint = firstNonEmptyString(systemFingerprint(value), s.systemFingerprint)
			s.systemPromptSeen = true
		}
	}

	if isModelCallLine(lineType) && !isChildTaskLine(value) {
		call := &ModelCall{
			ChatID:          stringValue(value["chatId"]),
			RunID:           runID,
			ModelKey:        firstNonEmptyString(stringValue(value["modelKey"]), "unknown"),
			ReasoningEffort: stringValue(value["reasoningEffort"]),
			Line:            line.Number,
			Usage:           parseUsage(value["usage"]),
			RequestMessages: cloneMessages(s.messages),
			GroupKey:        s.groupKey(value),
		}
		if call.ChatID == "" {
			call.ChatID = chatIDFromLine(value)
		}
		return call
	}

	s.appendLineMessages(lineType, value)
	if lineType == "compact.checkpoint" || lineType == "compact.run.checkpoint" {
		s.resetToCheckpoint(value)
		s.systemKey = ""
		s.systemFingerprint = ""
		s.previousByGroup = map[string][]Message{}
	}
	return nil
}

func (s *replayState) appendLineMessages(lineType string, value map[string]any) {
	switch lineType {
	case "query":
		if lineIsSystemInitQuery(value) || isChildTaskLine(value) {
			return
		}
		s.messages = append(s.messages, canonicalMessages(value["messages"])...)
	case "steer":
		if msg := steerMessage(value); msg.Role != "" {
			s.messages = append(s.messages, msg)
		}
	case "react", "react-tool":
		if isChildTaskLine(value) {
			return
		}
		s.messages = append(s.messages, canonicalMessages(value["messages"])...)
	}
}

func (s *replayState) resetToCheckpoint(value map[string]any) {
	if messages := canonicalMessages(value["messages"]); len(messages) > 0 {
		s.messages = cloneMessages(messages)
		return
	}
	if summary := stringValue(value["summary"]); summary != "" {
		s.messages = []Message{{Role: "user", Content: "This summary replaces the earlier conversation history marked _compact.\n\n" + summary}}
		return
	}
	s.messages = nil
}

func (s *replayState) groupKey(value map[string]any) string {
	modelKey := firstNonEmptyString(stringValue(value["modelKey"]), "unknown")
	reasoning := stringValue(value["reasoningEffort"])
	chatID := firstNonEmptyString(stringValue(value["chatId"]), chatIDFromLine(value))
	return strings.Join([]string{chatID, modelKey, reasoning, s.systemKey, s.systemFingerprint}, "\x00")
}

func (s *replayState) previousRequest(groupKey string) ([]Message, bool) {
	previous, ok := s.previousByGroup[groupKey]
	return previous, ok
}

func (s *replayState) rememberRequest(groupKey string, messages []Message) {
	s.previousByGroup[groupKey] = cloneMessages(messages)
}

func isModelCallLine(lineType string) bool {
	return lineType == "react"
}

func isChildTaskLine(value map[string]any) bool {
	return stringValue(value["taskId"]) != "" || stringValue(value["taskAgentKey"]) != "" || stringValue(value["taskSubAgentKey"]) != "" || stringValue(value["subAgentKey"]) != ""
}

func lineIsSystemInitQuery(value map[string]any) bool {
	if stringValue(value["_type"]) != "query" {
		return false
	}
	query := mapValue(value["query"])
	if len(query) == 0 {
		return value["system"] != nil && value["messages"] == nil && stringValue(value["planRunId"]) == ""
	}
	return stringValue(query["kind"]) == "system-init"
}

func queryHasSystem(value map[string]any) bool {
	return mapValue(value["system"]) != nil
}

func systemCacheKey(value map[string]any) string {
	system := mapValue(value["system"])
	if key := stringValue(system["cacheKey"]); key != "" {
		return key
	}
	return stringValue(value["cacheKey"])
}

func systemFingerprint(value map[string]any) string {
	system := mapValue(value["system"])
	if fingerprint := stringValue(system["fingerprint"]); fingerprint != "" {
		return fingerprint
	}
	return stringValue(value["fingerprint"])
}

func chatIDFromLine(value map[string]any) string {
	for _, key := range []string{"chatId", "chatID"} {
		if id := stringValue(value[key]); id != "" {
			return id
		}
	}
	return ""
}

func steerMessage(value map[string]any) Message {
	if stringValue(value["_type"]) != "steer" {
		return Message{}
	}
	steer := mapValue(value["steer"])
	if snapshots := canonicalMessages(value["messages"]); len(snapshots) == 1 {
		return snapshots[0]
	}
	content := stringValue(steer["message"])
	role := firstNonEmptyString(stringValue(steer["role"]), "user")
	if content == "" {
		content = "Keep going."
	}
	if role != "user" {
		return Message{}
	}
	return Message{Role: role, Content: content}
}

func firstNonEmptyString(values ...string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return strings.TrimSpace(value)
		}
	}
	return ""
}

func projectCompactLine(value map[string]any) map[string]any {
	compact, ok := value["_compact"].(map[string]any)
	if !ok {
		return value
	}
	out := map[string]any{}
	for key, item := range value {
		out[key] = item
	}
	keep := map[string]bool{}
	switch typed := compact["keep"].(type) {
	case []any:
		for _, item := range typed {
			if key, ok := item.(string); ok {
				keep[key] = true
			}
		}
	case []string:
		for _, key := range typed {
			keep[key] = true
		}
	}
	messages := messageMapsFromValue(value["messages"])
	projected := make([]Message, 0, len(messages))
	for _, message := range messages {
		role := stringValue(message["role"])
		if role == "tool" {
			if keep["tool"] {
				projected = append(projected, canonicalMessage(message))
			}
			continue
		}
		cloned := canonicalMessage(message)
		if !keep["content"] {
			cloned.Content = ""
		}
		if !keep["reasoning"] {
			cloned.ReasoningContent = ""
		}
		if !keep["tool"] {
			cloned.ToolCallsJSON = ""
		}
		if cloned.Content == "" && cloned.ReasoningContent == "" && cloned.ToolCallsJSON == "" {
			continue
		}
		projected = append(projected, cloned)
	}
	out["messages"] = messagesToAny(projected)
	return out
}

func messagesToAny(messages []Message) []any {
	out := make([]any, len(messages))
	for index, message := range messages {
		out[index] = map[string]any{
			"role":              message.Role,
			"content":           message.Content,
			"reasoning_content": message.ReasoningContent,
			"tool_call_id":      message.ToolCallID,
			"name":              message.ToolName,
			"tool_calls":        message.ToolCallsJSON,
		}
	}
	return out
}

func lineIsCompacted(value map[string]any) bool {
	compact, ok := value["_compact"].(map[string]any)
	return ok && len(compactKeep(compact)) == 0
}

func compactKeep(compact map[string]any) map[string]bool {
	keep := map[string]bool{}
	switch typed := compact["keep"].(type) {
	case []any:
		for _, item := range typed {
			if key, ok := item.(string); ok {
				keep[key] = true
			}
		}
	case []string:
		for _, key := range typed {
			keep[key] = true
		}
	}
	return keep
}
