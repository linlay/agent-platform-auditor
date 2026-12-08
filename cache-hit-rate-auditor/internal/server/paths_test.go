package server

import (
	"os"
	"path/filepath"
	"testing"
)

func isolateHome(t *testing.T) string {
	t.Helper()
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	t.Setenv("APPDATA", filepath.Join(home, "AppData", "Roaming"))
	t.Setenv("LOCALAPPDATA", filepath.Join(home, "AppData", "Local"))
	t.Setenv("PROGRAMDATA", filepath.Join(home, "ProgramData"))
	t.Setenv("CUTEJ_HOME", "")
	t.Setenv("CUTEJ_CHATS_DIR", "")
	return home
}

func makeDir(t *testing.T, parts ...string) string {
	t.Helper()
	path := filepath.Join(parts...)
	if err := os.MkdirAll(path, 0o755); err != nil {
		t.Fatalf("mkdir %s: %v", path, err)
	}
	return path
}

func TestResolveCuteJHomePrefersOverride(t *testing.T) {
	home := isolateHome(t)
	makeDir(t, home, ".cutej", "chats")
	override := makeDir(t, home, "custom-data")

	if got := resolveCuteJHome("/root", override); got != override {
		t.Fatalf("expected override %s, got %s", override, got)
	}
}

func TestResolveCuteJHomePrefersIdentity(t *testing.T) {
	home := isolateHome(t)
	makeDir(t, home, ".cutej56", "chats")
	withIdentity := makeDir(t, home, ".cutej", ".desktop", "secrets", "local-jwt")
	if err := os.WriteFile(filepath.Join(withIdentity, "identity.json"), []byte("{}"), 0o600); err != nil {
		t.Fatalf("write identity: %v", err)
	}

	if got := resolveCuteJHome("/root", ""); got != filepath.Join(home, ".cutej") {
		t.Fatalf("expected identity home, got %s", got)
	}
}

func TestResolveCuteJHomePrefersCompleteJWT(t *testing.T) {
	home := isolateHome(t)
	partial := makeDir(t, home, ".cutej", ".desktop", "secrets", "local-jwt")
	if err := os.WriteFile(filepath.Join(partial, "identity.json"), []byte("{}"), 0o600); err != nil {
		t.Fatalf("write identity: %v", err)
	}
	full := makeDir(t, home, ".cutej56", ".desktop", "secrets", "local-jwt")
	if err := os.WriteFile(filepath.Join(full, "identity.json"), []byte("{}"), 0o600); err != nil {
		t.Fatalf("write identity: %v", err)
	}
	profileDir := makeDir(t, home, ".cutej56", ".desktop", "state", "desktop", "local-jwt")
	if err := os.WriteFile(filepath.Join(profileDir, "profile.json"), []byte("{}"), 0o600); err != nil {
		t.Fatalf("write profile: %v", err)
	}

	if got := resolveCuteJHome("/root", ""); got != filepath.Join(home, ".cutej56") {
		t.Fatalf("expected home with complete jwt, got %s", got)
	}
}

func TestDiscoverCuteJHomesFindsNestedInstall(t *testing.T) {
	home := isolateHome(t)
	nested := makeDir(t, home, "vendor", "cutej-app", ".desktop", "secrets", "local-jwt")
	if err := os.WriteFile(filepath.Join(nested, "identity.json"), []byte("{}"), 0o600); err != nil {
		t.Fatalf("write identity: %v", err)
	}
	profileDir := makeDir(t, home, "vendor", "cutej-app", ".desktop", "state", "desktop", "local-jwt")
	if err := os.WriteFile(filepath.Join(profileDir, "profile.json"), []byte("{}"), 0o600); err != nil {
		t.Fatalf("write profile: %v", err)
	}
	makeDir(t, home, "vendor", "cutej-app", "registries", "models")

	expected := filepath.Join(home, "vendor", "cutej-app")
	found := false
	for _, candidate := range discoverCuteJHomes() {
		if candidate.Path == expected {
			found = true
			if !candidate.hasJWT() || !candidate.HasRegistry {
				t.Fatalf("expected complete jwt and registry, got %+v", candidate)
			}
		}
	}
	if !found {
		t.Fatalf("expected nested install discovered")
	}
	if got := resolveCuteJHome("/root", ""); got != expected {
		t.Fatalf("expected nested home resolved, got %s", got)
	}
}

