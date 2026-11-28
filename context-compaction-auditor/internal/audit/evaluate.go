package audit

import (
	"encoding/json"
	"fmt"
	"reflect"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"
)

type node struct {
	value    any
	location Location
}
type document struct {
	raw   string
	nodes []node
	err   error
}
type documents map[string]document

func Evaluate(c Case, observation Observation) Result {
	docs := parse(observation)
	result := Result{CaseID: c.ID, Observation: observation, Checks: make([]Check, 0, len(c.Matrix))}
	for _, rule := range c.Matrix {
		result.Checks = append(result.Checks, check(docs, rule))
	}
	result.Timeline = timeline(docs)
	if c.Correction != nil {
		result.Semantic = semantic(docs, *c.Correction)
	}
	return result
}

func parse(o Observation) documents {
	docs := make(documents)
	for _, a := range o.Artifacts {
		d := document{raw: a.Text}
		switch a.Format {
		case "json":
			var value any
			if d.err = json.Unmarshal([]byte(a.Text), &value); d.err == nil {
				d.nodes = []node{{value, Location{Artifact: a.ID}}}
			}
		case "jsonl", "sse":
			for i, line := range strings.Split(a.Text, "\n") {
				line = strings.TrimSpace(line)
				if a.Format == "sse" {
					if !strings.HasPrefix(line, "data:") {
						continue
					}
					line = strings.TrimSpace(strings.TrimPrefix(line, "data:"))
					if line == "[DONE]" {
						continue
					}
				}
				if line == "" {
					continue
				}
				var value map[string]any
				if err := json.Unmarshal([]byte(line), &value); err != nil || value == nil {
					d.err = fmt.Errorf("第 %d 行不是 JSON 对象", i+1)
					break
				}
				d.nodes = append(d.nodes, node{value, Location{Artifact: a.ID, Line: i + 1}})
			}
		default:
			d.nodes = []node{{a.Text, Location{Artifact: a.ID}}}
		}
		docs[a.ID] = d
	}
	return docs
}

func field(value any, key string) any {
	obj, _ := value.(map[string]any)
	return obj[key]
}

func str(value any) string { s, _ := value.(string); return s }

func pointer(nodes []node, path string) []node {
	if path == "" {
		return nodes
	}
	pieces := strings.Split(strings.TrimPrefix(path, "/"), "/")
	for _, part := range pieces {
		name := strings.NewReplacer("~1", "/", "~0", "~").Replace(part)
		var next []node
		for _, item := range nodes {
			add := func(key string, value any) {
				loc := item.location
				loc.Pointer += "/" + strings.NewReplacer("~", "~0", "/", "~1").Replace(key)
				next = append(next, node{value, loc})
			}
			switch value := item.value.(type) {
			case []any:
				if name == "*" {
					for i, child := range value {
						add(strconv.Itoa(i), child)
					}
				} else if i, err := strconv.Atoi(name); err == nil && i >= 0 && i < len(value) {
					add(name, value[i])
				}
			case map[string]any:
				if v, ok := value[name]; ok {
					add(name, v)
				}
			}
		}
		nodes = next
	}
	return nodes
}

func selectNodes(d document, r Rule) []node {
	nodes := pointer(d.nodes, r.Pick)
	var matches []node
	for _, item := range nodes {
		match := true
		for path, want := range r.Where {
			values := pointer([]node{item}, path)
			if len(values) != 1 || !reflect.DeepEqual(values[0].value, want) {
				match = false
				break
			}
		}
		if match {
			matches = append(matches, item)
		}
	}
	if r.PickLast && len(matches) > 1 {
		matches = matches[len(matches)-1:]
	}
	return pointer(matches, r.Pointer)
}

