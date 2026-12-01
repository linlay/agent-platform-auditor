import { FileDown, Code2, Paperclip } from "lucide-react"
import { useRef, useState } from "react"
import type { ReactNode } from "react"
import { Code, HelpTip, Select } from "./controls"
import { api, issue, pretty } from "./domain"
import type { Case, Command, Target, WorkspaceCatalog } from "./domain"

type Fields = {
  command:Command;resource:string;action:string;agent:string;chat:string;model:string;format:string;message:string;messageMode:string;
  stdin:string;timeout:string;accessLevel:string;skills:string;references:string;requestId:string;planning:string;editing:string;schema:string;inputMode:string;input:string
}
type Upload={file:File;field:string}
const initial:Fields={command:"query",resource:"agent",action:"list",agent:"review",chat:"",model:"",format:"json",message:"请回复 CLI_AUDIT_OK。",messageMode:"flag",stdin:"",timeout:"",accessLevel:"",skills:"",references:"",requestId:"",planning:"",editing:"",schema:'{"type":"object","properties":{"marker":{"type":"string"}},"required":["marker"]}',inputMode:"",input:""}
const opts=(items:string[])=>items.map(v=>({value:v,label:v||"省略"}))
const errorsFor:Partial<Record<keyof Fields,string>>={agent:"填写 Agent key",message:"填写消息",schema:"输出 Schema 必须是 JSON 对象",input:"输入必须是有效 JSON",stdin:"stdin 必须是有效 JSON",references:"引用必须是 JSON 数组",timeout:"时长示例为 30s"}
export function Free({target,catalog,busy,enabled,cancel,onRun,onProviderRun}:{target:Target;catalog?:WorkspaceCatalog;busy:boolean;enabled:boolean;cancel?:ReactNode;onRun:(body:object)=>Promise<void>;onProviderRun:(body:object)=>void}){
  const [fields,setFields]=useState<Fields>(()=>({...initial,agent:target.agent??""}))
  const [uploads,setUploads]=useState<Upload[]>([])
  const [draft,setDraft]=useState<Case>()
  const [draftError,setDraftError]=useState("")
  const [invalid,setInvalid]=useState<keyof Fields>()
  const form=useRef<HTMLFormElement>(null)
  function change<K extends keyof Fields>(key:K,value:Fields[K]){
    setFields(old=>({...old,[key]:value,...(key==="command"?{format:value==="catalog"?"":"json"}:{})}))
    setDraft(undefined);setInvalid(undefined);setDraftError("")
  }
  function uploadChange(value:Upload[]){setUploads(value);setDraft(undefined);setDraftError("")}
  function invalidField():keyof Fields|undefined {
    if(fields.timeout && !/^(?:[0-9]+(?:\.[0-9]+)?(?:ms|us|µs|μs|ns|s|m|h))+$/.test(fields.timeout)) return "timeout"
    if(fields.command==="catalog") return fields.action==="show" && !fields.agent.trim() ? "agent" : undefined
    if(!fields.agent.trim()) return "agent"
    if((fields.command==="execute" || (!fields.stdin.trim() && !(fields.chat && (fields.references || uploads.length)))) && !fields.message.trim()) return "message"
    if(fields.references && !parse(fields.references,Array.isArray)) return "references"
    if(fields.command==="execute" && !parse(fields.schema,v=>typeof v==="object" && v!==null && !Array.isArray(v))) return "schema"
    if(fields.command==="execute" && fields.inputMode==="stdin" && !parse(fields.stdin)) return "stdin"
    if(fields.command==="execute" && ["inline","file"].includes(fields.inputMode) && !parse(fields.input)) return "input"
  }
  async function prepare(run:boolean,provider=false){
    const field=invalidField()
    if(field){setInvalid(field);setDraftError("");requestAnimationFrame(()=>form.current?.querySelector<HTMLElement>(`[name="${field}"]`)?.focus());return}
    setInvalid(undefined);setDraftError("")
    try{
      const total=uploads.reduce((sum,u)=>sum+u.file.size,0)
      if(total>5*1024*1024 || uploads.some(u=>u.file.size>2*1024*1024)) throw new Error("附件单份上限 2 MiB，合计上限 5 MiB。")
      const files=fields.command==="catalog"?[]:await Promise.all(uploads.map(async u=>{
        const bytes=new Uint8Array(await u.file.arrayBuffer())
        let binary=""
        for(let i=0;i<bytes.length;i+=8192) binary+=String.fromCharCode(...bytes.subarray(i,i+8192))
        return {name:u.file.name,field:u.field,data:btoa(binary)}
      }))
      const input={...fields,files,targetId:target.id,operationId:crypto.randomUUID()}
      if(provider) onProviderRun(input)
      else if(run) await onRun(input)
      else setDraft(await api<Case>("/free",{...input,draft:true}))
    }catch(error){setDraftError(issue(error))}
  }
  const field=(key:keyof Fields,label:string,multiline=false)=>{
    const props={"aria-labelledby":`label-${key}`,name:key,value:fields[key],onChange:(e:React.ChangeEvent<HTMLInputElement|HTMLTextAreaElement>)=>change(key,e.target.value), "aria-invalid":invalid===key||undefined,"aria-describedby":invalid===key?`error-${key}`:undefined}
    return <label className={multiline?"form-field full":"form-field"}><span id={`label-${key}`}>{label}</span>
      {multiline?<textarea className="field" {...props}/>:<input className="field" {...props}/>}
      {invalid===key && <span className="field-error" id={`error-${key}`}>{errorsFor[key]}</span>}</label>
  }
  const select=(key:keyof Fields,label:string,values:string[])=> <div className="form-field"><span>{label}</span>
    <Select label={label} value={fields[key]} options={opts(values)} onChange={v=>change(key,v as never)}/></div>
  const agentField=(label:string)=>catalog && catalog.agents.length ? <div className="form-field"><span>{label}</span>
    <Select label={label} value={fields.agent} options={catalog.agents.map(a=>({value:a.id,label:a.name||a.id}))} onChange={value=>change("agent",value)}/></div> : field("agent",label)
  const modelField=catalog && catalog.models.length ? <div className="form-field"><span>模型</span>
    <Select label="模型" value={fields.model} options={[{value:"",label:"Agent 默认"},...catalog.models.map(m=>({value:m.id,label:m.name||m.id}))]} onChange={value=>change("model",value)}/></div> : field("model","模型 key")
  const preview=draft?.steps[0].argv
  const blocked=busy || !enabled
  return <section className="panel free-panel">
    <header className="page-heading"><div className="title-with-help"><h1>自由测试</h1><HelpTip label="查看自由测试说明">自由运行保存 CLI 输出，结果标为仅观察。</HelpTip></div>
      {cancel && <div className="page-heading-actions">{cancel}</div>}
    </header>
    <form ref={form} className="form-grid free-form" onSubmit={e=>{e.preventDefault();if(!blocked)void prepare(true)}}>
      {select("command","子命令",["query","execute","catalog"])}
      {fields.command==="catalog" ? <>
        <div className="form-field"><span>资源</span><Select label="资源" value={fields.resource} options={opts(["agent","model","connector","skill"])} onChange={v=>{change("resource",v);if(v!=="agent")change("action","list")}}/></div>
        {select("action","操作",fields.resource==="agent"?["list","show"]:["list"])}
        {(fields.resource!=="agent" || fields.action==="show") && agentField("Agent key")}
      </> : <>
        {agentField("Agent key *")}{select("format","输出格式",fields.command==="query"?["text","json","jsonl"]:["output","json"])}
        {field("chat","Chat ID")}{select("accessLevel","权限档",["","default","ask_for_approval","auto_approve","full_access"])}
        <div className="form-field"><span>消息传入方式</span><Select label="消息传入方式" value={fields.messageMode} options={[{value:"flag",label:"--message"},{value:"position",label:"位置参数"}]} onChange={v=>change("messageMode",v)}/></div>
        {field("message","任务消息",true)}
        {fields.command==="execute" && <>{select("inputMode","任务数据来源",["","inline","file","stdin"])}{["inline","file"].includes(fields.inputMode) && field("input","任务数据 JSON",true)}{field("schema","输出 Schema *",true)}</>}
        {(fields.command==="query" || fields.inputMode==="stdin") && field("stdin","标准输入 stdin",true)}
        <details className="full more-form"><summary>更多参数</summary><div className="form-grid">
          {field("requestId","Request ID")}{field("skills","技能 ID 列表 / none")}
          {fields.command==="query" && <>{modelField}{select("planning","规划模式",["","true","false"])}{select("editing","编辑模式",["","true","false"])}</>}
          {field("references","引用 JSON",true)}
        </div></details>
        <div className="full attachment"><label className="file-picker"><Paperclip/><span>添加本地附件</span><input type="file" multiple onChange={e=>{
          uploadChange([...uploads,...Array.from(e.currentTarget.files??[],(file,i)=>({file,field:`file${uploads.length+i+1}`}))]);e.currentTarget.value=""
        }}/></label>
        {uploads.map((u,i)=><div key={i} className="upload-row"><span className="mono">{u.file.name}</span>{fields.command==="execute" && <input className="field" aria-label={`附件 ${i+1} 字段`} value={u.field} onChange={e=>uploadChange(uploads.map((v,j)=>j===i?{...v,field:e.target.value}:v))}/>}
          <button type="button" onClick={()=>uploadChange(uploads.filter((_,j)=>i!==j))}>移除</button></div>)}</div>
      </>}
      {field("timeout","超时")}
      <div className="full form-evidence">
        <div className="split"><h3>参数数组</h3><button type="button" onClick={()=>void prepare(false)}><Code2/> 预览参数</button></div>
        {preview && <Code label="参数数组预览" value={pretty(preview)}/>}
        {draftError && <p role="alert" className="field-error">{draftError}</p>}
      </div>
      <div className="full actions">
        <button className="primary processing" type="submit" disabled={blocked} aria-busy={busy}>{busy?"处理中…":"运行命令"}</button>
        {fields.command!=="catalog" && <button type="button" disabled={blocked} onClick={()=>void prepare(true,true)}>使用自定义 Provider 运行</button>}
        {draft && <button type="button" onClick={()=>download(draft)}><FileDown/> 导出用例草稿</button>}
        {!enabled && <span className="muted">独立 CLI 不可用。</span>}
      </div>
    </form>
  </section>
}

function parse(value:string,check:(data:unknown)=>boolean=()=>true){try{return check(JSON.parse(value))}catch{return false}}
function download(draft:Case){
  const url=URL.createObjectURL(new Blob([JSON.stringify(draft,null,2)],{type:"application/json"}))
  const link=document.createElement("a")
  link.href=url;link.download=draft.id+".json";link.click()
  setTimeout(()=>URL.revokeObjectURL(url),1000)
}
