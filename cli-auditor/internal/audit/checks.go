package audit

import (
	"encoding/json"
	"fmt"
	"reflect"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

func JSONValue(value any) any {
	data, _ := json.Marshal(value)
	var normalized any
	_ = json.Unmarshal(data, &normalized)
	return normalized
}

func lookup(value any, path string) (any, bool) {
	for part := range strings.SplitSeq(path, ".") {
		switch node := value.(type) {
		case map[string]any:
			var found bool
			value, found = node[part]
			if !found {
				return nil, false
			}
		case []any:
			if part == "length" {
				value = float64(len(node))
				continue
			}
			index, err := strconv.Atoi(part)
			if err != nil || index < 0 || index >= len(node) {
				return nil, false
			}
			value = node[index]
		default:
			return nil, false
		}
	}
	return value, true
}

var identityPattern = regexp.MustCompile(`\b(chatId|runId|awaitingId|requestId)=["]?([a-zA-Z0-9_-]+)`)

func Observe(o *Observation, step Step) {
	raw := o.Process.Stdout.Text
	format := argument(step.Argv, "--format")
	switch {
	case format == "jsonl":
		for _, line := range strings.Split(strings.TrimSpace(raw), "\n") {
			var event map[string]any
			if json.Unmarshal([]byte(line), &event) != nil || event == nil {
				break
			}
			o.Events = append(o.Events, event)
		}
	default:
		_ = json.Unmarshal([]byte(raw), &o.JSON)
	}
	identity := map[string]string{}
	apply := func(value any) {
		obj, _ := value.(map[string]any)
		if task, _ := obj["taskId"].(string); task != "" {
			return
		}
		for _, key := range []string{"chatId", "runId", "awaitingId", "requestId"} {
			if v, ok := obj[key].(string); ok && v != "" {
				identity[key] = v
			}
		}
	}
	for _, match := range identityPattern.FindAllStringSubmatch(o.Process.Stderr.Text, -1) {
		identity[match[1]] = match[2]
	}
	var eventType string
	for _, event := range o.Events {
		apply(event)
		eventType, _ = event.(map[string]any)["type"].(string)
	}
	apply(o.JSON)
	for _, request := range o.Requests {
		if identity["requestId"] == "" {
			var payload map[string]any
			if json.Unmarshal(request.Body, &payload) == nil {
				identity["requestId"], _ = payload["requestId"].(string)
			}
		}
		if identity["chatId"] == "" {
			if id, ok := lookup(JSONValue(request.Response), "data.chatId"); ok {
				identity["chatId"], _ = id.(string)
			}
		}
	}
	if identity["requestId"] == "" {
		identity["requestId"] = argument(step.Argv, "--request-id")
	}
	if identity["chatId"] == "" {
		identity["chatId"] = argument(step.Argv, "--chat")
	}
	o.Identity = Identity{ChatID: identity["chatId"], RunID: identity["runId"], AwaitingID: identity["awaitingId"], RequestID: identity["requestId"]}
	o.PlatformState = "unknown"
	status, _ := lookup(o.JSON, "status")
	for _, request := range o.Requests {
		if request.Path == "/api/interrupt" && request.HTTPStatus == 200 {
			o.PlatformState = "interrupt-requested"
		}
	}
	if len(step.Argv) == 0 || o.Process.Exit == nil {
		return
	}
	c := *o.Process.Exit
	switch {
	case c == 4 && step.Argv[0] == "query":
		o.PlatformState = "awaiting"
		if argument(o.Process.Argv, "--runtime-dir") != "" {
			o.PlatformState = "human-input-exit"
		}
	case c == 4 && step.Argv[0] == "execute":
		o.PlatformState = "approval-required"
	case eventType == "run.cancel" || strings.Contains(o.Process.Stderr.Text, "run.cancel"):
		o.PlatformState = "run-cancelled"
	case eventType == "run.error" || strings.Contains(o.Process.Stderr.Text, "run.error"):
		o.PlatformState = "run-error"
	case c == 3 && step.Argv[0] == "execute":
		o.PlatformState = "business-failure"
	case c == 0 && step.Argv[0] == "query" && (status == "completed" && o.Identity.ChatID != "" && o.Identity.RunID != "" && format == "json" ||
		eventType == "run.complete" && format == "jsonl" || (format == "" || format == "text") && o.Identity.ChatID != "" && o.Identity.RunID != ""):
		o.PlatformState = "completed"
	case c == 0 && step.Argv[0] == "execute" && o.JSON != nil:
		o.PlatformState = "completed"
	case status == "awaiting":
		o.PlatformState = "awaiting"
	}
}

func argument(argv []string, key string) string {
	return argumentFrom(argv, key, 1)
}

func argumentFrom(argv []string, key string, start int) string {
	for i := start; i < len(argv); i++ {
		value := argv[i]
		if value == "--" || !strings.HasPrefix(value, "-") {
			break
		}
		name, inline, eq := strings.Cut(value, "=")
		if name == key {
			if eq {
				return inline
			}
			if i+1 < len(argv) {
				return argv[i+1]
			}
			return ""
		}
		if !eq && !slices.Contains([]string{"--editing", "--planning", "--help", "-h"}, name) {
			i++
		}
	}
	return ""
}

func Evaluate(o Observation, checks []Check) []Judgment {
	view, _ := JSONValue(o).(map[string]any)
	if view["requests"] == nil {
		view["requests"] = []any{}
	}
	counts := map[string]any{}
	for _, route := range []string{"agents", "agent", "model-options", "connectors", "skills", "upload", "query", "chat", "execute", "interrupt"} {
		counts[route] = float64(0)
	}
	for _, r := range o.Requests {
		key := strings.TrimPrefix(r.Path, "/api/")
		current, _ := counts[key].(float64)
		counts[key] = current + 1
	}
	view["counts"] = counts
	out := make([]Judgment, 0, len(checks))
	for _, check := range checks {
		actual, found := lookup(view, check.Path)
		j := Judgment{Check: check, Status: "fail", Actual: actual}
		path := check.Path
		truncated := (o.Process.Stdout.Truncated && (strings.HasPrefix(path, "process.stdout.") || strings.HasPrefix(path, "json") || strings.HasPrefix(path, "events"))) ||
			(o.Process.Stderr.Truncated && strings.HasPrefix(path, "process.stderr.")) ||
			((o.Process.Stdout.Truncated || o.Process.Stderr.Truncated) && strings.HasPrefix(path, "identity."))
		if o.Process.Error != "" || o.Process.Forced || truncated {
			j.Status = "insufficient"
			out = append(out, j)
			continue
		}
		var match bool
		switch check.Op {
		case "eq":
			match = found && reflect.DeepEqual(actual, JSONValue(check.Value))
		case "ne":
			match = found && !reflect.DeepEqual(actual, JSONValue(check.Value))
		case "contains":
			if text, ok := actual.(string); ok {
				needle, _ := check.Value.(string)
				match = strings.Contains(text, needle)
			}
		case "present":
			match = found && actual != nil && actual != ""
		case "absent":
			match = !found
		case "matches":
			if text, ok := actual.(string); ok {
				pattern, _ := check.Value.(string)
				match, _ = regexp.MatchString(pattern, text)
			}
		case "schema":
			if found {
				valid, supported := matchesSchema(actual, check.Value)
				match = valid
				if !supported {
					j.Status = "insufficient"
				}
			}
		}
		if match {
			j.Status = "pass"
		}
		out = append(out, j)
	}
	return out
}

// The fixture schema assertion supports the vocabulary used by the frozen suites.
func matchesSchema(value, definition any) (bool, bool) {
	schema, ok := definition.(map[string]any)
	if !ok {
		return false, false
	}
	for key := range schema {
		if !slices.Contains([]string{"type", "required", "properties", "items", "additionalProperties", "const"}, key) {
			return false, false
		}
	}
	if expected, exists := schema["const"]; exists && !reflect.DeepEqual(value, expected) {
		return false, true
	}
	switch schema["type"] {
	case nil:
	case "object":
		if _, ok := value.(map[string]any); !ok {
			return false, true
		}
	case "array":
		if _, ok := value.([]any); !ok {
			return false, true
		}
	case "string":
		if _, ok := value.(string); !ok {
			return false, true
		}
	case "boolean":
		if _, ok := value.(bool); !ok {
			return false, true
		}
	case "number":
		if _, ok := value.(float64); !ok {
			return false, true
		}
	case "integer":
		if n, ok := value.(float64); !ok || n != float64(int64(n)) {
			return false, true
		}
	case "null":
		if value != nil {
			return false, true
		}
	default:
		return false, false
	}
	if object, ok := value.(map[string]any); ok {
		if required, ok := schema["required"].([]any); ok {
			for _, key := range required {
				name, ok := key.(string)
				if !ok {
					return false, false
				}
				if _, ok = object[name]; !ok {
					return false, true
				}
			}
		}
		props, _ := schema["properties"].(map[string]any)
		for key, actual := range object {
			if def, exists := props[key]; exists {
				if valid, supported := matchesSchema(actual, def); !valid {
					return false, supported
				}
			} else if schema["additionalProperties"] == false {
				return false, true
			}
		}
	}
	if array, ok := value.([]any); ok && schema["items"] != nil {
		for _, actual := range array {
			if valid, supported := matchesSchema(actual, schema["items"]); !valid {
				return false, supported
			}
		}
	}
	return true, true
}

func BindResult(step Step, o Observation, bindings map[string]string) {
	view := JSONValue(o)
	for name, path := range step.Bind {
		if value, ok := lookup(view, path); ok && value != nil && value != "" {
			bindings[name] = fmt.Sprint(value)
		}
	}
}
