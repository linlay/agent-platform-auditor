import { memo, useEffect, useState } from "react";
import type { AuditResult } from "../domain/types";
import type { AuditRequest, AuditResponse } from "../workers/audit.worker";
import { OverviewPanel } from "./OverviewPanel";
import { IssuesPanel } from "./IssuesPanel";
import { TimelinePanel } from "./TimelinePanel";
import { DetailTabs } from "./DetailTabs";

export const ChatReview = memo(function ChatReview({ token, id }: { token: string; id: number }) {
  const [response, setResponse] = useState<AuditResponse | null>(null);
  useEffect(() => {
    const worker = new Worker(new URL("../workers/audit.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<AuditResponse>) => setResponse(event.data);
    worker.onerror = event => setResponse({ error: event.message || "审计线程启动失败" });
    const request: AuditRequest = { token, id, basePath: new URL(import.meta.env.BASE_URL, document.baseURI).href };
    worker.postMessage(request);
    return () => {
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
    };
  }, [token, id]);
  if (!response) return <p className="review-message" role="status">正在读取并审计会话…</p>;
  if ("error" in response) return <p className="review-message input-error" role="alert">会话审计失败 · {response.error}</p>;
  if (!response.result.summary.totalRecords) return <p className="review-message">此文件没有聊天记录。</p>;
  return <AuditPanels result={response.result} />;
});

export function AuditPanels({ result }: { result: AuditResult }) {
  const [recordIndex, selectRecord] = useState<number | null>(null);
  const [severity, setSeverity] = useState("all");
  const [query, setQuery] = useState("");
  return (
    <>
      <OverviewPanel auditResult={result} />
      <div className="audit-layout">
        <section className="middle-panel">
          <h3 className="section-title">时间线</h3>
          <TimelinePanel timeline={result.timeline} issues={result.allIssues} selectedIndex={recordIndex} onSelect={selectRecord} />
          <div className="issues-heading">
            <h3 className="section-title">审计问题</h3>
            <input type="search" aria-label="搜索审计问题" placeholder="搜索路径或问题…" value={query} onChange={event => setQuery(event.target.value)} />
          </div>
          <IssuesPanel issues={result.allIssues} filters={{ severity, searchQuery: query }} onSeverityFilterChange={setSeverity} onSelectRecord={selectRecord} />
        </section>
        <aside className="right-panel" aria-label="记录详情">
          <DetailTabs record={recordIndex === null ? null : result.normalizedRecords[recordIndex]} allIssues={result.allIssues} />
        </aside>
      </div>
    </>
  );
}
