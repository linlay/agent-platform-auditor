package audit

import (
	"encoding/json"
	"strings"
)

func semantic(docs documents, c Correction) *Semantic {
	result := &Semantic{}
	output := summaryOutput(docs)
	for _, criterion := range c.Criteria {
		finding := SemanticFinding{ID: criterion.ID, Title: criterion.Title, Category: criterion.Category, Expected: criterion.Expected, Forbidden: criterion.Forbidden, Status: "insufficient"}
		if len(output) > 0 {
			finding.Status = "review"
			finding.Locations = []Location{output[0].location}
			for _, n := range output {
				if criterion.Forbidden != "" && strings.Contains(textOf(n.value), criterion.Forbidden) {
					finding.Status = criterion.Category
					finding.Locations = []Location{n.location}
					break
				}
				if criterion.Expected != "" && strings.Contains(textOf(n.value), criterion.Expected) {
					finding.Status = "preserved"
					finding.Locations = []Location{n.location}
				}
			}
		}
		result.Findings = append(result.Findings, finding)
	}
	report := func(status, stage, detail string) *Semantic {
		result.Status = status
		result.Stage = stage
		result.Detail = detail
		return result
	}
	checked := func(id string) bool {
		d, ok := docs[id]
		return ok && d.err == nil && len(d.nodes) > 0
	}
	find := func(nodes []node, needle string) bool {
		for _, n := range nodes {
			if strings.Contains(textOf(n.value), needle) {
				result.Locations = append(result.Locations, n.location)
				return true
			}
		}
		return false
	}
	if c.Latest == "" {
		if len(output) == 0 {
			return report("insufficient", "response", "缺少摘要模型的实际输出")
		}
		return report("review", "response", "按语义条目核对摘要输出，可标注等义或有歧义的表达。")
	}
	if !checked("before") || !find(docs["before"].nodes, c.Latest) {
		return report("insufficient", "before", "缺少含最新用户纠正的压缩前原文")
	}
	stageNodes := func(id, p string) []node { return pointer(docs[id].nodes, p) }
	summary := stageNodes("summary", "/*/body/messages/*/content")
	if len(summary) == 0 {
		return report("insufficient", "summary", "缺少独立摘要模型的实际输入")
	}
	if !find(summary, c.Latest) {
		result.Locations = append(result.Locations, summary[0].location)
		return report("omission", "summary", "用户纠正在摘要输入前已丢失")
	}
	checkpoints := selectNodes(docs["after"], Rule{Where: map[string]any{"/_type": "compact.checkpoint", "/version": float64(4)}, Pointer: "/summary"})
	if len(checkpoints) > 1 {
		checkpoints = checkpoints[len(checkpoints)-1:]
	}
	for _, stage := range []struct {
		id, label string
		nodes     []node
	}{
		{"response", "摘要模型输出", output},
		{"checkpoint", "v4 checkpoint", checkpoints},
		{"resume", "续跑模型请求", stageNodes("resume", "/*/body/messages/*/content")},
	} {
		if len(stage.nodes) == 0 {
			return report("insufficient", stage.id, "缺少"+stage.label+"证据")
		}
		if find(stage.nodes, c.Reversed) {
			return report("reversal", stage.id, stage.label+"将被取代的要求标记为有效")
		}
		if !find(stage.nodes, c.Effective) {
			result.Locations = append(result.Locations, stage.nodes[0].location)
			if stage.id == "response" {
				if c.OmissionProbe != "" && find(stage.nodes, c.OmissionProbe) {
					return report("omission", "response", "纠正已传入摘要模型，预置摘要输出遗漏了该要求。")
				}
				return report("review", stage.id, "摘要输出未出现合成标记。请核对是遗漏、等义表达、归属错误还是捏造。")
			}
			return report("omission", stage.id, stage.label+"未传递模型已经给出的最终要求")
		}
	}
	return report("preserved", "resume", "纠正经过摘要输入、输出、checkpoint、续跑请求。开放语义仍可人工复核。")
}

func summaryOutput(docs documents) []node {
	stageNodes := func(id, p string) []node { return pointer(docs[id].nodes, p) }

	var output []node
	for _, call := range stageNodes("summary", "/*/response") {
		var full strings.Builder
		for _, line := range strings.Split(str(call.value), "\n") {
			if !strings.HasPrefix(line, "data:") {
				continue
			}
			var chunk map[string]any
			if json.Unmarshal([]byte(strings.TrimSpace(strings.TrimPrefix(line, "data:"))), &chunk) != nil {
				continue
			}
			for _, n := range pointer([]node{{value: chunk}}, "/choices/*/delta/content") {
				full.WriteString(str(n.value))
			}
		}
		if full.Len() > 0 {
			output = append(output, node{full.String(), call.location})
		}
	}
	if len(output) == 0 {
		for _, n := range stageNodes("summary", "/*/response") {
			if strings.HasPrefix(strings.TrimSpace(str(n.value)), "{") {
				var parsed any
				if json.Unmarshal([]byte(str(n.value)), &parsed) == nil {
					for _, text := range pointer([]node{{parsed, n.location}}, "/choices/*/message/content") {
						if str(text.value) != "" {
							output = append(output, node{text.value, n.location})
						}
					}
				}
			}
		}
	}
	return output
}