func check(docs documents, r Rule) Check {
	c := Check{ID: r.ID, Title: r.Title, Status: "insufficient", Want: r.Want}
	missing := func(id string) bool {
		d, ok := docs[id]
		if !ok {
			c.Detail = "缺少证据 " + id
			return true
		}
		if d.err != nil {
			c.Detail = d.err.Error()
			c.Locations = []Location{{Artifact: id}}
			return true
		}
		return false
	}
	if missing(r.Artifact) {
		return c
	}
	doc := docs[r.Artifact]
	nodes := selectNodes(doc, r)
	for _, n := range nodes {
		if len(c.Locations) == 12 {
			break
		}
		c.Locations = append(c.Locations, n.location)
	}
	if len(c.Locations) == 0 {
		c.Locations = []Location{{Artifact: r.Artifact, Pointer: r.Pick}}
	}
	values := make([]any, 0, len(nodes))
	for _, n := range nodes {
		values = append(values, n.value)
	}
	var observed any = values
	if len(values) == 1 {
		observed = values[0]
	}
	var ok bool
	switch r.Op {
	case "count":
		observed = float64(len(nodes))
		ok = reflect.DeepEqual(observed, r.Want)
	case "eq":
		ok = len(values) > 0 && reflect.DeepEqual(observed, r.Want)
	case "has", "lacks":
		for _, n := range nodes {
			if strings.Contains(textOf(n.value), str(r.Want)) {
				c.Locations = []Location{n.location}
				ok = true
				break
			}
		}
		if r.Op == "lacks" {
			ok = len(nodes) > 0 && !ok
		}
		if r.Op == "has" && !ok && len(nodes) > 0 {
			observed = "在选中内容中未找到"
		}
		if r.Op == "has" && ok {
			observed = str(r.Want)
		}
		if r.Op == "lacks" && ok {
			observed = "在选中内容中未找到"
		}
		if r.Op == "lacks" && !ok && len(nodes) > 0 {
			observed = str(r.Want)
		}
	case "nonempty":
		ok = len(nodes) > 0 && nodes[0].value != nil && nodes[0].value != ""
	case "ordered":
		want, _ := r.Want.([]any)
		index := 0
		for _, n := range nodes {
			if index < len(want) && strings.Contains(textOf(n.value), str(want[index])) {
				index++
			}
		}
		ok = len(want) > 0 && index == len(want)
		observed = fmt.Sprintf("按顺序匹配 %d/%d 项", index, len(want))
	case "distinct":
		seen := map[string]bool{}
		for _, n := range nodes {
			if s := str(n.value); s != "" {
				seen[s] = true
			}
		}
		observed = float64(len(seen))
		ok = reflect.DeepEqual(observed, r.Want)
	case "same":
		ref, _ := r.Want.(map[string]any)
		id := str(ref["artifact"])
		if missing(id) {
			return c
		}
		where, _ := ref["where"].(map[string]any)
		other := selectNodes(docs[id], Rule{Pick: str(ref["pick"]), Pointer: str(ref["pointer"]), Where: where, PickLast: ref["last"] == true})
		c.Want = nil
		if len(other) > 0 {
			c.Want = other[0].value
			c.Locations = append(c.Locations, other[0].location)
		}
		if len(other) == 0 {
			c.Detail = "对照证据中没有目标字段"
			return c
		}
		ok = len(nodes) == 1 && reflect.DeepEqual(nodes[0].value, c.Want)
	case "sameBytes", "physical", "unchanged", "l1Physical", "checkpointProjection":
		id := str(r.Want)
		if missing(id) {
			return c
		}
		c.Locations = append(c.Locations, Location{Artifact: id})
		switch r.Op {
		case "sameBytes":
			ok = doc.raw == docs[id].raw
			observed = fmt.Sprintf("SHA-256 %s", Hash([]byte(doc.raw)))
			c.Want = fmt.Sprintf("SHA-256 %s", Hash([]byte(docs[id].raw)))
		case "physical":
			ok, observed = physical(docs[id], doc)
		case "unchanged":
			ok, observed = unchanged(docs[id], doc)
		case "l1Physical":
			ok, observed = l1Physical(docs[id], doc)
		case "checkpointProjection":
			checkpoints := selectNodes(docs[id], Rule{Where: map[string]any{"/_type": "compact.checkpoint", "/version": float64(4)}, PickLast: true})
			if len(checkpoints) == 0 || len(nodes) == 0 {
				c.Detail = "缺少可对照的有效 checkpoint 或模型消息"
				return c
			}
			ck := checkpoints[0]
			summary := str(field(ck.value, "summary"))
			if summary == "" || field(ck.value, "_compact") != nil {
				c.Detail = "最后一条 v4 checkpoint 无有效摘要"
				return c
			}
			value := nodes[0].value
			ok = field(value, "role") == "user" && textOf(field(value, "content")) == "This summary replaces the earlier conversation history marked _compact.\n\n"+summary
			observed = map[string]any{"role": field(value, "role"), "matchesCheckpoint": ok}
			c.Locations = append(c.Locations, ck.location)
			c.Want = "user · 固定前缀及完整 checkpoint 摘要"
		}
	case "ratioAbove", "ratioAtLeast", "ratioEquals", "ratioBelow":
		ratio, _ := r.Want.(float64)
		for _, n := range nodes {
			window, _ := field(n.value, "contextWindow").(float64)
			key := "postCompactEstimatedTokens"
			if r.Op == "ratioAtLeast" || r.Op == "ratioBelow" {
				key = "preCompactEstimatedTokens"
			}
			tokens, found := field(n.value, key).(float64)
			if window <= 0 || !found {
				c.Detail = "缺少窗口或 token 估算"
				return c
			}
			actual := tokens * 100 / window
			observed = actual
			switch r.Op {
			case "ratioAbove":
				ok = actual > ratio
			case "ratioAtLeast":
				ok = actual >= ratio
			case "ratioEquals":
				ok = actual == ratio
			case "ratioBelow":
				ok = actual < ratio
			}
		}
	default:
		c.Detail = "未知规则运算 " + r.Op
		return c
	}
	c.Actual = observed
	if len(nodes) == 0 && r.Op != "count" && r.Op != "distinct" && r.Op != "physical" && r.Op != "unchanged" && r.Op != "sameBytes" && r.Op != "l1Physical" {
		// An explicitly captured empty document proves a negative count, but an
		// absent target field or message cannot establish a content predicate.
		c.Detail = "证据中没有匹配的行或字段"
		return c
	}
	c.Status = "fail"
	if ok {
		c.Status = "pass"
	}
	return c
}

