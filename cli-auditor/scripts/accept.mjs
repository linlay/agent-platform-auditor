import assert from "node:assert/strict"
import { address, call, start, complete, save, sleep } from "./client.mjs"

const health=await call("/health")
const mode=process.argv[2]
if(mode==="fixture"){
  const protocol=await complete((await start("cli-protocol","fixture")).id)
  const bad=await complete((await start("diagnostics","fixture",["query-bad-awaiting"])).id)
  const diagnostics=await call(`/runs/${bad.id}/cases/query-bad-awaiting`)
  const hold=await start("diagnostics","fixture",["query-hold","query-bad-awaiting"])
  let cancelled
  if(health.binary.capabilities.signal){
    await sleep(950)
    await call(`/runs/${hold.id}/cancel`,{})
    cancelled=await complete(hold.id)
  }else{
    await call(`/runs/${hold.id}/cancel`,{})
    cancelled=await complete(hold.id)
  }
  const failedCases=[]
  for(const [id,row] of Object.entries(protocol.results)){
    if(row.status==="fail" || row.status==="insufficient"){
      const detail=await call(`/runs/${protocol.id}/cases/${id}`)
      failedCases.push({id,status:row.status,steps:detail.steps.map(o=>({exit:o.process.exit,stderr:o.process.stderr.text,checks:o.checks.filter(c=>c.status!=="pass")}))})
    }
  }
  const summaries=Object.fromEntries(["pass","fail","skipped","insufficient"].map(status=>[status,Object.values(protocol.results).filter(r=>r.status===status).length]))
  const evidence={address,binary:protocol.binary,protocolRun:protocol.id,caseCount:protocol.cases.length,summaries,skipped:Object.entries(protocol.results).filter(([,r])=>r.status==="skipped"),failedCases,intentionalFailure:bad.id,manualCancellation:cancelled.id,manualCancellationStatus:cancelled.status}
  await save("protocol-acceptance.json",evidence)
  console.log(JSON.stringify(evidence,null,2))
  assert.equal(protocol.status,"completed")
  assert.equal(Object.keys(protocol.results).length,protocol.cases.length)
  assert.equal(failedCases.length,0,failedCases.map(c=>c.id).join(", "))
  assert.equal(diagnostics.status,"fail")
  assert.deepEqual(diagnostics.steps[0].checks.filter(c=>c.status==="fail").map(c=>c.path),["identity.awaitingId"])
  if(health.binary.capabilities.signal){
    assert.equal(cancelled.status,"cancelled")
    assert.equal(cancelled.results["query-bad-awaiting"],undefined)
    const event=await call(`/runs/${hold.id}/cases/query-hold`)
    assert.equal(event.steps[0].process.exit,130)
    assert.ok(event.steps[0].requests.some(r=>r.path==="/api/interrupt"))
  }
}else if(mode==="instance"){
  const id=process.env.CLI_AUDITOR_TARGET
  const target=health.targets.find(t=>t.id===id && t.id!=="fixture")
  if(!target?.available || process.env.CLI_AUDITOR_CONFIRM_INSTANCE!=="1"){
    const evidence={status:"pending",reason:"需要可用的命名实例和显式验收选择。非只读用例还需要指定测试 Agent。",targets:health.targets.filter(t=>t.id!=="fixture")}
    await save("instance-acceptance.json",evidence);console.log(JSON.stringify(evidence,null,2));process.exitCode=2
  }else{
    const catalog=await complete((await start("instance-smoke",target.id,["instance-catalog"],true)).id)
    const catalogStatus=catalog.results["instance-catalog"]?.status
    const smoke=catalogStatus==="pass"&&target.agent?await complete((await start("instance-smoke",target.id,["instance-query","instance-execute"],true)).id,320000):undefined
    const evidence={status:catalogStatus==="pass" && smoke && Object.values(smoke.results).every(r=>r.status==="pass")?"pass":"incomplete",target,binary:catalog.binary,catalogRun:catalog.id,catalog:catalog.results,smokeRun:smoke?.id,smoke:smoke?.results}
    await save("instance-acceptance.json",evidence);console.log(JSON.stringify(evidence,null,2))
    if(evidence.status!=="pass")process.exitCode=1
  }
}else throw Error("Select fixture or instance")
