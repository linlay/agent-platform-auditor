package audit

import "fmt"

type Severity string

const (
	SeverityError   Severity = "error"
	SeverityWarning Severity = "warning"
	SeverityInfo    Severity = "info"
)

type Rule struct {
	ID       string
	Severity Severity
	Title    string
}

var rules = []Rule{
	{ID: "cache-hit-exceeds-prompt", Severity: SeverityError, Title: "缓存命中 tokens 大于 prompt tokens"},
	{ID: "usage-negative", Severity: SeverityError, Title: "usage 存在负数"},
	{ID: "cache-hit-miss-sum-mismatch", Severity: SeverityError, Title: "缓存命中与未命中 tokens 之和不为 prompt tokens"},
	{ID: "cache-hit-without-shared-prefix", Severity: SeverityWarning, Title: "正数缓存命中找不到可复用的历史消息前缀"},
	{ID: "system-cache-possible-first-hit", Severity: SeverityInfo, Title: "首次调用正数命中可能来自 system-init cache"},
	{ID: "full-request-cache-hit-below-prompt", Severity: SeverityInfo, Title: "完全重复请求的缓存命中小于 prompt tokens"},
	{ID: "expected-full-cache-hit-missing", Severity: SeverityInfo, Title: "完全重复请求未返回正数缓存命中"},
}

func RuleCatalog() []Rule {
	out := make([]Rule, len(rules))
	copy(out, rules)
	return out
}

type Finding struct {
	Rule     string         `json:"rule"`
	Severity Severity       `json:"severity"`
	ChatID   string         `json:"chatId,omitempty"`
	RunID    string         `json:"runId,omitempty"`
	ModelKey string         `json:"modelKey,omitempty"`
	Line     int            `json:"line,omitempty"`
	Title    string         `json:"title"`
	Message  string         `json:"message"`
	Expected string         `json:"expected,omitempty"`
	Actual   string         `json:"actual,omitempty"`
	Evidence map[string]any `json:"evidence,omitempty"`
}

type Usage struct {
	PromptTokens     int  `json:"promptTokens"`
	CompletionTokens int  `json:"completionTokens"`
	TotalTokens      int  `json:"totalTokens"`
	CacheHitTokens   int  `json:"cacheHitTokens"`
	CacheMissTokens  int  `json:"cacheMissTokens"`
	Present          bool `json:"-"`
	HasCacheHit      bool `json:"-"`
	HasCacheMiss     bool `json:"-"`
}

type Message struct {
	Role             string
	Content          string
	ReasoningContent string
	ToolCallID       string
	ToolName         string
	ToolCallsJSON    string
}

func (m Message) Fingerprint() string {
	return fmt.Sprintf("%s\x00%s\x00%s\x00%s\x00%s\x00%s",
		m.Role,
		m.Content,
		m.ReasoningContent,
		m.ToolCallID,
		m.ToolName,
		m.ToolCallsJSON,
	)
}

type ModelCall struct {
	ChatID          string
	RunID           string
	ModelKey        string
	ReasoningEffort string
	Line            int
	Usage           Usage
	RequestMessages []Message
	GroupKey        string
}

type ModelSummary struct {
	ModelKey        string  `json:"modelKey"`
	ReasoningEffort string  `json:"reasoningEffort,omitempty"`
	Calls           int     `json:"calls"`
	UsageCalls      int     `json:"usageCalls"`
	PromptTokens    int     `json:"promptTokens"`
	CacheHitTokens  int     `json:"cacheHitTokens"`
	CacheMissTokens int     `json:"cacheMissTokens"`
	HitRate         float64 `json:"hitRate"`
	Findings        int     `json:"findings"`
}

type Summary struct {
	Files      int `json:"files"`
	Lines      int `json:"lines"`
	ModelCalls int `json:"modelCalls"`
	UsageCalls int `json:"usageCalls"`
	Errors     int `json:"errors"`
	Warnings   int `json:"warnings"`
	Infos      int `json:"infos"`
	Models     int `json:"models"`
}

type Report struct {
	SchemaVersion int            `json:"schemaVersion"`
	StartedAt     int64          `json:"startedAt"`
	FinishedAt    int64          `json:"finishedAt"`
	Files         []string       `json:"files"`
	Summary       Summary        `json:"summary"`
	Models        []ModelSummary `json:"models"`
	Findings      []Finding      `json:"findings"`
	Status        string         `json:"status"`
}
