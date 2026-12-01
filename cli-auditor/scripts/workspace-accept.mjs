import assert from "node:assert/strict"
import { realpath } from "node:fs/promises"
import { resolve } from "node:path"
import { address, call, complete, save, start } from "./client.mjs"

const health = await call("/health")
const target = health.targets.find(item=>item.id==="workspace")
assert.ok(target?.available,target?.error)
assert.equal(health.defaultTestset,"query-answer")
assert.equal(target.mode,"local")
assert.equal(target.endpoint,undefined)
assert.equal(await realpath(target.runtimeDir),await realpath(resolve("runtime")))
const catalog = await call("/workspace/catalog")
for (const [collection, ids] of Object.entries({
  agents:["workspace-general","document-reviewer","incident-triage","result-executor","data-extractor","summary-writer"],
  models:["audit-chat","audit-review","audit-reason","audit-structured"],
  skills:["workspace-guide","document-checklist","incident-checklist","structured-output"],
  connectors:["review-board","result-card"],
})) {
  for (const id of ids) assert.ok(catalog[collection].some(item=>item.id===id),`${collection} is missing ${id}`)
}
const run = await complete((await start("workspace",target.id,undefined,true)).id)
const demo = await complete((await start("agent-demo",target.id)).id)
const failures = []
for (const batch of [run,demo]) for (const [id, result] of Object.entries(batch.results)) {
  if(result.status !== "pass") {
    const detail=await call(`/runs/${batch.id}/cases/${id}`)
    failures.push({id,status:result.status,steps:detail.steps.map(step=>({exit:step.process.exit,stderr:step.process.stderr.text,checks:step.checks.filter(c=>c.status!=="pass")}))})
  }
}
const query = await call(`/runs/${demo.id}/cases/workspace-query`)
const execute = await call(`/runs/${demo.id}/cases/workspace-execute`)
for(const step of query.steps){
  assert.equal(step.readback.persisted,true)
  assert.equal(step.requests.length,0)
  assert.ok(step.process.argv.includes(`--runtime-dir=${target.runtimeDir}`))
}
const evidence = {address,target,catalog,demoRunId:demo.id,runId:run.id,total:run.cases.length,completed:Object.keys(run.results).length,
  query:query.steps.map(step=>({identity:step.identity,readback:step.readback})),
  execute:execute.steps.at(-1)?.json,failures}
await save("standalone-workspace.json",evidence)
console.log(JSON.stringify({target,counts:Object.fromEntries(Object.entries(catalog).map(([key,list])=>[key,list.length])),runId:run.id,failures},null,2))
assert.equal(Object.keys(run.results).length,run.cases.length)
assert.equal(Object.keys(demo.results).length,demo.cases.length)
assert.equal(failures.length,0,"workspace run contains failures")