func textOf(value any) string {
	if s, ok := value.(string); ok {
		return s
	}
	if children, ok := value.([]any); ok {
		var parts []string
		for _, child := range children {
			if t := field(child, "text"); t != nil {
				parts = append(parts, str(t))
			}
		}
		if len(parts) > 0 {
			return strings.Join(parts, "\n")
		}
	}
	data, _ := json.Marshal(value)
	return string(data)
}

func physical(before, after document) (bool, string) {
	if len(before.nodes) == 0 {
		return false, "压缩前记录为空"
	}
	index := -1
	for i, n := range after.nodes {
		if field(n.value, "_type") == "compact.checkpoint" && field(n.value, "version") == float64(4) &&
			str(field(n.value, "summary")) != "" && field(n.value, "_compact") == nil {
			index = i
		}
	}
	if index < 0 {
		return false, "没有有效 v4 checkpoint"
	}
	checkpoint := after.nodes[index]
	id := field(checkpoint.value, "compactId")
	if id == nil || id == "" || field(checkpoint.value, "coveredThroughLine") != float64(index) {
		return false, "checkpoint 的身份或物理边界不符"
	}
	if messages, _ := field(checkpoint.value, "messages").([]any); len(messages) > 0 {
		return false, "checkpoint 包含消息副本"
	}
	if index <= 0 || index > len(before.nodes) {
		return false, "checkpoint 超出冻结前缀"
	}
	oldIndex := 0
	for i, n := range after.nodes {
		if i == index {
			continue
		}
		if oldIndex >= len(before.nodes) {
			if field(n.value, "_type") == "compact" {
				continue
			}
			return false, fmt.Sprintf("压缩后第 %d 行出现额外记录", n.location.Line)
		}
		old := before.nodes[oldIndex]
		oldIndex++
		if i > index && !reflect.DeepEqual(old.value, n.value) {
			return false, fmt.Sprintf("保留尾部第 %d 行被改写或移动", n.location.Line)
		}
		if i < index {
			record, _ := n.value.(map[string]any)
			original, _ := old.value.(map[string]any)
			for k, v := range record {
				if k != "_compact" && !reflect.DeepEqual(original[k], v) {
					return false, fmt.Sprintf("前缀第 %d 行的 %s 已变化", n.location.Line, k)
				}
			}
			for k, v := range original {
				if k != "_compact" && !reflect.DeepEqual(record[k], v) {
					return false, fmt.Sprintf("前缀第 %d 行的 %s 已变化", n.location.Line, k)
				}
			}
			if field(old.value, "_compact") == nil && field(old.value, "_type") != "compact" {
				mark := field(n.value, "_compact")
				if field(mark, "level") != "L2" || field(mark, "id") != id || field(mark, "keep") != nil {
					return false, fmt.Sprintf("前缀第 %d 行标记不符", n.location.Line)
				}
			}
		}
	}
	if oldIndex != len(before.nodes) {
		return false, "部分原记录缺失"
	}
	return true, fmt.Sprintf("保留 %d 条原记录，checkpoint 位于物理第 %d 行", oldIndex, checkpoint.location.Line)
}