func TestDiscoverCuteJHomesFindsAppDataLayout(t *testing.T) {
	home := isolateHome(t)
	appData := filepath.Join(home, "AppData", "Roaming")
	makeDir(t, appData, "CuteJ", "registries", "models")
	makeDir(t, appData, "CuteJ", "chats")

	candidates := discoverCuteJHomes()
	found := false
	for _, candidate := range candidates {
		if candidate.Path == filepath.Join(appData, "CuteJ") {
			found = true
			if !candidate.HasRegistry || !candidate.HasChats {
				t.Fatalf("expected registry and chats flags, got %+v", candidate)
			}
		}
	}
	if !found {
		t.Fatalf("expected AppData CuteJ candidate, got %+v", candidates)
	}
	if got := resolveCuteJHome("/root", ""); got != filepath.Join(appData, "CuteJ") {
		t.Fatalf("expected AppData home resolved, got %s", got)
	}
}

func TestExpandHome(t *testing.T) {
	home := isolateHome(t)
	if got := expandHome("~/data"); got != filepath.Join(home, "data") {
		t.Fatalf("unexpected expand: %s", got)
	}
	if got := expandHome(`~\data`); got != filepath.Join(home, "data") {
		t.Fatalf("unexpected windows expand: %s", got)
	}
	if got := expandHome("/absolute/path"); got != "/absolute/path" {
		t.Fatalf("absolute path should stay: %s", got)
	}
}

func TestSaveSettingsValidatesDirectory(t *testing.T) {
	home := isolateHome(t)
	store := &Store{root: home, settingsPath: filepath.Join(home, "settings.json")}

	if err := store.SaveSettings(Settings{CuteJHome: filepath.Join(home, "missing")}); err == nil {
		t.Fatalf("expected error for missing directory")
	}
	valid := makeDir(t, home, "data")
	if err := store.SaveSettings(Settings{CuteJHome: valid}); err != nil {
		t.Fatalf("save settings: %v", err)
	}
	if store.settings.CuteJHome != valid {
		t.Fatalf("unexpected stored home: %s", store.settings.CuteJHome)
	}
	if err := store.SaveSettings(Settings{}); err != nil {
		t.Fatalf("clear settings: %v", err)
	}
	if store.settings.CuteJHome != "" {
		t.Fatalf("expected cleared home")
	}
}

func TestPlatformBaseFromEnv(t *testing.T) {
	isolateHome(t)
	store := &Store{root: t.TempDir()}
	if got := store.platformBase(); got != defaultPlatformBase {
		t.Fatalf("expected default base, got %s", got)
	}
	t.Setenv("CUTEJ_PLATFORM_BASE", "http://127.0.0.1:19000/")
	if got := store.platformBase(); got != "http://127.0.0.1:19000" {
		t.Fatalf("unexpected env base: %s", got)
	}
}

func TestResolveHistoryDir(t *testing.T) {
	home := isolateHome(t)
	base := makeDir(t, home, "data")
	chats := makeDir(t, home, "data", "chats")

	if got := resolveHistoryDir(base); got != chats {
		t.Fatalf("expected chats subdir, got %s", got)
	}
	if got := resolveHistoryDir(chats); got != chats {
		t.Fatalf("expected chats dir itself, got %s", got)
	}
	if got := resolveHistoryDir("  "); got != "" {
		t.Fatalf("expected empty for blank path, got %s", got)
	}
	plain := makeDir(t, home, "plain")
	if got := resolveHistoryDir(plain); got != plain {
		t.Fatalf("expected plain dir unchanged, got %s", got)
	}
}

func TestHistoryAuditPathPrecedence(t *testing.T) {
	home := isolateHome(t)
	base := makeDir(t, home, "data")
	chats := makeDir(t, home, "data", "chats")
	other := makeDir(t, home, "other-history")
	store := &Store{root: home, settings: Settings{CuteJHome: base, HistoryPath: other}}

	if got := store.historyAuditPath(""); got != other {
		t.Fatalf("expected configured history path, got %s", got)
	}
	if got := store.historyAuditPath(chats); got != chats {
		t.Fatalf("request path should win, got %s", got)
	}
	store.settings = Settings{CuteJHome: base}
	if got := store.historyAuditPath(""); got != chats {
		t.Fatalf("expected default chats dir, got %s", got)
	}
}

