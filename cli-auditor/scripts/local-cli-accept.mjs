import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { once } from "node:events"
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { dirname, resolve } from "node:path"
import { promisify } from "node:util"
import { save } from "./client.mjs"

const project=resolve(import.meta.dirname,"..")
const binary=resolve(process.env.CLI_AUDITOR_BINARY || resolve(project,"bin",process.platform==="win32"?"agent-platform-local.exe":"agent-platform-local"))
const root=await mkdtemp(resolve(tmpdir(),"cli-auditor-independent-"))
const runtime=resolve(root,"runtime")
const modelCalls=[]
const platformRequests=[]
const marker="CLI_AUDIT_OK"
const model=createServer(async (req,res)=>{
  if(req.method!=="POST" || req.url!=="/v1/chat/completions"){
    platformRequests.push(req.url)
    res.writeHead(500).end("Platform API is forbidden in standalone acceptance")
    return
  }
  try{
    let body=""
    for await(const data of req)body+=data
    const input=JSON.parse(body)
    const messages=input.messages
    const last=messages.at(-1)
    const priorHasMarker=JSON.stringify(messages.slice(0,-1)).includes(marker)
    const offersResult=input.tools?.some(tool=>tool.function?.name==="result_submit")??false
    modelCalls.push({lastRole:last.role,priorHasMarker,offersResult})
    let delta={content:priorHasMarker?marker:"stored"},finish="stop"
    let call
    if(JSON.stringify(last.content).includes("Ask for acceptance input")){
      assert.ok(input.tools?.some(tool=>tool.function?.name==="ask_user_question"))
      call={name:"ask_user_question",arguments:JSON.stringify({mode:"question",questions:[
        {question:"Choose",type:"select",options:[{label:"A",description:"first"}]},
      ]})}
    }else if(offersResult && last.role!=="tool"){
      call={name:"result_submit",arguments:JSON.stringify({status:"success",output:{marker}})}
    }
    if(call){
      delta={tool_calls:[{index:0,id:"audit-tool",type:"function",function:call}]}
      finish="tool_calls"
    }
    const frame={choices:[{index:0,delta,finish_reason:finish}]}
    res.writeHead(200,{"Content-Type":"text/event-stream"}).end(`data: ${JSON.stringify(frame)}\n\ndata: [DONE]\n\n`)
  }catch(error){res.writeHead(500).end(String(error))}
})
async function write(relative,text){
  const path=resolve(runtime,relative)
  await mkdir(dirname(path),{recursive:true,mode:0o700})
  await writeFile(path,text,{mode:0o600})
}
async function cleanup(path){
  await chmod(path,0o700)
  for(const entry of await readdir(path,{withFileTypes:true}))if(entry.isDirectory())await cleanup(resolve(path,entry.name))
}
const execute=promisify(execFile)

try{
  model.listen(0,"127.0.0.1")
  await once(model,"listening")
  const url=`http://127.0.0.1:${model.address().port}`
  await write("registries/providers/acceptance.yml",`key: acceptance\nbaseUrl: ${url}\napiKey: synthetic\n`)
  await write("registries/models/acceptance.yml","key: acceptance\nprovider: acceptance\nprotocol: OPENAI\nmodelId: acceptance\nisFunction: true\n")
  await write("agents/chat/agent.yml","key: chat\nmode: GENERAL\nmodelConfig:\n  modelKey: acceptance\ntoolConfig:\n  tools:\n    - ask_user_question\n")
  await write("agents/executor/agent.yml","key: executor\nmode: EXECUTOR\nmodelConfig:\n  modelKey: acceptance\ntoolConfig:\n  tools:\n    - result_submit\n")
  await write("configs/runtime.yml","memory:\n  enabled: false\n")
  await writeFile(resolve(root,"output.json"),JSON.stringify({type:"object",required:["marker"],properties:{marker:{const:marker}}}))
  const environment={...process.env,AP_CLI_URL:url,AP_CLI_PROFILE:"missing-profile",
    AP_RUNTIME_CHATS_DIR:resolve(root,"wrong-chats")}
  const run=(args)=>{
    const process=execute(binary,args,{cwd:root,env:environment,timeout:45000,maxBuffer:1<<20})
    process.child.stdin.end()
    return process
  }
  const local=`--runtime-dir=${runtime}`
  const catalog=JSON.parse((await run(["catalog","agent","list",local])).stdout)
  assert.deepEqual(catalog.map(a=>a.key).sort(),["chat","executor"])
  const first=JSON.parse((await run(["query",local,"--agent","chat","--format","json",`Remember ${marker}`])).stdout)
  assert.equal(first.content,"stored")
  const second=JSON.parse((await run(["query",local,"--agent","chat","--chat",first.chatId,"--format","json","Recall the marker"])).stdout)
  assert.equal(second.chatId,first.chatId)
  assert.notEqual(second.runId,first.runId)
  assert.equal(second.content,marker)
  const result=JSON.parse((await run(["execute",local,"--agent","executor","--format","json","--output-schema","output.json","Submit the result"])).stdout)
  assert.equal(result.status,"success")
  assert.equal(result.output.marker,marker)
  let waiting
  await assert.rejects(run(["query",local,"--agent","chat","--format","json","Ask for acceptance input"]),error=>{
    assert.equal(error.code,4)
    waiting=JSON.parse(error.stdout)
    assert.equal(waiting.status,"awaiting")
    assert.ok(waiting.chatId && waiting.runId && waiting.awaitingId)
    return true
  })
  const after=JSON.parse((await run(["catalog","agent","list",local])).stdout)
  assert.equal(after.length,catalog.length)
  const rows=(await readFile(resolve(runtime,"chats",first.chatId+".jsonl"),"utf8")).trim().split("\n").map(line=>JSON.parse(line))
  assert.ok([first.runId,second.runId].every(runId=>rows.some(row=>row.runId===runId)))
  await assert.rejects(readFile(resolve(root,"wrong-chats",first.chatId+".jsonl")),{code:"ENOENT"})
  assert.deepEqual(platformRequests,[])
  await save("standalone-cli-acceptance.json",{binary,catalog:catalog.map(a=>a.key),query:{chatId:first.chatId,runs:[first.runId,second.runId]},execute:result,nonInteractive:{exitCode:4,receipt:waiting,runtimeReopened:true},modelCalls,platformRequests})
  console.log("Standalone catalog, two Query processes, Execute, local persistence, and non-interactive exit 4 passed. Platform HTTP requests: 0.")
}finally{
  model.closeAllConnections()
  model.close()
  await cleanup(root)
  await rm(root,{recursive:true,force:true})
}