func l1Physical(before, after document) (bool, string) {
	rows := slices.DeleteFunc(slices.Clone(after.nodes), func(n node) bool { return field(n.value, "_type") == "compact" })
	prior := slices.DeleteFunc(slices.Clone(before.nodes), func(n node) bool { return field(n.value, "_type") == "compact" })
	if len(rows) != len(prior) || len(prior) == 0 {
		return false, "物理消息行数发生改变或没有原始行"
	}
	marked := 0
	for i, n := range rows {
		old, _ := prior[i].value.(map[string]any)
		next, _ := n.value.(map[string]any)
		differ := !reflect.DeepEqual(old["_compact"], next["_compact"])
		copied := make(map[string]any, len(next))
		for k, v := range next {
			if k != "_compact" {
				copied[k] = v
			}
		}
		if mark, ok := old["_compact"]; ok {
			copied["_compact"] = mark
		}
		if !reflect.DeepEqual(old, copied) {
			return false, fmt.Sprintf("第 %d 行存在标记之外的改动", n.location.Line)
		}
		if !differ {
			continue
		}
		mark, ok := next["_compact"].(map[string]any)
		if !ok || mark["level"] != "L1" || str(mark["id"]) == "" {
			return false, fmt.Sprintf("第 %d 行的新 L1 标记缺少级别或 ID", n.location.Line)
		}
		for key := range mark {
			if key != "id" && key != "level" && key != "keep" {
				return false, fmt.Sprintf("第 %d 行的 L1 标记含额外字段", n.location.Line)
			}
		}
		if raw, exists := mark["keep"]; exists {
			values, ok := raw.([]any)
			if !ok {
				return false, "L1 keep 不是数组"
			}
			for _, v := range values {
				if v != "content" && v != "reasoning" && v != "tool" {
					return false, "L1 keep 包含未知投影类别"
				}
			}
		}
		marked++
	}
	return marked > 0, fmt.Sprintf("保留 %d 条物理记录，%d 条只更改了 L1 标记", len(rows), marked)
}

func unchanged(before, after document) (bool, string) {
	rows := slices.DeleteFunc(slices.Clone(after.nodes), func(n node) bool { return field(n.value, "_type") == "compact" })
	prior := slices.DeleteFunc(slices.Clone(before.nodes), func(n node) bool { return field(n.value, "_type") == "compact" })
	if len(rows) != len(prior) {
		return false, "消息或 checkpoint 的行数发生改变"
	}
	for i, n := range rows {
		if !reflect.DeepEqual(prior[i].value, n.value) {
			return false, fmt.Sprintf("第 %d 行原文或标记变化", n.location.Line)
		}
	}
	return true, "除压缩审计行外，物理记录相同"
}

