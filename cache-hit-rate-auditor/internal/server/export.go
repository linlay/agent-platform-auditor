package server

import (
	"bytes"
	"fmt"
	"html/template"
	"strings"
	"time"
)

type exportCard struct {
	Label string
	Value string
}

type exportModelRow struct {
	Model      string
	Effort     string
	Status     string
	StatusKind string
	Metric1    string
	Metric2    string
	Metric3    string
	Metric4    string
	Metric5    string
}

type exportFindingRow struct {
	Severity string
	Kind     string
	Rule     string
	Model    string
	Title    string
	Detail   string
	Location string
}

type exportView struct {
	Title        string
	RunID        string
	Kind         string
	Status       string
	StatusKind   string
	StartedAt    string
	FinishedAt   string
	Duration     string
	Source       string
	Cards        []exportCard
	ColumnHeads  []string
	ModelRows    []exportModelRow
	Findings     []exportFindingRow
	HasModels    bool
	HasFindings  bool
	EmptyMessage string
	GeneratedAt  string
}

func effortLabel(effort string) string {
	switch strings.ToUpper(strings.TrimSpace(effort)) {
	case "":
		return "默认"
	case "NONE":
		return "无"
	case "MINIMAL":
		return "极低"
	case "LOW":
		return "低"
	case "MEDIUM":
		return "中"
	case "HIGH":
		return "高"
	case "XHIGH":
		return "超高"
	case "MAX":
		return "最高"
	default:
		return effort
	}
}

func statusText(status string) (string, string) {
	switch status {
	case "passed":
		return "通过", "ok"
	case "failed":
		return "失败", "warn"
	case "warning":
		return "警告", "warn"
	case "running":
		return "执行中", "info"
	case "error":
		return "错误", "bad"
	default:
		return status, "info"
	}
}

func severityText(severity string) (string, string) {
	switch severity {
	case "error":
		return "错误", "bad"
	case "warning":
		return "警告", "warn"
	case "info":
		return "提示", "info"
	default:
		return severity, "info"
	}
}

func formatMillis(value int64) string {
	if value <= 0 {
		return "—"
	}
	return time.UnixMilli(value).Format("2006-01-02 15:04:05")
}

func formatPercent(value float64) string {
	return fmt.Sprintf("%.1f%%", value*100)
}

