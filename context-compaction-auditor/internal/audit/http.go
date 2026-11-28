package audit

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"slices"
	"strings"
)

func Handler(ctx context.Context, s *Store, dist string) http.Handler {
	mux := http.NewServeMux()
	reply := func(w http.ResponseWriter, status int, value any) {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(value)
	}
	bad := func(w http.ResponseWriter, status int, err error) {
		reply(w, status, map[string]string{"error": err.Error()})
	}
	decode := func(w http.ResponseWriter, r *http.Request, out any) bool {
		r.Body = http.MaxBytesReader(w, r.Body, 24<<20)
		d := json.NewDecoder(r.Body)
		d.DisallowUnknownFields()
		if err := d.Decode(out); err != nil {
			bad(w, 400, err)
			return false
		}
		if err := d.Decode(new(any)); err != io.EOF {
			bad(w, 400, errors.New("请求必须为单个 JSON 对象"))
			return false
		}
		return true
	}
	lookup := func(w http.ResponseWriter, id string) (Run, bool) {
		r, err := s.Get(id)
		if err != nil {
			status := 500
			if errors.Is(err, os.ErrNotExist) {
				status = 404
			}
			bad(w, status, err)
		}
		return r, err == nil
	}
	mux.HandleFunc("GET /api/cases", func(w http.ResponseWriter, r *http.Request) {
		reply(w, 200, map[string]any{"cases": s.Cases(), "importProfiles": ImportProfiles(), "platformAvailable": s.LiveAvailable()})
	})
	mux.HandleFunc("POST /api/runs", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			CaseIDs []string `json:"caseIds"`
		}
		if !decode(w, r, &req) {
			return
		}
		run, err := s.Start(ctx, req.CaseIDs, false)
		if err != nil {
			status := 400
			if errors.Is(err, ErrBusy) {
				status = 409
			}
			bad(w, status, err)
			return
		}
		reply(w, 202, run)
	})
	mux.HandleFunc("GET /api/runs", func(w http.ResponseWriter, r *http.Request) {
		runs, err := s.List()
		if err != nil {
			bad(w, 500, err)
			return
		}
		reply(w, 200, runs)
	})
	mux.HandleFunc("GET /api/runs/{id}", func(w http.ResponseWriter, r *http.Request) {
		if run, ok := lookup(w, r.PathValue("id")); ok {
			if r.URL.Query().Get("download") == "1" {
				w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", "compaction-audit-"+run.ID+".json"))
			}
			reply(w, 200, run)
		}
	})
	mux.HandleFunc("GET /api/compare", func(w http.ResponseWriter, r *http.Request) {
		a, ok := lookup(w, r.URL.Query().Get("base"))
		if !ok {
			return
		}
		b, ok := lookup(w, r.URL.Query().Get("target"))
		if !ok {
			return
		}
		reply(w, 200, map[string]any{"rows": Compare(a, b), "platformChanged": a.PlatformHash != b.PlatformHash, "rulesChanged": a.RuleHash != b.RuleHash})
	})
	mux.HandleFunc("POST /api/import", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			CaseID     string      `json:"caseId"`
			ChatID     string      `json:"chatId"`
			Artifacts  []Artifact  `json:"artifacts"`
			Correction *Correction `json:"correction"`
		}
		if !decode(w, r, &req) {
			return
		}
		available := append(ImportProfiles(), s.Cases()...)
		i := slices.IndexFunc(available, func(c Case) bool { return c.ID == req.CaseID })
		if i < 0 {
			bad(w, 400, errors.New("请选择验证规则集"))
			return
		}
		c := available[i]
		c.Detects = nil
		// Imported records only carry semantic expectations supplied by the importer.
		c.Correction = req.Correction
		if c.Correction != nil {
			c.Correction.OmissionProbe = ""
			if err := validateSemantic(*c.Correction); err != nil {
				bad(w, 400, err)
				return
			}
		}
		run, err := s.AddImport(c, Observation{ChatID: req.ChatID, Artifacts: req.Artifacts})
		if err != nil {
			bad(w, 400, err)
			return
		}
		reply(w, 201, run)
	})
	mux.HandleFunc("PUT /api/runs/{id}/reviews/{case}", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Verdict string `json:"verdict"`
			Note    string `json:"note"`
			Item    string `json:"item,omitempty"`
		}
		if !decode(w, r, &req) {
			return
		}
		run, err := s.Review(r.PathValue("id"), r.PathValue("case"), req.Item, req.Verdict, req.Note)
		if err != nil {
			bad(w, 400, err)
			return
		}
		reply(w, 200, run)
	})
	mux.Handle("GET /", http.FileServer(http.Dir(dist)))
	// The server is local. Require JSON for writes and reject cross-origin
	// requests, including same-machine browser tabs with a different origin.
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		if r.Method != "GET" && r.Method != "HEAD" {
			origin := r.Header.Get("Origin")
			fromDev := origin == "http://127.0.0.1:5198" && r.Host == "127.0.0.1:5197"
			if origin != "" && origin != "http://"+r.Host && !fromDev {
				bad(w, 403, errors.New("跨源写入被拒绝"))
				return
			}
			if !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
				bad(w, 415, errors.New("请求体必须为 JSON"))
				return
			}
		}
		mux.ServeHTTP(w, r)
	})
}

func validateSemantic(c Correction) error {
	if (c.Latest != "" || c.Effective != "" || c.Reversed != "") && (c.Latest == "" || c.Effective == "" || c.Reversed == "") {
		return errors.New("请填写纠正原文、有效值和被替换值")
	}
	if len(c.Criteria) > 32 {
		return errors.New("语义条目最多 32 条")
	}
	seen := map[string]bool{}
	for _, criterion := range c.Criteria {
		if !safeID.MatchString(criterion.ID) || seen[criterion.ID] || criterion.Title == "" || (criterion.Expected == "" && criterion.Forbidden == "") ||
			!slices.Contains([]string{"omission", "reversal", "misattribution", "fabrication"}, criterion.Category) {
			return fmt.Errorf("语义条目无效: %s", criterion.ID)
		}
		seen[criterion.ID] = true
	}
	return nil
}
