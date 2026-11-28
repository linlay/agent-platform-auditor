package audit

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"time"
)

type Case struct {
	InputVersion string      `json:"inputVersion,omitempty"`
	InputHash    string      `json:"inputHash,omitempty"`
	Detects      []string    `json:"detects,omitempty"`
	ID           string      `json:"id"`
	Title        string      `json:"title"`
	Group        string      `json:"group"`
	Source       string      `json:"source"`
	Scenario     string      `json:"scenario"`
	Matrix       []Rule      `json:"rules"`
	Correction   *Correction `json:"correction,omitempty"`
}

type SemanticCriterion struct {
	ID        string `json:"id"`
	Title     string `json:"title"`
	Category  string `json:"category"`
	Expected  string `json:"expected,omitempty"`
	Forbidden string `json:"forbidden,omitempty"`
}
type SemanticFinding struct {
	ID        string     `json:"id"`
	Title     string     `json:"title"`
	Category  string     `json:"category"`
	Expected  string     `json:"expected,omitempty"`
	Forbidden string     `json:"forbidden,omitempty"`
	Status    string     `json:"status"`
	Locations []Location `json:"locations,omitempty"`
}
type Correction struct {
	Criteria      []SemanticCriterion `json:"criteria,omitempty"`
	OmissionProbe string              `json:"omissionProbe,omitempty"`
	Before        string              `json:"before"`
	Latest        string              `json:"latest"`
	Effective     string              `json:"effective"`
	Reversed      string              `json:"reversed"`
}

type Rule struct {
	PickLast bool           `json:"pickLast,omitempty"`
	ID       string         `json:"id"`
	Title    string         `json:"title"`
	Artifact string         `json:"artifact"`
	Where    map[string]any `json:"where,omitempty"`
	Pointer  string         `json:"pointer,omitempty"`
	Pick     string         `json:"pick,omitempty"`
	Op       string         `json:"op"`
	Want     any            `json:"want"`
}

type Artifact struct {
	ID     string `json:"id"`
	Label  string `json:"label"`
	Format string `json:"format"`
	Text   string `json:"text"`
}

type Observation struct {
	Origin    string     `json:"origin"`
	ChatID    string     `json:"chatId,omitempty"`
	Artifacts []Artifact `json:"artifacts"`
	Error     string     `json:"error,omitempty"`
}

type Location struct {
	Artifact string `json:"artifact"`
	Line     int    `json:"line,omitempty"`
	Pointer  string `json:"pointer,omitempty"`
}

type Check struct {
	ID        string     `json:"id"`
	Title     string     `json:"title"`
	Status    string     `json:"status"`
	Want      any        `json:"want"`
	Actual    any        `json:"actual"`
	Detail    string     `json:"detail,omitempty"`
	Locations []Location `json:"locations,omitempty"`
}

type Event struct {
	RequestID string   `json:"requestId,omitempty"`
	Level     string   `json:"level,omitempty"`
	ChatID    string   `json:"chatId,omitempty"`
	RunID     string   `json:"runId,omitempty"`
	CycleID   string   `json:"cycleId,omitempty"`
	CompactID string   `json:"compactId,omitempty"`
	Type      string   `json:"type"`
	Detail    string   `json:"detail,omitempty"`
	Order     float64  `json:"order,omitempty"`
	Location  Location `json:"location"`
}

type Semantic struct {
	Findings  []SemanticFinding `json:"findings,omitempty"`
	Status    string            `json:"status"`
	Stage     string            `json:"stage"`
	Detail    string            `json:"detail"`
	Locations []Location        `json:"locations,omitempty"`
}

type Review struct {
	Verdict string    `json:"verdict"`
	Note    string    `json:"note"`
	At      time.Time `json:"at"`
}

type Result struct {
	CaseID      string      `json:"caseId"`
	Observation Observation `json:"observation"`
	Checks      []Check     `json:"checks"`
	Timeline    []Event     `json:"timeline"`
	Semantic    *Semantic   `json:"semantic,omitempty"`
}

type Run struct {
	Error        string            `json:"error,omitempty"`
	Reviews      map[string]Review `json:"reviews,omitempty"`
	ID           string            `json:"id"`
	Created      time.Time         `json:"created"`
	Finished     *time.Time        `json:"finished,omitempty"`
	RuleHash     string            `json:"ruleHash"`
	RuleSnapshot string            `json:"ruleSnapshot"`
	PlatformHash string            `json:"platformHash,omitempty"`
	Cases        []Case            `json:"cases"`
	Results      []Result          `json:"results"`
}

func JSONArtifact(id, label string, value any) Artifact {
	body, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		panic(err)
	}
	return Artifact{id, label, "json", string(body)}
}

func Hash(data []byte) string { return fmt.Sprintf("%x", sha256.Sum256(data)) }
