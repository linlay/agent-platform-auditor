package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"time"
	"unicode/utf8"

	"cli-auditor/internal/audit"
	"cli-auditor/internal/fixture"
)

const captureLimit = 4 << 20

type capture struct {
	data  bytes.Buffer
	total int
}

func (c *capture) Write(b []byte) (int, error) {
	c.total += len(b)
	n := min(len(b), captureLimit-c.data.Len())
	_, _ = c.data.Write(b[:n])
	return len(b), nil
}

var bearer = regexp.MustCompile(`(?i)\bBearer[ \t]+[^\s"']+`)
var secretField = regexp.MustCompile(`(?i)("(?:authorization|api[-_]?key|access[-_]?token|refresh[-_]?token|token|password)"\s*:\s*)"[^"]*"`)

func redact(text, secret string) string {
	if secret != "" {
		text = strings.ReplaceAll(text, secret, "[REDACTED]")
	}
	return secretField.ReplaceAllString(bearer.ReplaceAllString(text, "Bearer [REDACTED]"), `${1}"[REDACTED]"`)
}
func (c *capture) channel(secret string) audit.Channel {
	raw := []byte(redact(c.data.String(), secret))
	out := audit.Channel{Text: strings.ToValidUTF8(string(raw), "�"), Bytes: c.total, Truncated: c.total > c.data.Len()}
	if !utf8.Valid(raw) {
		out.Binary = raw
	}
	return out
}

func pinned(source, dir string) (string, string, error) {
	input, err := os.Open(source)
	if err != nil {
		return "", "", err
	}
	defer input.Close()
	if err = os.MkdirAll(dir, 0700); err != nil {
		return "", "", err
	}
	dst, err := os.CreateTemp(dir, ".cli-")
	if err != nil {
		return "", "", err
	}
	defer os.Remove(dst.Name())
	defer dst.Close()
	h := sha256.New()
	if _, err = io.Copy(io.MultiWriter(h, dst), input); err != nil {
		return "", "", err
	}
	if err = dst.Chmod(0700); err != nil {
		return "", "", err
	}
	if err = dst.Close(); err != nil {
		return "", "", err
	}
	hash := fmt.Sprintf("%x", h.Sum(nil))
	name := "agent-platform"
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	dir = filepath.Join(dir, hash)
	if err = os.MkdirAll(dir, 0700); err != nil {
		return "", "", err
	}
	path := filepath.Join(dir, name)
	if file, err := os.Open(path); err == nil {
		existing := sha256.New()
		_, readErr := io.Copy(existing, file)
		file.Close()
		if readErr == nil && fmt.Sprintf("%x", existing.Sum(nil)) == hash {
			return path, hash, nil
		}
	}
	return path, hash, os.Rename(dst.Name(), path)
}

func inspect(source, storage string) (audit.Binary, string) {
	b := audit.Binary{Path: source, OS: runtime.GOOS, Arch: runtime.GOARCH, Capabilities: map[string]bool{}}
	if source == "" {
		b.Error = "未配置 agent-platform 二进制"
		return b, ""
	}
	path, hash, err := pinned(source, filepath.Join(storage, "binaries"))
	if err != nil {
		b.Error = err.Error()
		return b, ""
	}
	b.SHA256 = hash
	if strings.Contains(source, string(filepath.Separator)+"build"+string(filepath.Separator)+"local"+string(filepath.Separator)+"backend"+string(filepath.Separator)) {
		root := filepath.Clean(filepath.Join(filepath.Dir(source), "../../.."))
		if data, err := os.ReadFile(filepath.Join(root, "VERSION")); err == nil {
			b.SourceVersion = strings.TrimSpace(string(data))
		}
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		data, err := exec.CommandContext(ctx, "git", "-C", root, "rev-parse", "HEAD").Output()
		cancel()
		if err == nil {
			b.SourceRevision = strings.TrimSpace(string(data))
		}
	}
	probe := func(args ...string) (string, bool) {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		cmd := exec.CommandContext(ctx, path, args...)
		cmd.Env = processEnv()
		var out capture
		cmd.Stdout, cmd.Stderr = &out, &out
		err := cmd.Run()
		return strings.TrimSpace(out.data.String()), err == nil
	}
	version, ok := probe("--version")
	if !ok || version == "" {
		b.Error = "CLI 版本探测失败"
		return b, path
	}
	b.Version = version
	for _, name := range []string{"query", "execute", "catalog"} {
		_, b.Capabilities[name] = probe(name, "--help")
	}
	b.Capabilities["signal"] = runtime.GOOS != "windows"
	b.Capabilities["profile-fixture"] = runtime.GOOS == "linux" || runtime.GOOS == "windows"
	return b, path
}

