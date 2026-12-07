package server

import (
	"bytes"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const defaultPlatformBase = "http://127.0.0.1:17078"

const defaultLiveMessage = "测试缓存，不需要回答，直接给结果 OK"

const (
	chatModeReuse = "reuse"
	chatModeNew   = "new"
)

func normalizeChatMode(mode string) string {
	if strings.TrimSpace(mode) == chatModeNew {
		return chatModeNew
	}
	return chatModeReuse
}

func liveChatID(modelKey, mode, token string) string {
	base := "cache-hit-auditor-" + shortHash(modelKey)
	if mode == chatModeNew && token != "" {
		return base + "-" + token
	}
	return base
}

type desktopJWTIdentity struct {
	Version    int    `json:"version"`
	InstallID  string `json:"installId"`
	DeviceID   string `json:"deviceId"`
	Issuer     string `json:"issuer"`
	Subject    string `json:"subject"`
	PrivateKey string `json:"privateKey"`
}

type desktopJWTProfile struct {
	Version  int    `json:"version"`
	KeyID    string `json:"kid"`
	Issuer   string `json:"issuer"`
	Subject  string `json:"subject"`
	Audience string `json:"audience"`
	DeviceID string `json:"deviceId"`
}

func (s *Store) RunLiveProbe(request LiveRequest) (RunRecord, error) {
	message := strings.TrimSpace(request.Message)
	if message == "" {
		message = defaultLiveMessage
	}
	chatMode := normalizeChatMode(request.ChatMode)
	chatToken := shortID()
	started := time.Now()
	record := RunRecord{
		ID:        time.Now().Format("20060102-150405.000") + "-live-" + shortID(),
		TestID:    "__live_probe__",
		TestName:  "全部模型缓存探测",
		StartedAt: started.UnixMilli(),
		Status:    "running",
	}
	s.mu.Lock()
	s.runs = append(s.runs, record)
	s.mu.Unlock()
	if err := s.saveRuns(); err != nil {
		return record, err
	}
	go func() {
		rates := s.cumulativeHitRates()
		partial := &LiveReport{
			PlatformBase: defaultPlatformBase,
			ChatMode:     chatMode,
			Message:      message,
			StartedAt:    time.Now().UnixMilli(),
			Models:       []LiveModelResult{},
		}
		updatePartial := func(total int, result LiveModelResult) {
			s.mu.Lock()
			defer s.mu.Unlock()
			if rate, ok := rates[result.ModelKey]; ok {
				result.CumulativeHitRate = rate
				result.CumulativePresent = true
			}
			partial.Models = append(partial.Models, result)
			partial.Summary.Models = total
			partial.Summary.Passed = 0
			partial.Summary.Failed = 0
			partial.Summary.Errors = 0
			var totalRate float64
			for _, item := range partial.Models {
				totalRate += item.HitRate
				switch item.Status {
				case "passed":
					partial.Summary.Passed++
				case "failed":
					partial.Summary.Failed++
				default:
					partial.Summary.Errors++
				}
			}
			if len(partial.Models) > 0 {
				partial.Summary.AverageHitRate = totalRate / float64(len(partial.Models))
			}
			s.updateRunLive(record.ID, partial, "running", "")
			_ = s.saveRuns()
		}
		report, err := runLiveProbe(s.root, message, request.Only, chatMode, chatToken, updatePartial)
		s.mu.Lock()
		defer s.mu.Unlock()
		if report != nil {
			for index := range report.Models {
				if rate, ok := rates[report.Models[index].ModelKey]; ok {
					report.Models[index].CumulativeHitRate = rate
					report.Models[index].CumulativePresent = true
				}
			}
		}
		status := "passed"
		if err != nil {
			status = "error"
		} else if report != nil && (report.Summary.Errors > 0 || report.Summary.Failed > 0) {
			status = "failed"
		}
		s.updateRunLive(record.ID, report, status, errString(err))
		_ = s.saveRuns()
	}()
	return record, nil
}

func (s *Store) cumulativeHitRates() map[string]float64 {
	s.mu.RLock()
	defer s.mu.RUnlock()
	for index := len(s.runs) - 1; index >= 0; index-- {
		run := s.runs[index]
		if run.TestID != "__history__" || run.Report == nil {
			continue
		}
		out := map[string]float64{}
		for _, model := range run.Report.Models {
			out[model.ModelKey] = model.HitRate
		}
		return out
	}
	return map[string]float64{}
}

func (s *Store) updateRunLive(id string, live *LiveReport, status, errorMessage string) {
	for index := range s.runs {
		if s.runs[index].ID == id {
			updated := &s.runs[index]
			updated.Live = live
			updated.Status = status
			updated.Error = errorMessage
			updated.FinishedAt = time.Now().UnixMilli()
			return
		}
	}
}

func errString(err error) string {
	if err == nil {
		return ""
	}
	return err.Error()
}

func runLiveProbe(root, message string, only []string, chatMode, chatToken string, progress func(total int, result LiveModelResult)) (*LiveReport, error) {
	token, err := loadLocalJWT(localCuteJHome(root))
	if err != nil {
		return nil, err
	}
	base := defaultPlatformBase
	models, err := fetchModelOptions(base, token)
	if err != nil {
		return nil, err
	}
	report := &LiveReport{
		PlatformBase: base,
		ChatMode:     chatMode,
		Message:      message,
		StartedAt:    time.Now().UnixMilli(),
		Models:       []LiveModelResult{},
	}
	selected := make([]modelOption, 0, len(models))
	for _, model := range models {
		if len(only) == 0 || containsString(only, model.Key) {
			selected = append(selected, model)
		}
	}
	results := make([]LiveModelResult, len(selected))
	client := &http.Client{Timeout: 10 * time.Minute}
	var wg sync.WaitGroup
	for index, model := range selected {
		wg.Add(1)
		go func(index int, model modelOption) {
			defer wg.Done()
			result := probeModelWithClient(client, base, token, model, message, chatMode, chatToken)
			results[index] = result
			if progress != nil {
				progress(len(selected), result)
			}
		}(index, model)
	}
	wg.Wait()
	report.Models = results
	for _, result := range report.Models {
		switch result.Status {
		case "passed":
			report.Summary.Passed++
		case "failed":
			report.Summary.Failed++
		default:
			report.Summary.Errors++
		}
	}
	report.Summary.Models = len(report.Models)
	var total float64
	for _, model := range report.Models {
		total += model.HitRate
	}
	if len(report.Models) > 0 {
		report.Summary.AverageHitRate = total / float64(len(report.Models))
	}
	report.FinishedAt = time.Now().UnixMilli()
	return report, nil
}

func containsString(values []string, target string) bool {
	for _, value := range values {
		if value == target {
			return true
		}
	}
	return false
}

func localCuteJHome(root string) string {
	if value := strings.TrimSpace(os.Getenv("CUTEJ_HOME")); value != "" {
		return value
	}
	home, err := os.UserHomeDir()
	if err == nil {
		candidates := []string{
			filepath.Join(home, ".cutej"),
			filepath.Join(home, ".cutej56"),
			filepath.Join(home, ".cutej_dev"),
		}
		for _, candidate := range candidates {
			if fileExists(filepath.Join(candidate, ".desktop", "secrets", "local-jwt", "identity.json")) {
				return candidate
			}
		}
		if home != "" {
			return filepath.Join(home, ".cutej")
		}
	}
	return root
}

func fileExists(path string) bool {
	_, err := os.Stat(path)
	return err == nil
}

type modelOption struct {
	Key string `json:"key"`
}

func fetchModelOptions(base, token string) ([]modelOption, error) {
	request, err := http.NewRequest(http.MethodGet, base+"/api/model-options", nil)
	if err != nil {
		return nil, err
	}
	request.Header.Set("Authorization", "Bearer "+token)
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(response.Body, 4096))
		return nil, fmt.Errorf("model-options status %d: %s", response.StatusCode, strings.TrimSpace(string(body)))
	}
	var envelope struct {
		Code int `json:"code"`
		Data struct {
			Models []modelOption `json:"models"`
		} `json:"data"`
	}
	if err := json.NewDecoder(response.Body).Decode(&envelope); err != nil {
		return nil, err
	}
	if envelope.Code != 0 {
		return nil, fmt.Errorf("model-options code %d", envelope.Code)
	}
	return envelope.Data.Models, nil
}

