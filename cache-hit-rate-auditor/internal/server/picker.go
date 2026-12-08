package server

import (
	"context"
	"os/exec"
	"runtime"
	"strings"
	"time"
)

// PickResult 是系统原生文件夹选择框的结果；文件内容不会被读取或上传。
type PickResult struct {
	Path     string `json:"path,omitempty"`
	Canceled bool   `json:"canceled"`
	Error    string `json:"error,omitempty"`
}

const pickTimeout = 3 * time.Minute

// PickDirectory 打开系统原生文件夹选择框（macOS Finder / Windows 资源管理器 / Linux zenity）。
func PickDirectory(prompt string) PickResult {
	if strings.TrimSpace(prompt) == "" {
		prompt = "选择文件夹"
	}
	ctx, cancel := context.WithTimeout(context.Background(), pickTimeout)
	defer cancel()

	var command *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		script := `POSIX path of (choose folder with prompt "` + escapeAppleScript(prompt) + `")`
		command = exec.CommandContext(ctx, "osascript", "-e", script)
	case "windows":
		script := "Add-Type -AssemblyName System.Windows.Forms;" +
			"$dialog = New-Object System.Windows.Forms.FolderBrowserDialog;" +
			"$dialog.Description = '" + escapePowerShell(prompt) + "';" +
			"if ($dialog.ShowDialog() -eq 'OK') { $dialog.SelectedPath }"
		command = exec.CommandContext(ctx, "powershell", "-NoProfile", "-STA", "-Command", script)
	default:
		command = exec.CommandContext(ctx, "zenity", "--file-selection", "--directory", "--title", prompt)
	}

	output, err := command.Output()
	path := normalizePickedPath(string(output))
	if path != "" {
		return PickResult{Path: path}
	}
	if err != nil {
		message := err.Error()
		if exitError, ok := err.(*exec.ExitError); ok {
			stderr := strings.TrimSpace(string(exitError.Stderr))
			if stderr != "" {
				message = stderr
			}
		}
		if isCanceledMessage(message) {
			return PickResult{Canceled: true}
		}
		if ctx.Err() != nil {
			return PickResult{Error: "文件夹选择超时或被中断"}
		}
		return PickResult{Error: message}
	}
	return PickResult{Canceled: true}
}

func isCanceledMessage(message string) bool {
	lowered := strings.ToLower(message)
	return strings.Contains(lowered, "-128") ||
		strings.Contains(lowered, "user canceled") ||
		strings.Contains(lowered, "user cancelled") ||
		strings.Contains(lowered, "cancel")
}

// normalizePickedPath 去掉系统返回路径的换行与结尾分隔符（根目录除外）。
func normalizePickedPath(raw string) string {
	value := strings.TrimSpace(raw)
	value = strings.Trim(value, "\x00")
	if value == "" {
		return ""
	}
	for len(value) > 1 && (strings.HasSuffix(value, "/") || strings.HasSuffix(value, `\`)) {
		if len(value) == 3 && value[1] == ':' {
			break
		}
		value = value[:len(value)-1]
	}
	return value
}

func escapeAppleScript(value string) string {
	replacer := strings.NewReplacer(`\`, `\\`, `"`, `\"`)
	return replacer.Replace(value)
}

func escapePowerShell(value string) string {
	return strings.ReplaceAll(value, "'", "''")
}