// RenderRunHTML 生成可直接下载查看的独立 HTML 报告（内联样式，无外部依赖）。
func RenderRunHTML(run RunRecord) (string, error) {
	view := exportView{
		Title:       run.TestName,
		RunID:       run.ID,
		StartedAt:   formatMillis(run.StartedAt),
		FinishedAt:  formatMillis(run.FinishedAt),
		GeneratedAt: time.Now().Format("2006-01-02 15:04:05"),
	}
	if view.Title == "" {
		view.Title = run.TestID
	}
	view.Status, view.StatusKind = statusText(run.Status)
	if run.StartedAt > 0 && run.FinishedAt > run.StartedAt {
		view.Duration = time.Duration(run.FinishedAt - run.StartedAt).Round(time.Second).String()
	}

	if run.Live != nil {
		view.Kind = "实时缓存探测"
		live := run.Live
		view.Source = strings.TrimSpace(live.PlatformBase)
		view.Cards = []exportCard{
			{Label: "模型×强度", Value: fmt.Sprintf("%d", live.Summary.Models)},
			{Label: "通过", Value: fmt.Sprintf("%d", live.Summary.Passed)},
			{Label: "失败", Value: fmt.Sprintf("%d", live.Summary.Failed)},
			{Label: "错误", Value: fmt.Sprintf("%d", live.Summary.Errors)},
			{Label: "平均命中率", Value: formatPercent(live.Summary.AverageHitRate)},
			{Label: "累计来源", Value: "见下方说明"},
		}
		view.ColumnHeads = []string{"模型", "思考强度", "状态", "命中", "Prompt", "最新命中率", "累计命中率"}
		for _, model := range live.Models {
			status, kind := statusText(model.Status)
			cumulative := "无历史"
			if model.CumulativePresent {
				cumulative = formatPercent(model.CumulativeHitRate)
			}
			hit, prompt := "—", "—"
			if model.Second.Present {
				hit = fmt.Sprintf("%d", model.Second.CacheHitTokens)
				prompt = fmt.Sprintf("%d", model.Second.PromptTokens)
			}
			view.ModelRows = append(view.ModelRows, exportModelRow{
				Model:      model.ModelKey,
				Effort:     effortLabel(model.ReasoningEffort),
				Status:     status,
				StatusKind: kind,
				Metric1:    hit,
				Metric2:    prompt,
				Metric3:    formatPercent(model.HitRate),
				Metric4:    cumulative,
				Metric5:    model.ChatID,
			})
			if model.Status == "error" && model.Error != "" {
				view.Findings = append(view.Findings, exportFindingRow{
					Severity: "错误",
					Kind:     "bad",
					Rule:     "live-probe-error",
					Model:    model.ModelKey + " · " + effortLabel(model.ReasoningEffort),
					Title:    "实时探测失败",
					Detail:   model.Error,
					Location: model.ChatID,
				})
			}
		}
		if live.CumulativeSource != nil {
			source := fmt.Sprintf("累计命中率来自 %s 的历史审计 · %s（%d 条模型×思考强度记录）",
				formatMillis(live.CumulativeSource.FinishedAt),
				live.CumulativeSource.Path,
				live.CumulativeSource.Models,
			)
			if !live.CumulativeSource.Matched {
				source = "⚠ " + source + "，该目录与当前历史审计目录不一致"
			}
			view.Source = strings.TrimSpace(view.Source + " · " + source)
		}
		view.HasModels = len(view.ModelRows) > 0
	} else if run.Report != nil {
		view.Kind = "历史缓存审计"
		report := run.Report
		view.Source = run.Target
		view.Cards = []exportCard{
			{Label: "文件数", Value: fmt.Sprintf("%d", report.Summary.Files)},
			{Label: "行数", Value: fmt.Sprintf("%d", report.Summary.Lines)},
			{Label: "模型调用", Value: fmt.Sprintf("%d", report.Summary.ModelCalls)},
			{Label: "用量调用", Value: fmt.Sprintf("%d", report.Summary.UsageCalls)},
			{Label: "错误", Value: fmt.Sprintf("%d", report.Summary.Errors)},
			{Label: "警告", Value: fmt.Sprintf("%d", report.Summary.Warnings)},
		}
		view.ColumnHeads = []string{"模型", "思考强度", "调用次数", "Prompt", "命中", "命中率"}
		for _, model := range report.Models {
			view.ModelRows = append(view.ModelRows, exportModelRow{
				Model:   model.ModelKey,
				Effort:  effortLabel(model.ReasoningEffort),
				Metric1: fmt.Sprintf("%d", model.Calls),
				Metric2: fmt.Sprintf("%d", model.PromptTokens),
				Metric3: fmt.Sprintf("%d", model.CacheHitTokens),
				Metric4: formatPercent(model.HitRate),
				Metric5: fmt.Sprintf("%d", model.Findings),
			})
		}
		for _, finding := range report.Findings {
			severity, kind := severityText(string(finding.Severity))
			view.Findings = append(view.Findings, exportFindingRow{
				Severity: severity,
				Kind:     kind,
				Rule:     finding.Rule,
				Model:    finding.ModelKey,
				Title:    finding.Title,
				Detail:   strings.TrimSpace(finding.Expected + " / " + finding.Actual),
				Location: fmt.Sprintf("%s line %d", finding.ChatID, finding.Line),
			})
		}
		view.HasModels = len(view.ModelRows) > 0
	} else if run.Error != "" {
		view.Kind = "执行失败"
		view.Source = run.Error
	}

	view.HasFindings = len(view.Findings) > 0
	if !view.HasModels {
		view.EmptyMessage = "没有模型结果"
	}
	if run.Error != "" && run.Status == "error" {
		view.Findings = append([]exportFindingRow{{
			Severity: "错误",
			Kind:     "bad",
			Rule:     "run-error",
			Title:    "执行中断",
			Detail:   run.Error,
		}}, view.Findings...)
		view.HasFindings = true
	}
	var out bytes.Buffer
	if err := exportTemplate.Execute(&out, view); err != nil {
		return "", err
	}
	return out.String(), nil
}