func probeModel(base, token string, model modelOption, message, chatMode, chatToken string) LiveModelResult {
	return probeModelWithClient(&http.Client{Timeout: 10 * time.Minute}, base, token, model, message, chatMode, chatToken)
}

func probeModelWithClient(client *http.Client, base, token string, model modelOption, message, chatMode, chatToken string) LiveModelResult {
	chatID := liveChatID(model.Key, normalizeChatMode(chatMode), chatToken)
	result := LiveModelResult{ModelKey: model.Key, ChatID: chatID, Status: "error"}
	fullMessage := fmt.Sprintf("【%s】%s", model.Key, message)
	first, err := queryModel(client, base, token, model.Key, chatID, fullMessage)
	if err != nil {
		result.Error = err.Error()
		return result
	}
	second, err := queryModel(client, base, token, model.Key, chatID, fullMessage)
	if err != nil {
		result.Error = err.Error()
		return result
	}
	result.First = first
	result.Second = second
	if second.PromptTokens > 0 {
		result.HitRate = float64(second.CacheHitTokens) / float64(second.PromptTokens)
	}
	if second.Present && second.CacheHitTokens > 0 {
		result.Status = "passed"
	} else if second.Present {
		result.Status = "failed"
	}
	return result
}

func queryModel(client *http.Client, base, token, modelKey, chatID, message string) (LiveUsage, error) {
	payload := map[string]any{
		"agentKey":     "cutej",
		"chatId":       chatID,
		"message":      message,
		"stream":       false,
		"includeUsage": true,
		"model": map[string]any{
			"key":             modelKey,
			"reasoningEffort": "NONE",
		},
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return LiveUsage{}, err
	}
	request, err := http.NewRequest(http.MethodPost, base+"/api/query", bytes.NewReader(body))
	if err != nil {
		return LiveUsage{}, err
	}
	request.Header.Set("Authorization", "Bearer "+token)
	request.Header.Set("Content-Type", "application/json")
	response, err := client.Do(request)
	if err != nil {
		return LiveUsage{}, err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		raw, _ := io.ReadAll(io.LimitReader(response.Body, 4096))
		return LiveUsage{}, fmt.Errorf("query status %d: %s", response.StatusCode, strings.TrimSpace(string(raw)))
	}
	var envelope struct {
		Code int `json:"code"`
		Data struct {
			Usage map[string]any `json:"usage"`
		} `json:"data"`
	}
	if err := json.NewDecoder(response.Body).Decode(&envelope); err != nil {
		return LiveUsage{}, err
	}
	if envelope.Code != 0 {
		return LiveUsage{}, fmt.Errorf("query code %d", envelope.Code)
	}
	return liveUsageFromMap(envelope.Data.Usage), nil
}

