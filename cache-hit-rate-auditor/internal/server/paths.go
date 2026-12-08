package server

import (
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
)

// Settings 保存用户显式指定的目录：实时探测用的数据目录与历史审计用的对话目录，两者相互独立。
type Settings struct {
	CuteJHome   string `json:"cutejHome,omitempty"`
	HistoryPath string `json:"historyPath,omitempty"`
}

// CuteJHomeCandidate 描述一个可能的数据目录及其探测结果，供界面展示与一键选择。
type CuteJHomeCandidate struct {
	Path        string `json:"path"`
	HasIdentity bool   `json:"hasIdentity"`
	HasProfile  bool   `json:"hasProfile"`
	HasRegistry bool   `json:"hasRegistry"`
	HasChats    bool   `json:"hasChats"`
}

func (c CuteJHomeCandidate) hasJWT() bool {
	return c.HasIdentity && c.HasProfile
}

func (c CuteJHomeCandidate) usable() bool {
	return c.HasIdentity || c.HasRegistry || c.HasChats
}

func jwtIdentityPath(home string) string {
	return filepath.Join(home, ".desktop", "secrets", "local-jwt", "identity.json")
}

func jwtProfilePath(home string) string {
	return filepath.Join(home, ".desktop", "state", "desktop", "local-jwt", "profile.json")
}

func (s *Store) cuteJHome() string {
	return resolveCuteJHome(s.root, s.settings.CuteJHome)
}

func (s *Store) platformBase() string {
	if value := strings.TrimSpace(os.Getenv("CUTEJ_PLATFORM_BASE")); value != "" {
		return strings.TrimRight(value, "/")
	}
	return defaultPlatformBase
}

// resolveCuteJHome 优先级：界面设置 > CUTEJ_HOME 环境变量 > 自动发现的数据目录 > 用户主目录下的 .cutej。
func resolveCuteJHome(root, override string) string {
	if value := strings.TrimSpace(override); value != "" {
		return normalizeCuteJHome(value)
	}
	if value := strings.TrimSpace(os.Getenv("CUTEJ_HOME")); value != "" {
		return normalizeCuteJHome(value)
	}
	candidates := discoverCuteJHomes()
	for _, candidate := range candidates {
		if candidate.hasJWT() {
			return candidate.Path
		}
	}
	for _, candidate := range candidates {
		if candidate.HasIdentity {
			return candidate.Path
		}
	}
	for _, candidate := range candidates {
		if candidate.usable() {
			return candidate.Path
		}
	}
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		return filepath.Join(home, ".cutej")
	}
	return root
}

const scanDepthLimit = 3
const scanEntryLimit = 400

// knownDataDirNames 是 Desktop 数据目录的常见名称；Windows 上用户可能只选到包含它的父目录。
var knownDataDirNames = []string{".cutej", ".cutej56", ".cutej_dev", ".cutej_prod", ".cutej1", "CuteJ", "cutej"}

// normalizeCuteJHome 兼容把数据目录选成父目录的情况：Desktop 通常把数据放在 <父目录>\.cutej，
// 用户可能选择 <父目录>，此时沿已知目录名下沉一层。只有当所选目录自身不含任何数据标记时才下沉，
// 已经指向数据目录（例如 macOS 的 ~/.cutej）时保持原值。
func normalizeCuteJHome(path string) string {
	value := expandHome(strings.TrimSpace(path))
	if value == "" {
		return ""
	}
	info, err := os.Stat(value)
	if err != nil || !info.IsDir() {
		return value
	}
	if inspectCuteJHome(value).usable() {
		return value
	}
	fallback := ""
	for _, name := range knownDataDirNames {
		child := filepath.Join(value, name)
		candidate := inspectCuteJHome(child)
		if candidate.hasJWT() {
			return child
		}
		if fallback == "" && candidate.usable() {
			fallback = child
		}
	}
	if fallback != "" {
		return fallback
	}
	return value
}

// skipScanNames 避免扫描体积大且与数据目录无关的目录。
var skipScanNames = map[string]bool{
	"node_modules": true,
	".git":         true,
	"cache":        true,
	"caches":       true,
	"library":      true,
	"applications": true,
	"downloads":    true,
	"movies":       true,
	"music":        true,
	"pictures":     true,
	"videos":       true,
	"temp":         true,
	"tmp":          true,
	".trash":       true,
	"trash":        true,
	// Windows 系统目录，常含已删除或无关的 .cutej 残留，扫描时跳过。
	"$recycle.bin":              true,
	"system volume information": true,
	"windows":                   true,
	"program files":             true,
	"program files (x86)":       true,
	"perflogs":                  true,
}

