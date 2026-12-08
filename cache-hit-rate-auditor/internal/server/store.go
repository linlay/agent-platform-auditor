package server

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"cache-hit-rate-auditor/internal/audit"
)

type Store struct {
	mu           sync.RWMutex
	root         string
	tests        []TestCase
	runs         []RunRecord
	settings     Settings
	testPath     string
	runPath      string
	settingsPath string
}

func LoadStore(root string) (*Store, error) {
	absolute, err := filepath.Abs(root)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Join(absolute, "web"), 0o755); err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Join(absolute, "results", "web-runs"), 0o755); err != nil {
		return nil, err
	}
	store := &Store{
		root:         absolute,
		testPath:     filepath.Join(absolute, "web", "tests.json"),
		runPath:      filepath.Join(absolute, "web", "runs.json"),
		settingsPath: filepath.Join(absolute, "web", "settings.json"),
	}
	testsExist, err := store.loadTests()
	if err != nil {
		return nil, err
	}
	if err := store.loadRuns(); err != nil {
		return nil, err
	}
	if err := store.loadSettings(); err != nil {
		return nil, err
	}
	if store.markInterruptedRuns() {
		if err := store.saveRuns(); err != nil {
			return nil, err
		}
	}
	if !testsExist && len(store.tests) == 0 {
		store.tests = defaultTests()
		if err := store.saveTests(); err != nil {
			return nil, err
		}
	}
	return store, nil
}

func defaultTests() []TestCase {
	return []TestCase{
		{
			ID:      "basic-pass",
			Name:    "缓存命中数值一致",
			Target:  "fixtures/basic-pass.jsonl",
			Enabled: true,
			Expect:  Expectation{Status: "passed", MinModels: 1},
		},
		{
			ID:      "hit-exceeds-prompt",
			Name:    "命中超过 prompt tokens",
			Target:  "fixtures/hit-exceeds-prompt.jsonl",
			Enabled: true,
			Expect:  Expectation{Status: "failed", MinModels: 1},
		},
	}
}

func (s *Store) loadTests() (bool, error) {
	data, err := os.ReadFile(s.testPath)
	if os.IsNotExist(err) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	var payload struct {
		Tests []TestCase `json:"tests"`
	}
	if err := json.Unmarshal(data, &payload); err != nil {
		return false, err
	}
	s.tests = payload.Tests
	return true, nil
}

