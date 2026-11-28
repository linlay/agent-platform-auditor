import { RefreshCw } from "lucide-react"
import { useState } from "react"
import { Dialog } from "./controls"
import type { Target, WorkspaceCatalog } from "./domain"

const sections = [
  { key:"agents",label:"Agent" },
  { key:"models",label:"模型" },
  { key:"skills",label:"技能" },
  { key:"connectors",label:"连接器" },
] as const

export function CatalogDialog({target,data,error,loading,onRefresh,onClose}:{
  target:Target;data?:WorkspaceCatalog;error:string;loading:boolean;onRefresh:()=>void;onClose:()=>void
}){
  const [selected,setSelected]=useState<keyof WorkspaceCatalog>("agents")
  const entries=data?.[selected]??[]
  return <Dialog label="本地 CLI 目录" onClose={onClose} footer={<button type="button" onClick={onRefresh} aria-busy={loading} disabled={loading}><RefreshCw size={16}/>{loading?"正在读取…":"刷新目录"}</button>}>
    <p><code>{target.runtimeDir}</code></p>
    
    <div className="catalog-switch" aria-label="目录类别">{sections.map(({key,label})=><button key={key} type="button" aria-pressed={key===selected} className={selected===key?"primary":undefined} onClick={()=>setSelected(key)}>{label}{data? `（${data[key].length}）`:""}</button>)}</div>
    {error && <p role="alert" className="error-banner">{error}</p>}
    {loading && !data && <p role="status">正在读取目录…</p>}
    {data && <div className="table-scroll catalog-table">
      <table><thead><tr><th>名称</th><th>ID</th>{selected==="agents" && <><th>模式</th><th>默认模型</th></>}</tr></thead>
        <tbody>{entries.map(entry=><tr key={entry.id}><td>{entry.name||entry.id}</td><td><code>{entry.id}</code></td>
          {selected==="agents" && <><td>{entry.mode||"—"}</td><td><code>{entry.model||"—"}</code></td></>}</tr>)}</tbody>
      </table>
      {!entries.length && <p className="empty">该实例没有此类条目。</p>}
    </div>}
  </Dialog>
}
