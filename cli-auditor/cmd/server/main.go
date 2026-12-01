package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"syscall"
	"time"

	"cli-auditor/internal/audit"
)

type server struct {
	cli, root    string
	binary       audit.Binary
	targets      []audit.Target
	suites       []audit.Suite
	manager      *audit.Manager
	cliGate      chan struct{}
	demoError    string
	redactionKey string
}

func cliPath(root, source string) string {
	if source == "" {
		source = os.Getenv("CLI_AUDITOR_BINARY")
	}
	if source == "" {
		name := "agent-platform"
		if runtime.GOOS == "windows" {
			name += ".exe"
		}
		candidate := filepath.Join(root, "bin", strings.TrimSuffix(name, ".exe")+"-local"+filepath.Ext(name))
		if _, err := os.Stat(candidate); err == nil {
			return candidate
		}
		near := filepath.Join(root, "..", "..", "agent-platform", "build", "local", "backend", name)
		if _, err := os.Stat(near); err == nil {
			return near
		}
		source, _ = exec.LookPath(name)
	}
	if source == "" {
		return ""
	}
	path, err := filepath.Abs(source)
	if err == nil {
		return path
	}
	return source
}

func main() {
	addr := flag.String("listen", "127.0.0.1:5187", "loopback address")
	project := flag.String("project", ".", "CLI Auditor project directory")
	results := flag.String("results", "", "results directory (defaults to project/results)")
	binary := flag.String("cli", "", "path to agent-platform")
	demoModel := flag.Bool("demo-model", false, "serve the built-in local model provider")
	flag.Parse()
	host, _, err := net.SplitHostPort(*addr)
	if err != nil || net.ParseIP(host) == nil || !net.ParseIP(host).IsLoopback() {
		log.Fatal("listen address must be a loopback IP")
	}
	root, err := filepath.Abs(*project)
	if err != nil {
		log.Fatal(err)
	}
	listener, err := net.Listen("tcp", *addr)
	if err != nil {
		log.Fatal(err)
	}
	if *results == "" {
		*results = filepath.Join(root, "results")
	}
	*results, err = filepath.Abs(*results)
	if err != nil {
		log.Fatal(err)
	}
	s := &server{root: root, cliGate: make(chan struct{}, 1)}
	allSuites, err := audit.LoadSuites(filepath.Join(root, "testsets"))
	if err != nil {
		log.Fatal(err)
	}
	for _, suite := range allSuites {
		if suite.Environment == "workspace" {
			s.suites = append(s.suites, suite)
		}
	}
	s.binary, s.cli = inspect(cliPath(root, *binary), *results)
	target := audit.Target{ID: workspaceID, Label: "本地 CLI", Agent: "workspace-general", RuntimeDir: filepath.Join(root, "runtime"), Version: s.binary.Version, Mode: "local"}
	switch {
	case s.binary.Error != "":
		target.Error = s.binary.Error
	case !s.binary.Capabilities["local-runtime"]:
		target.Error = "当前二进制不支持独立 --runtime-dir"
	default:
		target.Available = true
	}
	s.targets = []audit.Target{target}
	if s.manager, err = audit.NewManager(*results, s.execute); err != nil {
		log.Fatal(err)
	}
	var demoError string
	if *demoModel && target.Available {
		closeDemo, err := startDemoModel()
		if err != nil {
			demoError = fmt.Sprintf("本地演示模型 %s 无法启动：%v", workspaceModelAddress, err)
			log.Print(demoError)
		}
		if closeDemo != nil {
			defer closeDemo()
		}
	}
	s.demoError = demoError
	httpServer := &http.Server{Handler: s.handler(), ReadHeaderTimeout: 5 * time.Second}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go func() {
		<-ctx.Done()
		deadline, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer cancel()
		s.manager.Stop(deadline)
		_ = httpServer.Shutdown(deadline)
	}()
	log.Printf("CLI Auditor  http://%s  PID %d", listener.Addr(), os.Getpid())
	if err = httpServer.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}

