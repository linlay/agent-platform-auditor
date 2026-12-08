package server

import (
	"time"

	"cache-hit-rate-auditor/internal/audit"
)

func (s *Store) RunHistoryAudit(request HistoryRequest) (RunRecord, error) {
	path := s.historyAuditPath(request.Path)
	started := time.Now()
	record := RunRecord{
		ID:        time.Now().Format("20060102-150405.000") + "-history-" + shortID(),
		TestID:    "__history__",
		TestName:  "全部历史缓存命中率",
		Target:    path,
		StartedAt: started.UnixMilli(),
		Status:    "error",
	}
	files, err := audit.CollectFiles([]string{path}, 0)
	if err != nil {
		record.FinishedAt = time.Now().UnixMilli()
		record.Error = err.Error()
		return record, err
	}
	report := audit.Run(files)
	report.StartedAt = started.UnixMilli()
	report.FinishedAt = time.Now().UnixMilli()
	record.Report = report
	record.FinishedAt = report.FinishedAt
	if report.Summary.Errors > 0 || report.Summary.Warnings > 0 {
		record.Status = "failed"
	} else {
		record.Status = "passed"
	}
	s.mu.Lock()
	s.runs = append(s.runs, record)
	s.mu.Unlock()
	if err := s.saveRuns(); err != nil {
		return record, err
	}
	return record, nil
}
