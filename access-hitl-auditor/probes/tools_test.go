package tools

import (
	"agent-platform/internal/filetools"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func TestAuditorSingleApprovalEffect(t *testing.T) {
	root := t.TempDir()
	path := filepath.Join(t.TempDir(), "approval.txt")

	executor := fileToolExecutor(root, false)
	ec := fileToolExecutionContext(root)
	write := func(body string) string {
		r, err := executor.invokeWrite(context.Background(), map[string]any{"filePath": path, "content": body, "description": "audit fixture"}, ec)
		if err != nil {
			t.Fatal(err)
		}
		if r.ExitCode == 0 {
			return "written"
		}
		return fmt.Sprint(r.Structured["error"])
	}
	contents := func() string {
		b, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		return string(b)
	}
	first := write("pending")
	_, beforeErr := os.Stat(path)
	plan := fileToolAccessPlan(t, executor, filetools.WriteAccess, path)
	filetools.RegisterExactAccessApproval(ec, plan.Fingerprint)
	approved := write("reviewed")
	after := contents()
	second := write("unreviewed")
	final := contents()
	b, _ := json.Marshal(map[string]any{"beforeApproval": first, "approved": approved, "secondAttempt": second, "remainingApprovals": len(ec.FileAccessApprovals), "reviewedSHA256": fmt.Sprintf("%x", sha256.Sum256([]byte(after))), "finalSHA256": fmt.Sprintf("%x", sha256.Sum256([]byte(final)))})
	t.Logf("AUDIT %s", b)
	if first != "file_write_path_approval_required" || !os.IsNotExist(beforeErr) || approved != "written" || after != "reviewed" || second != "file_write_path_approval_required" || final != after || len(ec.FileAccessApprovals) != 0 {
		t.Fatal("effective write differed from the single approval")
	}
}