func write(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}
func problem(w http.ResponseWriter, err error) {
	status := 400
	switch {
	case errors.Is(err, audit.ErrNotFound), errors.Is(err, os.ErrNotExist):
		status = 404
	case errors.Is(err, audit.ErrBusy), errors.Is(err, audit.ErrConflict):
		status = 409
	}
	write(w, status, map[string]string{"error": err.Error()})
}
func decode(w http.ResponseWriter, r *http.Request, value any) error {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 9<<20))
	dec.DisallowUnknownFields()
	if err := dec.Decode(value); err != nil {
		return err
	}
	if err := dec.Decode(new(any)); err != io.EOF {
		return fmt.Errorf("请求必须为单一 JSON 对象")
	}
	return nil
}

func (s *server) suite(id string) (audit.Suite, error) {
	for _, set := range s.suites {
		if set.ID == id {
			return set, nil
		}
	}
	return audit.Suite{}, audit.ErrNotFound
}
func (s *server) target(id string) (audit.Target, error) {
	for _, item := range s.targets {
		if item.ID == id {
			return item, nil
		}
	}
	return audit.Target{}, audit.ErrNotFound
}

func (s *server) handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		saved, configError := s.savedProviderStatus()
		write(w, 200, map[string]any{"savedProvider": saved, "savedProviderError": configError, "app": "cli-auditor", "projectRoot": s.root, "pid": os.Getpid(), "binary": s.binary, "targets": s.targets, "defaultTestset": "query-answer", "demoModelError": s.demoError})
	})
	mux.HandleFunc("GET /api/workspace/catalog", s.workspaceCatalog)
	mux.HandleFunc("GET /api/testsets", func(w http.ResponseWriter, r *http.Request) {
		type summary struct {
			Category    string `json:"category"`
			ID          string `json:"id"`
			Title       string `json:"title"`
			Description string `json:"description"`
			Environment string `json:"environment"`
			Count       int    `json:"count"`
		}
		items := []summary{}
		for _, set := range s.suites {
			items = append(items, summary{set.Category, set.ID, set.Title, set.Description, set.Environment, len(set.Cases)})
		}
		write(w, 200, items)
	})
	mux.HandleFunc("GET /api/testsets/{id}", func(w http.ResponseWriter, r *http.Request) {
		item, err := s.suite(r.PathValue("id"))
		if err != nil {
			problem(w, err)
			return
		}
		item.Cases = visibleCases(item.Cases)
		write(w, 200, item)
	})
	mux.HandleFunc("GET /api/runs", func(w http.ResponseWriter, r *http.Request) { write(w, 200, s.manager.List()) })
	mux.HandleFunc("POST /api/runs", s.startRun)
	mux.HandleFunc("POST /api/free", s.free)
	mux.HandleFunc("GET /api/runs/{id}", func(w http.ResponseWriter, r *http.Request) {
		item, err := s.manager.Get(r.PathValue("id"))
		if err != nil {
			problem(w, err)
			return
		}
		item.Cases = visibleCases(item.Cases)
		write(w, 200, item)
	})
	mux.HandleFunc("GET /api/runs/{id}/cases/{case}", func(w http.ResponseWriter, r *http.Request) {
		item, err := s.manager.Result(r.PathValue("id"), r.PathValue("case"))
		if err != nil {
			problem(w, err)
			return
		}
		write(w, 200, item)
	})
	mux.HandleFunc("POST /api/runs/{id}/cancel", func(w http.ResponseWriter, r *http.Request) {
		item, err := s.manager.Cancel(r.PathValue("id"))
		if err != nil {
			problem(w, err)
			return
		}
		item.Cases = visibleCases(item.Cases)
		write(w, 200, item)
	})
	mux.HandleFunc("POST /api/comparisons", func(w http.ResponseWriter, r *http.Request) {
		var input struct{ BaseRunID, TargetRunID string }
		err := decode(w, r, &input)
		if err != nil {
			problem(w, err)
			return
		}
		item, err := s.manager.Compare(input.BaseRunID, input.TargetRunID)
		if err != nil {
			problem(w, err)
			return
		}
		write(w, 201, item)
	})
	mux.HandleFunc("GET /api/comparisons", func(w http.ResponseWriter, r *http.Request) {
		items, err := s.manager.Comparisons()
		if err != nil {
			problem(w, err)
			return
		}
		write(w, 200, items)
	})
	mux.HandleFunc("GET /api/comparisons/{id}", func(w http.ResponseWriter, r *http.Request) {
		item, err := s.manager.Comparison(r.PathValue("id"))
		if err != nil {
			problem(w, err)
			return
		}
		write(w, 200, item)
	})
	mux.HandleFunc("GET /api/comparisons/{id}/export", func(w http.ResponseWriter, r *http.Request) {
		item, err := s.manager.Comparison(r.PathValue("id"))
		if err != nil {
			problem(w, err)
			return
		}
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=cli-comparison-%s.json", item.ID))
		write(w, 200, item)
	})
	mux.HandleFunc("GET /api/runs/{id}/export/{format}", func(w http.ResponseWriter, r *http.Request) {
		id, format := r.PathValue("id"), r.PathValue("format")
		data, typ, err := s.manager.Export(id, format)
		if err != nil {
			problem(w, err)
			return
		}
		w.Header().Set("Content-Type", typ)
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=cli-audit-%s.%s", id, format))
		_, _ = w.Write(data)
	})
	mux.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) { problem(w, audit.ErrNotFound) })
	mux.Handle("/", http.FileServer(http.Dir(filepath.Join(s.root, "dist"))))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host, _, err := net.SplitHostPort(r.Host)
		if err != nil {
			host = r.Host
		}
		ip := net.ParseIP(host)
		if host != "localhost" && (ip == nil || !ip.IsLoopback()) {
			http.Error(w, "loopback host required", 403)
			return
		}
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		if strings.HasPrefix(r.URL.Path, "/api/") {
			w.Header().Set("Cache-Control", "no-store")
		}
		if r.Method != "GET" && r.Method != "HEAD" {
			if r.Header.Get("Origin") != "http://"+r.Host || !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
				http.Error(w, "same-origin JSON required", 403)
				return
			}
		}
		mux.ServeHTTP(w, r)
	})
}

