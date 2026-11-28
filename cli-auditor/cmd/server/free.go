package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"slices"
	"strings"
	"time"

	"cli-auditor/internal/audit"
)

type freeInput struct {
	OperationID, TargetID                                                                                        string
	ConfirmInstance, Draft                                                                                       bool
	Command, Resource, Action                                                                                    string
	Agent, Chat, Model, Format, Message, MessageMode, Stdin, Timeout, AccessLevel, Skills, References, RequestID string
	Planning, Editing                                                                                            string
	Schema, InputMode, Input                                                                                     string
	Files                                                                                                        []struct {
		Name, Field string
		Data        []byte
	}
}

func (s *server) free(w http.ResponseWriter, r *http.Request) {
	var input freeInput
	if err := decode(w, r, &input); err != nil {
		problem(w, err)
		return
	}
	t, err := s.target(input.TargetID)
	if err != nil {
		problem(w, err)
		return
	}
	if t.ID != "fixture" && !input.Draft && !input.ConfirmInstance {
		problem(w, fmt.Errorf("请确认真实实例的运行范围"))
		return
	}
	c, err := input.definition(t)
	if err != nil {
		problem(w, err)
		return
	}
	if input.Draft {
		write(w, 200, c)
		return
	}
	s.start(w, audit.Option{Operation: input.OperationID, SuiteID: "free", Title: c.Title, Cases: []audit.Case{c}, Binary: s.binary, Target: t})
}

func (f freeInput) definition(t audit.Target) (audit.Case, error) {
	c := audit.Case{ID: "free-" + f.Command, Title: "自由测试 " + f.Command, Purpose: "查看 CLI 进程和协议证据", Source: "自由测试表单"}
	step := audit.Step{Literal: true, Argv: []string{f.Command}, Stdin: f.Stdin, Readback: t.ID != "fixture" && f.Command == "query"}
	fail := func(message string) (audit.Case, error) { return c, fmt.Errorf("%s", message) }
	add := func(key, value string) {
		if value != "" {
			step.Argv = append(step.Argv, "--"+key+"="+value)
		}
	}
	if f.Timeout != "" {
		d, err := time.ParseDuration(f.Timeout)
		if err != nil || d <= 0 || d > 10*time.Minute {
			return fail("超时需为 0 到 10 分钟内的时长，例如 30s")
		}
		add("timeout", f.Timeout)
	}
	if f.Agent == "" && t.ID == "fixture" {
		f.Agent = t.Agent
	}
	switch f.Command {
	case "catalog":
		if !slices.Contains([]string{"agent", "model", "connector", "skill"}, f.Resource) {
			return fail("请选择资源")
		}
		if !slices.Contains([]string{"list", "show"}, f.Action) || (f.Action == "show" && f.Resource != "agent") {
			return fail("请选择支持的目录操作")
		}
		step.Argv = append([]string{"catalog", f.Resource, f.Action}, step.Argv[1:]...)
		if f.Action == "show" {
			if f.Agent == "" {
				return fail("填写 Agent key")
			}
			step.Argv = append([]string{"catalog", f.Resource, f.Action, f.Agent}, step.Argv[3:]...)
		} else if f.Resource != "agent" {
			add("agent", f.Agent)
		}
	case "query", "execute":
		if strings.TrimSpace(f.Agent) == "" {
			return fail("填写 Agent key")
		}
		if t.ID != "fixture" && (t.Agent == "" || t.Agent != f.Agent) {
			return fail("只可使用连接中指定的测试 Agent")
		}
		if f.AccessLevel != "" && !slices.Contains([]string{"default", "ask_for_approval", "auto_approve", "full_access"}, f.AccessLevel) {
			return fail("请选择支持的权限档")
		}
		if f.References != "" {
			var refs []map[string]any
			if json.Unmarshal([]byte(f.References), &refs) != nil || refs == nil {
				return fail("引用必须是 JSON 数组")
			}
		}
		add("agent", f.Agent)
		add("chat", f.Chat)
		add("request-id", f.RequestID)
		add("access-level", f.AccessLevel)
		add("skills", f.Skills)
		add("references", f.References)
		add("format", f.Format)
		if f.MessageMode != "position" {
			add("message", f.Message)
		}
		if f.Command == "query" {
			if f.Format != "" && !slices.Contains([]string{"text", "json", "jsonl"}, f.Format) {
				return fail("请选择 Query 输出格式")
			}
			if strings.TrimSpace(f.Message+f.Stdin) == "" && (f.Chat == "" || (f.References == "" && len(f.Files) == 0)) {
				return fail("填写消息或 stdin")
			}
			for _, v := range []string{f.Planning, f.Editing} {
				if v != "" && v != "true" && v != "false" {
					return fail("规划和编辑模式可省略、true 或 false")
				}
			}
			add("model", f.Model)
			add("planning", f.Planning)
			add("editing", f.Editing)
		} else {
			if f.Format != "" && !slices.Contains([]string{"output", "json"}, f.Format) {
				return fail("请选择 Execute 输出格式")
			}
			var schema map[string]any
			if json.Unmarshal([]byte(f.Schema), &schema) != nil || schema == nil {
				return fail("输出 Schema 必须是 JSON 对象")
			}
			if strings.TrimSpace(f.Message) == "" {
				return fail("填写任务消息")
			}
			c.Samples = append(c.Samples, audit.Sample{Path: "output.schema.json", Data: []byte(f.Schema)})
			add("output-schema", "output.schema.json")
			switch f.InputMode {
			case "":
			case "inline", "file", "stdin":
				value := f.Input
				if f.InputMode == "stdin" {
					value = f.Stdin
				}
				if !json.Valid([]byte(value)) {
					return fail("输入必须是有效 JSON")
				}
				switch f.InputMode {
				case "inline":
					add("input", value)
				case "stdin":
					add("input-file", "-")
				case "file":
					c.Samples = append(c.Samples, audit.Sample{Path: "input.json", Data: []byte(value)})
					add("input-file", "input.json")
				}
			default:
				return fail("无效输入方式")
			}
		}
		for _, file := range f.Files {
			if strings.Contains(file.Name, "/") || strings.Contains(file.Name, "=") {
				return fail("附件名不能包含目录或等号")
			}
			c.Samples = append(c.Samples, audit.Sample{Path: "uploads/" + file.Name, Data: file.Data})
			arg := "uploads/" + file.Name
			if f.Command == "execute" {
				if !audit.ValidID(file.Field) || file.Field == "request" {
					return fail("填写有效的 Execute 附件字段")
				}
				arg = file.Field + "=" + arg
			}
			add("file", arg)
		}
		if f.MessageMode == "position" && f.Message != "" {
			step.Argv = append(step.Argv, "--", f.Message)
		}
	default:
		return fail("请选择命令")
	}
	if t.ID != "fixture" {
		secret := os.Getenv(t.TokenEnv)
		if secret != "" {
			for _, arg := range step.Argv {
				if strings.Contains(arg, secret) {
					return fail("参数包含连接凭据")
				}
			}
			if strings.Contains(step.Stdin, secret) {
				return fail("stdin 包含连接凭据")
			}
			for _, sample := range c.Samples {
				if strings.Contains(string(sample.Data), secret) {
					return fail("样本包含连接凭据")
				}
			}
		}
	}
	c.Steps = []audit.Step{step}
	err := audit.ValidateCase(&c)
	return c, err
}
