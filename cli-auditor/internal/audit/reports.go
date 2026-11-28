package audit

import (
	"archive/zip"
	"bytes"
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"html/template"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"time"
)

type Difference struct {
	ID      string   `json:"caseId"`
	Title   string   `json:"title"`
	Kind    string   `json:"kind"`
	Changes []string `json:"changes"`
	Before  *Summary `json:"before,omitempty"`
	After   *Summary `json:"after,omitempty"`
}

type Comparison struct {
	ID      string       `json:"id"`
	Base    string       `json:"baseRunId"`
	Target  string       `json:"targetRunId"`
	Rows    []Difference `json:"rows"`
	Created time.Time    `json:"created"`
}

func withoutData(c Case) Case {
	c.Samples = slices.Clone(c.Samples)
	for i := range c.Samples {
		c.Samples[i].Data = nil
	}
	return c
}

func compareInputs(c Case) map[string]any {
	c = withoutData(c)
	argv, stdin, expects, execution := []any{}, []any{}, []any{}, []any{}
	for _, s := range c.Steps {
		argv = append(argv, s.Argv)
		stdin = append(stdin, s.Stdin)
		expects = append(expects, s.Checks)
		execution = append(execution, []any{s.Fixture, s.SignalOn, s.Readback, s.Bind, s.Gate, s.Literal})
	}
	var samples, schemas []Sample
	for _, s := range c.Samples {
		isSchema := false
		for _, step := range c.Steps {
			if argument(step.Argv, "--output-schema") == s.Path {
				isSchema = true
				break
			}
		}
		if isSchema {
			schemas = append(schemas, s)
		} else {
			samples = append(samples, s)
		}
	}
	return map[string]any{"argv": argv, "stdin": stdin, "samples": samples, "schema": schemas, "expectations": expects, "execution": execution, "capabilities": c.Requires}
}

func (m *Manager) Compare(base, target string) (Comparison, error) {
	a, err := m.Get(base)
	if err != nil {
		return Comparison{}, err
	}
	b, err := m.Get(target)
	if err != nil {
		return Comparison{}, err
	}
	if a.Finished == nil || b.Finished == nil {
		return Comparison{}, fmt.Errorf("请选择已结束的批次")
	}
	cmp := Comparison{ID: NewID(), Created: time.Now(), Base: base, Target: target, Rows: []Difference{}}
	old, next := map[string]Case{}, map[string]Case{}
	var order []string
	for _, c := range a.Cases {
		old[c.ID] = c
		order = append(order, c.ID)
	}
	for _, c := range b.Cases {
		next[c.ID] = c
		if _, ok := old[c.ID]; !ok {
			order = append(order, c.ID)
		}
	}
	for _, id := range order {
		left, hasLeft := old[id]
		right, hasRight := next[id]
		row := Difference{ID: id, Title: right.Title, Changes: []string{}}
		if !hasRight {
			row.Title = left.Title
		}
		if summary, ok := a.Results[id]; ok {
			row.Before = &summary
		}
		if summary, ok := b.Results[id]; ok {
			row.After = &summary
		}
		switch {
		case !hasLeft:
			row.Kind = "added"
		case !hasRight:
			row.Kind = "removed"
		default:
			l, r := compareInputs(left), compareInputs(right)
			for _, field := range []string{"argv", "stdin", "samples", "schema", "expectations", "execution", "capabilities"} {
				if !reflect.DeepEqual(JSONValue(l[field]), JSONValue(r[field])) {
					row.Changes = append(row.Changes, field)
				}
			}
			inputChanged := len(row.Changes) > 0
			if a.Binary.SHA256 != b.Binary.SHA256 || a.Binary.Version != b.Binary.Version {
				row.Changes = append(row.Changes, "binary")
			}
			if !reflect.DeepEqual(JSONValue(a.Target), JSONValue(b.Target)) || a.Binary.OS != b.Binary.OS || a.Binary.Arch != b.Binary.Arch {
				row.Changes = append(row.Changes, "environment")
			}
			x, xErr := m.Result(base, id)
			y, yErr := m.Result(target, id)
			if xErr == nil && yErr == nil {
				if !reflect.DeepEqual(compareActual(x), compareActual(y)) {
					row.Changes = append(row.Changes, "actual")
				}
				if x.DurationMS != y.DurationMS {
					row.Changes = append(row.Changes, "duration")
				}
			}
			switch {
			case inputChanged:
				row.Kind = "input-changed"
			case slices.Contains(row.Changes, "environment"):
				row.Kind = "environment-changed"
			case xErr != nil || yErr != nil || incomplete(x.Status) || incomplete(y.Status):
				row.Kind = "insufficient"
			case x.Status == "pass" && y.Status == "fail":
				row.Kind = "regression"
			case x.Status == "fail" && y.Status == "pass":
				row.Kind = "fixed"
			case slices.Contains(row.Changes, "actual"):
				row.Kind = "changed"
			case x.Status == "fail" && y.Status == "fail":
				row.Kind = "same-failure"
			default:
				row.Kind = "unchanged"
			}
		}
		cmp.Rows = append(cmp.Rows, row)
	}
	return cmp, WriteJSON(filepath.Join(m.dir, "comparisons", cmp.ID+".json"), cmp)
}

