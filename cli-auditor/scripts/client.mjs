import { mkdir, writeFile } from "node:fs/promises"
import { resolve } from "node:path"

export const address=process.env.CLI_AUDITOR_URL || `http://127.0.0.1:${process.env.CLI_AUDITOR_PORT || 5187}`
export const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
export const output=resolve(process.env.CLI_AUDITOR_ARTIFACTS || "artifacts")

export async function call(path,body){
  const response=await fetch(address+"/api"+path,body===undefined?undefined:{method:"POST",headers:{"Content-Type":"application/json","Origin":address},body:JSON.stringify(body)})
  if(!response.ok)throw Error(`${path} HTTP ${response.status}: ${await response.text()}`)
  return response.json()
}
export async function start(testsetId,targetId,caseIds,confirmInstance=false){
  return call("/runs",{testsetId,targetId,caseIds,confirmInstance,operationId:crypto.randomUUID()})
}
export async function complete(id,timeout=240000){
  const until=Date.now()+timeout
  do{
    const run=await call(`/runs/${id}`)
    if(run.finished)return run
    await sleep(250)
  }while(Date.now()<until)
  throw Error("Timed out waiting for run "+id)
}
export async function save(name,value){
  await mkdir(output,{recursive:true,mode:0o700})
  await writeFile(resolve(output,name),JSON.stringify(value,null,2)+"\n",{mode:0o600})
}
