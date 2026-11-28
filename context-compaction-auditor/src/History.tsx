import { useEffect, useState } from 'react'
import { ArrowDownToLine, ArrowLeftRight, Clock3, ExternalLink, Fingerprint } from 'lucide-react'
import { api, prettyDate, type Comparison, type Run, type RunSummary } from './domain'
import { Empty, Status } from './Inspector'

export function History({ open }: { open: (run: Run) => void }) {
  const [items, setItems] = useState<RunSummary[]>([])
  const [base, setBase] = useState('')
  const [target, setTarget] = useState('')
  const [comparison, setComparison] = useState<Comparison>()
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  useEffect(() => {
    void api<RunSummary[]>('/api/runs').then(setItems).catch(e => setError(String(e))).finally(() => setDone(true))
  }, [])
  async function inspect(id: string) {
    try { open(await api<Run>(`/api/runs/${id}`)) } catch (e) { setError(String(e)) }
  }
  async function compare() {
    setError('')
    try {
      setComparison(await api<Comparison>(`/api/compare?${new URLSearchParams({ base, target })}`))
    } catch (e) { setError(String(e)) }
  }
  return <>
    <div className="page-title"><div><h1>历史与对比</h1><p>查看冻结的用例、规则和 Platform 二进制指纹</p></div></div>
    {error && <div className="notice error" role="alert">{error}</div>}
    <div className="secondary-grid">
      <section className="panel standalone-panel">
        <div className="section-line"><h2><Clock3 size={16} /> 运行记录</h2><span className="muted">{items.length} 次</span></div>
        {done && !items.length && <Empty icon={Clock3}>暂无历史记录。运行用例或导入会话后会生成记录。</Empty>}
        <div className="table-scroll"><table>
          <thead><tr><th>时间与运行 ID</th><th>进度</th><th>二进制指纹</th><th>操作</th></tr></thead>
          <tbody>{items.map(item => <tr key={item.id}>
            <td><strong>{prettyDate(item.created)}</strong><div className="muted identifier">{item.id}</div>{item.error && <small className="warning-text">{item.error}</small>}</td>
            <td>{item.completed} / {item.total}{!item.finished && <div className="muted">运行中</div>}</td>
            <td>{item.platformHash ? <code title={item.platformHash}>{item.platformHash.slice(0, 12)}</code> : <span className="muted">无</span>}</td>
            <td><div className="row-actions"><button className="icon ghost" title="打开运行" aria-label={`打开运行 ${item.id}`} onClick={() => void inspect(item.id)}><ExternalLink size={15} /></button>
              <a className="icon ghost control" href={`/api/runs/${item.id}?download=1`} title="导出报告" aria-label={`导出报告 ${item.id}`}><ArrowDownToLine size={15} /></a></div></td>
          </tr>)}</tbody>
        </table></div>
      </section>
      <section className="panel standalone-panel">
        <div className="section-line"><h2><ArrowLeftRight size={16} /> 比较两次运行</h2></div>
        <div className="edit-grid">
          <label>基准 <select value={base} onChange={e => { setBase(e.target.value); setComparison(undefined) }}><option value="">选择基准运行</option>{items.filter(i => i.finished && i.id !== target).map(i => <option key={i.id} value={i.id}>{i.id}</option>)}</select></label>
          <label>目标 <select value={target} onChange={e => { setTarget(e.target.value); setComparison(undefined) }}><option value="">选择目标运行</option>{items.filter(i => i.finished && i.id !== base).map(i => <option key={i.id} value={i.id}>{i.id}</option>)}</select></label>
        </div>
        <button className="primary" disabled={!base || !target} onClick={() => void compare()}>比较运行</button>
        {comparison && <div className="comparison">
          <p className="notice"><Fingerprint size={16} /> Platform 指纹{comparison.platformChanged ? '有变化' : '一致'}，规则快照{comparison.rulesChanged ? '有变化' : '一致'}</p>
          {comparison.rows.map(row => <div className="compare-row" key={row.caseId}><div><code>{row.caseId}</code><Status value={row.state} /></div>{row.changes?.map(change => <p className="muted" key={change}>{change}</p>)}</div>)}
        </div>}
      </section>
    </div>
  </>
}
