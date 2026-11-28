import { Activity, ArrowLeft, ArrowRight, Boxes, CheckSquare, ChevronRight, CircleHelp, Download, FlaskConical, GitCompareArrows, History, ListChecks, Moon, Play, Search, SlidersHorizontal, Square, Sun, Terminal } from "lucide-react"
import { createRoot } from "react-dom/client"
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import type { FormEvent } from "react"
import { Badge, Code, Dialog, Empty, Select } from "./controls"
import { Free } from "./Free"
import { ComparisonDetail } from "./ComparisonDetail"
import { Inspector } from "./Inspector"
import { active, api, expected, issue, labels, pretty, stamp } from "./domain"
import type { Case, Comparison, Health, Result, Run, Target, Testset, TestsetEntry } from "./domain"
import "./style.css"

const nav = [{id:"cases",label:"用例测试",icon:ListChecks},{id:"free",label:"自由测试",icon:FlaskConical},{id:"batch",label:"整集测试",icon:Boxes},{id:"history",label:"历史与对比",icon:History}] as const
type View = typeof nav[number]["id"]
const statusOptions=[{value:"",label:"全部状态"},...["pass","fail","pending","observe","insufficient","skipped"].map(v=>({value:v,label:labels[v]}))]
const commandOptions=[{value:"",label:"全部命令"},...["query","execute","catalog","--version"].map(v=>({value:v,label:v}))]
const emptyTarget:Target={id:"fixture",label:"本机受控服务",available:false}
type Filters={q:string;command:string;status:string;exact:string}
const initialParams=new URLSearchParams(location.search)
const initialFilters={q:"",command:"",status:"",exact:""}
function App(){
  const [health,setHealth]=useState<Health>()
  const [sets,setSets]=useState<TestsetEntry[]>([])
  const [setId,setSetId]=useState("cli-protocol")
  const [suite,setSuite]=useState<Testset>()
  const [targetId,setTargetId]=useState("fixture")
  const [view,setView]=useState<View>(initialParams.get("run")?"history":"cases")
  const [runs,setRuns]=useState<Run[]>([])
  const [run,setRun]=useState<Run>()
  const [historyId,setHistoryId]=useState(initialParams.get("run")??"")
  const [selected,setSelected]=useState("")
  const [historyCase,setHistoryCase]=useState(initialParams.get("case")??"")
  const [mobileDetail,setMobileDetail]=useState(Boolean(initialParams.get("case")))
  const [filters,setFilters]=useState<Filters>(initialFilters)
  const [filterOpen,setFilterOpen]=useState(false)
  const [checked,setChecked]=useState<string[]>([])
  const [confirm,setConfirm]=useState(false)
  const [action,setAction]=useState(false)
  const actionLock=useRef(false)
  const [error,setError]=useState("")
  const [detail,setDetail]=useState<Result>()
  const [detailLoading,setDetailLoading]=useState(false)
  const [theme,setTheme]=useState(()=>localStorage.getItem("cli-auditor-theme") || (matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"))
  const [info,setInfo]=useState(false)
  const [exportId,setExportId]=useState("")
  const [base,setBase]=useState("")
  const [next,setNext]=useState("")
  const [comparison,setComparison]=useState<Comparison>()
  const [compareFilter,setCompareFilter]=useState("")
  const [savedComparisons,setSavedComparisons]=useState<Comparison[]>([])
  const [compareCase,setCompareCase]=useState("")
  const canvas=useRef<HTMLElement>(null)
  const listRef=useRef<HTMLDivElement>(null)
  const savedScroll=useRef({top:0,left:0})
  const detailTransition=useRef<"open"|"back">()
  const savedPageScroll=useRef(0)

  useEffect(()=>{document.documentElement.dataset.theme=theme;localStorage.setItem("cli-auditor-theme",theme)},[theme])
  useEffect(()=>{
    void Promise.all([api<Health>("/health"),api<TestsetEntry[]>("/testsets"),api<Run[]>("/runs"),api<Comparison[]>("/comparisons")]).then(([h,s,r,c])=>{setHealth(h);setSets(s);setRuns(r);setSavedComparisons(c);const live=r.find(active);if(live)void api<Run>(`/runs/${live.id}`).then(setRun).catch(e=>setError(issue(e))) }).catch(e=>setError(issue(e)))
  },[])
  useEffect(()=>{
    let live=true
    void api<Testset>(`/testsets/${setId}`).then(data=>{
      if(live){setSuite(data);setSelected(data.cases[0]?.id??"");setChecked([]);if(!initialParams.get("case"))setMobileDetail(false);setConfirm(false);setFilters(initialFilters)}
    }).catch(e=>{if(live)setError(issue(e))})
    return()=>{live=false}
  },[setId])
  const runId=run?.id
  const runActive=active(run)
  useEffect(()=>{
    if(!runId || !runActive)return
    let live=true
    const timer=setInterval(()=>{
      void api<Run>(`/runs/${runId}`).then(data=>{
        if(!live)return
        setRun(data)
        setRuns(old=>[data,...old.filter(r=>r.id!==data.id)])
      }).catch(e=>{if(live)setError(issue(e))})
    },350)
    return()=>{live=false;clearInterval(timer)}
  },[runId,runActive])
  const matchingTargets=health?.targets.filter(t=>view==="free" || ((suite?.environment==="instance")===(t.id!=="fixture")))??[]
  const target=matchingTargets.find(t=>t.id===targetId)??matchingTargets[0]??emptyTarget
  const targetValid=matchingTargets.some(t=>t.id===target.id) && target.available
  const enabled=targetValid && !health?.binary.error && !!health
  const busy=runActive || action
  const latest=useMemo(()=>{
    const result=new Map<string,{run:Run;summary:Run["results"][string]}>()
    for(const entry of runs){
      if(entry.testsetId!==setId || entry.target.id!==target.id)continue
      for(const [id,summary] of Object.entries(entry.results)) if(!result.has(id))result.set(id,{run:entry,summary})
    }
    return result
  },[runs,setId,target.id])
  const current=(view==="batch" || view==="cases")&&run?.testsetId===setId&&run.target.id===target.id ? run : undefined
  const listed=suite?.cases.filter(c=>{
    const summary=(view==="batch" && current) ? current.results[c.id] : latest.get(c.id)?.summary
    return (!filters.command || c.steps.some(s=>s.argv[0]===filters.command)) && (!filters.status || (summary?.status??"pending")===filters.status)
      && (!filters.q || `${c.id} ${c.title} ${c.purpose}`.toLowerCase().includes(filters.q.toLowerCase())) && (!filters.exact || c.id===filters.exact.trim())
  })??[]
  const historyRun=runs.find(r=>r.id===historyId)
  const [frozen,setFrozen]=useState<Run>()
  useEffect(()=>{
    if(!historyId){setFrozen(undefined);return}
    let live=true
    void api<Run>(`/runs/${historyId}`).then(data=>{
      if(live){setFrozen(data);setHistoryCase(old=>data.cases?.some(c=>c.id===old)?old:(data.cases?.[0]?.id??""))}
    }).catch(e=>{if(live)setError(issue(e))})
    return()=>{live=false}
  },[historyId,historyRun?.status])
  const item=view==="history" ? frozen?.cases?.find(c=>c.id===historyCase) : view==="free" ? (run?.testsetId==="free"?run.cases?.[0]:undefined) : suite?.cases.find(c=>c.id===selected)
  const link=view==="history" ? (frozen?.results[historyCase]?frozen.id:undefined) : view==="free" ? (item && run?.results[item.id]?run.id:undefined) : item ? latest.get(item.id)?.run.id : undefined
  const itemId=item?.id
  useEffect(()=>{
    setDetail(undefined)
    if(!itemId || !link){setDetailLoading(false);return}
    let live=true
    setDetailLoading(true)
    void api<Result>(`/runs/${link}/cases/${itemId}`).then(r=>{if(live)setDetail(r)}).catch(e=>{if(live)setError(issue(e))})
      .finally(()=>{if(live)setDetailLoading(false)})
    return()=>{live=false}
  },[itemId,link])
  async function submit(path:string,body:unknown){
    if(actionLock.current || busy)return
    actionLock.current=true;setAction(true);setError("")
    try{
      const r=await api<Run>(path,body)
      setRun(r);setRuns(old=>[r,...old.filter(v=>v.id!==r.id)])
    }catch(e){setError(issue(e))}
    finally{setAction(false);actionLock.current=false}
  }
  function start(ids?:string[]){
    if(!enabled || (target.id!=="fixture" && !confirm))return
    void submit("/runs",{testsetId:setId,targetId:target.id,operationId:crypto.randomUUID(),caseIds:ids,confirmInstance:confirm})
  }
  function go(v:View){setView(v);setMobileDetail(false);setError("");setConfirm(false);canvas.current?.scrollTo(0,0)}
  function detailView(id:string){
    savedScroll.current={top:listRef.current?.scrollTop??0,left:listRef.current?.scrollLeft??0}
    savedPageScroll.current=canvas.current?.scrollTop??0
    if(view==="history")setHistoryCase(id);else setSelected(id)
    detailTransition.current="open"
    setMobileDetail(true)
  }
  function back(){
    detailTransition.current="back"
    setMobileDetail(false)
  }
  useLayoutEffect(()=>{
    const transition=detailTransition.current
    detailTransition.current=undefined
    if(!matchMedia("(max-width: 760px)").matches)return
    if(mobileDetail && transition==="open"){
      canvas.current?.scrollTo(0,0)
      canvas.current?.querySelector<HTMLElement>(".mobile-back")?.focus()
    }
    if(!mobileDetail && transition==="back"){
      listRef.current?.scrollTo(savedScroll.current.left,savedScroll.current.top)
      canvas.current?.scrollTo(0,savedPageScroll.current)
      listRef.current?.querySelector<HTMLElement>('[data-current="true"]')?.focus({preventScroll:true})
    }
  },[mobileDetail])
  const filterCount=Number(!!filters.command)+Number(!!filters.status)+Number(!!filters.exact)
  const canRun=enabled && (target.id==="fixture" || confirm)
  const reportTarget=runs.find(r=>r.id===exportId)?.target
  const lastComplete=[...runs].filter(r=>r.finished)
  const compareOptions=[{value:"",label:"请选择批次"},...lastComplete.map(r=>({value:r.id,label:`${stamp(r.created)} · ${r.title} · ${r.id.slice(0,8)}` }))]
  async function compare(e:FormEvent){
    e.preventDefault()
    setError("")
    try{const item=await api<Comparison>("/comparisons",{baseRunId:base,targetRunId:next});setComparison(item);setSavedComparisons(old=>[item,...old]);setCompareFilter("")}
    catch(err){setError(issue(err))}
  }
  async function selectComparison(id:string){
    if(!id){setComparison(undefined);return}
    try{const item=await api<Comparison>(`/comparisons/${id}`);setComparison(item);setCompareFilter("");setBase(item.baseRunId);setNext(item.targetRunId)}
    catch(error){setError(issue(error))}
  }
  const detailNode=<Inspector key={item?.id??"empty"} item={item} result={detail} loading={detailLoading} onBack={view==="free"?undefined:back}
    onRun={view==="cases" && item ? ()=>start([item.id]):undefined} canRun={canRun} busy={busy}
    target={view==="history"?frozen?.target:view==="free"&&item?run?.target:target}/>
  const optionSets=sets.map(s=>({value:s.id,label:s.title}))
  const chooseTarget=(value:string)=>{setTargetId(value);setConfirm(false);setChecked([])}
  const targetOptions=matchingTargets.map(t=>({value:t.id,label:t.available?t.label:`${t.label}（缺少凭据）`}))
  const showRun=(id:string)=>{setHistoryId(id);go("history")}
  return <div className="app">
    <header className="topbar">
      <div className="brand" aria-label="Platform CLI 审核台"><span className="brand-icon"><Terminal size={19}/></span><span className="brand-name"><span className="brand-en">Platform CLI </span><span className="brand-zh">审核台</span></span></div>
      <div className="header-env"><button type="button" className="ghost version" onClick={()=>setInfo(true)} title="CLI 能力和运行环境"><Activity/> <span>{health?.binary.version ? `CLI ${health.binary.version}` : "CLI 版本"}</span></button>
        <span className="environment"><i/>{view==="history"?(frozen?.target.label??"历史记录"):(matchingTargets.length?target.label:"无可用连接")}</span></div>
      <div className="top-actions">
        <button type="button" className="icon ghost" title={theme==="dark"?"切换浅色":"切换深色"} aria-label={theme==="dark"?"切换浅色":"切换深色"} onClick={()=>setTheme(theme==="dark"?"light":"dark")}>{theme==="dark"?<Sun/>:<Moon/>}</button>
        {runActive && run ? <button type="button" className="danger-button processing" disabled={run.status==="cancelling"} aria-busy={run.status==="cancelling"} onClick={()=>void api<Run>(`/runs/${run.id}/cancel`,{}).then(setRun).catch(e=>setError(issue(e)))}><Square/>{run.status==="cancelling"?"处理中…":"取消运行"}</button>
          : (view==="cases"||view==="batch") && <button type="button" className="primary processing" disabled={!canRun || busy || (view==="cases"&&!checked.length&&!selected)} aria-busy={action} onClick={()=>start(view==="batch"?undefined:checked.length?checked:[selected])}><Play/>{action?"处理中…":view==="batch"?"运行整集":checked.length?`运行所选（${checked.length}）`:"运行用例"}</button>}
      </div>
    </header>
    <div className="frame">
      <nav className="navigation" aria-label="审核工作区">
        {nav.map(({id,label,icon:Icon})=><button type="button" key={id} onClick={()=>go(id)} aria-current={view===id?"page":undefined} title={label}><Icon/><span>{label}</span></button>)}
        <div className="nav-footer"><button type="button" className="ghost" onClick={()=>setInfo(true)} title="运行环境"><CircleHelp/> <span>运行环境</span></button></div>
      </nav>
      <main ref={canvas} className={`workspace ${mobileDetail?"show-detail":""}`}>
        {error && <p role="alert" className="error-banner">{error}</p>}
        {(view==="cases"||view==="batch") && <>
          <section className="panel ordinary setup">
            <div className="section-title"><div><h1>{view==="cases"?"用例测试":"整集测试"}</h1><p>{suite?.description??"选择测试集查看 CLI 回归用例。"}</p></div>
              {current && <button type="button" onClick={()=>setExportId(current.id)} disabled={active(current)} title={active(current)?"批次运行中":"导出当前批次"}><Download/>导出</button>}
            </div>
            <div className="setup-controls">
              <div className="compact-field"><span>测试集</span><Select label="测试集" value={setId} options={optionSets} onChange={setSetId}/></div>
              <div className="compact-field"><span>目标</span><Select label="目标" value={target.id} options={targetOptions} disabled={!targetOptions.length} onChange={chooseTarget}/></div>
              <span className="muted">{suite?.cases.length??0} 条用例{current && <> · <Badge status={current.status}/></>}</span>
            </div>
            {!targetValid && <p className="notice">{matchingTargets.length?"启动服务时需提供该连接的凭据环境变量。":"此测试集需要在本地配置中添加命名连接。"}</p>}
            {target.id!=="fixture" && <label className="checkbox-row"><input type="checkbox" checked={confirm} onChange={e=>setConfirm(e.target.checked)}/>
              确认以 default 权限运行，测试 Agent {target.agent||"未配置"}。整集会读目录，最多创建两条测试 Chat，无附件。</label>}
            {view==="batch" && <div className="batch-info">
              <div className="split"><span>本批次 · {current?Object.keys(current.results).length:0} / {current?.cases?.length??suite?.cases.length??0} 已完成</span><span className="muted">筛选仅影响展示</span></div>
              <progress value={current?Object.keys(current.results).length:0} max={current?.cases?.length??suite?.cases.length??1}/>
              <span className="muted">能力前提 · {[...new Set(suite?.cases.flatMap(c=>c.requires??[])??[])].map(cap=>`${cap}${health?.binary.capabilities[cap] || (cap==="test-agent"&&target.agent)?"":"（未满足）"}`).join("、")}</span>
              {current?.error && <p className="danger">{current.error}</p>}
              {!!current && Object.values(current.results).flatMap(s=>s.pending??[]).length>0 && <details><summary>待处理或未确认的 Chat</summary>
                <Code label="待处理 Chat" value={pretty(Object.values(current.results).flatMap(s=>s.pending??[]))}/></details>}
            </div>}
          </section>
          <div className="work-grid">
            <section className="panel list-panel">
              <div className="toolbar">
                <label className="search-control"><Search/><input className="field" type="search" aria-label="搜索用例" placeholder="搜索名称、ID 或用途" value={filters.q} onChange={e=>setFilters({...filters,q:e.target.value})}/></label>
                <div className="compact-field desktop-filter"><span>命令</span><Select label="命令筛选" value={filters.command} options={commandOptions} onChange={v=>setFilters({...filters,command:v})}/></div>
                <div className="compact-field desktop-filter"><span>判断</span><Select label="判断筛选" value={filters.status} options={statusOptions} onChange={v=>setFilters({...filters,status:v})}/></div>
                <button type="button" onClick={()=>setFilterOpen(true)} className="filter-button"><SlidersHorizontal/><span className="wide-label">更多条件</span><span className="narrow-label">筛选</span>{filterCount? `（${filterCount}）`:""}</button>
              </div>
              <div className="table-scroll" ref={listRef}>
                <table className="case-table">
                  <thead><tr>{view==="cases"&&<th className="center check-cell"><label className="check-target" title="选择当前列表全部用例"><input type="checkbox" aria-label="选择当前列表全部用例" checked={!!listed.length&&listed.every(c=>checked.includes(c.id))} onChange={e=>setChecked(e.target.checked?[...new Set([...checked,...listed.map(c=>c.id)])]:checked.filter(id=>!listed.some(c=>c.id===id)))}/></label></th>}
                    <th className="case-title-cell">用例</th><th className="case-command">命令</th><th className="num">预期</th><th className="num">实际</th><th className="center">判断</th><th className="num">耗时</th><th className="center">操作</th></tr></thead>
                  <tbody>{listed.map(c=>{
                    const summary=(view==="batch" && current) ? current.results[c.id] : latest.get(c.id)?.summary
                    const selectedRow=selected===c.id
                    return <tr key={c.id} className={selectedRow?"selected":undefined} onClick={()=>detailView(c.id)}>
                      {view==="cases"&&<td className="center check-cell" onClick={e=>e.stopPropagation()}><label className="check-target"><input type="checkbox" aria-label={`选择 ${c.title}`} checked={checked.includes(c.id)} onChange={e=>setChecked(e.target.checked?[...checked,c.id]:checked.filter(id=>id!==c.id))}/></label></td>}
                      <td><span className="row-title">{c.title}</span><code title={c.id} className="row-id">{c.id}</code></td><td className="mono case-command">{c.steps[0].argv[0]}</td><td className="num">{expected(c)}</td>
                      <td className="num">{summary?.exitCodes.map(v=>v??"—").join(" / ")||"—"}</td><td className="center"><Badge status={summary?.status??"pending"}/></td>
                      <td className="num">{summary?`${summary.durationMs} ms`:"—"}</td><td className="center"><button type="button" className="icon ghost" data-current={selectedRow} title="查看证据" aria-label={`查看 ${c.title}`} onClick={e=>{e.stopPropagation();detailView(c.id)}}><ChevronRight/></button></td></tr>
                  })}</tbody>
                </table>
                {!listed.length && <Empty>没有符合当前条件的用例。</Empty>}
              </div>
              <footer className="list-footer"><span>{listed.length} 条 / {suite?.cases.length??0} 条</span>{checked.length>0 && view==="cases" && <span>已选 {checked.length} 条</span>}</footer>
            </section>
            {detailNode}
          </div>
        </>}
        {view==="free" && <div className="work-grid free-grid">
          {matchingTargets.length>1 && <div className="free-target"><div className="compact-field"><span>目标</span><Select label="自由测试目标" value={target.id} options={targetOptions} onChange={chooseTarget}/></div></div>}
          <Free key={target.id} target={target} enabled={enabled} busy={busy} onRun={body=>submit("/free",body)}/>{detailNode}
        </div>}
        {view==="history" && <section className="history-view">
          <div className="panel ordinary history-controls">
            <div className="section-title"><div><h1>历史与对比</h1><p>查看冻结的批次证据，或按用例 ID 对齐两次运行。</p></div>
              {!!frozen && <button type="button" onClick={()=>setExportId(frozen.id)} disabled={active(frozen)}><Download/> 导出</button>}
            </div>
            {runs.length ? <>
              <div className="compact-field"><span>查看批次</span><Select label="查看批次" value={historyId} options={[{value:"",label:"请选择批次"},...runs.map(r=>({value:r.id,label:`${stamp(r.created)} · ${r.title} · ${r.id.slice(0,8)}`}))]} onChange={id=>{setHistoryId(id);setMobileDetail(false)}}/></div>
              <form className="comparison-controls" onSubmit={compare}><div className="compact-field"><span>基准</span><Select label="基准批次" value={base} options={compareOptions} onChange={setBase}/></div>
                <div className="compact-field"><span>目标</span><Select label="目标批次" value={next} options={compareOptions} onChange={setNext}/></div>
                <button className="primary" type="submit" disabled={!base||!next||base===next}><GitCompareArrows/>生成对比</button>
              </form>
              {savedComparisons.length>0 && <div className="compact-field"><span>已存对比</span><Select label="已存对比" value={comparison?.id??""} options={[{value:"",label:"请选择对比"},...savedComparisons.map(c=>({value:c.id,label:`${c.created?stamp(c.created):"历史"} · ${c.baseRunId.slice(0,6)} → ${c.targetRunId.slice(0,6)}`}))]} onChange={id=>void selectComparison(id)}/></div>}
              {frozen && <p className="muted"><code title={frozen.id}>{frozen.id}</code> · CLI {frozen.binary.version} · {frozen.target.label} · <Badge status={frozen.status}/></p>}
            </>:<Empty>完成或启动一次运行后，批次会出现在这里。</Empty>}
          </div>
          {comparison && <section className="panel list-panel compare-panel">
            <div className="split toolbar"><h2>运行对比</h2><div className="compact-field"><span>变化</span><Select label="对比变化筛选" value={compareFilter} options={[{value:"",label:"全部变化"},...["added","removed","regression","fixed","insufficient","input-changed","environment-changed","changed","same-failure","unchanged"].map(v=>({value:v,label:labels[v]}))]} onChange={setCompareFilter}/></div></div>
            <div className="comparison-runs"><button type="button" onClick={()=>showRun(comparison.baseRunId)}><ArrowLeft/> 查看基准</button><button type="button" onClick={()=>showRun(comparison.targetRunId)}>查看目标 <ArrowRight/></button><a className="button secondary" download href={`/api/comparisons/${comparison.id}/export`}><Download/> 对比 JSON</a></div>
            <div className="table-scroll"><table><thead><tr><th>用例</th><th>判断</th><th>变化字段</th><th>基准 / 目标</th><th className="center">操作</th></tr></thead>
              <tbody>{comparison.rows.filter(row=>!compareFilter||row.kind===compareFilter).map(row=><tr key={row.caseId}><td>{row.title}<code className="row-id">{row.caseId}</code></td>
                <td><Badge status={row.kind}/></td><td>{row.changes.map(v=>labels[v]??v).join("、")||"—"}</td>
                <td>{labels[row.before?.status??"pending"]} / {labels[row.after?.status??"pending"]}{row.changes.includes("duration")&&<code className="row-id">{row.before?.durationMs} → {row.after?.durationMs} ms</code>}</td><td className="center"><button type="button" className="icon ghost" title="查看逐项对比" aria-label={`对比 ${row.title}`} onClick={()=>setCompareCase(row.caseId)}><ChevronRight/></button></td></tr>)}</tbody></table></div>
          </section>}
          {frozen && <div className="work-grid">
            <div className="panel list-panel history-list"><div className="table-scroll" ref={listRef}><table><thead><tr><th>冻结用例</th><th className="center">判断</th><th className="center">操作</th></tr></thead><tbody>
              {frozen.cases?.map(c=><tr key={c.id} className={c.id===historyCase?"selected":undefined}><td>{c.title}<code className="row-id">{c.id}</code></td>
                <td className="center"><Badge status={frozen.results[c.id]?.status??"pending"}/></td><td className="center"><button type="button" className="icon ghost" data-current={c.id===historyCase} aria-label={`查看冻结用例 ${c.title}`} title="查看冻结用例" onClick={()=>detailView(c.id)}><ChevronRight/></button></td></tr>)}</tbody></table></div></div>
            {detailNode}
          </div>}
        </section>}
      </main>
    </div>
    {compareCase && comparison && <ComparisonDetail comparison={comparison} caseId={compareCase} onClose={()=>setCompareCase("")}/>}
    {filterOpen && <Dialog label="筛选用例" onClose={()=>setFilterOpen(false)} footer={<><button type="button" onClick={()=>setFilters({...initialFilters,q:filters.q})}>清除条件</button><button type="button" className="primary" onClick={()=>setFilterOpen(false)}>完成</button></>}>
      <div className="form-grid"><div className="form-field"><span>命令</span><Select label="更多条件中的命令" value={filters.command} options={commandOptions} onChange={v=>setFilters({...filters,command:v})}/></div>
        <div className="form-field"><span>判断</span><Select label="更多条件中的判断" value={filters.status} options={statusOptions} onChange={v=>setFilters({...filters,status:v})}/></div>
        <label className="form-field full"><span>用例 ID 精确搜索</span><input className="field exact-search" value={filters.exact} onChange={e=>setFilters({...filters,exact:e.target.value})}/></label></div>
    </Dialog>}
    {info && <Dialog label="运行环境" onClose={()=>setInfo(false)}>{health ? <>
      {health.binary.error && <p className="danger">{health.binary.error}</p>}
      <dl className="info"><dt>二进制版本</dt><dd>{health.binary.version??"不可用"} · {health.binary.os}/{health.binary.arch}</dd><dt>二进制路径</dt><dd><code>{health.binary.path||"未配置"}</code></dd>
        <dt>SHA-256</dt><dd><code>{health.binary.sha256??"—"}</code></dd><dt>相邻源码</dt><dd>{health.binary.sourceVersion??"—"} · <code>{health.binary.sourceRevision??"—"}</code></dd>
        <dt>能力</dt><dd>{Object.entries(health.binary.capabilities).map(([k,v])=>`${k} ${v?"✓":"待验收"}`).join(" · ")}</dd><dt>目标连接</dt><dd>{health.targets.map(t=><div key={t.id}>{t.label}{t.endpoint && ` · ${t.endpoint}`}{t.credentialSource&&` · ${t.credentialSource}`}</div>)}</dd>
      </dl></>:<Empty>正在读取本机环境。</Empty>}</Dialog>}
    {exportId && <Dialog label="导出运行报告" onClose={()=>setExportId("")}>
      <p>报告绑定本次批次 <code>{exportId}</code>。</p>
      <p>{reportTarget?.id==="fixture"?"包含采集的标准流与请求证据。反馈 ZIP 附带受控样本原件。":"包含脱敏参数、stdin、输出及回读节选和附件摘要。反馈 ZIP 需要同一连接和 Agent 环境。"}</p>
      <div className="actions">{[["html","HTML 离线报告"],["json","JSON 证据"],["zip","反馈 ZIP"]].map(([type,label])=><a className="button secondary" key={type} href={`/api/runs/${exportId}/export/${type}`} download><Download/>{label}</a>)}</div>
    </Dialog>}
  </div>
}
createRoot(document.getElementById("root")!).render(<App/>)
