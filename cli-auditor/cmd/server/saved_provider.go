package main

import (
	"encoding/json"
	"errors"
	"net/url"
	"os"
	"path/filepath"
	"strings"

	"cli-auditor/internal/audit"
	"gopkg.in/yaml.v3"
)

// The ignored project file selects a model. The key stays in the user's registry.
type providerReference struct {
	RegistryDir  string `json:"registryDir"`
	ModelFile    string `json:"modelFile"`
	ProviderFile string `json:"providerFile"`
	ModelID      string `json:"modelId"`
	EndpointPath string `json:"endpointPath"`
}

type providerSummary struct {
	Model    string `json:"model"`
	Endpoint string `json:"endpoint"`
}

func loadSavedProvider(root string) (providerInput, error) {
	var result providerInput
	data, err := os.ReadFile(filepath.Join(root, "provider.local.json"))
	if err != nil {
		return result, err
	}
	var ref providerReference
	if json.Unmarshal(data, &ref) != nil || !filepath.IsAbs(ref.RegistryDir) {
		return result, errors.New("请检查 provider.local.json 的 registryDir 和 modelFile")
	}
	var model struct {
		Provider string
		Protocol string
		ModelID  string `yaml:"modelId"`
	}
	if ref.ModelFile != "" {
		if !audit.ValidID(ref.ModelFile) || ref.ProviderFile != "" || ref.ModelID != "" || ref.EndpointPath != "" {
			return result, errors.New("modelFile 配置不能与直接指定的模型混用")
		}
		if err := readRegistryYAML(ref.RegistryDir, "models", ref.ModelFile, &model); err != nil {
			return result, err
		}
	} else {
		model.Provider, model.ModelID, model.Protocol = ref.ProviderFile, ref.ModelID, "OPENAI"
		if ref.EndpointPath != "" && (!strings.HasPrefix(ref.EndpointPath, "/") || strings.HasPrefix(ref.EndpointPath, "//") || strings.ContainsAny(ref.EndpointPath, "?#\\") || strings.Contains(ref.EndpointPath, "://")) {
			return result, errors.New("endpointPath 必须是 Provider 下的请求路径")
		}
	}
	if model.Protocol != "OPENAI" || !audit.ValidID(model.Provider) {
		return result, errors.New("本机模型需使用 OPENAI 协议且具有有效的 Provider")
	}
	var provider struct {
		Key       string
		BaseURL   string `yaml:"baseUrl"`
		APIKey    string `yaml:"apiKey"`
		Protocols map[string]struct {
			BaseURL      string `yaml:"baseUrl"`
			EndpointPath string `yaml:"endpointPath"`
		}
	}
	if err := readRegistryYAML(ref.RegistryDir, "providers", model.Provider, &provider); err != nil {
		return result, err
	}
	if provider.Key != model.Provider {
		return result, errors.New("本机模型引用的 Provider 与配置文件不匹配")
	}
	protocol := provider.Protocols[model.Protocol]
	base := provider.BaseURL
	if protocol.BaseURL != "" {
		base = protocol.BaseURL
	}
	path := protocol.EndpointPath
	if ref.EndpointPath != "" {
		path = ref.EndpointPath
	}
	if path == "" {
		path = "/v1/chat/completions"
	}
	endpoint, err := url.JoinPath(base, path)
	if err != nil {
		return result, errors.New("本机 Provider 地址无效")
	}
	result = providerInput{Model: strings.TrimSpace(model.ModelID), Endpoint: endpoint, APIKey: strings.TrimSpace(provider.APIKey)}
	if _, err = result.validate(); err != nil {
		return providerInput{}, err
	}
	return result, nil
}

func readRegistryYAML(registry, dir, name string, dest any) error {
	data, err := os.ReadFile(filepath.Join(registry, dir, name+".yml"))
	if err != nil {
		return errors.New("无法读取本机注册表的 " + dir + "/" + name + ".yml")
	}
	// Parser errors may contain a scalar from the credential file.
	if yaml.Unmarshal(data, dest) != nil {
		return errors.New("本机注册表 YAML 格式无效")
	}
	return nil
}

func (s *server) savedProviderStatus() (*providerSummary, string) {
	p, err := loadSavedProvider(s.root)
	if errors.Is(err, os.ErrNotExist) {
		return nil, ""
	}
	if err != nil {
		return nil, "本机 Provider 配置不可用"
	}
	return &providerSummary{p.Model, p.Endpoint}, ""
}