var exportTemplate = template.Must(template.New("report").Parse(`<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{.Title}} · {{.RunID}}</title>
<style>
  :root { --bg:#f5f7f9; --surface:#fff; --border:#e2e8ee; --text:#1f2733; --muted:#6b7785;
          --ok:#16855a; --okBg:#e3f5ec; --warn:#9a6700; --warnBg:#fff3d1; --bad:#b42318; --badBg:#fde7e3; --info:#1f5fe8; --infoBg:#e8efff; }
  * { box-sizing: border-box; }
  body { margin:0; padding:32px; background:var(--bg); color:var(--text);
         font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif; font-size:14px; line-height:1.6; }
  .page { max-width:1180px; margin:0 auto; }
  header { background:var(--surface); border:1px solid var(--border); border-radius:12px; padding:22px 26px; }
  h1 { margin:0 0 6px; font-size:22px; }
  .sub { color:var(--muted); font-size:13px; word-break:break-all; }
  .pill { display:inline-block; padding:2px 10px; border-radius:999px; font-size:12px; font-weight:600; }
  .pill.ok { background:var(--okBg); color:var(--ok); }
  .pill.warn { background:var(--warnBg); color:var(--warn); }
  .pill.bad { background:var(--badBg); color:var(--bad); }
  .pill.info { background:var(--infoBg); color:var(--info); }
  .meta { display:flex; flex-wrap:wrap; gap:10px 26px; margin-top:14px; color:var(--muted); font-size:12px; }
  .cards { display:grid; grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); gap:12px; margin:18px 0; }
  .card { background:var(--surface); border:1px solid var(--border); border-radius:10px; padding:14px 16px; }
  .card span { display:block; color:var(--muted); font-size:12px; }
  .card strong { display:block; margin-top:6px; font-size:20px; }
  section { background:var(--surface); border:1px solid var(--border); border-radius:12px; margin-bottom:18px; overflow:hidden; }
  section > h2 { margin:0; padding:14px 18px; font-size:15px; border-bottom:1px solid var(--border); }
  table { width:100%; border-collapse:collapse; }
  th, td { padding:9px 12px; border-bottom:1px solid var(--border); text-align:left; vertical-align:top; font-size:13px; }
  th { background:#f7f9fb; color:var(--muted); font-weight:600; white-space:nowrap; }
  tbody tr:last-child td { border-bottom:0; }
  tbody tr:hover { background:#fafcff; }
  td.num { font-variant-numeric:tabular-nums; }
  pre { margin:0; white-space:pre-wrap; word-break:break-word; font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:12px; }
  .empty { padding:18px; color:var(--muted); }
  footer { color:var(--muted); font-size:12px; text-align:center; padding:10px 0 0; }
</style>
</head>
<body>
<div class="page">
  <header>
    <h1>{{.Title}}</h1>
    <div class="sub">{{.Kind}} · {{.RunID}}{{if .Source}} · {{.Source}}{{end}}</div>
    <div class="meta">
      <span>状态：<span class="pill {{.StatusKind}}">{{.Status}}</span></span>
      <span>开始：{{.StartedAt}}</span>
      <span>结束：{{.FinishedAt}}</span>
      {{if .Duration}}<span>耗时：{{.Duration}}</span>{{end}}
    </div>
  </header>

  {{if .Cards}}
  <div class="cards">
    {{range .Cards}}<div class="card"><span>{{.Label}}</span><strong>{{.Value}}</strong></div>{{end}}
  </div>
  {{end}}

  <section>
    <h2>模型结果</h2>
    {{if .HasModels}}
    <table>
      <thead><tr>{{range .ColumnHeads}}<th>{{.}}</th>{{end}}</tr></thead>
      <tbody>
      {{range .ModelRows}}
        <tr>
          <td>{{.Model}}</td>
          <td>{{.Effort}}</td>
          {{if .Status}}<td><span class="pill {{.StatusKind}}">{{.Status}}</span></td>{{end}}
          <td class="num">{{.Metric1}}</td>
          <td class="num">{{.Metric2}}</td>
          <td class="num">{{.Metric3}}</td>
          <td class="num">{{.Metric4}}</td>
        </tr>
      {{end}}
      </tbody>
    </table>
    {{else}}<p class="empty">{{.EmptyMessage}}</p>{{end}}
  </section>

  {{if .HasFindings}}
  <section>
    <h2>问题与错误</h2>
    <table>
      <thead><tr><th>级别</th><th>规则</th><th>模型</th><th>说明</th><th>明细</th><th>位置</th></tr></thead>
      <tbody>
      {{range .Findings}}
        <tr>
          <td><span class="pill {{.Kind}}">{{.Severity}}</span></td>
          <td>{{.Rule}}</td>
          <td>{{.Model}}</td>
          <td>{{.Title}}</td>
          <td><pre>{{.Detail}}</pre></td>
          <td>{{.Location}}</td>
        </tr>
      {{end}}
      </tbody>
    </table>
  </section>
  {{end}}

  <footer>由 Cache Hit Rate Auditor 生成 · {{.GeneratedAt}}</footer>
</div>
</body>
</html>
`))
