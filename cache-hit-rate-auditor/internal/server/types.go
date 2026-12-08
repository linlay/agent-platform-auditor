package server

import (
	"cache-hit-rate-auditor/internal/audit"
)

type Expectation struct {
	Status    string `json:"status,omitempty"`
	MinModels int    `json:"minModels,omitempty"`
}

type TestCase struct {
	ID      string      `json:"id"`
	Name    string      `json:"name"`
	Target  string      `json:"target"`
	Enabled bool        `json:"enabled"`
	Expect  Expectation `json:"expect,omitempty"`
}

type RunRecord struct {
	ID         string        `json:"id"`
	TestID     string        `json:"testId,omitempty"`
	TestName   string        `json:"testName,omitempty"`
	Target     string        `json:"target,omitempty"`
	StartedAt  int64         `json:"startedAt"`
	FinishedAt int64         `json:"finishedAt"`
	Status     string        `json:"status"`
	Error      string        `json:"error,omitempty"`
	Report     *audit.Report `json:"report,omitempty"`
	Live       *LiveReport   `json:"live,omitempty"`
}

type State struct {
	Tests               []TestCase           `json:"tests"`
	Runs                []RunRecord          `json:"runs"`
	DefaultHistoryPath  string               `json:"defaultHistoryPath,omitempty"`
	HistoryPath         string               `json:"historyPath,omitempty"`
	Settings            Settings             `json:"settings"`
	CuteJHome           string               `json:"cutejHome,omitempty"`
	PlatformBase        string               `json:"platformBase,omitempty"`
	CuteJHomeCandidates []CuteJHomeCandidate `json:"cutejHomeCandidates,omitempty"`
}

type RunRequest struct {
	TestID  string   `json:"testId,omitempty"`
	TestIDs []string `json:"testIds,omitempty"`
}

type LiveRequest struct {
	Message          string   `json:"message,omitempty"`
	Only             []string `json:"only,omitempty"`
	ChatMode         string   `json:"chatMode,omitempty"`
	ReasoningEfforts []string `json:"reasoningEfforts,omitempty"`
}

type HistoryRequest struct {
	Path string `json:"path,omitempty"`
}

type LiveReport struct {
	PlatformBase     string            `json:"platformBase,omitempty"`
	ChatMode         string            `json:"chatMode,omitempty"`
	Message          string            `json:"message,omitempty"`
	CumulativeSource *CumulativeSource `json:"cumulativeSource,omitempty"`
	Models           []LiveModelResult `json:"models"`
	StartedAt        int64             `json:"startedAt"`
	FinishedAt       int64             `json:"finishedAt"`
	Summary          LiveSummary       `json:"summary"`
}

// CumulativeSource 记录实时报告里“累计命中率”的来源历史审计，便于核对是否与当前历史目录一致。
type CumulativeSource struct {
	RunID      string `json:"runId,omitempty"`
	Path       string `json:"path,omitempty"`
	FinishedAt int64  `json:"finishedAt,omitempty"`
	Models     int    `json:"models"`
	Matched    bool   `json:"matched"`
}

type LiveModelResult struct {
	ModelKey          string    `json:"modelKey"`
	ReasoningEffort   string    `json:"reasoningEffort,omitempty"`
	ChatID            string    `json:"chatId,omitempty"`
	Status            string    `json:"status"`
	First             LiveUsage `json:"first"`
	Second            LiveUsage `json:"second"`
	HitRate           float64   `json:"hitRate"`
	CumulativeHitRate float64   `json:"cumulativeHitRate,omitempty"`
	CumulativePresent bool      `json:"cumulativePresent,omitempty"`
	Error             string    `json:"error,omitempty"`
}

type LiveUsage struct {
	PromptTokens    int  `json:"promptTokens"`
	CacheHitTokens  int  `json:"cacheHitTokens"`
	CacheMissTokens int  `json:"cacheMissTokens"`
	Present         bool `json:"present"`
}

type LiveSummary struct {
	Models         int     `json:"models"`
	Passed         int     `json:"passed"`
	Failed         int     `json:"failed"`
	Errors         int     `json:"errors"`
	AverageHitRate float64 `json:"averageHitRate"`
}
