import { spawn } from "node:child_process"
import { once } from "node:events"
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { dirname, resolve } from "node:path"
import { output, save, sleep } from "./client.mjs"

const project=resolve(import.meta.dirname,"..")
const platform=resolve(process.env.CLI_AUDITOR_BINARY || resolve(project,"../../agent-platform/build/local/backend",process.platform==="win32"?"agent-platform.exe":"agent-platform"))
const root=await mkdtemp(resolve(tmpdir(),"cli-auditor-instance-"))
const evidenceDir=resolve(output,"isolated-instance")
await mkdir(evidenceDir,{recursive:true,mode:0o700})
const children=[]
const launches=[]
const modelCalls=[]
const marker="CLI_AUDIT_OK"
const model=createServer(async (req,res)=>{
  try{
    if(req.method!=="POST" || !req.url.endsWith("/chat/completions")){res.writeHead(404);res.end();return}
    const body=JSON.parse(await text(req))
    const messages=body.messages??[]
    const last=messages.at(-1)
    const user=messages.filter(m=>m.role==="user").at(-1)
    const isExecute=typeof user?.content==="string" && user.content.includes("调用 result_submit")
    const hasTool=body.tools?.some(tool=>tool.function?.name==="result_submit")
    modelCalls.push({requestPath:req.url,isExecute,hasTool:!!hasTool,lastRole:last?.role})
    let delta={content:marker}, finish="stop"
    if(isExecute && last?.role!=="tool"){
      if(!hasTool)throw Error("Missing result_submit")
      delta={tool_calls:[{index:0,id:"call-cli-audit-result",type:"function",function:{name:"result_submit",arguments:JSON.stringify({status:"success",output:{marker}})}}]}
      finish="tool_calls"
    }
    res.writeHead(200,{"Content-Type":"text/event-stream"})
    res.end(`data: ${JSON.stringify({id:"cli-audit",object:"chat.completion.chunk",model:"cli-audit-model",choices:[{index:0,delta,finish_reason:finish}]})}\n\ndata: [DONE]\n\n`)
  }catch(error){res.writeHead(500);res.end(String(error))}
})
async function text(stream){
  let body=""
  for await(const chunk of stream)body+=chunk
  return body
}
async function fixedFile(path,contents){
  path=resolve(root,path)
  await mkdir(dirname(path),{recursive:true,mode:0o700})
  await writeFile(path,contents,{mode:0o600})
}
async function writableDirs(path){
  await chmod(path,0o700)
  for(const entry of await readdir(path,{withFileTypes:true})){if(entry.isDirectory())await writableDirs(resolve(path,entry.name))}
}
function launch(name,file,args,env={}){
  const child=spawn(file,args,{cwd:root,env,stdio:["ignore","pipe","pipe"],windowsHide:true})
  const entry={name,child,log:"",error:null}
  for(const channel of [child.stdout,child.stderr])channel.on("data",c=>{entry.log+=String(c)})
  child.on("error",error=>{entry.error=error})
  children.push(child);launches.push(entry)
  return entry
}
async function until(get,entry){
  for(let i=0;i<160;i++){
    if(entry.error || entry.child.exitCode!==null) throw Error(`${entry.name} stopped: ${entry.error??entry.log}`)
    const value=await get()
    if(value)return value
    await sleep(100)
  }
  throw Error(`${entry.name} readiness timed out: ${entry.log}`)
}
const safeEnv=Object.fromEntries(["PATH","TMPDIR","SystemRoot","TEMP","TMP","LANG","HOME"].filter(key=>process.env[key]!==undefined).map(key=>[key,process.env[key]]))
const readyPath=resolve(root,"ready.json")
try{
  model.listen(0,"127.0.0.1")
  await once(model,"listening")
  const modelURL=`http://127.0.0.1:${model.address().port}`
  await fixedFile("configs/runtime.yml","auth:\n  enabled: false\ncontainer-hub:\n  enabled: false\nautomation:\n  enabled: false\nmemory:\n  enabled: false\n")
  await fixedFile("runtime/registries/providers/cli-audit.yml",`key: cli-audit-provider\nbaseUrl: ${modelURL}\napiKey: cli-audit-fixture-only\n`)
  await fixedFile("runtime/registries/models/cli-audit.yml","key: cli-audit-model\nname: CLI Audit deterministic model\nprovider: cli-audit-provider\nprotocol: OPENAI\nmodelId: cli-audit-model\nisFunction: true\n")
  await fixedFile("runtime/agents/cli-audit-test/agent.yml","key: cli-audit-test\nname: CLI Audit smoke agent\nmode: GENERAL\nengine: native\nmodelConfig:\n  modelKey: cli-audit-model\ntoolConfig:\n  tools:\n    - result_submit\n")
  const instance=launch("platform",platform,["--config-dir",root,"--listen","127.0.0.1:0","--ready-file",readyPath],{...safeEnv,AP_RUNTIME_DIR:resolve(root,"runtime"),AP_RUNTIME_STATE_DIR:resolve(root,"runtime/.state")})
  const readiness=await until(async()=>{
    try{return JSON.parse(await readFile(readyPath,"utf8"))}
    catch(error){if(error.code!=="ENOENT")throw error}
  },instance)
  const connections=resolve(root,"connections.json")
  await fixedFile("connections.json",JSON.stringify([{id:"isolated",label:"独立 Platform · 固定模型响应",url:readiness.apiUrl,version:readiness.platformVersion,agent:"cli-audit-test"}]))
  const auditor=launch("auditor",resolve(project,"bin",process.platform==="win32"?"cli-auditor.exe":"cli-auditor"),["-project",project,"-results",resolve(evidenceDir,"results"),"-listen","127.0.0.1:0","-connections",connections,"-cli",platform],safeEnv)
  const address=await until(()=>auditor.log.match(/CLI Auditor\s+(http:\/\/127\.0\.0\.1:\d+)/)?.[1],auditor)
  const accept=launch("accept",process.execPath,[resolve(project,"scripts/accept.mjs"),"instance"],{
    ...safeEnv,CLI_AUDITOR_URL:address,CLI_AUDITOR_TARGET:"isolated",CLI_AUDITOR_CONFIRM_INSTANCE:"1",CLI_AUDITOR_ARTIFACTS:evidenceDir,
  })
  const [code]=await once(accept.child,"exit")
  process.stdout.write(accept.log)
  await save("isolated-instance-summary.json",{status:code===0?"pass":"incomplete",platformVersion:readiness.platformVersion,model:"synthetic fixed OpenAI-compatible stream",modelCalls})
  if(code!==0)process.exitCode=1
}catch(error){
  await save("isolated-instance-summary.json",{status:"incomplete",error:String(error),modelCalls})
  console.error(String(error))
  process.exitCode=1
}finally{
  for(const child of children.reverse()){
    if(child.pid && child.exitCode===null && child.signalCode===null){child.kill("SIGTERM");await Promise.race([once(child,"exit"),sleep(8000)])}
  }
  model.closeAllConnections()
  model.close()
  for(const entry of launches)await writeFile(resolve(evidenceDir,entry.name+".log"),entry.log,{mode:0o600})
  await writableDirs(root)
  await rm(root,{recursive:true,force:true})
}