func processEnv() []string {
	env := []string{}
	for _, key := range []string{"PATH", "SystemRoot", "WINDIR", "LANG", "LC_ALL", "SSL_CERT_FILE", "SSL_CERT_DIR", "TMPDIR", "TEMP", "TMP"} {
		if value, ok := os.LookupEnv(key); ok {
			env = append(env, key+"="+value)
		}
	}
	// Empty proxy settings keep loopback and configured instance requests direct.
	return append(env, "NO_PROXY=*")
}

func setupProfile(dir, endpoint string) ([]string, error) {
	key := "XDG_CONFIG_HOME"
	if runtime.GOOS == "windows" {
		key = "APPDATA"
	}
	root := filepath.Join(dir, "profile-config")
	file := filepath.Join(root, "agent-platform", "profiles", "cli-auditor-fixture.json")
	if err := audit.WriteJSON(file, map[string]string{"apiUrl": endpoint, "tokenEnv": "CLI_AUDITOR_FIXTURE_TOKEN"}); err != nil {
		return nil, err
	}
	return []string{key + "=" + root, "CLI_AUDITOR_FIXTURE_TOKEN=" + fixture.Token, "AP_CLI_URL=http://127.0.0.1:1", "AP_CLI_TOKEN=wrong-profile-token"}, nil
}

func (s *server) execute(ctx context.Context, b audit.Binary, target audit.Target, c audit.Case, step audit.Step) (o audit.Observation) {
	start := time.Now()
	secret := os.Getenv(target.TokenEnv)
	if target.ID == "fixture" {
		secret = fixture.Token
	}
	o.Process = audit.Process{Argv: make([]string, len(step.Argv)), Stdin: redact(step.Stdin, secret), Cwd: "临时用例目录"}
	for i, arg := range step.Argv {
		o.Process.Argv[i] = redact(arg, secret)
	}
	o.Requests = []audit.Request{}
	defer func() {
		o.Process.DurationMS = time.Since(start).Milliseconds()
		audit.Observe(&o, step)
		if target.ID != "fixture" && step.Readback && o.Identity.ChatID != "" {
			o.Readback = readback(target, secret, o.Identity)
		}
		o.Checks = audit.Evaluate(o, step.Checks)
	}()
	dir, err := os.MkdirTemp("", "cli-auditor-case-")
	if err != nil {
		o.Process.Error = err.Error()
		return
	}
	defer os.RemoveAll(dir)
	o.Process.Cwd = dir
	for _, sample := range c.Samples {
		path := filepath.Join(dir, filepath.FromSlash(sample.Path))
		if err = os.MkdirAll(filepath.Dir(path), 0700); err == nil {
			err = os.WriteFile(path, sample.Data, 0600)
		}
		if err != nil {
			o.Process.Error = err.Error()
			return
		}
	}
	var f *fixture.Fixture
	env := processEnv()
	switch {
	case target.ID == "fixture":
		f, err = fixture.Start(step.Fixture)
		if err != nil {
			o.Process.Error = "受控服务启动失败: " + err.Error()
			return
		}
		defer func() { o.Requests = redactRequests(f.Finish(), secret) }()
		if step.Fixture == "profile" {
			var profile []string
			profile, err = setupProfile(dir, f.URL)
			if err != nil {
				o.Process.Error = err.Error()
				return
			}
			env = append(env, profile...)
		} else {
			env = append(env, "AP_CLI_URL="+f.URL, "AP_CLI_TOKEN="+secret)
		}
	default:
		env = append(env, "AP_CLI_URL="+target.URL, "AP_CLI_TOKEN="+secret)
	}
	cmd := exec.Command(s.cli, step.Argv...)
	cmd.Env, cmd.Dir = env, dir
	in, err := cmd.StdinPipe()
	if err != nil {
		o.Process.Error = err.Error()
		return
	}
	defer in.Close()
	var stdout, stderr capture
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	if err = cmd.Start(); err != nil {
		o.Process.Error = err.Error()
		return
	}
	go func() { defer in.Close(); _, _ = io.WriteString(in, step.Stdin) }()
	wait := make(chan error, 1)
	go func() { wait <- cmd.Wait() }()
	var scheduled <-chan time.Time
	if step.SignalOn == "query-start" && f != nil {
		scheduled = f.AwaitSignal()
	}
	limit := time.NewTimer(11 * time.Minute)
	defer limit.Stop()
	select {
	case err = <-wait:
	case <-ctx.Done():
		err = interrupt(cmd, wait, &o.Process)
	case <-scheduled:
		err = interrupt(cmd, wait, &o.Process)
	case <-limit.C:
		err = interrupt(cmd, wait, &o.Process)
	}
	o.Process.Stdout, o.Process.Stderr = stdout.channel(secret), stderr.channel(secret)
	if err == nil {
		code := 0
		o.Process.Exit = &code
		return
	}
	var failure *exec.ExitError
	if !errors.As(err, &failure) {
		o.Process.Error = err.Error()
		return
	}
	if code := failure.ExitCode(); code >= 0 {
		o.Process.Exit = &code
	} else {
		o.Process.Signal = failure.ProcessState.String()
	}
	return
}

