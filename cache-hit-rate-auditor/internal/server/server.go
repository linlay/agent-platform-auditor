package server

import (
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

func Serve(root, addr string) error {
	store, err := LoadStore(root)
	if err != nil {
		return err
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/api/state", func(writer http.ResponseWriter, request *http.Request) {
		if request.Method != http.MethodGet {
			http.Error(writer, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		writeJSON(writer, http.StatusOK, store.State())
	})
	mux.HandleFunc("/api/tests", func(writer http.ResponseWriter, request *http.Request) {
		switch request.Method {
		case http.MethodPost:
			var test TestCase
			if err := json.NewDecoder(request.Body).Decode(&test); err != nil {
				writeError(writer, http.StatusBadRequest, err.Error())
				return
			}
			if err := store.UpsertTest(test); err != nil {
				writeError(writer, http.StatusBadRequest, err.Error())
				return
			}
			writeJSON(writer, http.StatusOK, store.State())
		default:
			http.Error(writer, "method not allowed", http.StatusMethodNotAllowed)
		}
	})
	mux.HandleFunc("/api/tests/", func(writer http.ResponseWriter, request *http.Request) {
		if request.Method != http.MethodDelete {
			http.Error(writer, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		id := strings.TrimPrefix(request.URL.Path, "/api/tests/")
		if id == "" {
			writeError(writer, http.StatusBadRequest, "test id is required")
			return
		}
		if err := store.DeleteTest(id); err != nil {
			writeError(writer, http.StatusNotFound, err.Error())
			return
		}
		writeJSON(writer, http.StatusOK, store.State())
	})
	mux.HandleFunc("/api/runs", func(writer http.ResponseWriter, request *http.Request) {
		switch request.Method {
		case http.MethodGet:
			writeJSON(writer, http.StatusOK, store.State().Runs)
		case http.MethodPost:
			var body RunRequest
			_ = json.NewDecoder(request.Body).Decode(&body)
			records, err := store.RunTests(body)
			if err != nil {
				writeError(writer, http.StatusBadRequest, err.Error())
				return
			}
			writeJSON(writer, http.StatusOK, records)
		default:
			http.Error(writer, "method not allowed", http.StatusMethodNotAllowed)
		}
	})
	mux.HandleFunc("/api/history-audit", func(writer http.ResponseWriter, request *http.Request) {
		if request.Method != http.MethodPost {
			http.Error(writer, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		var body HistoryRequest
		_ = json.NewDecoder(request.Body).Decode(&body)
		record, err := store.RunHistoryAudit(body)
		if err != nil {
			writeError(writer, http.StatusBadRequest, err.Error())
			return
		}
		writeJSON(writer, http.StatusOK, record)
	})
	mux.HandleFunc("/api/live-probe", func(writer http.ResponseWriter, request *http.Request) {
		if request.Method != http.MethodPost {
			http.Error(writer, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		var body LiveRequest
		_ = json.NewDecoder(request.Body).Decode(&body)
		record, err := store.RunLiveProbe(body)
		if err != nil {
			writeError(writer, http.StatusBadRequest, err.Error())
			return
		}
		writeJSON(writer, http.StatusOK, record)
	})
	mux.HandleFunc("/api/model-options", func(writer http.ResponseWriter, request *http.Request) {
		if request.Method != http.MethodGet {
			http.Error(writer, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		writeJSON(writer, http.StatusOK, store.ModelOptions())
	})
	mux.HandleFunc("/api/fs/pick", func(writer http.ResponseWriter, request *http.Request) {
		if request.Method != http.MethodPost {
			http.Error(writer, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		var body struct {
			Prompt string `json:"prompt,omitempty"`
		}
		_ = json.NewDecoder(request.Body).Decode(&body)
		writeJSON(writer, http.StatusOK, PickDirectory(body.Prompt))
	})
	mux.HandleFunc("/api/settings", func(writer http.ResponseWriter, request *http.Request) {
		switch request.Method {
		case http.MethodGet:
			writeJSON(writer, http.StatusOK, store.State())
		case http.MethodPost:
			var body Settings
			if err := json.NewDecoder(request.Body).Decode(&body); err != nil {
				writeError(writer, http.StatusBadRequest, err.Error())
				return
			}
			if err := store.SaveSettings(body); err != nil {
				writeError(writer, http.StatusBadRequest, err.Error())
				return
			}
			writeJSON(writer, http.StatusOK, store.State())
		default:
			http.Error(writer, "method not allowed", http.StatusMethodNotAllowed)
		}
	})
	mux.HandleFunc("/api/runs/export/", func(writer http.ResponseWriter, request *http.Request) {
		if request.Method != http.MethodGet {
			http.Error(writer, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		id := strings.TrimPrefix(request.URL.Path, "/api/runs/export/")
		if id == "" {
			writeError(writer, http.StatusBadRequest, "run id is required")
			return
		}
		record, ok := store.runByID(id)
		if !ok {
			writeError(writer, http.StatusNotFound, "run not found")
			return
		}
		if request.URL.Query().Get("format") == "json" {
			writer.Header().Set("Content-Type", "application/json; charset=utf-8")
			writer.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%s.json", id))
			writer.WriteHeader(http.StatusOK)
			_ = json.NewEncoder(writer).Encode(record)
			return
		}
		page, err := RenderRunHTML(record)
		if err != nil {
			writeError(writer, http.StatusInternalServerError, err.Error())
			return
		}
		writer.Header().Set("Content-Type", "text/html; charset=utf-8")
		writer.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%s.html", id))
		writer.WriteHeader(http.StatusOK)
		_, _ = writer.Write([]byte(page))
	})
	mux.HandleFunc("/api/runs/", func(writer http.ResponseWriter, request *http.Request) {
		if request.Method != http.MethodGet {
			http.Error(writer, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		id := strings.TrimPrefix(request.URL.Path, "/api/runs/")
		if id == "" {
			writeError(writer, http.StatusBadRequest, "run id is required")
			return
		}
		record, ok := store.runByID(id)
		if !ok {
			writeError(writer, http.StatusNotFound, "run not found")
			return
		}
		writeJSON(writer, http.StatusOK, record)
	})
	mux.HandleFunc("/", func(writer http.ResponseWriter, request *http.Request) {
		if request.URL.Path != "/" {
			http.FileServer(http.Dir(filepath.Join(store.root, "web"))).ServeHTTP(writer, request)
			return
		}
		indexPath := filepath.Join(store.root, "web", "index.html")
		raw, err := os.ReadFile(indexPath)
		if err != nil {
			http.Error(writer, err.Error(), http.StatusInternalServerError)
			return
		}
		stateJSON, _ := json.Marshal(store.State())
		rendered := strings.Replace(string(raw), "<!--INITIAL_STATE-->", "<script>window.__INITIAL_STATE__="+string(stateJSON)+";</script>", 1)
		appJSPath := filepath.Join(store.root, "web", "app.js")
		appJS, appErr := os.ReadFile(appJSPath)
		if appErr == nil {
			rendered = strings.Replace(rendered, "<!--APP_JS-->", "<script>"+string(appJS)+"</script>", 1)
		}
		writer.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = writer.Write([]byte(rendered))
	})

	handler := http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		writer.Header().Set("Cache-Control", "no-store")
		mux.ServeHTTP(writer, request)
	})
	log.Printf("cache-hit-rate-auditor web listening on http://%s", addr)
	return http.ListenAndServe(addr, handler)
}

func (s *Store) runByID(id string) (RunRecord, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, run := range s.runs {
		if run.ID == id {
			return run, true
		}
	}
	return RunRecord{}, false
}

func writeJSON(writer http.ResponseWriter, status int, value any) {
	writer.Header().Set("Content-Type", "application/json; charset=utf-8")
	writer.WriteHeader(status)
	_ = json.NewEncoder(writer).Encode(value)
}

func writeError(writer http.ResponseWriter, status int, message string) {
	writeJSON(writer, status, map[string]string{"error": message})
}