func visibleCases(cases []audit.Case) []audit.Case {
	items := slices.Clone(cases)
	for i := range items {
		items[i].Samples = slices.Clone(items[i].Samples)
		for j := range items[i].Samples {
			items[i].Samples[j].Data = nil
		}
	}
	return items
}
func (s *server) startRun(w http.ResponseWriter, r *http.Request) {
	var input struct {
		TestsetID, TargetID, OperationID string
		CaseIDs                          []string
		Provider                         *providerInput
		ConfirmInstance                  bool
	}
	if err := decode(w, r, &input); err != nil {
		problem(w, err)
		return
	}
	set, err := s.suite(input.TestsetID)
	if err != nil {
		problem(w, err)
		return
	}
	t, err := s.target(input.TargetID)
	if err != nil {
		problem(w, err)
		return
	}
	if set.Environment != "workspace" || t.ID != workspaceID {
		problem(w, fmt.Errorf("只支持本地 CLI 工作区"))
		return
	}
	cases := set.Cases
	if input.CaseIDs != nil {
		cases = nil
		for _, c := range set.Cases {
			if slices.Contains(input.CaseIDs, c.ID) {
				cases = append(cases, c)
			}
		}
		if len(cases) != len(input.CaseIDs) {
			problem(w, fmt.Errorf("选择包含未知或重复用例"))
			return
		}
	}
	if set.Category == "provider" && input.Provider == nil {
		problem(w, fmt.Errorf("此智能体测试集需要 Provider 地址、模型和 API key"))
		return
	}
	if set.Category != "provider" && input.Provider != nil {
		problem(w, fmt.Errorf("当前测试集使用本地工作区"))
		return
	}
	s.startConfigured(w, audit.Option{Operation: input.OperationID, SuiteID: set.ID, Title: set.Title, Cases: cases, Binary: s.binary, Target: t}, input.Provider)
}
func (s *server) start(w http.ResponseWriter, o audit.Option) {
	item, err := s.manager.Start(o)
	if err != nil {
		problem(w, err)
		return
	}
	item.Cases = visibleCases(item.Cases)
	write(w, 202, item)
}
