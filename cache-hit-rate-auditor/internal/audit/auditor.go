package audit

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"sort"
)

func Run(files []string) *Report {
	report := &Report{
		SchemaVersion: 1,
		Files:         files,
		Findings:      []Finding{},
	}
	modelIndex := map[string]*ModelSummary{}

	for _, file := range files {
		report.Summary.Files++
		lines, err := readJSONLLines(file)
		if err != nil {
			report.Findings = append(report.Findings, Finding{
				Rule:     "file-read-error",
				Severity: SeverityError,
				Title:    "无法读取 JSONL 文件",
				Message:  err.Error(),
				Evidence: map[string]any{"file": file},
			})
			report.Summary.Errors++
			continue
		}
		report.Summary.Lines += len(lines)
		state := newReplayState()
		for _, line := range lines {
			call := state.processLine(line)
			if call == nil {
				continue
			}
			report.Summary.ModelCalls++
			if call.Usage.Present {
				report.Summary.UsageCalls++
			}
			summary := ensureModelSummary(modelIndex, call.ModelKey, call.ReasoningEffort)
			summary.Calls++
			if call.Usage.Present {
				summary.UsageCalls++
				summary.PromptTokens += call.Usage.PromptTokens
				summary.CacheHitTokens += call.Usage.CacheHitTokens
				summary.CacheMissTokens += call.Usage.CacheMissTokens
			}
			findings := auditCall(call, state)
			for _, finding := range findings {
				report.Findings = append(report.Findings, finding)
				summary.Findings++
				switch finding.Severity {
				case SeverityError:
					report.Summary.Errors++
				case SeverityWarning:
					report.Summary.Warnings++
				case SeverityInfo:
					report.Summary.Infos++
				}
			}
			if call.Usage.Present {
				state.rememberRequest(call.GroupKey, call.RequestMessages)
			}
		}
	}

	for _, summary := range modelIndex {
		if summary.PromptTokens > 0 {
			summary.HitRate = float64(summary.CacheHitTokens) / float64(summary.PromptTokens)
		}
		report.Models = append(report.Models, *summary)
	}
	sort.Slice(report.Models, func(i, j int) bool {
		if report.Models[i].ModelKey != report.Models[j].ModelKey {
			return report.Models[i].ModelKey < report.Models[j].ModelKey
		}
		return report.Models[i].ReasoningEffort < report.Models[j].ReasoningEffort
	})
	report.Summary.Models = len(report.Models)
	report.Status = reportStatus(report.Summary)
	return report
}

func ensureModelSummary(index map[string]*ModelSummary, key, effort string) *ModelSummary {
	indexKey := key + "\x00" + effort
	if index[indexKey] == nil {
		index[indexKey] = &ModelSummary{ModelKey: key, ReasoningEffort: effort}
	}
	return index[indexKey]
}

