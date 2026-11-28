package audit

import (
	"encoding/json"
	"testing"
)

func TestImportedMatrixDetectsIntentionalFaults(t *testing.T) {
	suite, err := LoadSuite("../../testsets/matrix.json")
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range suite.Cases {
		if c.Scenario != "sample" {
			continue
		}
		t.Run(c.ID, func(t *testing.T) {
			result := Evaluate(c, suite.Samples[c.ID])
			if Accepted(c, result) {
				return
			}
			expected := map[string]bool{}
			for _, id := range c.Detects {
				expected[id] = true
			}
			for _, check := range result.Checks {
				want := "pass"
				if expected[check.ID] {
					want = "fail"
				}
				if check.Status != want {
					t.Errorf("%s: 得到 %s，期望 %s (%v %s)", check.ID, check.Status, want, check.Actual, check.Detail)
				}
			}
		})
	}
}

func TestMissingRequestIsNotZeroRequests(t *testing.T) {
	c := Case{ID: "import", Matrix: []Rule{{ID: "zero", Artifact: "summary", Pick: "/*", Op: "count", Want: float64(0)}}}
	missing := Evaluate(c, Observation{})
	if missing.Checks[0].Status != "insufficient" {
		t.Fatal(missing.Checks)
	}
	captured := Evaluate(c, Observation{Artifacts: []Artifact{JSONArtifact("summary", "模型原始请求", []json.RawMessage{})}})
	if captured.Checks[0].Status != "pass" {
		t.Fatal(captured.Checks)
	}
}

func TestComparisonDetectsChangedInputsAndRules(t *testing.T) {
	base := Run{Cases: []Case{{ID: "a", InputHash: "x"}, {ID: "b", InputHash: "same", Source: "v1"}}}
	target := Run{Cases: []Case{{ID: "a", InputHash: "y"}, {ID: "b", InputHash: "same", Source: "v2"}}}
	got := Compare(base, target)
	if len(got) != 2 || got[0].State != "input-changed" || got[1].State != "rules-changed" {
		t.Fatal(got)
	}
}

func TestImportedModelSemanticsCanBeReviewedPerItem(t *testing.T) {
	c := ImportProfiles()[0]
	c.Correction = &Correction{Criteria: []SemanticCriterion{
		{ID: "owner", Title: "结论归属", Category: "misattribution", Expected: "researcher confirmed", Forbidden: "coordinator confirmed"},
		{ID: "format", Title: "格式", Category: "reversal", Expected: "deliver Markdown"},
		{ID: "decision", Title: "审批", Category: "fabrication", Forbidden: "already approved"},
	}}
	input := Observation{Artifacts: []Artifact{
		JSONArtifact("summary", "真实模型响应", []map[string]any{{
			"response": `{"choices":[{"message":{"content":"The coordinator confirmed the evidence. We will deliver Markdown."}}]}`,
		}}),
	}}
	s, err := NewStore(t.TempDir(), Suite{Cases: []Case{c}}, "", nil)
	if err != nil {
		t.Fatal(err)
	}
	run, err := s.AddImport(c, input)
	if err != nil {
		t.Fatal(err)
	}
	r := run.Results[0]
	if r.Semantic == nil || len(r.Semantic.Findings) != 3 {
		t.Fatal(r.Semantic)
	}
	for i, want := range []string{"misattribution", "preserved", "review"} {
		if got := r.Semantic.Findings[i].Status; got != want {
			t.Errorf("finding %d = %s, want %s", i, got, want)
		}
	}
	if _, err := s.Review(run.ID, c.ID, "decision", "ambiguous", "Requires transcript check"); err != nil {
		t.Fatal(err)
	}
	reopened, err := s.Get(run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if reopened.Reviews[c.ID+":decision"].Verdict != "ambiguous" || reopened.Results[0].Observation.Artifacts[0].Text != input.Artifacts[0].Text {
		t.Fatal(reopened)
	}
}

func TestImportWithoutModelRequestDoesNotPassProjection(t *testing.T) {
	c := ImportProfiles()[0]
	last := Artifact{ID: "after", Format: "jsonl", Text: `{"_type":"compact.checkpoint","version":4,"compactId":"one","summary":"picked"}`}
	r := Evaluate(c, Observation{Artifacts: []Artifact{last}})
	for _, k := range r.Checks {
		if k.ID == "actual-resume" && k.Status != "insufficient" {
			t.Fatal(k)
		}
	}
}
