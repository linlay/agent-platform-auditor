package audit

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"sync"
	"time"
)

var ErrBusy = errors.New("已有运行正在执行")
var ErrNotFound = errors.New("找不到记录")
var ErrConflict = errors.New("操作 ID 已用于其他请求")

func NewID() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	return hex.EncodeToString(b[:])
}

type Manager struct {
	dir     string
	execute Executor
	mu      sync.Mutex
	runs    map[string]*Run
	active  string
	cancel  context.CancelFunc
	done    chan struct{}
}

func NewManager(dir string, execute Executor) (*Manager, error) {
	m := &Manager{dir: dir, execute: execute, runs: map[string]*Run{}}
	root := filepath.Join(dir, "runs")
	if err := os.MkdirAll(root, 0700); err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(root)
	if err != nil {
		return nil, err
	}
	for _, entry := range entries {
		if !entry.IsDir() || !ValidID(entry.Name()) {
			continue
		}
		var r Run
		data, err := os.ReadFile(filepath.Join(root, entry.Name(), "run.json"))
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return nil, err
		}
		if err = json.Unmarshal(data, &r); err != nil {
			return nil, fmt.Errorf("restore %s: %w", entry.Name(), err)
		}
		if r.ID != entry.Name() || r.Version != SchemaVersion {
			return nil, fmt.Errorf("invalid run %s", entry.Name())
		}
		if r.Status == "running" || r.Status == "cancelling" {
			// Evidence can reach disk before the index if the process died mid-write.
			for _, c := range r.Cases {
				if _, exists := r.Results[c.ID]; exists {
					continue
				}
				var result Result
				data, err := os.ReadFile(m.resultPath(r.ID, c.ID))
				if err == nil && json.Unmarshal(data, &result) == nil && result.ID == c.ID {
					r.Results[c.ID] = summarize(result)
				}
			}
			now := time.Now()
			r.Status, r.Finished, r.Error = "interrupted", &now, "审核台重启。未完成的用例不计入通过数。"
			if err = m.save(&r); err != nil {
				return nil, err
			}
		}
		m.runs[r.ID] = &r
	}
	return m, nil
}

func writeAtomic(path string, data []byte) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	f, err := os.CreateTemp(dir, ".tmp-")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	defer f.Close()
	if _, err = f.Write(data); err != nil {
		return err
	}
	if err = f.Sync(); err != nil {
		return err
	}
	if err = f.Close(); err != nil {
		return err
	}
	return os.Rename(f.Name(), path)
}

func WriteJSON(path string, value any) error {
	data, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		return err
	}
	return writeAtomic(path, append(data, '\n'))
}

func (m *Manager) save(r *Run) error {
	return WriteJSON(filepath.Join(m.dir, "runs", r.ID, "run.json"), r)
}
func (m *Manager) resultPath(run, c string) string {
	return filepath.Join(m.dir, "runs", run, "cases", c+".json")
}

type Option struct {
	Prepare                   func() (Executor, func(), error)
	Operation, SuiteID, Title string
	Cases                     []Case
	Binary                    Binary
	Target                    Target
}

