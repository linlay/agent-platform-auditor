package platform

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

const chatID = "audit-synthetic-chat"
const agentKey = "audit-agent"

type instance struct {
	root    string
	chats   string
	binary  string
	api     string
	client  *http.Client
	cmd     *exec.Cmd
	exit    chan error
	logPath string
}

func newInstance(binary, providerURL string, window int) (*instance, error) {
	root, err := os.MkdirTemp("", "context-audit-")
	if err != nil {
		return nil, err
	}
	runtime := filepath.Join(root, "runtime")
	p := &instance{root: root, chats: filepath.Join(runtime, "chats"), binary: binary, client: &http.Client{Timeout: 35 * time.Second, Transport: &http.Transport{}}}
	config := map[string]string{
		"configs/runtime.yml":                    "auth:\n  enabled: false\nhttp-proxy:\n  mode: direct\nautomation:\n  enabled: false\nmemory:\n  enabled: false\nvoice:\n  enabled: false\n",
		"runtime/registries/providers/audit.yml": "key: audit\nbaseUrl: " + providerURL + "\napiKey: synthetic-local-key\ndefaultModel: audit-model\n",
		"runtime/registries/models/audit.yml":    fmt.Sprintf("key: audit-model\nname: Audit model\nprovider: audit\nprotocol: OPENAI\nmodelId: audit-model\nmaxInputTokens: %d\nisFunction: false\nisReasoner: false\n", window),
		"runtime/agents/audit-agent/agent.yml":   "key: audit-agent\nname: Audit agent\nrole: Evidence collector\ndescription: Local synthetic context audit\nmode: GENERAL\nmodelConfig:\n  modelKey: audit-model\ninteractionConfig:\n  defaultDetail: detailed\nreact:\n  maxSteps: 6\n",
	}
	for name, body := range config {
		path := filepath.Join(root, name)
		if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			p.close()
			return nil, err
		}
		if err := os.WriteFile(path, []byte(body), 0600); err != nil {
			p.close()
			return nil, err
		}
	}
	for _, dir := range []string{"home", "tmp", "runtime/chats"} {
		if err := os.MkdirAll(filepath.Join(root, dir), 0700); err != nil {
			p.close()
			return nil, err
		}
	}
	return p, nil
}

func (p *instance) start(ctx context.Context) error {
	readyFile := filepath.Join(p.root, "ready.json")
	if err := os.Remove(readyFile); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	log, err := os.CreateTemp(p.root, "platform-*.log")
	if err != nil {
		return err
	}
	defer log.Close()
	p.logPath = log.Name()
	cmd := exec.Command(p.binary, "--config-dir", p.root, "--listen", "127.0.0.1:0", "--ready-file", readyFile, "--parent-pid", fmt.Sprint(os.Getpid()))
	cmd.Dir = p.root
	cmd.Env = []string{
		"HOME=" + filepath.Join(p.root, "home"), "TMPDIR=" + filepath.Join(p.root, "tmp"),
		"PATH=/usr/bin:/bin", "AP_RUNTIME_DIR=" + filepath.Join(p.root, "runtime"), "TZ=UTC",
	}
	cmd.Stdout, cmd.Stderr = log, log
	if err := cmd.Start(); err != nil {
		return err
	}
	p.cmd = cmd
	p.exit = make(chan error, 1)
	exit := p.exit
	go func() { exit <- cmd.Wait() }()
	timer := time.NewTimer(20 * time.Second)
	defer timer.Stop()
	ticker := time.NewTicker(35 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case err := <-exit:
			p.cmd = nil
			return fmt.Errorf("Platform 启动中退出: %v", err)
		case <-timer.C:
			return errors.New("Platform 启动超时")
		case <-ctx.Done():
			return ctx.Err()
		case <-ticker.C:
			var ready struct {
				API string `json:"apiUrl"`
			}
			data, err := os.ReadFile(readyFile)
			if err == nil && json.Unmarshal(data, &ready) == nil && strings.HasPrefix(ready.API, "http://127.0.0.1:") {
				p.api = ready.API
				return nil
			}
		}
	}
}

func (p *instance) stop() error {
	if p.cmd == nil {
		return nil
	}
	cmd := p.cmd
	p.cmd = nil
	_ = cmd.Process.Signal(syscall.SIGTERM)
	select {
	case err := <-p.exit:
		return err
	case <-time.After(7 * time.Second):
		_ = cmd.Process.Kill()
		<-p.exit
		return errors.New("Platform 未正常退出")
	}
}

func (p *instance) close() {
	_ = p.stop()
	p.client.CloseIdleConnections()
	_ = os.RemoveAll(p.root)
}

func (p *instance) request(ctx context.Context, method, path string, data any) (int, []byte, error) {
	var body io.Reader
	if data != nil {
		raw, err := json.Marshal(data)
		if err != nil {
			return 0, nil, err
		}
		body = bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(ctx, method, p.api+path, body)
	if err != nil {
		return 0, nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := p.client.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(res.Body, 16<<20+1))
	if len(raw) > 16<<20 {
		return res.StatusCode, nil, errors.New("Platform 响应超过 16 MiB")
	}
	return res.StatusCode, raw, err
}

func listen(handler http.Handler) (*http.Server, string, error) {
	l, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return nil, "", err
	}
	s := &http.Server{Handler: handler, ReadHeaderTimeout: 5 * time.Second}
	go func() { _ = s.Serve(l) }()
	return s, "http://" + l.Addr().String(), nil
}