func interrupt(cmd *exec.Cmd, wait <-chan error, p *audit.Process) error {
	select {
	case err := <-wait:
		return err
	default:
	}
	p.Interrupted = true
	if runtime.GOOS != "windows" {
		_ = cmd.Process.Signal(os.Interrupt)
	}
	grace := time.NewTimer(4500 * time.Millisecond)
	defer grace.Stop()
	select {
	case err := <-wait:
		return err
	case <-grace.C:
		p.Forced = true
		_ = cmd.Process.Kill()
		return <-wait
	}
}

func redactRequests(requests []audit.Request, secret string) []audit.Request {
	raw, _ := json.Marshal(requests)
	var out []audit.Request
	if json.Unmarshal([]byte(redact(string(raw), secret)), &out) != nil {
		return []audit.Request{}
	}
	return out
}

func readback(target audit.Target, secret string, identity audit.Identity) any {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	q := url.Values{"chatId": {identity.ChatID}, "detail": {"summary"}}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimRight(target.URL, "/")+"/api/chat?"+q.Encode(), nil)
	if err != nil {
		return map[string]any{"source": "instance /api/chat", "error": redact(err.Error(), secret)}
	}
	if secret != "" {
		req.Header.Set("Authorization", "Bearer "+secret)
	}
	client := http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Do(req)
	if err != nil {
		return map[string]any{"source": "instance /api/chat", "error": redact(err.Error(), secret)}
	}
	defer res.Body.Close()
	out := map[string]any{"source": "instance /api/chat", "httpStatus": res.StatusCode, "chatId": identity.ChatID}
	var envelope struct {
		Code *int
		Data struct {
			Runs []struct {
				RunID, AssistantText, FinishReason string
				CompletedAt                        *int64
			}
		}
	}
	if res.StatusCode == 200 && json.NewDecoder(io.LimitReader(res.Body, 4<<20)).Decode(&envelope) == nil && envelope.Code != nil && *envelope.Code == 0 {
		for _, r := range envelope.Data.Runs {
			if r.RunID == identity.RunID {
				out["runId"], out["completedAt"], out["finishReason"] = r.RunID, r.CompletedAt, r.FinishReason
				out["assistantText"] = redact(r.AssistantText, secret)
				break
			}
		}
	}
	return out
}
