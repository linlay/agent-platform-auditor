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
	"net/url"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"syscall"
	"time"

	"cli-auditor/internal/audit"
)

type server struct {
	cli, root string
	binary    audit.Binary
	targets   []audit.Target
	suites    []audit.Suite
	manager   *audit.Manager
}

type connection struct{ ID, Label, URL, TokenEnv, Agent, Version string }

var envName = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)

func targets(file string) ([]audit.Target, error) {
	out := []audit.Target{{ID: "fixture", Label: "本机受控服务", Agent: "review", Available: true, Version: "fixture-v2"}}
	data, err := os.ReadFile(file)
	if errors.Is(err, os.ErrNotExist) {
		return out, nil
	}
	if err != nil {
		return nil, err
	}
	var input []connection
	if err = json.Unmarshal(data, &input); err != nil {
		return nil, err
	}
	ids := map[string]bool{"fixture": true}
	for _, c := range input {
		u, err := url.Parse(c.URL)
		if !audit.ValidID(c.ID) || ids[c.ID] || c.Label == "" || err != nil || u.Hostname() == "" || (u.Scheme != "http" && u.Scheme != "https") || u.User != nil || u.RawQuery != "" || u.Fragment != "" || (c.TokenEnv != "" && !envName.MatchString(c.TokenEnv)) || strings.HasPrefix(c.Agent, "-") {
			return nil, fmt.Errorf("连接配置无效，检查 id、label、url、tokenEnv 和 agent")
		}
		ids[c.ID] = true
		out = append(out, audit.Target{ID: c.ID, Label: c.Label, URL: c.URL, Endpoint: u.Scheme + "://" + u.Host, TokenEnv: c.TokenEnv, Agent: c.Agent, Version: c.Version, Available: c.TokenEnv == "" || os.Getenv(c.TokenEnv) != ""})
	}
	return out, nil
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
	connections := flag.String("connections", "", "local connection JSON path")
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
	if *connections == "" {
		*connections = filepath.Join(root, "connections.json")
	}
	if *results == "" {
		*results = filepath.Join(root, "results")
	}
	*results, err = filepath.Abs(*results)
	if err != nil {
		log.Fatal(err)
	}
	s := &server{root: root}
	if s.suites, err = audit.LoadSuites(filepath.Join(root, "testsets")); err != nil {
		log.Fatal(err)
	}
	if s.targets, err = targets(*connections); err != nil {
		log.Fatal(err)
	}
	s.binary, s.cli = inspect(cliPath(root, *binary), *results)
	if s.manager, err = audit.NewManager(*results, s.execute); err != nil {
		log.Fatal(err)
	}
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
		write(w, 200, map[string]any{"app": "cli-auditor", "projectRoot": s.root, "pid": os.Getpid(), "binary": s.binary, "targets": s.targets})
	})
	mux.HandleFunc("GET /api/testsets", func(w http.ResponseWriter, r *http.Request) {
		type summary struct {
			ID          string `json:"id"`
			Title       string `json:"title"`
			Description string `json:"description"`
			Environment string `json:"environment"`
			Count       int    `json:"count"`
		}
		items := []summary{}
		for _, set := range s.suites {
			items = append(items, summary{set.ID, set.Title, set.Description, set.Environment, len(set.Cases)})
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
	if (set.Environment == "fixture") != (t.ID == "fixture") {
		problem(w, fmt.Errorf("测试集与目标不匹配"))
		return
	}
	if t.ID != "fixture" && !input.ConfirmInstance {
		problem(w, fmt.Errorf("请确认真实实例的运行范围"))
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
	s.start(w, audit.Option{Operation: input.OperationID, SuiteID: set.ID, Title: set.Title, Cases: cases, Binary: s.binary, Target: t})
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