func (m *Manager) Start(o Option) (Run, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, old := range m.runs {
		if old.Operation != o.Operation {
			continue
		}
		left, _ := json.Marshal(old.Cases)
		right, _ := json.Marshal(o.Cases)
		if old.SuiteID != o.SuiteID || old.Target.ID != o.Target.ID || old.Target.Endpoint != o.Target.Endpoint || old.Target.ProviderModel != o.Target.ProviderModel || string(left) != string(right) {
			return Run{}, ErrConflict
		}
		return copyRun(old), nil
	}
	if m.active != "" {
		return Run{}, ErrBusy
	}
	if !ValidID(o.Operation) || len(o.Cases) == 0 {
		return Run{}, fmt.Errorf("invalid operation or empty selection")
	}
	if !o.Target.Available || o.Binary.Error != "" {
		return Run{}, fmt.Errorf("运行前提不满足。请检查 CLI、目标和凭据来源")
	}
	data, err := json.Marshal(o.Cases)
	if err != nil {
		return Run{}, err
	}
	var snapshot []Case
	if err := json.Unmarshal(data, &snapshot); err != nil {
		return Run{}, err
	}
	r := &Run{Version: SchemaVersion, ID: NewID(), Operation: o.Operation, SuiteID: o.SuiteID, Title: o.Title, Status: "running",
		Created: time.Now(), Binary: o.Binary, Target: o.Target, Cases: snapshot, Results: map[string]Summary{}}
	execute := m.execute
	cleanup := func() {}
	if o.Prepare != nil {
		execute, cleanup, err = o.Prepare()
		if err != nil {
			return Run{}, err
		}
	}
	if err := m.save(r); err != nil {
		cleanup()
		return Run{}, err
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	m.runs[r.ID], m.active, m.cancel, m.done = r, r.ID, cancel, done
	go m.run(ctx, cancel, done, r, execute, cleanup)
	return copyRun(r), nil
}

func copyRun(r *Run) Run {
	out := *r
	out.Results = make(map[string]Summary, len(r.Results))
	for id, item := range r.Results {
		out.Results[id] = item
	}
	return out
}

func (m *Manager) run(ctx context.Context, cancel context.CancelFunc, done chan struct{}, r *Run, execute Executor, cleanup func()) {
	defer close(done)
	defer cancel()
	var runErr error
	for _, c := range r.Cases {
		if ctx.Err() != nil {
			break
		}
		result := m.runCase(ctx, execute, r.Binary, r.Target, c)
		err := WriteJSON(m.resultPath(r.ID, c.ID), result)
		if err != nil {
			runErr = err
			break
		}
		m.mu.Lock()
		r.Results[c.ID] = summarize(result)
		err = m.save(r)
		m.mu.Unlock()
		if err != nil {
			runErr = err
			break
		}
	}
	cleanup()
	m.mu.Lock()
	defer m.mu.Unlock()
	switch {
	case runErr != nil:
		r.Status, r.Error = "error", runErr.Error()
	case ctx.Err() != nil:
		r.Status = "cancelled"
	default:
		r.Status = "completed"
	}
	now := time.Now()
	r.Finished = &now
	if err := m.save(r); err != nil {
		r.Status, r.Error = "error", err.Error()
	}
	m.active, m.cancel = "", nil
}

func (m *Manager) runCase(ctx context.Context, execute Executor, b Binary, t Target, c Case) Result {
	result := Result{ID: c.ID, Status: "observe", Steps: []Observation{}}
	start := time.Now()
	for _, needed := range c.Requires {
		available := b.Capabilities[needed]
		if needed == "test-agent" {
			available = t.Agent != ""
		}
		if !available {
			result.Status, result.Reason = "skipped", "缺少能力或环境前提 "+needed
			return result
		}
	}
	bindings := map[string]string{"agent": t.Agent}
	for _, def := range c.Steps {
		if ctx.Err() != nil {
			result.Status, result.Reason = "insufficient", "运行已取消"
			break
		}
		if slices.ContainsFunc(gateKeys(def.Gate), func(key string) bool { return bindings[key] != def.Gate[key] }) {
			if result.Status != "fail" {
				result.Status = "skipped"
			}
			result.Reason = "目标 Agent 未满足本步骤能力前提"
			break
		}
		bindings["request"] = "audit-" + NewID()
		step, err := ApplyBindings(def, bindings)
		if err != nil {
			if result.Status != "fail" {
				result.Status = "insufficient"
			}
			result.Reason = err.Error()
			break
		}
		o := execute(ctx, b, t, c, step)
		result.Steps = append(result.Steps, o)
		BindResult(step, o, bindings)
		switch {
		case o.Process.Forced || o.Process.Error != "" || o.Process.Exit == nil || (o.Process.Interrupted && step.SignalOn == ""):
			result.Status = "insufficient"
			result.Reason = "进程证据不完整"
			if o.Process.Error != "" {
				result.Reason = o.Process.Error
			}
		case slices.ContainsFunc(o.Checks, func(j Judgment) bool { return j.Status == "fail" }):
			result.Status = "fail"
		case result.Status != "fail" && slices.ContainsFunc(o.Checks, func(j Judgment) bool { return j.Status == "insufficient" }):
			result.Status = "insufficient"
		case result.Status == "observe" && len(o.Checks) > 0:
			result.Status = "pass"
		}
		if result.Status == "insufficient" {
			break
		}
	}
	result.DurationMS = time.Since(start).Milliseconds()
	return result
}

func summarize(result Result) Summary {
	out := Summary{Status: result.Status, Reason: result.Reason, DurationMS: result.DurationMS, ExitCodes: []*int{}}
	for _, step := range result.Steps {
		out.ExitCodes = append(out.ExitCodes, step.Process.Exit)
		if step.Identity.ChatID != "" && (step.PlatformState == "awaiting" || step.PlatformState == "unknown" || step.PlatformState == "interrupt-requested") {
			out.Pending = append(out.Pending, step.Identity)
		}
	}
	return out
}

func (m *Manager) Get(id string) (Run, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if r := m.runs[id]; r != nil {
		return copyRun(r), nil
	}
	return Run{}, ErrNotFound
}

func (m *Manager) List() []Run {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([]Run, 0, len(m.runs))
	for _, r := range m.runs {
		item := copyRun(r)
		item.Cases = nil
		out = append(out, item)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Created.After(out[j].Created) })
	return out
}

func (m *Manager) Result(id, caseID string) (Result, error) {
	r, err := m.Get(id)
	if err != nil {
		return Result{}, err
	}
	if _, ok := r.Results[caseID]; !ok {
		return Result{}, ErrNotFound
	}
	data, err := os.ReadFile(m.resultPath(id, caseID))
	if err != nil {
		return Result{}, err
	}
	var result Result
	err = json.Unmarshal(data, &result)
	return result, err
}

func (m *Manager) Cancel(id string) (Run, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	r := m.runs[id]
	if r == nil {
		return Run{}, ErrNotFound
	}
	if m.active == id && r.Status == "running" {
		r.Status = "cancelling"
		m.cancel()
		if err := m.save(r); err != nil {
			return Run{}, err
		}
	}
	return copyRun(r), nil
}

func (m *Manager) Stop(ctx context.Context) {
	m.mu.Lock()
	cancel, done := m.cancel, m.done
	m.mu.Unlock()
	if cancel == nil {
		return
	}
	cancel()
	select {
	case <-done:
	case <-ctx.Done():
	}
}

func gateKeys(gate map[string]string) []string {
	var keys []string
	for key := range gate {
		keys = append(keys, key)
	}
	return keys
}
