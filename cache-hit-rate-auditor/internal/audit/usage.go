package audit

func parseUsage(raw any) Usage {
	m := mapValue(raw)
	if len(m) == 0 {
		return Usage{}
	}
	promptDetails := mapValue(m["promptTokensDetails"])
	usage := Usage{
		PromptTokens:     intValue(m["promptTokens"]),
		CompletionTokens: intValue(m["completionTokens"]),
		TotalTokens:      intValue(m["totalTokens"]),
		Present:          hasTokenUsage(m, promptDetails),
	}
	if value, ok := promptDetails["cacheHitTokens"]; ok {
		usage.CacheHitTokens = intValue(value)
		usage.HasCacheHit = true
	}
	if value, ok := promptDetails["cacheMissTokens"]; ok {
		usage.CacheMissTokens = intValue(value)
		usage.HasCacheMiss = true
	}
	if value, ok := m["cacheHitTokens"]; ok && !usage.HasCacheHit {
		usage.CacheHitTokens = intValue(value)
		usage.HasCacheHit = true
	}
	if value, ok := m["cacheMissTokens"]; ok && !usage.HasCacheMiss {
		usage.CacheMissTokens = intValue(value)
		usage.HasCacheMiss = true
	}
	return usage
}

func hasTokenUsage(m, details map[string]any) bool {
	return intValue(m["promptTokens"]) != 0 ||
		intValue(m["completionTokens"]) != 0 ||
		intValue(m["totalTokens"]) != 0 ||
		hasUsageField(details, "cacheHitTokens") ||
		hasUsageField(details, "cacheMissTokens")
}

func hasUsageField(m map[string]any, key string) bool {
	if m == nil {
		return false
	}
	_, ok := m[key]
	return ok
}
