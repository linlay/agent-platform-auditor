import { useState } from "react"
import { Dialog } from "./controls"

type ManualProvider = {endpoint:string;model:string;apiKey:string}
export type ProviderFields = ManualProvider | {saved:true}
type Summary = Omit<ManualProvider,"apiKey">

export function ProviderDialog({defaults,saved,configError,onRun,onClose}:{
  defaults:Summary;saved?:Summary|null;configError?:string;onRun:(value:ProviderFields)=>void;onClose:()=>void
}){
  const [useSaved,setUseSaved]=useState(Boolean(saved))
  return <Dialog label="使用自定义 Provider 运行" onClose={onClose}
    footer={<button className="primary" type="submit" form="provider-run">开始运行</button>}>
    {configError && <p role="alert">{configError}</p>}
    <form id="provider-run" className="form-grid" autoComplete="off" onSubmit={e=>{
      e.preventDefault()
      if(useSaved && saved){onRun({saved:true});return}
      const data=new FormData(e.currentTarget)
      onRun({endpoint:String(data.get("endpoint")).trim(),model:String(data.get("model")).trim(),apiKey:String(data.get("key")).trim()})
    }}>
      {saved && <label className="form-field full">Provider 来源<select className="field" value={useSaved?"saved":"manual"} onChange={e=>setUseSaved(e.target.value==="saved")}>
        <option value="saved">本机配置 · {saved.model}</option><option value="manual">手动输入</option>
      </select></label>}
      {useSaved && saved ? <p className="full">请求地址 <code>{saved.endpoint}</code></p> : <>
      <label className="form-field full">Chat Completions 完整地址<input type="url" name="endpoint" className="field" required defaultValue={defaults.endpoint} placeholder="https://api.example.com/v1/chat/completions"/></label>
      <label className="form-field">模型 ID<input name="model" className="field" required defaultValue={defaults.model}/></label>
      <label className="form-field">Provider API key<input name="key" type="password" autoComplete="off" className="field" required/></label>
      </>}
    </form>
    <p>密钥仅用于本批次。运行历史保存模型 ID、目标地址和已脱敏的命令证据。</p>
  </Dialog>
}
