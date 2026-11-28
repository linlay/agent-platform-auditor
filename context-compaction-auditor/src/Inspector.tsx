import { useEffect, useRef, useState } from 'react'
import { ArrowDownToLine, ArrowUpRight, Braces, CircleAlert, Clock3, FileText, ListChecks, ScanText, ShieldQuestion } from 'lucide-react'
import { type Artifact, type Case, type Location, type Result, type Run, formatValue, pointerLine, send, statusLabels } from './domain'

export function Status({ value }: { value: string }) {
  return <span className={`pill status-${value}`}><i />{statusLabels[value] ?? value}</span>
}

const labels: Record<string, string> = {
  before: '压缩前', backup: '备份', after: '物理 JSONL', cold: '冷启动回读', summary: '摘要模型请求',
  resume: '续跑模型请求', seed: '历史模型请求', events: '公开回放事件', receipt: '压缩 API 终态',
  'resume-events': '续聊 SSE', final: '续聊后 JSONL', mutation: '故障注入后的原文', response: '摘要输出', checkpoint: 'checkpoint',
}

export function Inspector({ item, result, run, onReview }: { item: Case; result?: Result; run?: Run; onReview: (run: Run) => void }) {
  const [pane, setPane] = useState<'checks' | 'timeline' | 'evidence' | 'semantic'>('checks')
  const [location, setLocation] = useState<Location>()
  const [compare, setCompare] = useState('')
  const [showRules, setShowRules] = useState(false)
  const focusOnJump = useRef(false)
  const artifacts = result?.observation.artifacts ?? []
  const select = (link: Location) => { focusOnJump.current = true; setLocation(link); setPane('evidence') }
  const raw = artifacts.find(a => a.id === location?.artifact) ?? artifacts.find(a => a.id === 'after') ?? artifacts[0]
  const paired = artifacts.find(a => a.id === compare && a.id !== raw?.id)
  const [reviewItem, setReviewItem] = useState('')
  const caseReview = run?.reviews?.[reviewItem ? `${item.id}:${reviewItem}` : item.id]
  const [verdict, setVerdict] = useState(caseReview?.verdict ?? 'omission')
  const [note, setNote] = useState(caseReview?.note ?? '')
  const [reviewError, setReviewError] = useState('')
  const [saving, setSaving] = useState(false)
  const cycles = new Map<string, NonNullable<Result['timeline']>>()
  for (const event of result?.timeline ?? []) {
    const id = event.cycleId || event.runId || '未关联'
    cycles.set(id, [...(cycles.get(id) ?? []), event])
  }
  async function saveReview() {
    if (!run) return
    setSaving(true)
    setReviewError('')
    try { onReview(await send<Run>(`/api/runs/${run.id}/reviews/${item.id}`, { verdict, note, item: reviewItem || undefined }, 'PUT')) }
    catch (error) { setReviewError(String(error)) }
    finally { setSaving(false) }
  }
  return <section className="panel inspector" aria-label="上下文检查器">
    <div className="inspect-head">
      <div className="inspect-label"><ScanText size={15} /> 上下文检查器</div>
      <h2>{item.title}</h2>
      <div className="case-meta">
        <span className="identifier" title={item.id}>{item.id}</span>
        <Status value={result?.observation.origin ?? (item.scenario === 'sample' ? 'sample' : 'platform')} />
      </div>
      {result?.observation.chatId && <div className="case-meta"><span>Chat</span><code>{result.observation.chatId}</code></div>}
    </div>
    <nav className="inspect-tabs" aria-label="检查器视图">
      {([
        ['checks', '逐条断言', ListChecks],
        ['timeline', '周期时间线', Clock3],
        ['evidence', '原始证据', Braces],
        ['semantic', '语义质量', ShieldQuestion],
      ] as const).map(([id, title, Icon]) => <button type="button" key={id} aria-current={pane === id ? 'page' : undefined} onClick={() => setPane(id)}><Icon size={15} />{title}</button>)}
    </nav>
    <div className="inspect-body">
      {result?.observation.error && <div className="notice error" role="alert">{result.observation.error}</div>}
      {pane === 'checks' && <>
        <div className="section-line"><h3>{result ? `${result.checks.length} 条断言` : `${item.rules.length} 条待运行断言`}</h3><button className="ghost" onClick={() => setShowRules(!showRules)} aria-expanded={showRules}>{showRules ? '隐藏规则依据' : '规则依据'}</button></div>
        {showRules && <p className="notice source">{item.source}</p>}
        {(result?.checks ?? item.rules.map(r => ({ ...r, status: 'pending', actual: undefined, detail: undefined, locations: undefined }))).map(check => (
          <article className={`check-row ${check.status === 'fail' ? 'check-fail' : ''}`} key={check.id}>
            <div className="check-title"><strong>{check.title}</strong><Status value={check.status} /></div>
            <div className="check-values"><span>预期 <code>{formatValue(check.want)}</code></span>{result && <span>实际 <code>{formatValue(check.actual)}</code></span>}</div>
            {check.detail && <p className="muted">{check.detail}</p>}
            <EvidenceLinks links={check.locations} onClick={select} />
          </article>
        ))}
      </>}
      {pane === 'timeline' && <div className="timeline">
        {cycles.size === 0 && <Empty icon={Clock3}>暂无周期事件。运行用例或导入事件后可查看。</Empty>}
        {[...cycles].map(([cycle, events]) => <section className="cycle" key={cycle}><h3>周期 <code>{cycle}</code></h3>
          {events.map((event, i) => <div className="event" key={i}>
            <div><strong>{event.type}</strong>{event.detail && <span className="muted"> · {event.detail}</span>}</div>
            <div className="event-ids">{event.order && event.order > 10_000_000_000 ? <span>{new Date(event.order).toLocaleTimeString('zh-CN', { hour12: false, fractionalSecondDigits: 3 })}</span> : null}{event.runId && <code title={event.runId}>Run {event.runId}</code>}{event.requestId && <code title={event.requestId}>Request {event.requestId}</code>}{event.compactId && <code title={event.compactId}>Compact {event.compactId}</code>}</div>
            <EvidenceLinks links={[event.location]} onClick={select} />
          </div>)}
        </section>)}
      </div>}
      {pane === 'evidence' && (raw ? <>
        <div className="evidence-tools">
          <label>证据 <select aria-label="证据" value={raw.id} onChange={e => { focusOnJump.current = false; setLocation({ artifact: e.target.value }) }}>{artifacts.map(a => <option key={a.id} value={a.id}>{labels[a.id] ?? a.label}</option>)}</select></label>
          <label>对照 <select aria-label="对照证据" value={paired?.id ?? ''} onChange={e => setCompare(e.target.value)}><option value="">选择证据</option>{artifacts.filter(a => a.id !== raw.id).map(a => <option key={a.id} value={a.id}>{labels[a.id] ?? a.label}</option>)}</select></label>
          <button className="icon ghost" title="下载原文" aria-label="下载原文" onClick={() => downloadText(raw)}><ArrowDownToLine size={16} /></button>
        </div>
        {location?.pointer && <p className="pointer"><span>JSON 路径</span><code>{location.pointer}</code></p>}
        <div className={paired ? 'raw-pair' : 'raw-single'}>
          <RawView key={raw.id} artifact={raw} location={location?.artifact === raw.id ? location : undefined} jump={focusOnJump.current} />
          {paired && <RawView key={paired.id} artifact={paired} />}
        </div>
      </> : <Empty icon={FileText}>暂无可查看的原始证据。</Empty>)}
      {pane === 'semantic' && (result?.semantic ? <div className="semantic">
        <div className="section-line"><h3>{result.observation.origin === 'platform' ? '合成模型语义链' : '导入证据语义链'}</h3><Status value={result.semantic.status} /></div>
        <p>{result.semantic.detail}</p><p className="muted">定位阶段 <code>{labels[result.semantic.stage] ?? result.semantic.stage}</code></p>
        <EvidenceLinks links={result.semantic.locations} onClick={select} />
        {result.semantic.findings?.map(finding => <article className="check-row" key={finding.id}>
          <div className="check-title"><strong>{finding.title}</strong><Status value={finding.status} /></div>
          <div className="check-values"><span>{statusLabels[finding.category]}</span>{finding.expected && <span>应保留 <code>{finding.expected}</code></span>}{finding.forbidden && <span>错误原话 <code>{finding.forbidden}</code></span>}</div>
          <EvidenceLinks links={finding.locations} onClick={select} />
        </article>)}
        <form className="review-form" onSubmit={e => { e.preventDefault(); void saveReview() }}>
          <h3>人工复核</h3>
          {!!result.semantic.findings?.length && <label>复核对象<select value={reviewItem} onChange={e => {
            const id = e.target.value
            setReviewItem(id)
            const saved = run?.reviews?.[id ? `${item.id}:${id}` : item.id]
            setVerdict(saved?.verdict ?? 'ambiguous')
            setNote(saved?.note ?? '')
          }}><option value="">整条语义链</option>{result.semantic.findings.map(finding => <option value={finding.id} key={finding.id}>{finding.title}</option>)}</select></label>}
          {caseReview && <div className="notice">已保存 · {statusLabels[caseReview.verdict]}{caseReview.note && <p>{caseReview.note}</p>}</div>}
          <label>结论<select value={verdict} onChange={e => setVerdict(e.target.value)}>{['preserved', 'omission', 'reversal', 'misattribution', 'fabrication', 'equivalent', 'ambiguous', 'insufficient'].map(v => <option value={v} key={v}>{statusLabels[v]}</option>)}</select></label>
          <label>复核依据<textarea value={note} onChange={e => setNote(e.target.value)} maxLength={8192} /></label>
          {reviewError && <p className="notice error" role="alert">{reviewError}</p>}
          <button className="primary" aria-busy={saving} disabled={saving}>{saving ? '保存中…' : '保存人工复核'}</button>
        </form>
      </div> : <Empty icon={CircleAlert}>此用例未提供可用于语义评估的纠正或摘要证据。</Empty>)}
    </div>
  </section>
}