func liveUsageFromMap(usage map[string]any) LiveUsage {
	if len(usage) == 0 {
		return LiveUsage{}
	}
	out := LiveUsage{
		PromptTokens: intValue(usage["promptTokens"]),
		Present:      true,
	}
	details := mapValue(usage["promptTokensDetails"])
	if value, ok := details["cacheHitTokens"]; ok {
		out.CacheHitTokens = intValue(value)
	}
	if value, ok := details["cacheMissTokens"]; ok {
		out.CacheMissTokens = intValue(value)
	} else if out.PromptTokens > out.CacheHitTokens {
		out.CacheMissTokens = out.PromptTokens - out.CacheHitTokens
	}
	return out
}

func loadLocalJWT(root string) (string, error) {
	identityPath := filepath.Join(root, ".desktop", "secrets", "local-jwt", "identity.json")
	profilePath := filepath.Join(root, ".desktop", "state", "desktop", "local-jwt", "profile.json")
	identityData, err := os.ReadFile(identityPath)
	if err != nil {
		return "", fmt.Errorf("read local jwt identity: %w", err)
	}
	profileData, err := os.ReadFile(profilePath)
	if err != nil {
		return "", fmt.Errorf("read local jwt profile: %w", err)
	}
	var identity desktopJWTIdentity
	if err := json.Unmarshal(identityData, &identity); err != nil {
		return "", err
	}
	var profile desktopJWTProfile
	if err := json.Unmarshal(profileData, &profile); err != nil {
		return "", err
	}
	block, _ := pem.Decode([]byte(identity.PrivateKey))
	if block == nil {
		return "", fmt.Errorf("invalid local jwt private key")
	}
	key, err := x509.ParsePKCS8PrivateKey(block.Bytes)
	if err != nil {
		return "", err
	}
	rsaKey, ok := key.(*rsa.PrivateKey)
	if !ok {
		return "", fmt.Errorf("local jwt key is not rsa")
	}
	now := time.Now().Unix()
	header := map[string]any{"alg": "RS256", "typ": "JWT", "kid": profile.KeyID}
	payload := map[string]any{
		"sub":       profile.Subject,
		"iss":       profile.Issuer,
		"aud":       profile.Audience,
		"device_id": profile.DeviceID,
		"scope":     "app",
		"iat":       now,
		"exp":       now + 300,
	}
	signingInput := encodeJWTJSON(header) + "." + encodeJWTJSON(payload)
	digest := sha256.Sum256([]byte(signingInput))
	signature, err := rsa.SignPKCS1v15(rand.Reader, rsaKey, crypto.SHA256, digest[:])
	if err != nil {
		return "", err
	}
	return signingInput + "." + base64.RawURLEncoding.EncodeToString(signature), nil
}

func encodeJWTJSON(value any) string {
	data, _ := json.Marshal(value)
	return base64.RawURLEncoding.EncodeToString(data)
}

func shortHash(value string) string {
	sum := sha256.Sum256([]byte(value))
	return base64.RawURLEncoding.EncodeToString(sum[:8])
}

func intValue(value any) int {
	switch typed := value.(type) {
	case int:
		return typed
	case int64:
		return int(typed)
	case float64:
		return int(typed)
	case json.Number:
		parsed, _ := typed.Int64()
		return int(parsed)
	default:
		return 0
	}
}

func mapValue(value any) map[string]any {
	out, _ := value.(map[string]any)
	return out
}