func incomplete(status string) bool { return status == "insufficient" || status == "skipped" }

func (m *Manager) Comparisons() ([]Comparison, error) {
	out := []Comparison{}
	entries, err := os.ReadDir(filepath.Join(m.dir, "comparisons"))
	if errors.Is(err, os.ErrNotExist) {
		return out, nil
	}
	if err != nil {
		return nil, err
	}
	for _, entry := range entries {
		name := entry.Name()
		if entry.IsDir() || !strings.HasSuffix(name, ".json") {
			continue
		}
		snapshot, err := m.Comparison(strings.TrimSuffix(name, ".json"))
		if err != nil {
			return nil, err
		}
		snapshot.Rows = nil
		out = append(out, snapshot)
	}
	slices.SortFunc(out, func(a, b Comparison) int { return cmp.Compare(b.Created.UnixNano(), a.Created.UnixNano()) })
	return out, nil
}

func (m *Manager) Comparison(id string) (Comparison, error) {
	var c Comparison
	if !ValidID(id) {
		return c, ErrNotFound
	}
	data, err := os.ReadFile(filepath.Join(m.dir, "comparisons", id+".json"))
	if err != nil {
		return c, err
	}
	err = json.Unmarshal(data, &c)
	return c, err
}

var comparisonID = regexp.MustCompile(`[A-Za-z0-9_-]+`)
var connectLogTime = regexp.MustCompile(`(?m)^\d{4}/\d{2}/\d{2} \d{2}:\d{2}:\d{2} (outbound HTTP )`)
var loopbackTestPort = regexp.MustCompile(`http://127\.0\.0\.1:\d+/api/`)

