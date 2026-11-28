package audit

func ImportProfiles() []Case {
	store := "docs/会话存储与回放.md § 上下文压缩 checkpoint · docs/API与协议.md § /api/compact"
	return []Case{
		{ID: "import-l2", Title: "会话历史 L2 · 通用取证", Group: "会话导入", Source: store, Scenario: "import", Matrix: []Rule{
			{ID: "checkpoint", Title: "最后一个有效 checkpoint 为 v4", Artifact: "after", Where: map[string]any{"/_type": "compact.checkpoint"}, PickLast: true, Pointer: "/version", Op: "eq", Want: float64(4)},
			{ID: "physical", Title: "原始前缀与连续尾部保持完整", Artifact: "after", Op: "physical", Want: "before"},
			{ID: "backup", Title: "备份与压缩前文件逐字节一致", Artifact: "backup", Op: "sameBytes", Want: "before"},
			{ID: "cold", Title: "冷启动回读与提交后文件逐字节一致", Artifact: "cold", Op: "sameBytes", Want: "after"},
			{ID: "terminal", Title: "压缩最终响应为 completed", Artifact: "receipt", Pointer: "/body/data/status", Op: "eq", Want: "completed"},
			{ID: "event-id", Title: "最后一条公开完成事件与最新 checkpoint 同一 compactId", Artifact: "events", Pick: "/data/events/*", Where: map[string]any{"/type": "context.compact.complete", "/level": "summary"}, PickLast: true, Pointer: "/compactId", Op: "same",
				Want: map[string]any{"artifact": "after", "where": map[string]any{"/_type": "compact.checkpoint"}, "pointer": "/compactId", "last": true}},
			{ID: "summary-once", Title: "提供的目标压缩发生一次摘要请求", Artifact: "summary", Pick: "/*", Op: "count", Want: float64(1)},
			{ID: "summary-no-tools", Title: "该摘要请求未携带工具", Artifact: "summary", Pick: "/*", Pointer: "/body/tools", Op: "count", Want: float64(0)},
			{ID: "actual-resume", Title: "公开请求之后的模型投影使用最新 checkpoint 与 user 角色", Artifact: "resume", Pick: "/0/body/messages/1", Op: "checkpointProjection", Want: "after"},
			{ID: "system", Title: "业务 system 与压缩前请求的 system 一致", Artifact: "resume", Pointer: "/0/body/messages/0/content", Op: "same",
				Want: map[string]any{"artifact": "seed", "pointer": "/0/body/messages/0/content"}},
		}},
		{ID: "import-l1", Title: "会话历史 L1 · 通用取证", Group: "会话导入", Source: store, Scenario: "import", Matrix: []Rule{
			{ID: "l1-physical", Title: "L1 只更新原记录的分类标记", Artifact: "after", Op: "l1Physical", Want: "before"},
			{ID: "l1-backup", Title: "备份保留全部原文", Artifact: "backup", Op: "sameBytes", Want: "before"},
			{ID: "l1-terminal", Title: "目标压缩终态声明 L1", Artifact: "receipt", Pointer: "/body/data/level", Op: "eq", Want: "l1_tools"},
			{ID: "l1-no-summary", Title: "捕获确认零摘要请求", Artifact: "summary", Pick: "/*", Op: "count", Want: float64(0)},
			{ID: "l1-resume", Title: "已捕获下一次业务模型请求", Artifact: "resume", Pick: "/*", Op: "count", Want: float64(1)},
		}},
	}
}