func TestSaveSettingsValidatesHistoryPath(t *testing.T) {
	home := isolateHome(t)
	store := &Store{root: home, settingsPath: filepath.Join(home, "settings.json")}
	if err := store.SaveSettings(Settings{HistoryPath: filepath.Join(home, "missing")}); err == nil {
		t.Fatalf("expected error for missing history path")
	}
	valid := makeDir(t, home, "history")
	if err := store.SaveSettings(Settings{HistoryPath: valid}); err != nil {
		t.Fatalf("save settings: %v", err)
	}
	if store.settings.HistoryPath != valid {
		t.Fatalf("unexpected stored history path: %s", store.settings.HistoryPath)
	}
}

func TestDefaultHistoryPathFollowsHome(t *testing.T) {
	home := isolateHome(t)
	base := makeDir(t, home, "data")
	chats := makeDir(t, home, "data", "chats")
	store := &Store{root: home, settings: Settings{CuteJHome: base}}
	if got := store.defaultHistoryPath(); got != chats {
		t.Fatalf("expected %s, got %s", chats, got)
	}
	t.Setenv("CUTEJ_CHATS_DIR", filepath.Join(home, "env-chats"))
	if got := store.defaultHistoryPath(); got != filepath.Join(home, "env-chats") {
		t.Fatalf("env should win, got %s", got)
	}
}

// writeJWTFiles 在 home 下写入一对本地 JWT 凭据，模拟 Desktop 的数据目录布局。
func writeJWTFiles(t *testing.T, home string) {
	t.Helper()
	identityDir := makeDir(t, home, ".desktop", "secrets", "local-jwt")
	if err := os.WriteFile(filepath.Join(identityDir, "identity.json"), []byte("{}"), 0o600); err != nil {
		t.Fatalf("write identity: %v", err)
	}
	profileDir := makeDir(t, home, ".desktop", "state", "desktop", "local-jwt")
	if err := os.WriteFile(filepath.Join(profileDir, "profile.json"), []byte("{}"), 0o600); err != nil {
		t.Fatalf("write profile: %v", err)
	}
}

// Windows 上 Desktop 数据目录常是 <父目录>\.cutej，用户选到父目录时应自动下沉。
func TestResolveCuteJHomeDescendsIntoNestedDataDir(t *testing.T) {
	home := isolateHome(t)
	base := makeDir(t, home, "P580")
	nested := makeDir(t, base, ".cutej")
	writeJWTFiles(t, nested)
	makeDir(t, nested, "chats")

	if got := resolveCuteJHome("/root", base); got != nested {
		t.Fatalf("expected nested home %s, got %s", nested, got)
	}

	t.Setenv("CUTEJ_HOME", base)
	if got := resolveCuteJHome("/root", ""); got != nested {
		t.Fatalf("expected env parent to descend, got %s", got)
	}
}

// 已直接指向数据目录时（macOS 的 ~/.cutej）必须保持原值。
func TestResolveCuteJHomeKeepsDirectDataDir(t *testing.T) {
	home := isolateHome(t)
	direct := makeDir(t, home, ".cutej")
	writeJWTFiles(t, direct)

	if got := resolveCuteJHome("/root", direct); got != direct {
		t.Fatalf("expected direct home unchanged, got %s", got)
	}
}

func TestNormalizeCuteJHomeKeepsUnrelatedDir(t *testing.T) {
	home := isolateHome(t)
	plain := makeDir(t, home, "plain")

	if got := normalizeCuteJHome(plain); got != plain {
		t.Fatalf("expected unrelated dir unchanged, got %s", got)
	}
}

func TestSaveSettingsNormalizesParentDirectory(t *testing.T) {
	home := isolateHome(t)
	store := &Store{root: home, settingsPath: filepath.Join(home, "settings.json")}
	base := makeDir(t, home, "P580")
	nested := makeDir(t, base, ".cutej")
	writeJWTFiles(t, nested)

	if err := store.SaveSettings(Settings{CuteJHome: base}); err != nil {
		t.Fatalf("save settings: %v", err)
	}
	if store.settings.CuteJHome != nested {
		t.Fatalf("expected normalized home %s, got %s", nested, store.settings.CuteJHome)
	}
}