func compareActual(result Result) any {
	result = Result{Status: result.Status, Reason: result.Reason, Steps: slices.Clone(result.Steps)}
	identities := map[string]string{}
	for index, o := range result.Steps {
		for _, item := range []struct{ v, k string }{{o.Identity.ChatID, "chat"}, {o.Identity.RunID, "run"}, {o.Identity.AwaitingID, "awaiting"}, {o.Identity.RequestID, "request"}} {
			if item.v != "" && identities[item.v] == "" {
				identities[item.v] = fmt.Sprintf("<%s:%d>", item.k, index+1)
			}
		}
	}
	clean := func(input string) string {
		input = connectLogTime.ReplaceAllString(input, `${1}`)
		if strings.Contains(input, "stage=connect: connection refused") {
			input = loopbackTestPort.ReplaceAllString(input, "http://127.0.0.1:<fixture-port>/api/")
		}
		return comparisonID.ReplaceAllStringFunc(input, func(token string) string {
			if canonical := identities[token]; canonical != "" {
				return canonical
			}
			return token
		})
	}

	var normalize func(any) any
	normalize = func(value any) any {
		switch v := value.(type) {
		case string:
			return clean(v)
		case map[string]any:
			for key, item := range v {
				switch key {
				case "timestamp", "createdAt", "updatedAt", "startedAt", "durationMs":
					delete(v, key)
				case "completedAt":
					v[key] = item != nil
				default:
					v[key] = normalize(item)
				}
			}
		case []any:
			for i, item := range v {
				v[i] = normalize(item)
			}
		}
		return value
	}
	for i, step := range result.Steps {
		step.Process.Argv = nil
		step.Process.Stdin = ""
		step.Process.Cwd = ""
		step.Process.DurationMS = 0
		step.Process.Stdout.Bytes, step.Process.Stderr.Bytes = 0, 0
		if len(step.Events) > 0 || step.JSON != nil {
			step.Process.Stdout.Text = ""
		}
		result.Steps[i] = step
	}
	return normalize(JSONValue(result))
}

type Report struct {
	SchemaVersion int      `json:"schemaVersion"`
	Scope         string   `json:"scope"`
	Run           Run      `json:"run"`
	Results       []Result `json:"results"`
}

func snippet(value string) string {
	chars := []rune(value)
	if len(chars) <= 600 {
		return value
	}
	return string(chars[:600]) + "… [报告节选]"
}

func (m *Manager) Export(id, format string) ([]byte, string, error) {
	r, err := m.Get(id)
	if err != nil {
		return nil, "", err
	}
	report := Report{SchemaVersion: SchemaVersion, Scope: "受控用例定义、采集输出与样本摘要。ZIP 附带受控样本。", Run: r, Results: []Result{}}
	report.Run.Cases = slices.Clone(r.Cases)
	for i, c := range report.Run.Cases {
		report.Run.Cases[i] = withoutData(c)
	}
	if r.Target.ID != "fixture" {
		report.Scope = "真实实例。包含参数与脱敏的 stdin、输出和回读节选、附件摘要。复现需要同一连接、测试 Agent、模型和审批权限。"
		if r.Target.Mode == "local" {
			report.Scope = "独立 CLI。包含参数、标准流和本地 Run 记录节选，以及附件摘要。"
		}
		for i := range report.Run.Cases {
			steps := slices.Clone(report.Run.Cases[i].Steps)
			for j := range steps {
				steps[j].Stdin = snippet(steps[j].Stdin)
				steps[j].Argv = slices.Clone(steps[j].Argv)
				for k, v := range steps[j].Argv {
					steps[j].Argv[k] = snippet(v)
				}
			}
			report.Run.Cases[i].Steps = steps
		}
	}
	for _, c := range r.Cases {
		if _, ok := r.Results[c.ID]; !ok {
			continue
		}
		result, err := m.Result(id, c.ID)
		if err != nil {
			return nil, "", err
		}
		if r.Target.ID != "fixture" {
			for i := range result.Steps {
				shortenObservation(&result.Steps[i])
			}
		}
		report.Results = append(report.Results, result)
	}
	slices.SortStableFunc(report.Results, func(a, b Result) int {
		rank := func(status string) int {
			switch status {
			case "fail":
				return 0
			case "insufficient", "skipped":
				return 1
			default:
				return 2
			}
		}
		return rank(a.Status) - rank(b.Status)
	})
	var out bytes.Buffer
	switch format {
	case "json":
		data, err := json.MarshalIndent(report, "", "  ")
		return data, "application/json", err
	case "html":
		err := reportTemplate.Execute(&out, report)
		return out.Bytes(), "text/html; charset=utf-8", err
	case "zip":
		z := zip.NewWriter(&out)
		write := func(name string, data []byte) error {
			entry, err := z.Create(name)
			if err != nil {
				return err
			}
			_, err = entry.Write(data)
			return err
		}
		data, err := json.MarshalIndent(report, "", "  ")
		if err != nil {
			return nil, "", err
		}
		if err = write("report.json", data); err != nil {
			return nil, "", err
		}
		var page bytes.Buffer
		if err = reportTemplate.Execute(&page, report); err != nil {
			return nil, "", err
		}
		if err = write("report.html", page.Bytes()); err != nil {
			return nil, "", err
		}
		if r.Target.ID == "fixture" {
			for _, c := range r.Cases {
				for _, s := range c.Samples {
					if err = write("samples/"+c.ID+"/"+s.Path, s.Data); err != nil {
						return nil, "", err
					}
				}
			}
		}
		if err = z.Close(); err != nil {
			return nil, "", err
		}
		return out.Bytes(), "application/zip", nil
	default:
		return nil, "", ErrNotFound
	}
}