function EvidenceLinks({ links, onClick }: { links?: Location[]; onClick: (link: Location) => void }) {
  if (!links?.length) return null
  return <div className="evidence-links">{links.slice(0, 12).map((link, i) => <button key={i} className="ghost text-action" title={link.pointer ?? labels[link.artifact]} onClick={() => onClick(link)}><ArrowUpRight size={13} />{labels[link.artifact] ?? link.artifact}{link.line ? ` 第 ${link.line} 行` : /\/\d/.test(link.pointer ?? '') ? ` ${link.pointer?.match(/\/\d+/)?.[0]}` : ''}</button>)}</div>
}

function RawView({ artifact, location, jump }: { artifact: Artifact; location?: Location; jump?: boolean }) {
  const highlight = location?.line ?? (location?.pointer && artifact.format === 'json' ? pointerLine(artifact.text, location.pointer) : undefined)
  const highlighted = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (jump && highlighted.current) {
      highlighted.current.focus({ preventScroll: true })
      highlighted.current.scrollIntoView({ block: 'nearest' })
    }
  }, [highlight, jump, location])
  return <section className="raw">
    <h3>{labels[artifact.id] ?? artifact.label} <span>{artifact.format.toUpperCase()}</span></h3>
    <div className="raw-scroll" role="region" aria-label={labels[artifact.id] ?? artifact.label} tabIndex={0}>
      {artifact.text.split('\n').map((line, i) => <div key={i} data-line={i + 1} className={i + 1 === highlight ? 'raw-highlight' : undefined} ref={i + 1 === highlight ? highlighted : undefined} tabIndex={i + 1 === highlight ? -1 : undefined}><span aria-hidden="true">{i + 1}</span><code>{line || ' '}</code></div>)}
    </div>
  </section>
}

function downloadText(artifact: Artifact) {
  const url = URL.createObjectURL(new Blob([artifact.text], { type: 'text/plain;charset=utf-8' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `${artifact.id}.${artifact.format}`
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function Empty({ icon: Icon, children }: { icon: typeof FileText; children: React.ReactNode }) {
  return <div className="empty"><Icon size={21} /><p>{children}</p></div>
}
