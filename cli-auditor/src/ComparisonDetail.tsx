import { useEffect, useState } from "react"
import { Badge, Code, Dialog, Empty } from "./controls"
import { api, issue, pretty } from "./domain"
import type { Comparison, Difference, Result, Run } from "./domain"

export function ComparisonDetail({comparison,caseId,onClose}:{comparison:Comparison;caseId:string;onClose:()=>void}) {
  const [pairs,setPairs]=useState<{run:Run; result?:Result}[]>()
  const [error,setError]=useState("")
  const row:Difference|undefined=comparison.rows.find(item=>item.caseId===caseId)
  useEffect(()=>{
    let live=true
    void Promise.all([comparison.baseRunId,comparison.targetRunId].map(async id=>{
      const run=await api<Run>(`/runs/${id}`)
      const result=run.results[caseId] ? await api<Result>(`/runs/${id}/cases/${caseId}`) : undefined
      return {run,result}
    })).then(data=>{if(live)setPairs(data)}).catch(error=>{if(live)setError(issue(error))})
    return ()=>{live=false}
  },[comparison.baseRunId,comparison.targetRunId,caseId])
  return <Dialog label={row?.title ?? "对比用例"} onClose={onClose}>
    <p><code>{caseId}</code> {row && <Badge status={row.kind}/>}</p>
    {error && <p role="alert" className="danger">{error}</p>}
    {!pairs ? <Empty>正在读取冻结用例和结果。</Empty> : <div className="form-grid compare-detail">
      {pairs.map(({run,result},i)=>{
        const item=run.cases?.find(c=>c.id===caseId)
        return <section key={run.id} className="evidence-grid">
          <h3>{i===0?"基准":"目标"} · <code>{run.id.slice(0,8)}</code></h3>
          <details open><summary>环境与能力</summary><Code label="环境与能力" value={pretty({target:run.target,binary:run.binary})}/></details>
          {item ? <>
            <details open><summary>冻结输入与预期</summary><Code label="冻结输入与预期" value={pretty({samples:item.samples,requires:item.requires,steps:item.steps})}/></details>
            <details><summary>当次实际与断言</summary><Code label="当次实际与断言" value={pretty(result ?? run.results[caseId] ?? "未运行")}/></details>
          </> : <Empty>该批次无此用例。</Empty>}
        </section>
      })}
    </div>}
  </Dialog>
}
