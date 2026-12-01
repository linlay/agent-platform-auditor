package audit

import (
	"context"
	"encoding/json"
	"time"
)

const SchemaVersion = 1

type Suite struct {
	Category    string `json:"category,omitempty"`
	ID          string `json:"id"`
	Title       string `json:"title"`
	Description string `json:"description"`
	Environment string `json:"environment"`
	Cases       []Case `json:"cases"`
}

type Case struct {
	ID       string   `json:"id"`
	Title    string   `json:"title"`
	Purpose  string   `json:"purpose"`
	Source   string   `json:"source"`
	Requires []string `json:"requires,omitempty"`
	Samples  []Sample `json:"samples,omitempty"`
	Steps    []Step   `json:"steps"`
}

type Sample struct {
	Path   string `json:"path"`
	Data   []byte `json:"data,omitempty"`
	SHA256 string `json:"sha256,omitempty"`
	Size   int    `json:"size"`
}

type Step struct {
	Argv     []string          `json:"argv"`
	Stdin    string            `json:"stdin,omitempty"`
	Fixture  string            `json:"fixture,omitempty"`
	SignalOn string            `json:"signalOn,omitempty"`
	Readback bool              `json:"readback,omitempty"`
	Checks   []Check           `json:"checks,omitempty"`
	Bind     map[string]string `json:"bind,omitempty"`
	Gate     map[string]string `json:"gate,omitempty"`
	Literal  bool              `json:"literal,omitempty"`
}

type Check struct {
	Label string `json:"label"`
	Path  string `json:"path"`
	Op    string `json:"op"`
	Value any    `json:"value,omitempty"`
}

type Judgment struct {
	Check
	Status string `json:"status"`
	Actual any    `json:"actual,omitempty"`
}

type Channel struct {
	Text      string `json:"text"`
	Bytes     int    `json:"bytes"`
	Truncated bool   `json:"truncated,omitempty"`
	Binary    []byte `json:"binary,omitempty"`
}

type Request struct {
	Method            string            `json:"method"`
	Path              string            `json:"path"`
	Query             map[string]string `json:"query"`
	Fields            map[string]string `json:"fields,omitempty"`
	Files             []FileSummary     `json:"files,omitempty"`
	Body              json.RawMessage   `json:"body,omitempty"`
	Response          any               `json:"response,omitempty"`
	HTTPStatus        int               `json:"httpStatus"`
	CredentialMatched bool              `json:"credentialMatched"`
}

type FileSummary struct {
	Field  string `json:"field"`
	Name   string `json:"name"`
	Size   int64  `json:"size"`
	SHA256 string `json:"sha256"`
}

type Process struct {
	Argv        []string `json:"argv"`
	Stdin       string   `json:"stdin"`
	Cwd         string   `json:"cwd"`
	Stdout      Channel  `json:"stdout"`
	Stderr      Channel  `json:"stderr"`
	Exit        *int     `json:"exit"`
	Signal      string   `json:"signal,omitempty"`
	Interrupted bool     `json:"interrupted,omitempty"`
	Forced      bool     `json:"forced,omitempty"`
	Error       string   `json:"error,omitempty"`
	DurationMS  int64    `json:"durationMs"`
}

type Identity struct {
	ChatID     string `json:"chatId,omitempty"`
	RunID      string `json:"runId,omitempty"`
	AwaitingID string `json:"awaitingId,omitempty"`
	RequestID  string `json:"requestId,omitempty"`
}

type Observation struct {
	Process       Process    `json:"process"`
	Identity      Identity   `json:"identity"`
	PlatformState string     `json:"platformState"`
	Requests      []Request  `json:"requests"`
	Events        []any      `json:"events,omitempty"`
	JSON          any        `json:"json,omitempty"`
	Readback      any        `json:"readback,omitempty"`
	Checks        []Judgment `json:"checks"`
}

type Result struct {
	ID         string        `json:"id"`
	Status     string        `json:"status"`
	Reason     string        `json:"reason,omitempty"`
	Steps      []Observation `json:"steps"`
	DurationMS int64         `json:"durationMs"`
}

type Summary struct {
	Status     string     `json:"status"`
	Reason     string     `json:"reason,omitempty"`
	ExitCodes  []*int     `json:"exitCodes"`
	DurationMS int64      `json:"durationMs"`
	Pending    []Identity `json:"pending,omitempty"`
}

type Binary struct {
	Path           string          `json:"path"`
	Version        string          `json:"version,omitempty"`
	SHA256         string          `json:"sha256,omitempty"`
	SourceRevision string          `json:"sourceRevision,omitempty"`
	SourceVersion  string          `json:"sourceVersion,omitempty"`
	SourceModified bool            `json:"sourceModified,omitempty"`
	OS             string          `json:"os"`
	Arch           string          `json:"arch"`
	Capabilities   map[string]bool `json:"capabilities"`
	Error          string          `json:"error,omitempty"`
}

type Target struct {
	ProviderModel string `json:"providerModel,omitempty"`
	ID            string `json:"id"`
	Label         string `json:"label"`
	URL           string `json:"-"`
	Endpoint      string `json:"endpoint,omitempty"`
	TokenEnv      string `json:"credentialSource,omitempty"`
	Agent         string `json:"agent,omitempty"`
	Version       string `json:"version,omitempty"`
	Available     bool   `json:"available"`
	RuntimeDir    string `json:"runtimeDir,omitempty"`
	Mode          string `json:"mode,omitempty"`
	Error         string `json:"error,omitempty"`
}

type Run struct {
	Version   int                `json:"schemaVersion"`
	ID        string             `json:"id"`
	Operation string             `json:"operationId"`
	SuiteID   string             `json:"testsetId"`
	Title     string             `json:"title"`
	Status    string             `json:"status"`
	Error     string             `json:"error,omitempty"`
	Created   time.Time          `json:"created"`
	Finished  *time.Time         `json:"finished,omitempty"`
	Binary    Binary             `json:"binary"`
	Target    Target             `json:"target"`
	Cases     []Case             `json:"cases"`
	Results   map[string]Summary `json:"results"`
}

type Executor func(context.Context, Binary, Target, Case, Step) Observation
