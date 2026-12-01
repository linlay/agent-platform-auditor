import type { AuditResult } from "../domain/types";

export function OverviewPanel({ auditResult }: { auditResult: AuditResult }) {
  return (
    <div className="overview-panel">
      <OverviewItem label="记录数" value={auditResult.summary.totalRecords} />
      <OverviewItem label="错误" value={auditResult.summary.errorCount} />
      <OverviewItem label="警告" value={auditResult.summary.warningCount} />
      <OverviewItem label="提示" value={auditResult.summary.infoCount} />
    </div>
  );
}

function OverviewItem({ label, value }: { label: string; value: number }) {
  return (
    <div className="overview-item">
      <span className="ov-label">{label}</span>
      <span className="ov-value">{value}</span>
    </div>
  );
}
