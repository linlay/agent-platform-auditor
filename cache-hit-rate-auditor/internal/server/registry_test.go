package server

import (
	"os"
	"path/filepath"
	"testing"
)

func writeModelYML(t *testing.T, dir, name, content string) {
	t.Helper()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(dir, name), []byte(content), 0o644); err != nil {
		t.Fatalf("write %s: %v", name, err)
	}
}

func TestParseModelYMLFull(t *testing.T) {
	info := parseModelYML([]byte(`key: th-gpt-6-luna
name: GPT-6 Luna TH
icon: chatgpt
provider: th-main
protocol: OPENAI_RESPONSES
modelId: gpt-6-luna
# 注释行
maxInputTokens: 262144
maxOutputTokens: 128000
isReasoner: true
pricing:
  currency: CNY
  unit: per_1m_tokens
  inputCacheHit: 0.07
  inputCacheMiss: 0.7
  output: 3.5
compat:
  response:
    stream:
      termination: stream-end
`))
	if info.Key != "th-gpt-6-luna" || info.Name != "GPT-6 Luna TH" {
		t.Fatalf("unexpected key/name: %+v", info)
	}
	if info.Type != "chat" {
		t.Fatalf("expected default type chat, got %q", info.Type)
	}
	if info.Provider != "th-main" || info.Protocol != "OPENAI_RESPONSES" || info.ModelID != "gpt-6-luna" {
		t.Fatalf("unexpected provider/protocol/modelId: %+v", info)
	}
	if !info.IsReasoner || info.MaxInputTokens != 262144 || info.MaxOutputTokens != 128000 {
		t.Fatalf("unexpected limits: %+v", info)
	}
	if info.Pricing == nil || info.Pricing.Currency != "CNY" || info.Pricing.InputCacheHit != 0.07 || info.Pricing.Output != 3.5 {
		t.Fatalf("unexpected pricing: %+v", info.Pricing)
	}
}

func TestParseModelYMLIgnoresNoise(t *testing.T) {
	info := parseModelYML([]byte(`# 只有注释
name: 缺少 key 的模型
pricing:
  currency: CNY
`))
	if info.Key != "" {
		t.Fatalf("expected empty key, got %q", info.Key)
	}
	if info.Name != "缺少 key 的模型" {
		t.Fatalf("expected name parsed, got %q", info.Name)
	}
	if info.Pricing == nil || info.Pricing.Currency != "CNY" {
		t.Fatalf("expected pricing currency parsed, got %+v", info.Pricing)
	}
	if info.MaxInputTokens != 0 || info.IsReasoner {
		t.Fatalf("expected zero limits for noise file: %+v", info)
	}
}

func TestParseModelYMLNonChatType(t *testing.T) {
	info := parseModelYML([]byte("key: th-text-embedding-v4\ntype: embedding\nprovider: th-main\n"))
	if info.Type != "embedding" || info.isChatModel() {
		t.Fatalf("expected embedding non-chat model, got %+v", info)
	}
}

func TestLoadModelRegistry(t *testing.T) {
	home := t.TempDir()
	dir := filepath.Join(home, "registries", "models")
	writeModelYML(t, dir, "b-model.yml", "key: b-model\nname: B\nprovider: p\n")
	writeModelYML(t, dir, "a-model.yml", "key: a-model\nname: A\nprovider: p\npricing:\n  inputCacheHit: 1\n")
	writeModelYML(t, dir, "embedding.yml", "key: emb\ntype: embedding\n")
	writeModelYML(t, dir, "broken.yml", "name: no key\n")
	writeModelYML(t, dir, "notes.txt", "key: ignored\n")

	models, meta := loadModelRegistry(home)
	if meta.Error != "" {
		t.Fatalf("unexpected meta error: %s", meta.Error)
	}
	if meta.Files != 4 || meta.Models != 3 {
		t.Fatalf("unexpected counts: %+v", meta)
	}
	if meta.Fingerprint == "" || meta.UpdatedAt == 0 {
		t.Fatalf("expected fingerprint and updatedAt: %+v", meta)
	}
	if len(models) != 3 || models[0].Key != "a-model" || models[1].Key != "b-model" || models[2].Key != "emb" {
		t.Fatalf("unexpected models order: %+v", models)
	}
	if models[0].Pricing == nil || models[0].Pricing.InputCacheHit != 1 {
		t.Fatalf("expected pricing on a-model: %+v", models[0])
	}
}

func TestLoadModelRegistryMissingDirectory(t *testing.T) {
	models, meta := loadModelRegistry(t.TempDir())
	if models != nil {
		t.Fatalf("expected no models, got %+v", models)
	}
	if meta.Error == "" {
		t.Fatalf("expected meta error for missing directory")
	}
}

func TestLoadModelRegistryFingerprintChanges(t *testing.T) {
	home := t.TempDir()
	dir := filepath.Join(home, "registries", "models")
	writeModelYML(t, dir, "a.yml", "key: a\nname: A\n")
	_, before := loadModelRegistry(home)
	writeModelYML(t, dir, "b.yml", "key: b\nname: B\n")
	models, after := loadModelRegistry(home)
	if before.Fingerprint == after.Fingerprint {
		t.Fatalf("fingerprint should change after adding yml")
	}
	if len(models) != 2 {
		t.Fatalf("expected 2 models after update, got %d", len(models))
	}
}
