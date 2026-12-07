package audit

import (
	"encoding/json"
	"strings"
)

func canonicalMessage(raw map[string]any) Message {
	if raw == nil {
		return Message{}
	}
	role := stringValue(raw["role"])
	content := flattenContent(raw["content"])
	reasoning := flattenReasoning(raw["reasoning_content"])
	if role == "tool" {
		if modelOutput := stringValue(raw["_modelOutput"]); modelOutput != "" {
			content = modelOutput
		}
	}
	toolCalls := flattenToolCalls(raw["tool_calls"])
	msg := Message{
		Role:             role,
		Content:          content,
		ReasoningContent: reasoning,
		ToolCallID:       stringValue(raw["tool_call_id"]),
		ToolName:         stringValue(raw["name"]),
		ToolCallsJSON:    toolCalls,
	}
	return msg
}

func flattenContent(value any) string {
	switch typed := value.(type) {
	case string:
		return typed
	case []any:
		parts := make([]string, 0, len(typed))
		for _, item := range typed {
			part := mapValue(item)
			if text := stringValue(part["text"]); text != "" {
				parts = append(parts, text)
			}
		}
		return strings.Join(parts, "\n")
	default:
		return ""
	}
}

func flattenReasoning(value any) string {
	switch typed := value.(type) {
	case string:
		return typed
	case []any:
		parts := make([]string, 0, len(typed))
		for _, item := range typed {
			part := mapValue(item)
			if text := stringValue(part["text"]); text != "" {
				parts = append(parts, text)
			}
		}
		return strings.Join(parts, "\n")
	default:
		return ""
	}
}

func flattenToolCalls(value any) string {
	calls := messageToolCalls(value)
	if len(calls) == 0 {
		return ""
	}
	encoded, err := json.Marshal(calls)
	if err != nil {
		return ""
	}
	return string(encoded)
}

type canonicalToolCall struct {
	ID        string `json:"id,omitempty"`
	Name      string `json:"name,omitempty"`
	Arguments string `json:"arguments,omitempty"`
}

func messageToolCalls(value any) []canonicalToolCall {
	items := sliceValue(value)
	out := make([]canonicalToolCall, 0, len(items))
	for _, item := range items {
		call := mapValue(item)
		function := mapValue(call["function"])
		out = append(out, canonicalToolCall{
			ID:        stringValue(call["id"]),
			Name:      stringValue(function["name"]),
			Arguments: compactJSONValue(function["arguments"]),
		})
	}
	return out
}

func compactJSONValue(value any) string {
	if value == nil {
		return ""
	}
	if text, ok := value.(string); ok {
		return text
	}
	encoded, err := json.Marshal(value)
	if err != nil {
		return ""
	}
	return string(encoded)
}

func messageMapsFromValue(value any) []map[string]any {
	if items, ok := value.([]map[string]any); ok {
		return items
	}
	items := sliceValue(value)
	out := make([]map[string]any, 0, len(items))
	for _, item := range items {
		if m := mapValue(item); m != nil {
			out = append(out, m)
		}
	}
	return out
}

func canonicalMessages(value any) []Message {
	maps := messageMapsFromValue(value)
	out := make([]Message, 0, len(maps))
	for _, m := range maps {
		out = append(out, canonicalMessage(m))
	}
	return out
}

func cloneMessages(messages []Message) []Message {
	out := make([]Message, len(messages))
	copy(out, messages)
	return out
}

func commonMessagePrefix(left, right []Message) int {
	limit := len(left)
	if len(right) < limit {
		limit = len(right)
	}
	index := 0
	for index < limit && left[index].Fingerprint() == right[index].Fingerprint() {
		index++
	}
	return index
}
