import { useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Activity, ArrowDownToLine, ChevronRight, CircleCheck, CircleHelp, ClipboardCheck, FlaskConical, History as HistoryIcon, Layers3, ListChecks, Moon, Play, Search, Blocks, Sun, TriangleAlert } from 'lucide-react'
import { api, outcome, send, type Case, type Result, type Run } from './domain'
import { Empty, Inspector, Status } from './Inspector'
import { History } from './History'
import { FreeTest } from './FreeTest'
import './style.css'

type View = 'workbench' | 'free' | 'history'

function App() {
  const [view, setView] = useState<View>('workbench')
  const [cases, setCases] = useState<Case[]>([])
  const [importCases, setImportCases] = useState<Case[]>([])
  const [platform, setPlatform] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [search, setSearch] = useState('')
  const [source, setSource] = useState('all')
  const [selected, setSelected] = useState<string[]>([])
  const [current, setCurrent] = useState('')
  const [report, setReport] = useState<Run>()
  const [reportsByCase, setReportsByCase] = useState<Record<string, Run>>({})
  const [historical, setHistorical] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [active, setActive] = useState<Run>()
  const [error, setError] = useState('')
  const [dark, setDark] = useState(() => (localStorage.getItem('compaction-theme') ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark')

  useEffect(() => {
    void api<{ cases: Case[]; importProfiles: Case[]; platformAvailable: boolean }>('/api/cases').then(data => {
      setCases(data.cases); setImportCases(data.importProfiles); setPlatform(data.platformAvailable); setCurrent(data.cases[0]?.id ?? '')
    }).catch(e => setError(String(e))).finally(() => setLoaded(true))
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    localStorage.setItem('compaction-theme', dark ? 'dark' : 'light')
  }, [dark])

  const activeID = active && !active.finished ? active.id : undefined
  useEffect(() => {
    if (!activeID) return
    let cancelled = false
    let timer: number | undefined
    async function poll() {
      try {
        const next = await api<Run>(`/api/runs/${activeID}`)
        if (cancelled) return
        setActive(next)
        cache(next)
        if (!next.finished) timer = window.setTimeout(poll, 400)
      } catch (e) {
        if (cancelled) return
        setError(String(e))
        timer = window.setTimeout(poll, 1600)
      }
    }
    timer = window.setTimeout(poll, 250)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [activeID])

  function cache(next: Run) {
    setReportsByCase(previous => {
      const merged = { ...previous }
      for (const result of next.results) merged[result.caseId] = next
      return merged
    })
  }

  const usedCases = historical ? report?.cases ?? [] : cases
  const filtered = useMemo(() => usedCases.filter(c => {
    const needle = search.toLocaleLowerCase().trim()
    return (source === 'all' || (source === 'sample') === (c.scenario === 'sample')) &&
      `${c.title} ${c.id} ${c.group}`.toLocaleLowerCase().includes(needle)
  }), [usedCases, search, source])
  const item = usedCases.find(c => c.id === current)
  const detailRun = historical ? report : item && reportsByCase[item.id]
  const getResult = (c: Case): Result | undefined => (historical ? report : reportsByCase[c.id])?.results.find(result => result.caseId === c.id)
  const result = item ? getResult(item) : undefined
  const actionBlocked = submitting || Boolean(activeID)
  const checkedAll = filtered.length > 0 && filtered.every(c => selected.includes(c.id))
  const summary = usedCases.reduce((total, c) => {
    const state = outcome(c, getResult(c))
    if (state === 'pass') total.pass++
    if (state === 'fail') total.fail++
    if (state === 'insufficient') total.insufficient++
    if (state === 'detected') total.detected++
    return total
  }, { pass: 0, fail: 0, insufficient: 0, detected: 0 })

  async function execute(ids?: string[]) {
    if (actionBlocked) return
    setSubmitting(true)
    setError('')
    try {
      const next = await send<Run>('/api/runs', { caseIds: ids })
      setActive(next)
      if (ids?.length === 1) setCurrent(ids[0])
    } catch (e) { setError(String(e)) }
    finally { setSubmitting(false) }
  }

  function go(next: View) {
    setHistorical(false)
    setView(next)
    setReport(undefined)
    setError('')
    if (next === 'workbench' && !cases.some(c => c.id === current)) setCurrent(cases[0]?.id ?? '')
  }

  function open(run: Run) {
    setReport(run)
    setHistorical(true)
    setView('workbench')
    setCurrent(run.cases[0]?.id ?? '')
    setSearch('')
    setSource('all')
  }

  const displayRun = historical ? report : active
  return <div className="app">
    <header className="topbar">
      <button className="brand ghost" onClick={() => go('workbench')}><span className="brand-icon"><Layers3 size={21} strokeWidth={2} /></span><span>Context Compaction <strong>Auditor</strong></span></button>
      <nav aria-label="主导航" className="main-nav">
        {([
          ['workbench', '用例工作台', ListChecks],
          ['free', '自由测试', FlaskConical],
          ['history', '历史与对比', HistoryIcon],
        ] as const).map(([id, label, Icon]) => <button key={id} aria-current={view === id && !historical ? 'page' : undefined} onClick={() => go(id)}><Icon size={16} />{label}</button>)}
      </nav>
      <div className="top-right"><span className="connection" title={platform ? '本地 Platform 可执行文件就绪' : '本地 Platform 可执行文件未配置'}><i className={platform ? 'ready' : ''} />{!loaded ? '连接中' : platform ? 'Platform 就绪' : '样本模式'}</span>
        <button className="icon ghost" title={dark ? '切换浅色' : '切换深色'} aria-label={dark ? '切换浅色' : '切换深色'} onClick={() => setDark(!dark)}>{dark ? <Sun size={17} /> : <Moon size={17} />}</button>
      </div>
    </header>
    <main>
      {error && <div className="notice error" role="alert">{error}</div>}
      {view === 'free' && <FreeTest cases={[...importCases, ...cases]} open={open} />}
      {view === 'history' && <History open={open} />}
      {view === 'workbench' && <>
        <div className="page-title">
          <div>
            <h1>{historical ? '运行报告' : '用例工作台'}</h1>
            <p>{historical ? <code>{report?.id}</code> : '运行压缩回归，并沿实际模型请求与物理记录追踪结果'}</p>
          </div>
          <div className="page-actions">
            {historical ? <button className="secondary" onClick={() => go('history')}>返回历史</button> : <>
              <button className="secondary" disabled={actionBlocked || !selected.length} onClick={() => void execute(selected)}>运行选中{selected.length ? ` (${selected.length})` : ''}</button>
              <button className="primary" aria-busy={actionBlocked} disabled={actionBlocked || !cases.length} onClick={() => void execute()}><Play size={15} />{actionBlocked ? '运行中…' : '运行整集'}</button>
            </>}
            {displayRun && <a className="icon control ghost" title="导出报告" aria-label="导出报告" href={`/api/runs/${displayRun.id}?download=1`}><ArrowDownToLine size={17} /></a>}
          </div>
        </div>
        <div className="metrics" aria-label="用例统计">
          {([
            [Blocks, usedCases.length, '全部用例', 'blue'],
            [CircleCheck, summary.pass, '通过', 'green'],
            [Activity, summary.detected, '检出预置故障', 'purple'],
            [TriangleAlert, summary.fail, '不符预期', 'red'],
            [CircleHelp, summary.insufficient, '证据不足', 'amber'],
          ] as const).map(([Icon, value, label, color]) => <div className="panel metric" key={label}><div className={`metric-icon ${color}`}><Icon size={18} /></div><div><strong>{value}</strong><span>{label}</span></div></div>)}
        </div>
        {historical && report && <details className="panel fingerprints"><summary>冻结快照</summary><div><span>Platform SHA-256</span><code>{report.platformHash ?? '未执行真实 Platform'}</code><span>规则 SHA-256</span><code>{report.ruleHash}</code><span>验证器</span><code>{report.ruleSnapshot}</code></div></details>}
        {displayRun?.error && <div className="notice error" role="alert">{displayRun.error}</div>}
        {activeID && !historical && <p className="run-progress" role="status"><span />已完成 {active?.results.length} / {active?.cases.length} 条</p>}
        <div className="work-grid">
          <section className="panel cases" aria-label="用例清单">
            <div className="section-line case-bar"><h2><ClipboardCheck size={16} /> 用例清单</h2>{!historical && <button className="secondary" disabled={actionBlocked || !item} onClick={() => item && void execute([item.id])}><Play size={14} />运行当前</button>}</div>
            <div className="filters"><label className="search"><Search size={16} /><input type="search" aria-label="搜索用例" placeholder="搜索用例、ID 或分类" value={search} onChange={e => setSearch(e.target.value)} /></label>
              {!historical && <select aria-label="证据来源" value={source} onChange={e => setSource(e.target.value)}><option value="all">全部来源</option><option value="platform">真实 Platform</option><option value="sample">导入样本</option></select>}
            </div>
            <div className="table-scroll">
              <table className="case-table">
                <thead><tr>{!historical && <th><label className="checkbox center"><input type="checkbox" aria-label="选择当前筛选的所有用例" checked={checkedAll} onChange={() => setSelected(old => checkedAll ? old.filter(id => !filtered.some(c => c.id === id)) : [...new Set([...old, ...filtered.map(c => c.id)])])} /></label></th>}<th>用例</th><th>来源</th><th>判断</th><th><span className="sr-only">打开</span></th></tr></thead>
                <tbody>{filtered.map(c => {
                  const found = getResult(c)
                  return <tr key={c.id} className={item?.id === c.id ? 'current' : ''} onClick={() => setCurrent(c.id)}>
                    {!historical && <td onClick={e => e.stopPropagation()}><label className="checkbox center"><input type="checkbox" aria-label={`选择 ${c.title}`} checked={selected.includes(c.id)} onChange={e => setSelected(old => e.target.checked ? [...old, c.id] : old.filter(id => id !== c.id))} /></label></td>}
                    <td><button className="case-name ghost" aria-current={item?.id === c.id ? 'true' : undefined} onClick={e => { e.stopPropagation(); setCurrent(c.id) }}>{c.title}</button><small className="identifier" title={c.id}>{c.id}</small></td>
                    <td><span className="case-group">{found?.observation.origin === 'import' ? '会话导入' : c.scenario === 'sample' ? '导入样本' : 'Platform'}</span></td>
                    <td><Status value={outcome(c, found)} /></td>
                    <td><ChevronRight size={15} aria-hidden="true" /></td>
                  </tr>
                })}</tbody>
              </table>
            </div>
            {!filtered.length && <Empty icon={Search}>{loaded ? '没有符合当前条件的用例' : '正在读取用例…'}</Empty>}
            <div className="table-foot">显示 {filtered.length} / {usedCases.length} 条{selected.length > 0 && !historical ? ` · 已选 ${selected.length} 条` : ''}</div>
          </section>
          {item ? <Inspector key={`${historical ? report?.id : 'workspace'}:${item.id}`} item={item} result={result} run={detailRun || undefined} onReview={next => historical ? setReport(next) : cache(next)} /> : <section className="panel"><Empty icon={ListChecks}>选择一条用例查看断言与证据。</Empty></section>}
        </div>
      </>}
    </main>
  </div>
}

const root = document.getElementById('root')
if (!root) throw new Error('Missing app root')
createRoot(root).render(<App />)