func shortenObservation(o *Observation) {
	o.Process.Stdin = snippet(o.Process.Stdin)
	o.Process.Stdout.Text = snippet(o.Process.Stdout.Text)
	o.Process.Stderr.Text = snippet(o.Process.Stderr.Text)
	o.Process.Stdout.Binary, o.Process.Stderr.Binary = nil, nil
	for i, v := range o.Process.Argv {
		o.Process.Argv[i] = snippet(v)
	}
	o.JSON = shortenValue(o.JSON)
	for i, v := range o.Events {
		o.Events[i] = shortenValue(v)
	}
	o.Readback = shortenValue(o.Readback)
	for i, j := range o.Checks {
		o.Checks[i].Actual = shortenValue(j.Actual)
	}
}

func shortenValue(data any) any {
	switch value := data.(type) {
	case string:
		return snippet(value)
	case []any:
		for i, v := range value {
			value[i] = shortenValue(v)
		}
	case map[string]any:
		for key, v := range value {
			value[key] = shortenValue(v)
		}
	}
	return data
}

var reportTemplate = template.Must(template.New("report").Funcs(template.FuncMap{"json": func(v any) string {
	data, _ := json.MarshalIndent(v, "", "  ")
	return string(data)
}}).Parse(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Platform CLI 审核报告</title><style>body{max-width:1000px;margin:2rem auto;padding:0 1rem;font:15px/1.6 system-ui;color:#14202e}article{border:1px solid #ddd;border-radius:12px;padding:1rem;margin:1rem 0}pre{background:#f2f4f6;white-space:pre-wrap;overflow-wrap:anywhere;padding:12px}summary{cursor:pointer}.fail{color:#a71827}</style>
<h1>{{.Run.Title}}</h1><p>{{.Run.ID}} · {{.Run.Status}} · {{.Run.Target.Label}} · CLI {{.Run.Binary.Version}}</p><p>{{.Scope}}</p><p>SHA-256 <code>{{.Run.Binary.SHA256}}</code></p>{{if .Run.Error}}<p>{{.Run.Error}}</p>{{end}}
{{range .Results}}<article><h2 class="{{.Status}}">{{.ID}} · {{.Status}}</h2>{{if .Reason}}<p>{{.Reason}}</p>{{end}}{{range .Steps}}<p>进程退出码 {{.Process.Exit}} · {{.PlatformState}} · {{.Identity.ChatID}} {{.Identity.RunID}}</p><ul>{{range .Checks}}<li class="{{.Status}}">{{.Label}} · {{.Status}} · {{.Path}}<br>预期 <code>{{json .Value}}</code><br>实际 <code>{{json .Actual}}</code></li>{{end}}</ul><details><summary>进程、请求和回读证据</summary><pre>{{json .}}</pre></details>{{end}}</article>{{end}}
<details><summary>冻结用例及环境</summary><pre>{{json .Run}}</pre></details></html>`))
