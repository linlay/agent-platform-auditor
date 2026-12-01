package main

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"cli-auditor/internal/audit"
)

type providerInput struct {
	Saved    bool   `json:"saved,omitempty"`
	Endpoint string `json:"endpoint"`
	Model    string `json:"model"`
	APIKey   string `json:"apiKey"`
}

func (p providerInput) validate() (*url.URL, error) {
	u, err := url.Parse(p.Endpoint)
	if err != nil || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || u.Path == "" || !(u.Scheme == "https" || u.Scheme == "http" && (u.Hostname() == "localhost" || net.ParseIP(u.Hostname()).IsLoopback())) {
		return nil, errors.New("请填写完整的 HTTPS Chat Completions 地址，本机地址也可使用 HTTP")
	}
	if strings.TrimSpace(p.Model) == "" || len(p.Model) > 256 || strings.ContainsAny(p.Model, "\r\n") {
		return nil, errors.New("请填写模型 ID")
	}
	if p.APIKey == "" || len(p.APIKey) > 8192 || strings.ContainsAny(p.APIKey, " \r\n\t") {
		return nil, errors.New("请填写有效的 Provider API key")
	}
	if strings.Contains(p.Endpoint, p.APIKey) || strings.Contains(p.Model, p.APIKey) {
		return nil, errors.New("地址和模型 ID 不应包含 API key")
	}
	return u, nil
}

func (s *server) startConfigured(w http.ResponseWriter, o audit.Option, p *providerInput) {
	if p != nil {
		if p.Saved {
			if p.Endpoint != "" || p.Model != "" || p.APIKey != "" {
				problem(w, errors.New("使用本机配置时不能覆盖地址、模型或密钥"))
				return
			}
			saved, err := loadSavedProvider(s.root)
			if err != nil {
				problem(w, errors.New("本机 Provider 配置不可用，请检查 provider.local.json 和注册表"))
				return
			}
			p = &saved
		}
		u, err := p.validate()
		if err != nil {
			problem(w, err)
			return
		}
		o.Target.Endpoint = u.String()
		o.Target.ProviderModel = p.Model
		o.Target.Label = "Provider · " + p.Model
		o.Target.RuntimeDir = ""
		o.Prepare = func() (audit.Executor, func(), error) { return s.providerExecutor(*p, u) }
	}
	s.start(w, o)
}

// The runtime gets a disposable loopback credential. Only this relay receives
// the user's actual key, and it forwards to one explicitly supplied endpoint.
func providerRelay(endpoint *url.URL, key, token string) http.Handler {
	proxy := &httputil.ReverseProxy{
		Rewrite: func(request *httputil.ProxyRequest) {
			u := *endpoint
			request.Out.URL = &u
			request.Out.Host = u.Host
			request.Out.Header = http.Header{"Content-Type": {"application/json"}, "Authorization": {"Bearer " + key}}
		},
		ModifyResponse: func(response *http.Response) error {
			if response.StatusCode >= 300 && response.StatusCode < 400 {
				return errors.New("provider redirect")
			}
			return nil
		},
		ErrorHandler: func(w http.ResponseWriter, _ *http.Request, _ error) {
			http.Error(w, "Provider connection failed", http.StatusBadGateway)
		},
		FlushInterval: -1,
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/v1/chat/completions" || r.Header.Get("Authorization") != "Bearer "+token {
			http.NotFound(w, r)
			return
		}
		proxy.ServeHTTP(w, r)
	})
}

func (s *server) providerExecutor(p providerInput, endpoint *url.URL) (audit.Executor, func(), error) {
	dir, err := os.MkdirTemp("", "cli-auditor-provider-")
	if err != nil {
		return nil, nil, err
	}
	remove := func() {
		// Platform may mark derived resource directories read-only.
		filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
			if err == nil && d.IsDir() {
				return os.Chmod(path, 0700)
			}
			return err
		})
		os.RemoveAll(dir)
	}
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		remove()
		return nil, nil, err
	}
	token := audit.NewID()
	relay := &http.Server{Handler: providerRelay(endpoint, p.APIKey, token), ReadHeaderTimeout: 5 * time.Second}
	cleanup := func() { relay.Close(); listener.Close(); remove() }
	if err = prepareRuntime(filepath.Join(s.root, "runtime"), dir, "http://"+listener.Addr().String(), token, p.Model); err != nil {
		cleanup()
		return nil, nil, err
	}
	go relay.Serve(listener)
	private := &server{cli: s.cli, cliGate: s.cliGate, redactionKey: p.APIKey}
	execute := func(ctx context.Context, b audit.Binary, t audit.Target, c audit.Case, step audit.Step) audit.Observation {
		t.RuntimeDir = dir
		return private.execute(ctx, b, t, c, step)
	}
	return execute, cleanup, nil
}

func prepareRuntime(source, dir, relay, token, model string) error {
	for _, name := range []string{"agents", "skills-center", "connectors-center"} {
		if err := os.CopyFS(filepath.Join(dir, name), os.DirFS(filepath.Join(source, name))); err != nil {
			return err
		}
	}
	for _, name := range []string{"configs", "registries/providers", "registries/models"} {
		if err := os.MkdirAll(filepath.Join(dir, name), 0700); err != nil {
			return err
		}
	}
	config, err := os.ReadFile(filepath.Join(source, "configs/runtime.yml"))
	if err != nil {
		return err
	}
	if err = os.WriteFile(filepath.Join(dir, "configs/runtime.yml"), config, 0600); err != nil {
		return err
	}
	provider := fmt.Sprintf("key: audit\nbaseUrl: %s\napiKey: %s\n", relay, token)
	if err = os.WriteFile(filepath.Join(dir, "registries/providers/audit.yml"), []byte(provider), 0600); err != nil {
		return err
	}
	for _, alias := range []string{"audit-chat", "audit-review", "audit-reason", "audit-structured"} {
		definition := fmt.Sprintf("key: %s\nprovider: audit\nprotocol: OPENAI\nmodelId: %q\nisFunction: %t\n", alias, model, alias == "audit-structured")
		if err = os.WriteFile(filepath.Join(dir, "registries/models", alias+".yml"), []byte(definition), 0600); err != nil {
			return err
		}
	}
	return nil
}
