import { ArrowLeft, Check, ChevronDown, CircleHelp, Play, X } from "lucide-react"
import { useState } from "react"
import type { ReactNode } from "react"
import { Badge, Code, Empty, HelpTip } from "./controls"
import { expected, labels, pretty } from "./domain"
import type { Case, Observation, Result, Target } from "./domain"

const tabs=["逐项断言","进程","事件","运行记录"]
function agentFromArgv(argv:string[],fallback?:string){
  if(argv[0]==="catalog" && argv[1]==="agent" && argv[2]==="show") return argv[3]||"—"
  const flag=argv.findIndex(value=>value==="--agent" || value.startsWith("--agent="))
  const agent=flag>=0 ? (argv[flag]==="--agent" ? argv[flag+1] : argv[flag].slice("--agent=".length)) : undefined
  return agent==="{{agent}}" ? fallback??"—" : agent??"—"
}

export function Inspector({item,result,loading,onBack,onRun,canRun,busy,target,cancel,splitScroll}:{
  item?:Case;result?:Result;loading?:boolean;onBack?:()=>void;onRun?:()=>void;canRun?:boolean;busy?:boolean;target?:Target;cancel?:ReactNode;splitScroll?:boolean
}){
  const [tab,setTab]=useState(0)
  const [step,setStep]=useState(0)
  if(!item)return <aside className="panel inspector"><Empty>{onBack?"选择用例":"运行后显示输出"}</Empty></aside>
  const local=target?.mode==="local"
  const tabNames=local?tabs:["逐项断言","进程","事件与请求","实例回读"]
  const index=Math.min(step,item.steps.length-1)
  const observation=result?.steps[index]
  const def=item.steps[index]
  const checks=observation?.checks ?? def.checks ?? []
  const firstFailure=observation?.checks.find(c=>c.status!=="pass")
  const actual=observation?.process.exit
  const wanted=def.checks?.find(c=>c.path==="process.exit")?.value
  const exitSummary=observation ? `预期退出 ${wanted ?? "—"}，实际退出 ${actual ?? "—"}` : `预期退出 ${expected(item)}`
  const runState=observation?.platformState??"unknown"
  const showRunState=runState!=="unknown" && runState!=="completed"
  const runLabel=busy?"处理中…":"运行此例"
  return <aside className="panel inspector" aria-label="用例详情">
    <div className="inspector-head">
      <div className="inspector-heading">
        {onBack && <button type="button" className="icon ghost mobile-back" aria-label="返回用例" title="返回用例" onClick={onBack}><ArrowLeft aria-hidden="true"/></button>}
        <div className="title-with-help inspector-title">
          <h2 title={item.title}>{item.title}</h2>
          <HelpTip label="查看用例说明">
            <strong>{item.title}</strong>
            <div><code>{item.id}</code> · {exitSummary}</div>
            <div>{item.purpose}</div>
            <div className="muted">{item.source}</div>
          </HelpTip>
        </div>
        <div className="inspector-actions">
          {result && <Badge status={result.status}/>}
          {cancel && <span className="mobile-cancel">{cancel}</span>}
          {onRun && <button type="button" className="secondary detail-run" disabled={!canRun || busy} aria-busy={busy} aria-label={runLabel} onClick={onRun} title={canRun?runLabel:"需要可用的 CLI 和目标"}>
            <Play aria-hidden="true"/><span>{runLabel}</span>
          </button>}
        </div>
      </div>
      {(firstFailure || result?.reason || showRunState) && <div className="inspector-status">
        {showRunState && <Badge status={runState}/>}
        {firstFailure && <strong className={firstFailure.status==="fail"?"danger":""}>{firstFailure.label}{firstFailure.status==="fail"?"未满足":"证据不足"}</strong>}
        {result?.reason && <p>{result.reason}</p>}
      </div>}
    </div>
    {item.steps.length>1 && <div className="step-nav" aria-label="用例步骤">{item.steps.map((s,i)=><button type="button" key={i} aria-pressed={index===i} className={index===i?"primary":"ghost"} onClick={()=>setStep(i)}>步骤 {i+1} · {s.argv[0]}</button>)}</div>}
    <div className="tabs" aria-label="证据视图">{tabNames.map((t,i)=><button type="button" key={t} aria-pressed={tab===i} onClick={()=>setTab(i)}>{t}</button>)}</div>
    <div key={splitScroll?`${tab}-${index}`:undefined} className="detail-body" aria-busy={loading}
      role={splitScroll?"region":undefined} aria-label={splitScroll?"详情内容":undefined} tabIndex={splitScroll?0:undefined}>
      {loading && <p role="status" className="muted">正在读取证据…</p>}
      {tab===0 && <div className="assertions">
        {checks.map((c,i)=>{
          const judgment=observation?.checks[i]
          const status=judgment?.status
          return <div className={`assertion ${status??"expected"}`} key={i}>
            <span className="check-icon" aria-hidden="true">{status==="pass"?<Check/>:status==="fail"?<X/>:<CircleHelp/>}</span>
            <div>
              <div className="split"><strong>{c.label}</strong>{status && <span className="assert-status">{labels[status]}</span>}</div>
              <code title={c.path}>{c.path}</code>
              <dl className="assert-values">
                <div><dt>预期 · {labels[c.op==="schema"?"schema_check":c.op]}</dt><dd><code>{pretty(c.value)}</code></dd></div>
                {judgment && <div><dt>实际</dt><dd><code>{pretty(judgment.actual)}</code></dd></div>}
              </dl>
            </div>
          </div>
        })}
        {!checks.length && <Empty>{observation?"本次自由测试没有设置预期。":"运行后可查看进程证据。"}</Empty>}
      </div>}
      {tab===1 && <div className="evidence-grid">
        {target?.providerModel && <p>模型 {target.providerModel} · <code>{target.endpoint}</code></p>}
        <Evidence label="argv" value={observation?.process.argv ?? def.argv}/>
        <Evidence label="stdin" value={observation?.process.stdin ?? def.stdin ?? ""}/>
        <div className="split process-context"><span className="muted">CLI 工作目录 · {observation?.process.cwd ?? "临时用例目录"}</span><span className="muted">目标 Agent · {agentFromArgv(observation?.process.argv??def.argv,target?.agent)}</span>{target?.runtimeDir && <span className="muted">目标 Runtime · <code>{target.runtimeDir}</code></span>}</div>
        {observation && <>
          <div className="notice">退出 {actual ?? "—"} · {observation.process.durationMs.toLocaleString()} ms
            {observation.process.signal && ` · ${observation.process.signal}`}{observation.process.interrupted && " · 已发送中断"}{observation.process.forced && " · 已强制结束"}
            {observation.process.error && <p className="danger">{observation.process.error}</p>}</div>
          <Evidence label={`stdout · ${observation.process.stdout.bytes.toLocaleString()} 字节${observation.process.stdout.truncated?" · 采集已截断":""}`} value={observation.process.stdout.text}/>
          <Evidence label={`stderr · ${observation.process.stderr.bytes.toLocaleString()} 字节${observation.process.stderr.truncated?" · 采集已截断":""}`} value={observation.process.stderr.text}/>
        </>}
        {!!item.samples?.length && <Evidence label="本地样本摘要" value={item.samples}/>}
      </div>}
      {tab===2 && (observation ? <Requests observation={observation} target={target}/> : <Empty>暂无事件。</Empty>)}
      {tab===3 && <div className="evidence-grid">
        {observation && <><Evidence label="关联系统身份" value={observation.identity}/><Badge status={observation.platformState}/></>}
        {observation?.readback ? <Evidence label={local?"本地 Run 记录":"实例回读"} value={observation.readback}/> : <Empty>暂无运行记录。</Empty>}
      </div>}
    </div>
  </aside>
}
function Evidence({label,value}:{label:string;value:unknown}){return <section><div className="evidence-label">{label} <span>只读</span></div><Code label={label} value={pretty(value)}/></section>}
function Requests({observation,target}:{observation:Observation;target?:Target}){
  return <div className="evidence-grid">
    <Evidence label="CLI 识别身份" value={observation.identity}/>
    <h3>公开事件时间线</h3>
    {observation.events?.length ? observation.events.map((event,i)=><details className="event" key={i}><summary><span>{String(event.type??"事件")}</span><span className="muted mono">{String(event.timestamp??i+1)}</span><ChevronDown size={15}/></summary><Code label={String(event.type??"事件")} value={pretty(event)}/></details>) : <p className="muted">当前输出未采集 JSONL 事件。</p>}
    {target?.mode!=="local" && <>
    <h3>服务请求 · {observation.requests.length}</h3>
    {!observation.requests.length && <p className="muted">{target?.id==="fixture"?"受控服务未收到请求。":"真实实例通过 CLI 访问，服务端入站请求不可见。"}</p>}
    {observation.requests.map((request,i)=><details className="event" key={i}><summary><span className="mono">{i+1}. {request.method} {request.path}</span><span className={request.httpStatus>=400?"danger":"muted"}>{request.httpStatus}</span><ChevronDown size={15}/></summary><Code label={request.path} value={pretty(request)}/></details>)}
    </>}
  </div>
}
