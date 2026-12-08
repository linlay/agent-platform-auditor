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
	efforts := normalizeEfforts(request.ReasoningEfforts)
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
		rates, source := s.cumulativeHitRates()
		home := s.cuteJHome()
		base := s.platformBase()
		partial := &LiveReport{
			PlatformBase:     base,
			ChatMode:         chatMode,
			Message:          message,
			CumulativeSource: source,
			StartedAt:        time.Now().UnixMilli(),
			Models:           []LiveModelResult{},
		}
		updatePartial := func(total int, result LiveModelResult) {
			s.mu.Lock()
			defer s.mu.Unlock()
			if rate, ok := lookupCumulative(rates, result.ModelKey, result.ReasoningEffort); ok {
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
		report, err := runLiveProbe(home, base, message, request.Only, chatMode, chatToken, efforts, updatePartial)
		s.mu.Lock()
		defer s.mu.Unlock()
		if report != nil {
			report.CumulativeSource = source
			for index := range report.Models {
				if rate, ok := lookupCumulative(rates, report.Models[index].ModelKey, report.Models[index].ReasoningEffort); ok {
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

// cumulativeHitRates 选取与当前历史审计目录一致、且有模型数据的那次历史审计作为累计命中率来源；
// 若没有匹配的历史审计，则回退到最近一次有数据的历史审计，并标记 matched=false。
func (s *Store) cumulativeHitRates() (map[string]float64, *CumulativeSource) {
	currentPath := s.historyAuditPath("")
	s.mu.RLock()
	defer s.mu.RUnlock()
	var fallback map[string]float64
	var fallbackSource *CumulativeSource
	for index := len(s.runs) - 1; index >= 0; index-- {
		run := s.runs[index]
		if run.TestID != "__history__" || run.Report == nil || len(run.Report.Models) == 0 {
			continue
		}
		rates := map[string]float64{}
		count := 0
		for _, model := range run.Report.Models {
			key := strings.ToLower(strings.TrimSpace(model.ModelKey))
			if key == "" || key == "unknown" {
				continue
			}
			rates[cumulativeKey(key, model.ReasoningEffort)] = model.HitRate
			count++
		}
		if count == 0 {
			continue
		}
		source := &CumulativeSource{
			RunID:      run.ID,
			Path:       run.Target,
			FinishedAt: run.FinishedAt,
			Models:     count,
		}
		if run.Target != "" && run.Target == currentPath {
			source.Matched = true
			return rates, source
		}
		if fallback == nil {
			fallback = rates
			fallbackSource = source
		}
	}
	if fallback != nil {
		return fallback, fallbackSource
	}
	return map[string]float64{}, nil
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

// defaultReasoningEfforts 是平台支持的思考强度；实时探测会对每个模型的全部强度各跑一轮。
var defaultReasoningEfforts = []string{"NONE", "LOW", "MEDIUM", "HIGH", "XHIGH", "MAX"}

// liveProbeConcurrency 控制同时进行的探测数量；超过 15 并发容易触发平台 database is locked (SQLITE_BUSY)。
const liveProbeConcurrency = 15

func normalizeEfforts(values []string) []string {
	if len(values) == 0 {
		out := make([]string, len(defaultReasoningEfforts))
		copy(out, defaultReasoningEfforts)
		return out
	}
	seen := map[string]bool{}
	out := make([]string, 0, len(values))
	for _, value := range values {
		effort := strings.ToUpper(strings.TrimSpace(value))
		if effort == "" || seen[effort] {
			continue
		}
		seen[effort] = true
		out = append(out, effort)
	}
	if len(out) == 0 {
		out = append(out, defaultReasoningEfforts...)
	}
	return out
}

func cumulativeKey(modelKey, effort string) string {
	return strings.ToLower(strings.TrimSpace(modelKey)) + "\x00" + strings.ToUpper(strings.TrimSpace(effort))
}

// lookupCumulative 先按“模型+思考强度”匹配历史；旧数据没有强度时回退到模型级汇总。
func lookupCumulative(rates map[string]float64, modelKey, effort string) (float64, bool) {
	if rate, ok := rates[cumulativeKey(modelKey, effort)]; ok {
		return rate, true
	}
	if rate, ok := rates[cumulativeKey(modelKey, "")]; ok {
		return rate, true
	}
	return 0, false
}

func runLiveProbe(home, base, message string, only []string, chatMode, chatToken string, efforts []string, progress func(total int, result LiveModelResult)) (*LiveReport, error) {
	token, err := loadLocalJWT(home)
	if err != nil {
		return nil, err
	}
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
	results := make([]LiveModelResult, 0, len(selected)*len(efforts))
	client := &http.Client{Timeout: 10 * time.Minute}
	total := len(selected) * len(efforts)
	// 限制并发，避免同时打到平台数据库触发 SQLITE_BUSY。
	slots := make(chan struct{}, liveProbeConcurrency)
	var wg sync.WaitGroup
	var mu sync.Mutex
	for _, model := range selected {
		for _, effort := range efforts {
			wg.Add(1)
			go func(model modelOption, effort string) {
				defer wg.Done()
				slots <- struct{}{}
				result := probeModelWithClient(client, base, token, model, message, chatMode, chatToken, effort)
				<-slots
				mu.Lock()
				results = append(results, result)
				mu.Unlock()
				if progress != nil {
					progress(total, result)
				}
			}(model, effort)
		}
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
	var average float64
	for _, model := range report.Models {
		average += model.HitRate
	}
	if len(report.Models) > 0 {
		report.Summary.AverageHitRate = average / float64(len(report.Models))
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

func probeModel(base, token string, model modelOption, message, chatMode, chatToken, effort string) LiveModelResult {
	return probeModelWithClient(&http.Client{Timeout: 10 * time.Minute}, base, token, model, message, chatMode, chatToken, effort)
}

func probeModelWithClient(client *http.Client, base, token string, model modelOption, message, chatMode, chatToken, effort string) LiveModelResult {
	chatID := liveChatID(model.Key+"@"+effort, normalizeChatMode(chatMode), chatToken)
	result := LiveModelResult{ModelKey: model.Key, ReasoningEffort: effort, ChatID: chatID, Status: "error"}
	fullMessage := fmt.Sprintf("【%s/%s】%s", model.Key, effort, message)
	first, err := queryModel(client, base, token, model.Key, effort, chatID, fullMessage)
	if err != nil {
		result.Error = err.Error()
		return result
	}
	second, err := queryModel(client, base, token, model.Key, effort, chatID, fullMessage)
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

func queryModel(client *http.Client, base, token, modelKey, effort, chatID, message string) (LiveUsage, error) {
	payload := map[string]any{
		"agentKey":     "cutej",
		"chatId":       chatID,
		"message":      message,
		"stream":       false,
		"includeUsage": true,
		"model": map[string]any{
			"key":             modelKey,
			"reasoningEffort": effort,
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
	identityPath := jwtIdentityPath(root)
	profilePath := jwtProfilePath(root)
	identityData, err := os.ReadFile(identityPath)
	if err != nil {
		return "", fmt.Errorf("数据目录 %s 缺少本地凭据 identity.json：%w", root, err)
	}
	profileData, err := os.ReadFile(profilePath)
	if err != nil {
		return "", fmt.Errorf("数据目录 %s 缺少本地凭据 profile.json：%w", root, err)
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
