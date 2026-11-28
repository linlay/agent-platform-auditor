package audit

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"slices"
	"sync"
	"time"
)

const RuleVersion = "platform-context/v1"

var safeID = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,95}$`)
var ErrBusy = errors.New("已有运行正在执行")

type Suite struct {
	Cases   []Case                 `json:"cases"`
	Samples map[string]Observation `json:"samples"`
}

func LoadSuite(path string) (Suite, error) {
	var suite Suite
	data, err := os.ReadFile(path)
	if err != nil {
		return suite, err
	}
	if err = json.Unmarshal(data, &suite.Cases); err != nil {
		return suite, err
	}
	samples, err := os.ReadFile(filepath.Join(filepath.Dir(path), "samples.json"))
	if err != nil {
		return suite, err
	}
	if err := json.Unmarshal(samples, &suite.Samples); err != nil {
		return suite, err
	}
	ids := map[string]bool{}
	for i, c := range suite.Cases {
		if !safeID.MatchString(c.ID) || ids[c.ID] || len(c.Matrix) == 0 || c.Source == "" {
			return suite, fmt.Errorf("用例无效或重复: %s", c.ID)
		}
		ids[c.ID] = true
		input := any([]string{c.Scenario, c.InputVersion})
		if c.Scenario == "sample" {
			o, ok := suite.Samples[c.ID]
			if !ok {
				return suite, fmt.Errorf("缺少导入样本 %s", c.ID)
			}
			o.Origin = "sample"
			suite.Samples[c.ID] = o
			input = o
		}
		encoded, _ := json.Marshal(input)
		suite.Cases[i].InputHash = Hash(encoded)
	}
	return suite, nil
}

type Executor func(context.Context, string, Case) Observation
type Store struct {
	root       string
	suite      Suite
	binary     string
	engineHash string
	execute    Executor
	mu         sync.Mutex
	active     bool
}

type storedRun struct {
	Run
	ResultIDs []string `json:"resultIds,omitempty"`
}
type RunSummary struct {
	ID           string     `json:"id"`
	Created      time.Time  `json:"created"`
	Finished     *time.Time `json:"finished,omitempty"`
	Total        int        `json:"total"`
	Completed    int        `json:"completed"`
	PlatformHash string     `json:"platformHash,omitempty"`
	Error        string     `json:"error,omitempty"`
}

func NewStore(root string, suite Suite, binary string, execute Executor) (*Store, error) {
	root, err := filepath.Abs(root)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Join(root, "runs"), 0700); err != nil {
		return nil, err
	}
	path, err := os.Executable()
	if err != nil {
		return nil, err
	}
	executable, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	s := &Store{root: root, suite: suite, binary: binary, engineHash: Hash(executable), execute: execute}
	previous, err := s.List()
	if err != nil {
		return nil, err
	}
	for _, row := range previous {
		if row.Finished != nil {
			continue
		}
		r, err := s.Get(row.ID)
		if err != nil {
			return nil, err
		}
		now := time.Now().UTC()
		r.Finished = &now
		r.Error = "服务中断，未完成的用例保留为未运行"
		if err := s.save(r); err != nil {
			return nil, err
		}
	}
	return s, nil
}

func (s *Store) Cases() []Case { return s.suite.Cases }
func (s *Store) LiveAvailable() bool {
	file, err := os.Stat(s.binary)
	return err == nil && file.Mode().IsRegular() && file.Mode().Perm()&0111 != 0
}
func (s *Store) path(id string) string { return filepath.Join(s.root, "runs", id+".json") }
func (s *Store) newRun(cases []Case) (Run, error) {
	var random [8]byte
	if _, err := rand.Read(random[:]); err != nil {
		return Run{}, err
	}
	id := time.Now().UTC().Format("20060102-150405") + "-" + hex.EncodeToString(random[:])
	snapshot := RuleVersion + "\n验证器 SHA-256 " + s.engineHash
	type definition struct {
		ID, Source string
		Rules      []Rule
		Correction *Correction
	}
	definitions := make([]definition, 0, len(s.suite.Cases))
	for _, c := range s.suite.Cases {
		definitions = append(definitions, definition{c.ID, c.Source, c.Matrix, c.Correction})
	}
	payload, _ := json.Marshal(definitions)
	return Run{ID: id, Created: time.Now().UTC(), RuleSnapshot: snapshot, RuleHash: Hash(append([]byte(snapshot+"\n"), payload...)), Cases: cases, Results: []Result{}}, nil
}

func (s *Store) Start(ctx context.Context, ids []string, syncRun bool) (Run, error) {
	chosen := map[string]bool{}
	for _, id := range ids {
		if chosen[id] {
			return Run{}, fmt.Errorf("重复用例 %s", id)
		}
		chosen[id] = true
	}
	cases := make([]Case, 0)
	for _, c := range s.suite.Cases {
		if len(ids) == 0 || chosen[c.ID] {
			cases = append(cases, c)
		}
	}
	if len(cases) == 0 || len(ids) > 0 && len(cases) != len(ids) {
		return Run{}, errors.New("包含未知用例")
	}
	s.mu.Lock()
	if s.active {
		s.mu.Unlock()
		return Run{}, ErrBusy
	}
	s.active = true
	s.mu.Unlock()
	clear := func() { s.mu.Lock(); s.active = false; s.mu.Unlock() }
	run, err := s.newRun(cases)
	if err != nil {
		clear()
		return Run{}, err
	}
	var binary string
	var freezeError error
	if slices.ContainsFunc(cases, func(c Case) bool { return c.Scenario != "sample" }) {
		binary, run.PlatformHash, freezeError = s.freezeBinary()
	}
	if err = s.save(run); err != nil {
		clear()
		return Run{}, err
	}
	work := func(current Run) (Run, error) {
		defer clear()
		for _, c := range current.Cases {
			if ctx.Err() != nil {
				current.Error = ctx.Err().Error()
				break
			}
			o := s.suite.Samples[c.ID]
			if c.Scenario != "sample" {
				if freezeError != nil {
					o = Observation{Origin: "unexecuted", Error: freezeError.Error()}
				} else {
					cctx, cancel := context.WithTimeout(ctx, 90*time.Second)
					o = s.execute(cctx, binary, c)
					cancel()
				}
			}
			result := Evaluate(c, o)
			if err := s.saveResult(current.ID, result); err != nil {
				return current, err
			}
			current.Results = append(current.Results, result)
			if err := s.save(current); err != nil {
				return current, err
			}
		}
		now := time.Now().UTC()
		current.Finished = &now
		return current, s.save(current)
	}
	if syncRun {
		return work(run)
	}
	go func() {
		if _, err := work(run); err != nil {
			fmt.Fprintf(os.Stderr, "保存运行 %s: %v\n", run.ID, err)
		}
	}()
	return run, nil
}

func (s *Store) freezeBinary() (string, string, error) {
	if !s.LiveAvailable() {
		return "", "", fmt.Errorf("未找到可执行的本地 Platform: %s", s.binary)
	}
	body, err := os.ReadFile(s.binary)
	if err != nil {
		return "", "", err
	}
	hash := Hash(body)
	folder := filepath.Join(s.root, "platform")
	if err := os.MkdirAll(folder, 0700); err != nil {
		return "", "", err
	}
	path := filepath.Join(folder, hash)
	existing, err := os.ReadFile(path)
	if err != nil || !bytes.Equal(body, existing) {
		if err := atomicWrite(path, body, 0700); err != nil {
			return "", "", err
		}
	}
	return path, hash, nil
}

func (s *Store) AddImport(c Case, o Observation) (Run, error) {
	if len(o.Artifacts) == 0 {
		return Run{}, errors.New("至少上传一种证据")
	}
	seen := map[string]bool{}
	for _, a := range o.Artifacts {
		if !safeID.MatchString(a.ID) || seen[a.ID] || a.Text == "" || !slices.Contains([]string{"jsonl", "json", "sse", "text"}, a.Format) {
			return Run{}, fmt.Errorf("重复或无效的证据: %s", a.ID)
		}
		seen[a.ID] = true
	}
	o.Origin = "import"
	o.Error = ""
	data, _ := json.Marshal(o)
	c.InputHash = Hash(data)
	c.Scenario = "import"
	run, err := s.newRun([]Case{c})
	if err != nil {
		return Run{}, err
	}
	result := Evaluate(c, o)
	if err := s.saveResult(run.ID, result); err != nil {
		return run, err
	}
	run.Results = append(run.Results, result)
	finished := time.Now().UTC()
	run.Finished = &finished
	return run, s.save(run)
}

func (s *Store) manifest(id string) (storedRun, error) {
	var stored storedRun
	if !safeID.MatchString(id) {
		return stored, os.ErrNotExist
	}
	data, err := os.ReadFile(s.path(id))
	if err != nil {
		return stored, err
	}
	return stored, json.Unmarshal(data, &stored)
}

func (s *Store) save(run Run) error {
	stored := storedRun{Run: run}
	for _, r := range run.Results {
		stored.ResultIDs = append(stored.ResultIDs, r.CaseID)
	}
	// Old application runs stored observations inline. Keep them readable
	// when recovering a run whose evidence directory has never existed.
	if _, err := os.Stat(s.resultDir(run.ID)); err == nil {
		stored.Run.Results = nil
	} else {
		stored.ResultIDs = nil
	}
	stored.Run.Reviews = nil
	return writeJSON(s.path(run.ID), stored)
}

type judgment struct {
	CaseID   string    `json:"caseId"`
	Checks   []Check   `json:"checks"`
	Timeline []Event   `json:"timeline"`
	Semantic *Semantic `json:"semantic,omitempty"`
}

func (s *Store) resultDir(id string) string { return filepath.Join(s.root, "runs", id) }
func (s *Store) saveResult(id string, r Result) error {
	dir := s.resultDir(id)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	if err := writeJSON(filepath.Join(dir, r.CaseID+".observation.json"), r.Observation); err != nil {
		return err
	}
	return writeJSON(filepath.Join(dir, r.CaseID+".judgment.json"), judgment{r.CaseID, r.Checks, r.Timeline, r.Semantic})
}
func (s *Store) Get(id string) (Run, error) {
	stored, err := s.manifest(id)
	if err != nil {
		return Run{}, err
	}
	run := stored.Run
	if run.Results == nil {
		run.Results = []Result{}
	}
	for _, id := range stored.ResultIDs {
		if !safeID.MatchString(id) {
			return run, errors.New("历史记录含无效用例 ID")
		}
		dir := s.resultDir(run.ID)
		var r Result
		raw, err := os.ReadFile(filepath.Join(dir, id+".judgment.json"))
		if err != nil {
			return run, err
		}
		if err := json.Unmarshal(raw, &r); err != nil {
			return run, err
		}
		data, err := os.ReadFile(filepath.Join(dir, id+".observation.json"))
		if err != nil {
			return run, err
		}
		if err := json.Unmarshal(data, &r.Observation); err != nil {
			return run, err
		}
		run.Results = append(run.Results, r)
	}
	reviewPath := filepath.Join(s.root, "runs", id+".reviews")
	data, err := os.ReadFile(reviewPath)
	if errors.Is(err, os.ErrNotExist) {
		return run, nil
	}
	if err != nil {
		return run, err
	}
	return run, json.Unmarshal(data, &run.Reviews)
}

func (s *Store) Review(id, caseID, item, verdict, note string) (Run, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	run, err := s.Get(id)
	if err != nil {
		return run, err
	}
	if !slices.ContainsFunc(run.Results, func(r Result) bool {
		return r.CaseID == caseID && r.Semantic != nil && (item == "" || slices.ContainsFunc(r.Semantic.Findings, func(f SemanticFinding) bool { return f.ID == item }))
	}) {
		return run, errors.New("该用例没有可复核的语义链")
	}
	if !slices.Contains([]string{"preserved", "omission", "reversal", "misattribution", "fabrication", "equivalent", "ambiguous", "insufficient"}, verdict) || len(note) > 8192 {
		return run, errors.New("复核结论或备注无效")
	}
	if run.Reviews == nil {
		run.Reviews = map[string]Review{}
	}
	if item != "" {
		caseID += ":" + item
	}
	run.Reviews[caseID] = Review{Verdict: verdict, Note: note, At: time.Now().UTC()}
	return run, writeJSON(filepath.Join(s.root, "runs", id+".reviews"), run.Reviews)
}

func (s *Store) List() ([]RunSummary, error) {
	entries, err := os.ReadDir(filepath.Join(s.root, "runs"))
	if err != nil {
		return nil, err
	}
	out := make([]RunSummary, 0)
	for i := len(entries) - 1; i >= 0; i-- {
		e := entries[i]
		if e.IsDir() || filepath.Ext(e.Name()) != ".json" {
			continue
		}
		r, err := s.manifest(e.Name()[:len(e.Name())-5])
		if err != nil {
			return nil, err
		}
		out = append(out, RunSummary{r.ID, r.Created, r.Finished, len(r.Cases), len(r.Results) + len(r.ResultIDs), r.PlatformHash, r.Error})
	}
	slices.SortStableFunc(out, func(a, b RunSummary) int { return b.Created.Compare(a.Created) })
	return out, nil
}

type ComparisonRow struct {
	CaseID  string   `json:"caseId"`
	State   string   `json:"state"`
	Changes []string `json:"changes,omitempty"`
}

func Compare(before, after Run) []ComparisonRow {
	rows := make([]ComparisonRow, 0)
	base := map[string]Case{}
	target := map[string]Case{}
	for _, c := range before.Cases {
		base[c.ID] = c
	}
	for _, c := range after.Cases {
		target[c.ID] = c
	}
	for _, c := range before.Cases {
		if _, ok := target[c.ID]; !ok {
			rows = append(rows, ComparisonRow{CaseID: c.ID, State: "removed"})
		}
	}
	for _, c := range after.Cases {
		row := ComparisonRow{CaseID: c.ID, State: "unchanged"}
		switch a, found := base[c.ID]; {
		case !found:
			row.State = "added"
		case a.InputHash != c.InputHash:
			row.State = "input-changed"
		case !reflect.DeepEqual(a.Matrix, c.Matrix) || a.Source != c.Source || !reflect.DeepEqual(a.Correction, c.Correction):
			row.State = "rules-changed"
		default:
			old, current := checkStatuses(before, c.ID), checkStatuses(after, c.ID)
			if old == nil || current == nil {
				row.State = "not-run"
				break
			}
			for k, v := range current {
				if old[k] != v {
					row.Changes = append(row.Changes, fmt.Sprintf("%s  %s → %s", k, old[k], v))
				}
			}
			for k, v := range old {
				if _, ok := current[k]; !ok {
					row.Changes = append(row.Changes, fmt.Sprintf("%s  %s → —", k, v))
				}
			}
			slices.Sort(row.Changes)
			if len(row.Changes) > 0 {
				row.State = "changed"
			}
		}
		rows = append(rows, row)
	}
	return rows
}

func checkStatuses(run Run, id string) map[string]string {
	for _, r := range run.Results {
		if r.CaseID != id {
			continue
		}
		m := map[string]string{}
		for _, c := range r.Checks {
			m[c.ID] = c.Status
		}
		if r.Semantic != nil {
			m["语义链"] = r.Semantic.Status + " · " + r.Semantic.Stage
			for _, finding := range r.Semantic.Findings {
				m["语义/"+finding.ID] = finding.Status
				if review, ok := run.Reviews[id+":"+finding.ID]; ok {
					m["复核/"+finding.ID] = review.Verdict
				}
			}
		}
		if review, ok := run.Reviews[id]; ok {
			m["人工复核"] = review.Verdict
		}
		return m
	}
	return nil
}

func writeJSON(path string, value any) error {
	data, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		return err
	}
	return atomicWrite(path, data, 0600)
}

func atomicWrite(path string, data []byte, perm os.FileMode) error {
	file, err := os.CreateTemp(filepath.Dir(path), ".audit-*")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	defer file.Close()
	if err = file.Chmod(perm); err != nil {
		return err
	}
	if _, err = io.Copy(file, bytes.NewReader(data)); err != nil {
		return err
	}
	if err = file.Sync(); err != nil {
		return err
	}
	if err = file.Close(); err != nil {
		return err
	}
	return os.Rename(file.Name(), path)
}