func auditCall(call *ModelCall, state *replayState) []Finding {
	findings := []Finding{}
	if !call.Usage.Present {
		return findings
	}
	usage := call.Usage
	base := Finding{
		ChatID:   call.ChatID,
		RunID:    call.RunID,
		ModelKey: call.ModelKey,
		Line:     call.Line,
	}

	if usage.PromptTokens < 0 || usage.CacheHitTokens < 0 || usage.CacheMissTokens < 0 ||
		usage.CompletionTokens < 0 || usage.TotalTokens < 0 {
		findings = append(findings, newFinding("usage-negative", base, "usage 包含负数",
			"非负整数",
			usageText(usage),
			map[string]any{"usage": usage},
		))
	}

	if usage.PromptTokens >= 0 && usage.CacheHitTokens > usage.PromptTokens {
		findings = append(findings, newFinding("cache-hit-exceeds-prompt", base, "缓存命中 tokens 大于 prompt tokens",
			"cacheHitTokens <= promptTokens",
			fmt.Sprintf("cacheHitTokens=%d, promptTokens=%d", usage.CacheHitTokens, usage.PromptTokens),
			map[string]any{"promptTokens": usage.PromptTokens, "cacheHitTokens": usage.CacheHitTokens},
		))
	}

	if usage.HasCacheHit && usage.HasCacheMiss && usage.PromptTokens > 0 &&
		usage.CacheHitTokens+usage.CacheMissTokens != usage.PromptTokens {
		findings = append(findings, newFinding("cache-hit-miss-sum-mismatch", base, "缓存命中与未命中 tokens 之和不为 prompt tokens",
			fmt.Sprintf("cacheHitTokens + cacheMissTokens = %d", usage.PromptTokens),
			fmt.Sprintf("cacheHitTokens + cacheMissTokens = %d", usage.CacheHitTokens+usage.CacheMissTokens),
			map[string]any{"promptTokens": usage.PromptTokens, "cacheHitTokens": usage.CacheHitTokens, "cacheMissTokens": usage.CacheMissTokens},
		))
	}

	previous, hasPrevious := state.previousRequest(call.GroupKey)
	prefix := commonMessagePrefix(previous, call.RequestMessages)
	if usage.CacheHitTokens > 0 {
		if !hasPrevious {
			finding := newFinding("system-cache-possible-first-hit", base, "首次调用正数命中可能来自 system-init cache",
				"存在历史消息前缀或 system-init cache 证据",
				fmt.Sprintf("cacheHitTokens=%d，无同组前序模型调用", usage.CacheHitTokens),
				map[string]any{"systemPromptSeen": state.systemPromptSeen, "systemKey": state.systemKey},
			)
			finding.Severity = SeverityInfo
			findings = append(findings, finding)
		} else if prefix == 0 {
			findings = append(findings, newFinding("cache-hit-without-shared-prefix", base, "正数缓存命中找不到可复用的历史消息前缀",
				"当前请求与同组前序请求存在非空公共前缀",
				fmt.Sprintf("cacheHitTokens=%d, commonMessagePrefix=0", usage.CacheHitTokens),
				map[string]any{"cacheHitTokens": usage.CacheHitTokens, "previousMessages": len(previous), "currentMessages": len(call.RequestMessages)},
			))
		}
	}

	if hasPrevious && prefix == len(previous) && len(previous) == len(call.RequestMessages) && len(previous) > 0 {
		if usage.CacheHitTokens == 0 && usage.PromptTokens > 0 {
			findings = append(findings, newFinding("expected-full-cache-hit-missing", base, "完全重复请求未返回正数缓存命中",
				"完全重复请求通常应命中缓存",
				fmt.Sprintf("cacheHitTokens=%d, promptTokens=%d", usage.CacheHitTokens, usage.PromptTokens),
				map[string]any{"promptTokens": usage.PromptTokens, "cacheHitTokens": usage.CacheHitTokens},
			))
		} else if usage.CacheHitTokens < usage.PromptTokens {
			findings = append(findings, newFinding("full-request-cache-hit-below-prompt", base, "完全重复请求的缓存命中小于 prompt tokens",
				"完全重复请求可能命中全部 prompt tokens",
				fmt.Sprintf("cacheHitTokens=%d, promptTokens=%d", usage.CacheHitTokens, usage.PromptTokens),
				map[string]any{"promptTokens": usage.PromptTokens, "cacheHitTokens": usage.CacheHitTokens},
			))
		}
	}
	return findings
}

func newFinding(ruleID string, base Finding, title, expected, actual string, evidence map[string]any) Finding {
	rule := ruleByID(ruleID)
	finding := base
	finding.Rule = ruleID
	finding.Severity = rule.Severity
	finding.Title = title
	finding.Message = title
	finding.Expected = expected
	finding.Actual = actual
	finding.Evidence = evidence
	return finding
}

func ruleByID(id string) Rule {
	for _, rule := range rules {
		if rule.ID == id {
			return rule
		}
	}
	return Rule{ID: id, Severity: SeverityInfo, Title: id}
}

func usageText(usage Usage) string {
	return fmt.Sprintf("prompt=%d cacheHit=%d cacheMiss=%d completion=%d total=%d",
		usage.PromptTokens, usage.CacheHitTokens, usage.CacheMissTokens, usage.CompletionTokens, usage.TotalTokens)
}

func reportStatus(summary Summary) string {
	if summary.Errors > 0 {
		return "failed"
	}
	if summary.Warnings > 0 {
		return "warning"
	}
	return "passed"
}

func PrintHumanReport(writer io.Writer, report *Report) {
	fmt.Fprintf(writer, "Cache Hit Rate Auditor\n")
	fmt.Fprintf(writer, "files=%d lines=%d modelCalls=%d usageCalls=%d errors=%d warnings=%d infos=%d status=%s\n\n",
		report.Summary.Files, report.Summary.Lines, report.Summary.ModelCalls, report.Summary.UsageCalls,
		report.Summary.Errors, report.Summary.Warnings, report.Summary.Infos, report.Status)
	fmt.Fprintln(writer, "Models")
	for _, model := range report.Models {
		effort := model.ReasoningEffort
		if effort == "" {
			effort = "-"
		}
		fmt.Fprintf(writer, "  %-32s effort=%-7s calls=%d prompt=%d hit=%d miss=%d rate=%.1f%% findings=%d\n",
			model.ModelKey, effort, model.Calls, model.PromptTokens, model.CacheHitTokens, model.CacheMissTokens,
			model.HitRate*100, model.Findings)
	}
	if len(report.Findings) == 0 {
		fmt.Fprintln(writer, "\nNo findings.")
		return
	}
	fmt.Fprintln(writer, "\nFindings")
	for _, finding := range report.Findings {
		fmt.Fprintf(writer, "  [%s] %s line=%d model=%s chat=%s run=%s\n    %s\n    expected=%s actual=%s\n",
			finding.Severity, finding.Rule, finding.Line, finding.ModelKey, finding.ChatID, finding.RunID,
			finding.Title, finding.Expected, finding.Actual)
	}
}

func WriteJSONReport(path string, report *Report) error {
	data, err := json.MarshalIndent(report, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(path, append(data, '\n'), 0o644)
}
