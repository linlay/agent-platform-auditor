package server

import "testing"

func TestNormalizePickedPath(t *testing.T) {
	cases := map[string]string{
		"/Users/me/chats/\n":          "/Users/me/chats",
		"/Users/me/chats":             "/Users/me/chats",
		`C:\Users\me\chats\` + "\r\n": `C:\Users\me\chats`,
		`C:\`:                         `C:\`,
		"/":                           "/",
		"   ":                         "",
		"":                            "",
	}
	for input, want := range cases {
		if got := normalizePickedPath(input); got != want {
			t.Fatalf("normalizePickedPath(%q) = %q, want %q", input, got, want)
		}
	}
}

func TestIsCanceledMessage(t *testing.T) {
	if !isCanceledMessage("User canceled. (-128)") {
		t.Fatalf("expected macOS cancel detected")
	}
	if !isCanceledMessage("operation cancelled") {
		t.Fatalf("expected cancel detected")
	}
	if isCanceledMessage("osascript: command not found") {
		t.Fatalf("real errors must not be treated as cancel")
	}
}

func TestEscapeHelpers(t *testing.T) {
	if got := escapeAppleScript(`say "hi"\path`); got != `say \"hi\"\\path` {
		t.Fatalf("unexpected applescript escape: %s", got)
	}
	if got := escapePowerShell("it's"); got != "it''s" {
		t.Fatalf("unexpected powershell escape: %s", got)
	}
}
