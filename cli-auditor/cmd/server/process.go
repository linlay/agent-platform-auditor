package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"debug/buildinfo"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"cli-auditor/internal/audit"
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
	if info, err := buildinfo.ReadFile(path); err == nil {
		for _, setting := range info.Settings {
			switch setting.Key {
			case "vcs.revision":
				b.SourceRevision = setting.Value
			case "vcs.modified":
				b.SourceModified = setting.Value == "true"
			}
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
	b.SourceVersion = version
	local := true
	for _, command := range []struct {
		name string
		args []string
	}{
		{"query", []string{"query", "--help"}},
		{"execute", []string{"execute", "--help"}},
		{"catalog", []string{"catalog", "model", "list", "--help"}},
	} {
		help, ok := probe(command.args...)
		b.Capabilities[command.name] = ok
		local = local && ok && strings.Contains(help, "-runtime-dir")
	}
	b.Capabilities["local-runtime"] = local
	b.Capabilities["signal"] = runtime.GOOS != "windows"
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

// localArgv inserts the managed option before user flags and positional text.
// Catalog parses flags only after its resource, action and optional show key.
func localArgv(args []string, root string) []string {
	index := 1
	switch args[0] {
	case "catalog":
		if len(args) < 3 {
			return slices.Clone(args)
		}
		index = 3
		if args[2] == "show" {
			index = 4
		}
	case "--version":
		return slices.Clone(args)
	}
	return slices.Insert(slices.Clone(args), index, "--runtime-dir="+root)
}

func (s *server) execute(ctx context.Context, _ audit.Binary, target audit.Target, c audit.Case, step audit.Step) (o audit.Observation) {
	start := time.Now()
	argv := localArgv(step.Argv, target.RuntimeDir)
	o.Process = audit.Process{Argv: make([]string, len(argv)), Stdin: redact(step.Stdin, "")}
	for index, arg := range argv {
		o.Process.Argv[index] = redact(arg, "")
	}
	o.Requests = []audit.Request{}
	defer func() {
		o.Process.DurationMS = time.Since(start).Milliseconds()
		audit.Observe(&o, step)
		if step.Readback && o.Identity.ChatID != "" && o.Identity.RunID != "" {
			o.Readback = readLocalRun(target.RuntimeDir, o.Identity, s.redactionKey)
		}
		o.Checks = audit.Evaluate(o, step.Checks)
	}()
	if !target.Available || target.ID != workspaceID || target.RuntimeDir == "" {
		o.Process.Error = "独立 CLI 不可用"
		return
	}
	if s.demoError != "" && (argv[0] == "query" || argv[0] == "execute") {
		o.Process.Error = s.demoError
		return
	}
	// The embedded runtime claims a single-writer lock for every CLI process.
	select {
	case s.cliGate <- struct{}{}:
		defer func() { <-s.cliGate }()
	case <-ctx.Done():
		o.Process.Error = ctx.Err().Error()
		return
	}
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
	cmd := exec.Command(s.cli, argv...)
	cmd.Env, cmd.Dir = processEnv(), dir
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
	limit := time.NewTimer(11 * time.Minute)
	defer limit.Stop()
	select {
	case err = <-wait:
	case <-ctx.Done():
		err = interrupt(cmd, wait, &o.Process)
	case <-limit.C:
		err = interrupt(cmd, wait, &o.Process)
	}
	o.Process.Stdout, o.Process.Stderr = stdout.channel(s.redactionKey), stderr.channel(s.redactionKey)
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
	// The local CLI spends up to five seconds settling a Run after SIGINT.
	grace := time.NewTimer(7 * time.Second)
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
