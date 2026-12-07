package server

import (
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
)

// ModelPricing 只保留缓存审计关心的价格字段，来源为 registries/models/*.yml 的 pricing 块。
type ModelPricing struct {
	Currency       string  `json:"currency,omitempty"`
	Unit           string  `json:"unit,omitempty"`
	InputCacheHit  float64 `json:"inputCacheHit,omitempty"`
	InputCacheMiss float64 `json:"inputCacheMiss,omitempty"`
	Output         float64 `json:"output,omitempty"`
}

type ModelInfo struct {
	Key               string        `json:"key"`
	Name              string        `json:"name,omitempty"`
	Type              string        `json:"type,omitempty"`
	Provider          string        `json:"provider,omitempty"`
	Protocol          string        `json:"protocol,omitempty"`
	ModelID           string        `json:"modelId,omitempty"`
	IsReasoner        bool          `json:"isReasoner,omitempty"`
	MaxInputTokens    int           `json:"maxInputTokens,omitempty"`
	MaxOutputTokens   int           `json:"maxOutputTokens,omitempty"`
	Pricing           *ModelPricing `json:"pricing,omitempty"`
	Source            string        `json:"source,omitempty"`
	PlatformAvailable bool          `json:"platformAvailable"`
	UpdatedAt         int64         `json:"updatedAt,omitempty"`
}

type RegistryMeta struct {
	Directory   string `json:"directory,omitempty"`
	Files       int    `json:"files"`
	Models      int    `json:"models"`
	Fingerprint string `json:"fingerprint,omitempty"`
	UpdatedAt   int64  `json:"updatedAt,omitempty"`
	Error       string `json:"error,omitempty"`
}

type ModelOptionsResponse struct {
	Models        []ModelInfo  `json:"models"`
	Meta          RegistryMeta `json:"meta"`
	PlatformError string       `json:"platformError,omitempty"`
}

func (m ModelInfo) isChatModel() bool {
	return m.Type == "" || m.Type == "chat" || m.Type == "vl"
}

// parseModelYML 只解析模型注册表用到的标量字段与 pricing 块，其余嵌套结构（compat、headers 等）忽略。
func parseModelYML(data []byte) ModelInfo {
	var info ModelInfo
	section := ""
	for _, raw := range strings.Split(string(data), "\n") {
		line := strings.TrimRight(raw, "\r")
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || strings.HasPrefix(trimmed, "#") {
			continue
		}
		separator := strings.Index(trimmed, ":")
		if separator < 0 {
			continue
		}
		name := strings.TrimSpace(trimmed[:separator])
		value := strings.TrimSpace(trimmed[separator+1:])
		if comment := strings.Index(value, " #"); comment >= 0 {
			value = strings.TrimSpace(value[:comment])
		}
		value = strings.Trim(value, `"'`)
		indent := len(line) - len(strings.TrimLeft(line, " \t"))
		if indent == 0 {
			section = ""
			if value == "" {
				section = name
				continue
			}
			switch name {
			case "key":
				info.Key = value
			case "name":
				info.Name = value
			case "type":
				info.Type = value
			case "provider":
				info.Provider = value
			case "protocol":
				info.Protocol = value
			case "modelId":
				info.ModelID = value
			case "isReasoner":
				info.IsReasoner = value == "true"
			case "maxInputTokens":
				info.MaxInputTokens = parseInt(value)
			case "maxOutputTokens":
				info.MaxOutputTokens = parseInt(value)
			}
			continue
		}
		if section != "pricing" {
			continue
		}
		if info.Pricing == nil {
			info.Pricing = &ModelPricing{}
		}
		switch name {
		case "currency":
			info.Pricing.Currency = value
		case "unit":
			info.Pricing.Unit = value
		case "inputCacheHit":
			info.Pricing.InputCacheHit = parseFloat(value)
		case "inputCacheMiss":
			info.Pricing.InputCacheMiss = parseFloat(value)
		case "output":
			info.Pricing.Output = parseFloat(value)
		}
	}
	if info.Type == "" {
		info.Type = "chat"
	}
	return info
}

func parseInt(value string) int {
	parsed, err := strconv.Atoi(strings.TrimSpace(value))
	if err != nil {
		return 0
	}
	return parsed
}

func parseFloat(value string) float64 {
	parsed, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
	if err != nil {
		return 0
	}
	return parsed
}

// loadModelRegistry 每次调用都重新读取 yml，文件变化后无需重启即可反映最新模型数据。
func loadModelRegistry(home string) ([]ModelInfo, RegistryMeta) {
	directory := filepath.Join(home, "registries", "models")
	meta := RegistryMeta{Directory: directory}
	entries, err := os.ReadDir(directory)
	if err != nil {
		meta.Error = err.Error()
		return nil, meta
	}
	hasher := sha256.New()
	models := make([]ModelInfo, 0, len(entries))
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		extension := strings.ToLower(filepath.Ext(entry.Name()))
		if extension != ".yml" && extension != ".yaml" {
			continue
		}
		fileInfo, err := entry.Info()
		if err != nil {
			continue
		}
		data, err := os.ReadFile(filepath.Join(directory, entry.Name()))
		if err != nil {
			continue
		}
		meta.Files++
		fmt.Fprintf(hasher, "%s:%d:%d;", entry.Name(), fileInfo.Size(), fileInfo.ModTime().UnixNano())
		if modified := fileInfo.ModTime().UnixMilli(); modified > meta.UpdatedAt {
			meta.UpdatedAt = modified
		}
		parsed := parseModelYML(data)
		if parsed.Key == "" {
			continue
		}
		parsed.UpdatedAt = fileInfo.ModTime().UnixMilli()
		models = append(models, parsed)
	}
	sort.Slice(models, func(i, j int) bool { return models[i].Key < models[j].Key })
	meta.Models = len(models)
	meta.Fingerprint = base64.RawURLEncoding.EncodeToString(hasher.Sum(nil)[:12])
	return models, meta
}

// ModelOptions 合并平台 /api/model-options 与 registries/models/*.yml：
// 平台接口决定当前可用的聊天模型，yml 提供名称、供应商、协议、限额与价格等元数据。
func (s *Store) ModelOptions() ModelOptionsResponse {
	home := localCuteJHome(s.root)
	registry, meta := loadModelRegistry(home)
	byKey := make(map[string]ModelInfo, len(registry))
	for _, model := range registry {
		byKey[model.Key] = model
	}

	response := ModelOptionsResponse{Meta: meta, Models: []ModelInfo{}}
	token, tokenErr := loadLocalJWT(home)
	if tokenErr != nil {
		response.PlatformError = tokenErr.Error()
	}
	var platform []modelOption
	if tokenErr == nil {
		options, err := fetchModelOptions(defaultPlatformBase, token)
		if err != nil {
			response.PlatformError = err.Error()
		} else {
			platform = options
		}
	}

	seen := make(map[string]bool, len(platform))
	for _, option := range platform {
		if seen[option.Key] {
			continue
		}
		seen[option.Key] = true
		info := byKey[option.Key]
		info.Key = option.Key
		info.PlatformAvailable = true
		if info.Source == "" {
			if _, ok := byKey[option.Key]; ok {
				info.Source = "platform+yml"
			} else {
				info.Source = "platform"
			}
		}
		response.Models = append(response.Models, info)
	}
	for _, model := range registry {
		if seen[model.Key] || !model.isChatModel() {
			continue
		}
		model.Source = "yml"
		model.PlatformAvailable = false
		response.Models = append(response.Models, model)
	}
	return response
}