// discoverCuteJHomes 在各平台常见位置扫描数据目录：
// macOS/Linux 关注 ~/.cutej*，Windows 额外关注 %APPDATA% / %LOCALAPPDATA% / %PROGRAMDATA% 下名称含 cutej 的目录，
// 并对用户主目录与这些根目录做有限深度的扫描，避免漏掉嵌套安装位置。
func discoverCuteJHomes() []CuteJHomeCandidate {
	seen := map[string]bool{}
	found := []CuteJHomeCandidate{}
	visited := 0
	add := func(path string) {
		if path == "" {
			return
		}
		clean := filepath.Clean(path)
		key := clean
		if runtime.GOOS == "windows" {
			key = strings.ToLower(clean)
		}
		if seen[key] {
			return
		}
		seen[key] = true
		candidate := inspectCuteJHome(clean)
		if candidate.usable() {
			found = append(found, candidate)
		}
	}
	var scan func(base string, depth int)
	scan = func(base string, depth int) {
		if base == "" || depth < 0 || visited >= scanEntryLimit {
			return
		}
		entries, err := os.ReadDir(base)
		if err != nil {
			return
		}
		for _, entry := range entries {
			if visited >= scanEntryLimit {
				return
			}
			if !entry.IsDir() {
				continue
			}
			name := strings.ToLower(entry.Name())
			if skipScanNames[name] {
				continue
			}
			visited++
			child := filepath.Join(base, entry.Name())
			add(child)
			if depth > 0 {
				scan(child, depth-1)
			}
		}
	}

	if home, err := os.UserHomeDir(); err == nil && home != "" {
		for _, name := range knownDataDirNames {
			add(filepath.Join(home, name))
		}
		add(home)
		scan(home, scanDepthLimit)
	}
	for _, key := range []string{"APPDATA", "LOCALAPPDATA", "PROGRAMDATA"} {
		base := strings.TrimSpace(os.Getenv(key))
		if base == "" {
			continue
		}
		for _, name := range []string{"CuteJ", "cutej", ".cutej", "CuteJ Desktop"} {
			add(filepath.Join(base, name))
		}
		scan(base, scanDepthLimit)
	}
	if runtime.GOOS == "windows" {
		for letter := 'A'; letter <= 'Z'; letter++ {
			root := string(letter) + `:\`
			if info, err := os.Stat(root); err != nil || !info.IsDir() {
				continue
			}
			for _, name := range []string{"CuteJ", "cutej", ".cutej"} {
				add(filepath.Join(root, name))
			}
			scan(root, 2)
		}
	}
	sort.SliceStable(found, func(i, j int) bool {
		if found[i].hasJWT() != found[j].hasJWT() {
			return found[i].hasJWT()
		}
		if found[i].HasIdentity != found[j].HasIdentity {
			return found[i].HasIdentity
		}
		if found[i].HasRegistry != found[j].HasRegistry {
			return found[i].HasRegistry
		}
		return found[i].Path < found[j].Path
	})
	return found
}

func inspectCuteJHome(path string) CuteJHomeCandidate {
	candidate := CuteJHomeCandidate{Path: path}
	candidate.HasIdentity = fileExists(jwtIdentityPath(path))
	candidate.HasProfile = fileExists(jwtProfilePath(path))
	if info, err := os.Stat(filepath.Join(path, "registries", "models")); err == nil && info.IsDir() {
		candidate.HasRegistry = true
	}
	if info, err := os.Stat(filepath.Join(path, "chats")); err == nil && info.IsDir() {
		candidate.HasChats = true
	}
	return candidate
}

func isCuteJHome(path string) bool {
	return inspectCuteJHome(path).usable()
}

// expandHome 支持 ~ 开头的路径，Windows 下同时接受 ~/ 与 ~\。
func expandHome(path string) string {
	value := strings.TrimSpace(path)
	if value != "~" && !strings.HasPrefix(value, "~/") && !strings.HasPrefix(value, `~\`) {
		return value
	}
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return value
	}
	rest := strings.TrimLeft(value[1:], `/\`)
	if rest == "" {
		return home
	}
	return filepath.Join(home, rest)
}

func (s *Store) defaultHistoryPath() string {
	return defaultHistoryPathFor(s.cuteJHome(), s.root)
}

func defaultHistoryPathFor(home, root string) string {
	if value := strings.TrimSpace(os.Getenv("CUTEJ_CHATS_DIR")); value != "" {
		return expandHome(value)
	}
	if resolved := resolveHistoryDir(home); resolved != "" {
		return resolved
	}
	if userHome, err := os.UserHomeDir(); err == nil && userHome != "" {
		return filepath.Join(userHome, ".cutej", "chats")
	}
	return filepath.Join(root, "chats")
}

// resolveHistoryDir 兼容两种选择：数据目录（含 chats 子目录）或直接选择的 chats 目录。
func resolveHistoryDir(path string) string {
	value := expandHome(strings.TrimSpace(path))
	if value == "" {
		return ""
	}
	if info, err := os.Stat(filepath.Join(value, "chats")); err == nil && info.IsDir() {
		return filepath.Join(value, "chats")
	}
	return value
}