func (s *Store) saveTests() error {
	data, err := json.MarshalIndent(struct {
		Tests []TestCase `json:"tests"`
	}{Tests: s.tests}, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(s.testPath, append(data, '\n'), 0o644)
}

func (s *Store) loadRuns() error {
	data, err := os.ReadFile(s.runPath)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	var payload struct {
		Runs []RunRecord `json:"runs"`
	}
	if err := json.Unmarshal(data, &payload); err != nil {
		return err
	}
	s.runs = payload.Runs
	return nil
}

// markInterruptedRuns 把上次进程退出时仍在执行的记录标记为已中断，避免界面上残留“执行中”。
func (s *Store) markInterruptedRuns() bool {
	changed := false
	now := time.Now().UnixMilli()
	for index := range s.runs {
		if s.runs[index].Status != "running" {
			continue
		}
		s.runs[index].Status = "error"
		s.runs[index].Error = "服务重启，本次执行已中断"
		s.runs[index].FinishedAt = now
		changed = true
	}
	return changed
}

func (s *Store) saveRuns() error {
	data, err := json.MarshalIndent(struct {
		Runs []RunRecord `json:"runs"`
	}{Runs: s.runs}, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(s.runPath, append(data, '\n'), 0o644)
}

func (s *Store) loadSettings() error {
	data, err := os.ReadFile(s.settingsPath)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	var payload struct {
		Settings Settings `json:"settings"`
	}
	if err := json.Unmarshal(data, &payload); err != nil {
		return err
	}
	s.settings = payload.Settings
	return nil
}

func (s *Store) saveSettings() error {
	data, err := json.MarshalIndent(struct {
		Settings Settings `json:"settings"`
	}{Settings: s.settings}, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(s.settingsPath, append(data, '\n'), 0o644)
}

// SaveSettings 保存用户指定的数据目录与历史对话目录；空字符串表示恢复自动识别。
func (s *Store) SaveSettings(settings Settings) error {
	settings.CuteJHome = strings.TrimSpace(settings.CuteJHome)
	settings.HistoryPath = strings.TrimSpace(settings.HistoryPath)
	if settings.CuteJHome != "" {
		expanded := expandHome(settings.CuteJHome)
		info, err := os.Stat(expanded)
		if err != nil {
			return fmt.Errorf("数据目录不可用：%w", err)
		}
		if !info.IsDir() {
			return fmt.Errorf("数据目录不是文件夹：%s", expanded)
		}
		// Windows 上 Desktop 数据目录常嵌套为 <父目录>\.cutej，选到父目录时自动下沉。
		settings.CuteJHome = normalizeCuteJHome(expanded)
	}
	if settings.HistoryPath != "" {
		expanded := expandHome(settings.HistoryPath)
		info, err := os.Stat(expanded)
		if err != nil {
			return fmt.Errorf("历史对话文件夹不可用：%w", err)
		}
		if !info.IsDir() {
			return fmt.Errorf("历史对话文件夹不是文件夹：%s", expanded)
		}
		settings.HistoryPath = expanded
	}
	s.mu.Lock()
	s.settings = settings
	err := s.saveSettings()
	s.mu.Unlock()
	return err
}

// historyAuditPath 历史审计目录：请求参数 > 界面设置 > 数据目录下的 chats。
func (s *Store) historyAuditPath(requested string) string {
	if path := resolveHistoryDir(requested); path != "" {
		return path
	}
	s.mu.RLock()
	configured := s.settings.HistoryPath
	s.mu.RUnlock()
	if path := resolveHistoryDir(configured); path != "" {
		return path
	}
	return s.defaultHistoryPath()
}

func (s *Store) State() State {
	s.mu.RLock()
	settings := s.settings
	tests := append([]TestCase(nil), s.tests...)
	runs := append([]RunRecord(nil), s.runs...)
	s.mu.RUnlock()
	home := resolveCuteJHome(s.root, settings.CuteJHome)
	historyPath := resolveHistoryDir(settings.HistoryPath)
	if historyPath == "" {
		historyPath = defaultHistoryPathFor(home, s.root)
	}
	return State{
		Tests:               tests,
		Runs:                runs,
		DefaultHistoryPath:  historyPath,
		HistoryPath:         historyPath,
		Settings:            settings,
		CuteJHome:           home,
		PlatformBase:        s.platformBase(),
		CuteJHomeCandidates: discoverCuteJHomes(),
	}
}

func (s *Store) UpsertTest(test TestCase) error {
	test.ID = strings.TrimSpace(test.ID)
	test.Name = strings.TrimSpace(test.Name)
	test.Target = strings.TrimSpace(test.Target)
	if test.ID == "" || test.Name == "" || test.Target == "" {
		return fmt.Errorf("id、name、target 不能为空")
	}
	if test.Expect.Status == "" {
		test.Expect.Status = "passed"
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for index := range s.tests {
		if s.tests[index].ID == test.ID {
			s.tests[index] = test
			return s.saveTests()
		}
	}
	s.tests = append(s.tests, test)
	sort.Slice(s.tests, func(i, j int) bool { return s.tests[i].ID < s.tests[j].ID })
	return s.saveTests()
}

func (s *Store) DeleteTest(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for index := range s.tests {
		if s.tests[index].ID == id {
			s.tests = append(s.tests[:index], s.tests[index+1:]...)
			return s.saveTests()
		}
	}
	return fmt.Errorf("test not found: %s", id)
}

func (s *Store) RunTests(request RunRequest) ([]RunRecord, error) {
	s.mu.RLock()
	var selected []TestCase
	includeID := func(id string) bool {
		if len(request.TestIDs) == 0 {
			return true
		}
		for _, wanted := range request.TestIDs {
			if wanted == id {
				return true
			}
		}
		return false
	}
	for _, test := range s.tests {
		if !test.Enabled {
			continue
		}
		if !includeID(test.ID) {
			continue
		}
		if request.TestID == "" || request.TestID == "all" || test.ID == request.TestID {
			selected = append(selected, test)
		}
	}
	s.mu.RUnlock()
	if len(selected) == 0 {
		return nil, fmt.Errorf("没有匹配的启用测试")
	}

	started := time.Now()
	record := RunRecord{
		ID:        time.Now().Format("20060102-150405.000") + "-batch-" + shortID(),
		TestID:    "batch",
		TestName:  "本次勾选测试",
		StartedAt: started.UnixMilli(),
		Status:    "error",
	}
	var allFiles []string
	expectationsMet := true
	for _, test := range selected {
		target := test.Target
		if !filepath.IsAbs(target) {
			target = filepath.Join(s.root, target)
		}
		files, err := audit.CollectFiles([]string{target}, 100)
		if err != nil {
			record.FinishedAt = time.Now().UnixMilli()
			record.Error = err.Error()
			return []RunRecord{record}, err
		}
		allFiles = append(allFiles, files...)
		report := audit.Run(files)
		expectationMet := test.Expect.Status == "any" || report.Status == test.Expect.Status
		if test.Expect.MinModels > 0 && len(report.Models) < test.Expect.MinModels {
			expectationMet = false
		}
		if !expectationMet {
			expectationsMet = false
		}
	}
	report := audit.Run(allFiles)
	report.StartedAt = started.UnixMilli()
	report.FinishedAt = time.Now().UnixMilli()
	record.Report = report
	record.FinishedAt = report.FinishedAt
	if expectationsMet {
		record.Status = "passed"
	} else {
		record.Status = "failed"
	}
	if err := writeRunReport(s.root, record); err != nil {
		record.Error = err.Error()
	}
	s.mu.Lock()
	s.runs = append(s.runs, record)
	s.mu.Unlock()
	if err := s.saveRuns(); err != nil {
		return []RunRecord{record}, err
	}
	return []RunRecord{record}, nil
}

func (s *Store) runTest(test TestCase) RunRecord {
	started := time.Now()
	record := RunRecord{
		ID:        time.Now().Format("20060102-150405.000") + "-" + shortID(),
		TestID:    test.ID,
		TestName:  test.Name,
		StartedAt: started.UnixMilli(),
		Status:    "error",
	}
	target := test.Target
	if !filepath.IsAbs(target) {
		target = filepath.Join(s.root, target)
	}
	files, err := audit.CollectFiles([]string{target}, 100)
	if err != nil {
		record.FinishedAt = time.Now().UnixMilli()
		record.Error = err.Error()
		return record
	}
	report := audit.Run(files)
	report.StartedAt = started.UnixMilli()
	report.FinishedAt = time.Now().UnixMilli()
	record.Report = report
	record.FinishedAt = report.FinishedAt
	if test.Expect.MinModels > 0 && len(report.Models) < test.Expect.MinModels {
		record.Status = "failed"
	} else if test.Expect.Status == "any" || report.Status == test.Expect.Status {
		record.Status = "passed"
	} else {
		record.Status = "failed"
	}
	if err := writeRunReport(s.root, record); err != nil {
		record.Error = err.Error()
	}
	return record
}

func writeRunReport(root string, record RunRecord) error {
	path := filepath.Join(root, "results", "web-runs", record.ID+".json")
	data, err := json.MarshalIndent(record, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(path, append(data, '\n'), 0o644)
}

func shortID() string {
	now := time.Now().UnixNano()
	return fmt.Sprintf("%08x", now&0xffffffff)
}
