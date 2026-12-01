import { ProviderDialog } from "./ProviderDialog"
import type { ProviderFields } from "./ProviderDialog"
import { AppearanceControls } from "./AppearanceControls";
import { Activity, ArrowLeft, ArrowRight, Boxes, ChevronRight, CircleHelp, Download, FlaskConical, FolderOpen, GitCompareArrows, History, ListChecks, Play, Search, SlidersHorizontal, Square, Terminal } from "lucide-react"
import { createRoot } from "react-dom/client"
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import type { FormEvent } from "react"
import { Badge, Code, Dialog, Empty, HelpTip, Select } from "./controls"
import { Free } from "./Free"
import { ComparisonDetail } from "./ComparisonDetail"
import { CatalogDialog } from "./WorkspaceCatalog"
import { Inspector } from "./Inspector"
import { active, api, expected, issue, labels, pretty, stamp } from "./domain"
import type { Case, Comparison, Health, Result, Run, Target, Testset, TestsetEntry, WorkspaceCatalog } from "./domain"
import "./style.css"

const nav = [{id:"cases",label:"用例测试",icon:ListChecks},{id:"free",label:"自由测试",icon:FlaskConical},{id:"batch",label:"整集测试",icon:Boxes},{id:"history",label:"历史与对比",icon:History}] as const
type View = typeof nav[number]["id"]
const statusOptions=[{value:"",label:"全部状态"},...["pass","fail","pending","observe","insufficient","skipped"].map(v=>({value:v,label:labels[v]}))]
const commandOptions=[{value:"",label:"全部命令"},...["query","execute","catalog","--version"].map(v=>({value:v,label:v}))]
const emptyTarget:Target={id:"workspace",label:"本地 CLI",available:false,mode:"local"}
type Filters={q:string;command:string;status:string;exact:string}
const initialParams=new URLSearchParams(location.search)
const initialFilters={q:"",command:"",status:"",exact:""}
function App(){
  const [health,setHealth]=useState<Health>()
  const [sets,setSets]=useState<TestsetEntry[]>([])
  const [setId,setSetId]=useState("")
  const [loadedSuite,setSuite]=useState<Testset>()
  const suite=loadedSuite?.id===setId ? loadedSuite : undefined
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
  const [action,setAction]=useState(false)
  const actionLock=useRef(false)
  const [providerRequest,setProviderRequest]=useState<{path:string; body:object}>()
  const [providerDefaults,setProviderDefaults]=useState({endpoint:"",model:""})
  const [error,setError]=useState("")
  const [detail,setDetail]=useState<Result>()
  const [detailLoading,setDetailLoading]=useState(false)
  const [info,setInfo]=useState(false)
  const [catalogOpen,setCatalogOpen]=useState(false)
  const [catalog,setCatalog]=useState<WorkspaceCatalog>()
  const [catalogError,setCatalogError]=useState("")
  const [catalogLoading,setCatalogLoading]=useState(false)
  const [catalogRevision,setCatalogRevision]=useState(0)
  const [exportId,setExportId]=useState("")
  const [base,setBase]=useState("")
  const [next,setNext]=useState("")
  const [comparison,setComparison]=useState<Comparison>()
  const [compareFilter,setCompareFilter]=useState("")
  const [savedComparisons,setSavedComparisons]=useState<Comparison[]>([])
  const [compareCase,setCompareCase]=useState("")
  const [compareOpen,setCompareOpen]=useState(false)
  const canvas=useRef<HTMLElement>(null)
  const listRef=useRef<HTMLDivElement>(null)
  const savedTableScroll=useRef(0)
  const detailTransition=useRef<"open"|"back">()
  const savedPageScroll=useRef(0)

  useEffect(()=>{
    void Promise.all([api<Health>("/health"),api<TestsetEntry[]>("/testsets"),api<Run[]>("/runs"),api<Comparison[]>("/comparisons")]).then(([h,s,r,c])=>{setHealth(h);setSets(s);setSetId(s.find(entry=>entry.id===initialParams.get("set"))?.id??h.defaultTestset??"workspace");setRuns(r);setSavedComparisons(c);const live=r.find(active);if(live)void api<Run>(`/runs/${live.id}`).then(setRun).catch(e=>setError(issue(e))) }).catch(e=>setError(issue(e)))
  },[])
  useEffect(()=>{
    if(!setId)return
    let live=true
    void api<Testset>(`/testsets/${setId}`).then(data=>{
      if(live){listRef.current?.scrollTo(0,0);setSuite(data);setSelected(data.cases[0]?.id??"");setChecked([]);if(!initialParams.get("case"))setMobileDetail(false);setFilters(initialFilters)}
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
  const workspace=health?.targets.find(t=>t.id==="workspace")
  const target=workspace??emptyTarget
  useEffect(()=>{
    if(!workspace?.available)return
    let active=true
    setCatalogLoading(true);setCatalogError("")
    void api<WorkspaceCatalog>("/workspace/catalog").then(value=>{if(active)setCatalog(value)})
      .catch(err=>{if(active)setCatalogError(issue(err))}).finally(()=>{if(active)setCatalogLoading(false)})
    return()=>{active=false}
  },[workspace?.available,catalogRevision])
  const targetValid=target.available
  const enabled=targetValid && !health?.binary.error && !!health
  const busy=runActive || action
  const latest=useMemo(()=>{
    const result=new Map<string,Run>()
    for(const entry of runs){
      if(entry.testsetId!==setId || entry.target.id!==target.id || entry.target.mode!==target.mode)continue
      for(const id of Object.keys(entry.results)) if(!result.has(id))result.set(id,entry)
    }
    return result
  },[runs,setId,target.id,target.mode])
  const current=(view==="batch" || view==="cases")&&run?.testsetId===setId&&run.target.id===target.id ? run : undefined
  function evidenceRunFor(id:string){
    if(current && (view==="batch" || current.cases?.some(c=>c.id===id))){
      return current.results[id] ? current : undefined
    }
    return latest.get(id)
  }
  const listed=suite?.cases.filter(c=>{
    const summary=evidenceRunFor(c.id)?.results[c.id]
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
  const link=view==="history" ? (frozen?.results[historyCase]?frozen.id:undefined) : view==="free" ? (item && run?.results[item.id]?run.id:undefined) : item ? evidenceRunFor(item.id)?.id : undefined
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
    if(!enabled || suite?.id!==setId)return
    const body={testsetId:setId,targetId:target.id,operationId:crypto.randomUUID(),caseIds:ids}
    if(suite.category==="provider")setProviderRequest({path:"/runs",body})
    else void submit("/runs",body)
  }
  function go(v:View){setView(v);setMobileDetail(false);setError("");canvas.current?.scrollTo(0,0)}
  function detailView(id:string){
    savedTableScroll.current=listRef.current?.scrollLeft??0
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
      listRef.current?.scrollTo(savedTableScroll.current,0)
      canvas.current?.scrollTo(0,savedPageScroll.current)
      listRef.current?.querySelector<HTMLElement>('[data-current="true"]')?.focus({preventScroll:true})
    }
  },[mobileDetail])
  const filterCount=Number(!!filters.command)+Number(!!filters.status)+Number(!!filters.exact)
  const canRun=enabled && suite?.id===setId
  const reportTarget=runs.find(r=>r.id===exportId)?.target
  const lastComplete=[...runs].filter(r=>r.finished)
  const compareOptions=[{value:"",label:"请选择批次"},...lastComplete.map(r=>({value:r.id,label:`${stamp(r.created)} · ${r.title}${r.target.providerModel ? " · "+r.target.providerModel : ""} · ${r.id.slice(0,8)}` }))]
  async function compare(e:FormEvent){
    e.preventDefault()
    setError("")
    try{const item=await api<Comparison>("/comparisons",{baseRunId:base,targetRunId:next});setComparison(item);setSavedComparisons(old=>[item,...old]);setCompareFilter("");setCompareOpen(false)}
    catch(err){setError(issue(err))}
  }
  async function selectComparison(id:string){
    if(!id){setComparison(undefined);return}
    try{const item=await api<Comparison>(`/comparisons/${id}`);setComparison(item);setCompareFilter("");setBase(item.baseRunId);setNext(item.targetRunId);setCompareOpen(false)}
    catch(error){setError(issue(error))}
  }
  function runWithProvider(provider:ProviderFields){
    if(!providerRequest)return
    if(!("saved" in provider))setProviderDefaults({endpoint:provider.endpoint,model:provider.model})
    void submit(providerRequest.path,{...providerRequest.body,provider})
    setProviderRequest(undefined)
  }
  const showRun=(id:string)=>{setHistoryId(id);go("history")}
  const selectedIds=checked.length?checked:[selected]
  const runLabel=view==="batch"?"运行整集":checked.length?`运行所选（${checked.length}）`:"运行用例"
  const cancelButton=runActive && run && <button type="button" className="danger-button run-action" disabled={run.status==="cancelling"} aria-busy={run.status==="cancelling"} onClick={()=>void api<Run>(`/runs/${run.id}/cancel`,{}).then(setRun).catch(e=>setError(issue(e)))}>
    <Square/>{run.status==="cancelling"?"处理中…":"取消运行"}</button>
  const detailNode=<Inspector key={`${view}-${frozen?.id??""}-${item?.id??"empty"}`} item={item} result={detail} loading={detailLoading} onBack={view==="free"?undefined:back}
    onRun={view==="cases" && item ? ()=>start([item.id]):undefined} canRun={canRun} busy={busy}
    splitScroll={view==="cases"} cancel={view!=="free"?cancelButton:undefined} target={view==="history"?frozen?.target:view==="free"&&item?run?.target:item&&link?evidenceRunFor(item.id)?.target:suite?.category==="provider"?{...target,runtimeDir:undefined}:target}/>
  const batchTotal=current?.cases?.length??suite?.cases.length??0
  const batchCompleted=current?Object.keys(current.results).length:0
  const pendingChats=current?Object.values(current.results).flatMap(result=>result.pending??[]):[]
  return <div className="app">
    <header className="topbar">
      <div className="brand" aria-label="Platform CLI 审核台"><span className="brand-icon"><Terminal size={19}/></span><span className="brand-name"><span className="brand-en">Platform CLI </span><span className="brand-zh">审核台</span></span></div>
      <div className="header-env"><button type="button" className="ghost version" onClick={()=>setInfo(true)} title="CLI 运行环境"><Activity/> <span>{health?.binary.version ? `CLI ${health.binary.version}` : "CLI 版本"}</span></button>
        <span className="environment"><i/>{view==="history"?(frozen?.target.label??"历史记录"):target.label}</span></div>
      <div className="top-actions">
        <AppearanceControls />
      </div>
    </header>
    <div className="frame">
      <nav className="navigation" aria-label="审核工作区">
        {nav.map(({id,label,icon:Icon})=><button type="button" key={id} onClick={()=>go(id)} aria-current={view===id?"page":undefined} title={label}><Icon/><span>{label}</span></button>)}
        <div className="nav-footer"><button type="button" className="ghost" onClick={()=>setInfo(true)} title="运行环境"><CircleHelp/> <span>运行环境</span></button></div>
      </nav>
      <main ref={canvas} className={`workspace${view==="cases"?" case-workspace":""}${mobileDetail?" show-detail":""}`}>
        {error && <p role="alert" className="error-banner">{error}</p>}
        {(view==="cases"||view==="batch") && <>
          <header className="panel page-heading">
            <div className="title-with-help"><h1>{view==="cases"?"用例测试":"整集测试"}</h1>
              <HelpTip label="查看运行说明">
                <div>{view==="batch"?"整集按用例顺序执行，筛选只影响展示。":"每条命令在本地 Runtime 中独立执行。"}</div>
                {suite?.title && <div>{suite.title}</div>}
                {suite?.category==="provider" ? <div>运行时选择 Provider，使用独立临时 Runtime。</div> : <code>{target.runtimeDir}</code>}
              </HelpTip>
            </div>
            {sets.length>1 && <div className="suite-tools">
              <div className="command-groups" role="group" aria-label="命令类型">
                <button type="button" aria-pressed={setId==="workspace"} onClick={()=>setSetId("workspace")}>普通命令</button>
                <button type="button" aria-pressed={setId!=="workspace"} onClick={()=>{if(setId==="workspace")setSetId("query-answer")}}>智能体命令</button>
              </div>
              {setId!=="workspace" && <select className="field suite-picker" aria-label="测试集" value={setId} onChange={e=>setSetId(e.target.value)}>
                {(["provider","agent"] as const).map(group=><optgroup key={group} label={group==="provider"?"自定义 Provider":"本地演示 Provider"}>
                  {sets.filter(s=>s.category===group).map(s=><option key={s.id} value={s.id}>{s.title}</option>)}
                </optgroup>)}
              </select>}
            </div>}
            {view==="batch" ? <div className="batch-progress" aria-live="polite">
              <span>已完成 {batchCompleted}/{batchTotal}</span>
              <progress aria-label="整集进度" value={batchCompleted} max={batchTotal||1}/>
            </div> : <span className="muted case-count">{suite ? `${suite.cases.length} 条` : "读取中…"}</span>}
            <div className="page-heading-actions">
              {workspace && <button type="button" className="compact-action" aria-label="查看目录" title="查看目录" onClick={()=>setCatalogOpen(true)} disabled={!target.available}><FolderOpen/><span>目录</span></button>}
              {current && <button type="button" className="compact-action" aria-label="导出" onClick={()=>setExportId(current.id)} disabled={active(current)} title={active(current)?"批次运行中":"导出当前批次"}><Download/><span>导出</span></button>}
            </div>
          </header>
          {target.error && <p role="status" className="notice">{target.error}</p>}
          {health?.demoModelError && suite?.category==="agent" && <p role="alert" className="error-banner">{health.demoModelError}</p>}
          {view==="batch" && current?.error && <p role="alert" className="error-banner">{current.error}</p>}
          {view==="batch" && pendingChats.length>0 && <details className="panel pending-chats"><summary>待处理或未确认的 Chat</summary>
            <Code label="待处理 Chat" value={pretty(pendingChats)}/></details>}
          <div className={`work-grid${view==="cases"?" case-split":""}`}>
            <section className="panel list-panel">
              <div className="case-toolbar" aria-label="用例搜索与操作">
                <label className="search-control"><Search/><input className="field" type="search" aria-label="搜索用例" placeholder="搜索" value={filters.q} onChange={e=>setFilters({...filters,q:e.target.value})}/></label>
                <div className="quick-filters">
                  <Select label="命令筛选" value={filters.command} options={commandOptions} onChange={v=>setFilters({...filters,command:v})}/>
                  <Select label="判断筛选" value={filters.status} options={statusOptions} onChange={v=>setFilters({...filters,status:v})}/>
                </div>
                <button type="button" onClick={()=>setFilterOpen(true)} className="compact-action filter-button" aria-label="筛选" title="筛选"><SlidersHorizontal/><span>筛选</span>{filterCount? <small>{filterCount}</small>:null}</button>
                {cancelButton || <button type="button" className="primary run-action" disabled={!canRun || busy || (view==="cases"&&!checked.length&&!selected)} aria-busy={action} onClick={()=>start(view==="batch"?undefined:selectedIds)}><Play/>{action?"处理中…":runLabel}</button>}
              </div>
              {filterCount>0 && <p className="active-filters">已筛选　{[filters.command,labels[filters.status],filters.exact].filter(Boolean).join(" · ")}</p>}
              <div className="table-scroll" ref={listRef} role={view==="cases"?"region":undefined} aria-label={view==="cases"?"用例列表":undefined} tabIndex={view==="cases"?0:undefined}>
                <table className="case-table">
                  <thead><tr>{view==="cases"&&<th className="center check-cell"><label className="check-target" title="选择当前列表全部用例"><input type="checkbox" aria-label="选择当前列表全部用例" checked={!!listed.length&&listed.every(c=>checked.includes(c.id))} onChange={e=>setChecked(e.target.checked?[...new Set([...checked,...listed.map(c=>c.id)])]:checked.filter(id=>!listed.some(c=>c.id===id)))}/></label></th>}
                    <th className="case-title-cell">用例</th><th className="case-command">命令</th><th className="num">预期</th><th className="num">实际</th><th className="center">判断</th><th className="num">耗时</th><th className="center">操作</th></tr></thead>
                  <tbody>{listed.map(c=>{
                    const summary=evidenceRunFor(c.id)?.results[c.id]
                    const selectedRow=selected===c.id
                    return <tr key={c.id} className={selectedRow?"selected":undefined} onClick={()=>detailView(c.id)}>
                      {view==="cases"&&<td className="center check-cell" onClick={e=>e.stopPropagation()}><label className="check-target"><input type="checkbox" aria-label={`选择 ${c.title}`} checked={checked.includes(c.id)} onChange={e=>setChecked(e.target.checked?[...checked,c.id]:checked.filter(id=>id!==c.id))}/></label></td>}
                      <td><span className="row-title">{c.title}</span><code title={c.id} className="row-id">{c.id}</code></td><td className="mono case-command">{c.steps[0].argv[0]}</td><td className="num">{expected(c)}</td>
                      <td className="num">{summary?.exitCodes.map(v=>v??"—").join(" / ")||"—"}</td><td className="center"><Badge status={summary?.status??"pending"}/></td>
                      <td className="num">{summary?`${summary.durationMs} ms`:"—"}</td><td className="center"><button type="button" className="icon ghost" data-current={selectedRow} title="查看证据" aria-label={`查看 ${c.title}`} onClick={e=>{e.stopPropagation();detailView(c.id)}}><ChevronRight/></button></td></tr>
                  })}</tbody>
                </table>
                {!listed.length && <Empty>{suite?"没有符合当前条件的用例。":"正在读取用例…"}</Empty>}
              </div>
              {suite && listed.length!==suite.cases.length && <footer className="list-footer">{listed.length} / {suite ? `${suite.cases.length} 条` : "读取中…"}</footer>}
            </section>
            {detailNode}
          </div>
        </>}
        {view==="free" && <div className="work-grid free-grid">
          <Free key={target.id} target={target} catalog={catalog} enabled={enabled} busy={busy} cancel={cancelButton} onProviderRun={body=>setProviderRequest({path:"/free",body})} onRun={body=>submit("/free",body)}/>{detailNode}
        </div>}
        {view==="history" && <section className="history-view">
          <header className="panel page-heading history-heading">
            <h1>历史与对比</h1>
            {runs.length>0 && <div className="history-batch-select"><Select label="查看批次" value={historyId} options={[{value:"",label:"选择批次"},...runs.map(r=>({value:r.id,label:`${stamp(r.created)} · ${r.title}${r.target.providerModel ? " · "+r.target.providerModel : ""} · ${r.id.slice(0,8)}`}))]} onChange={id=>{setHistoryId(id);setMobileDetail(false)}}/></div>}
            <div className="page-heading-actions">
              {runs.length>0 && <button type="button" className="compact-action" aria-label="对比" title="对比" onClick={()=>{setError("");setCompareOpen(true)}}><GitCompareArrows/><span>对比</span></button>}
              {frozen && <button type="button" className="compact-action" aria-label="导出" title="导出" onClick={()=>setExportId(frozen.id)} disabled={active(frozen)}><Download/><span>导出</span></button>}
              {cancelButton}
            </div>
          </header>
          {!runs.length && <Empty>暂无运行历史。</Empty>}
          {comparison && <section className="panel list-panel compare-panel">
            <div className="comparison-toolbar">
              <h2>运行对比</h2>
              <div className="comparison-runs">
                <button type="button" className="compact-action" aria-label="查看基准" title="查看基准" onClick={()=>showRun(comparison.baseRunId)}><ArrowLeft/><span>查看基准</span></button>
                <button type="button" className="compact-action" aria-label="查看目标" title="查看目标" onClick={()=>showRun(comparison.targetRunId)}><ArrowRight/><span>查看目标</span></button>
                <a className="button secondary compact-action" aria-label="对比 JSON" title="对比 JSON" download href={`/api/comparisons/${comparison.id}/export`}><Download/><span>对比 JSON</span></a>
              </div>
              <div className="compact-field comparison-filter"><Select label="对比变化筛选" value={compareFilter} options={[{value:"",label:"全部变化"},...["added","removed","regression","fixed","insufficient","input-changed","environment-changed","changed","same-failure","unchanged"].map(v=>({value:v,label:labels[v]}))]} onChange={setCompareFilter}/></div>
            </div>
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
    {providerRequest && <ProviderDialog saved={health?.savedProvider} configError={health?.savedProviderError} defaults={providerDefaults} onRun={runWithProvider} onClose={()=>setProviderRequest(undefined)}/>}
    {catalogOpen && workspace && <CatalogDialog target={workspace} data={catalog} error={catalogError} loading={catalogLoading} onRefresh={()=>setCatalogRevision(old=>old+1)} onClose={()=>setCatalogOpen(false)}/>}
    {compareOpen && <Dialog label="运行对比" onClose={()=>setCompareOpen(false)}
      footer={<button className="primary" type="submit" form="compare-runs" disabled={!base||!next||base===next}><GitCompareArrows/>生成对比</button>}>
      {error && <p role="alert" className="field-error">{error}</p>}
      <form className="form-grid" id="compare-runs" onSubmit={compare}>
        <div className="form-field"><span>基准</span><Select label="基准批次" value={base} options={compareOptions} onChange={setBase}/></div>
        <div className="form-field"><span>目标</span><Select label="目标批次" value={next} options={compareOptions} onChange={setNext}/></div>
        {savedComparisons.length>0 && <div className="form-field full"><span>已存对比</span><Select label="已存对比" value={comparison?.id??""} options={[{value:"",label:"请选择对比"},...savedComparisons.map(c=>({value:c.id,label:`${c.created?stamp(c.created):"历史"} · ${c.baseRunId.slice(0,6)} → ${c.targetRunId.slice(0,6)}`}))]} onChange={id=>void selectComparison(id)}/></div>}
      </form>
    </Dialog>}
    {compareCase && comparison && <ComparisonDetail comparison={comparison} caseId={compareCase} onClose={()=>setCompareCase("")}/>}
    {filterOpen && <Dialog label="筛选用例" onClose={()=>setFilterOpen(false)} footer={<><button type="button" onClick={()=>setFilters({...initialFilters,q:filters.q})}>清除条件</button><button type="button" className="primary" onClick={()=>setFilterOpen(false)}>完成</button></>}>
      <div className="form-grid"><div className="form-field"><span>命令</span><Select label="更多条件中的命令" value={filters.command} options={commandOptions} onChange={v=>setFilters({...filters,command:v})}/></div>
        <div className="form-field"><span>判断</span><Select label="更多条件中的判断" value={filters.status} options={statusOptions} onChange={v=>setFilters({...filters,status:v})}/></div>
        <label className="form-field full"><span>用例 ID 精确搜索</span><input className="field exact-search" value={filters.exact} onChange={e=>setFilters({...filters,exact:e.target.value})}/></label></div>
    </Dialog>}
    {info && <Dialog label="运行环境" onClose={()=>setInfo(false)}>{health ? <>
      {health.binary.error && <p className="danger">{health.binary.error}</p>}
      <dl className="info"><dt>二进制版本</dt><dd>{health.binary.version??"不可用"} · {health.binary.os}/{health.binary.arch}</dd><dt>二进制路径</dt><dd><code>{health.binary.path||"未配置"}</code></dd>
        <dt>SHA-256</dt><dd><code>{health.binary.sha256??"—"}</code></dd><dt>构建来源</dt><dd><code>{health.binary.sourceRevision??"—"}</code>{health.binary.sourceModified && " · 含本地改动"}</dd>
        <dt>能力</dt><dd>{Object.entries(health.binary.capabilities).map(([k,v])=>`${k} ${v?"✓":"待验收"}`).join(" · ")}</dd><dt>运行目录</dt><dd>{health.targets.map(t=><div key={t.id}>{t.label}{t.endpoint && ` · ${t.endpoint}`}{t.credentialSource&&` · ${t.credentialSource}`}{t.runtimeDir&&<div><code>{t.runtimeDir}</code></div>}</div>)}</dd>
      </dl></>:<Empty>正在读取本机环境。</Empty>}</Dialog>}
    {exportId && <Dialog label="导出运行报告" onClose={()=>setExportId("")}>
      <p>报告绑定本次批次 <code>{exportId}</code>。</p>
      <p>{reportTarget?.mode==="local"?"包含命令、标准流和本地 Run 记录节选。":reportTarget?.id==="fixture"?"反馈 ZIP 附带受控样本。":"包含命令、标准流与历史回读节选。"}</p>
      <div className="actions">{[["html","HTML 离线报告"],["json","JSON 证据"],["zip","反馈 ZIP"]].map(([type,label])=><a className="button secondary" key={type} href={`/api/runs/${exportId}/export/${type}`} download><Download/>{label}</a>)}</div>
    </Dialog>}
  </div>
}
createRoot(document.getElementById("root")!).render(<App/>)