func timeline(docs documents) []Event {
	out := make([]Event, 0)
	for _, id := range []string{"after", "events", "active-events", "resume-events"} {
		d := docs[id]
		if d.err != nil {
			continue
		}
		items := d.nodes
		if id == "events" {
			items = pointer(items, "/data/events/*")
		}
		for _, n := range items {
			typ := str(field(n.value, "type"))
			if id == "after" {
				typ = str(field(n.value, "_type"))
				if typ == "event" {
					under := pointer([]node{n}, "/event")
					if len(under) == 0 {
						continue
					}
					n = under[0]
					typ = str(field(n.value, "type"))
				}
			}
			if !strings.HasPrefix(typ, "compact") && !strings.HasPrefix(typ, "context.compact.") && typ != "run.error" && !((id == "active-events" || id == "resume-events") && (typ == "request.query" || typ == "run.complete")) {
				continue
			}
			order, _ := field(n.value, "timestamp").(float64)
			if order == 0 {
				order, _ = field(n.value, "updatedAt").(float64)
			}
			cid := str(field(n.value, "compactId"))
			cycle := str(field(n.value, "cycleId"))
			if typ == "run.error" {
				details := field(field(n.value, "error"), "diagnostics")
				cid = str(field(details, "compactId"))
				cycle = str(field(details, "cycleId"))
			}
			kind := str(field(n.value, "level"))
			if typ == "compact.checkpoint" {
				kind = "summary"
			}
			out = append(out, Event{
				RequestID: str(field(n.value, "requestId")), Level: kind,
				ChatID: str(field(n.value, "chatId")), RunID: str(field(n.value, "runId")),
				CycleID: cycle, CompactID: cid, Type: typ, Detail: str(field(n.value, "detail")), Order: order, Location: n.location,
			})
		}
	}
	byCompact := map[string]Event{}
	for _, e := range out {
		if e.CompactID == "" {
			continue
		}
		prev := byCompact[e.CompactID]
		prev.CompactID = e.CompactID
		if prev.RunID == "" {
			prev.RunID = e.RunID
		}
		if prev.ChatID == "" {
			prev.ChatID = e.ChatID
		}
		if prev.CycleID == "" {
			prev.CycleID = e.CycleID
		}
		if prev.RequestID == "" {
			prev.RequestID = e.RequestID
		}
		if prev.Level == "" {
			prev.Level = e.Level
		}
		if e.Type == "compact.checkpoint" || (e.Type == "context.compact.complete" && prev.Order == 0) {
			prev.Order = e.Order
		}
		byCompact[e.CompactID] = prev
	}
	for id, e := range byCompact {
		if e.CycleID == "" {
			e.CycleID = id
			byCompact[id] = e
		}
	}
	for i, e := range out {
		identity := byCompact[e.CompactID]
		if e.RunID == "" {
			out[i].RunID = identity.RunID
		}
		if e.ChatID == "" {
			out[i].ChatID = identity.ChatID
		}
		if identity.CycleID != "" {
			out[i].CycleID = identity.CycleID
		}
	}
	modelEvents := modelTimeline(docs, byCompact, out)
	out = append(out, modelEvents...)
	rank := func(e Event) int {
		switch e.Type {
		case "request.query":
			return 0
		case "model.business.request":
			return 1
		case "context.compact.start":
			return 2
		case "model.summary.request":
			return 3
		case "compact.checkpoint":
			return 4
		case "compact":
			return 5
		case "context.compact.complete", "context.compact.failed":
			return 6
		default:
			return 7
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Order != out[j].Order {
			return out[i].Order < out[j].Order
		}
		return rank(out[i]) < rank(out[j])
	})
	return out
}

func modelTimeline(docs documents, byCompact map[string]Event, events []Event) []Event {
	out := make([]Event, 0)
	for _, phase := range []string{"summary", "resume"} {
		d := docs[phase]
		if d.err != nil {
			continue
		}
		for _, n := range pointer(d.nodes, "/*") {
			at, _ := time.Parse(time.RFC3339Nano, str(field(n.value, "at")))
			if at.IsZero() {
				continue
			}
			e := Event{
				RequestID: str(field(n.value, "requestId")), RunID: str(field(n.value, "runId")),
				Order: float64(at.UnixNano()) / 1e6, Location: n.location, Type: "model." + phase + ".request",
			}
			e.Location.Pointer += "/body"
			if phase == "summary" {
				var matched []Event
				for _, c := range byCompact {
					if c.Level != "summary" {
						continue
					}
					if (e.RequestID != "" && e.RequestID == c.RequestID) || (e.RunID != "" && e.RunID == c.RunID) {
						matched = append(matched, c)
					}
				}
				if len(matched) == 1 {
					c := matched[0]
					e.ChatID, e.CycleID, e.CompactID, e.Level = c.ChatID, c.CycleID, c.CompactID, c.Level
					if e.RunID == "" {
						e.RunID = c.RunID
					}
				}
			} else {
				e.Type = "model.business.request"
				for _, event := range events {
					if event.Type == "request.query" && event.RunID == e.RunID && event.RequestID == e.RequestID {
						e.ChatID = event.ChatID
						break
					}
				}
				var previous Event
				for _, c := range byCompact {
					if e.ChatID != "" && c.ChatID == e.ChatID && c.Order > 0 && c.Order <= e.Order && c.Order > previous.Order {
						previous = c
					}
				}
				if previous.CompactID != "" {
					e.CycleID, e.CompactID = previous.CycleID, previous.CompactID
				}
			}
			out = append(out, e)
		}
	}
	return out
}

// Accepted distinguishes a detector self-test from the observed contract status.
func Accepted(c Case, result Result) bool {
	if result.Observation.Error != "" || len(result.Checks) != len(c.Matrix) {
		return false
	}
	for _, ck := range result.Checks {
		want := "pass"
		if slices.Contains(c.Detects, ck.ID) {
			want = "fail"
		}
		if ck.Status != want {
			return false
		}
	}
	return true
}
