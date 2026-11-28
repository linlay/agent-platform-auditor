import { spawn } from "node:child_process"
import { openSync, closeSync, mkdirSync, readFileSync, existsSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { resolve } from "node:path"

const project = fileURLToPath(new URL("../",import.meta.url))
const port = Number(process.env.CLI_AUDITOR_PORT || "5187")
if(!Number.isInteger(port) || port<1 || port>65535) throw Error("CLI_AUDITOR_PORT must be a valid port")
const address = `http://127.0.0.1:${port}`
const dir = resolve(process.env.CLI_AUDITOR_RESULTS || resolve(project,"results"))
const log = resolve(dir,`service-${port}.log`)
const command = process.argv[2]
const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms))

async function server() {
  try {
    const response=await fetch(address+"/api/health",{signal:AbortSignal.timeout(900)})
    if(!response.ok)return null
    const data=await response.json()
    if(data.app!=="cli-auditor" || data.projectRoot!==resolve(project)) return null
    return data
  }catch{return null}
}
let health=await server()
if(command==="start"){
  if(!health){
    mkdirSync(dir,{recursive:true,mode:0o700})
    const binary=resolve(project,"bin",process.platform==="win32"?"cli-auditor.exe":"cli-auditor")
    if(!existsSync(binary)) throw Error("Run npm run build first")
    const fd=openSync(log,"a",0o600)
    const args=["-project",project,"-listen",`127.0.0.1:${port}`,"-results",dir]
    if(process.env.CLI_AUDITOR_SKIP_DEMO_MODEL!=="1")args.push("-demo-model")
    const child=spawn(binary,args,{cwd:project,detached:true,stdio:["ignore",fd,fd],windowsHide:true})
    let dispatchError
    child.on("error",error=>{dispatchError=error})
    child.unref();closeSync(fd)
    for(let i=0;i<150 && !health && !dispatchError;i++){await sleep(150);health=await server()}
    if(!health) throw Error(dispatchError?.message || `Server failed to start. ${readFileSync(log,"utf8").split("\n").filter(Boolean).slice(-3).join("\n")}`)
  }
  console.log(`CLI Auditor ${address} (PID ${health.pid})`)
  const workspace=health.targets.find(target=>target.id==="workspace")
  if(workspace?.available) console.log(`Standalone CLI runtime · ${workspace.runtimeDir}`)
  else if(workspace) console.log(`Standalone CLI unavailable · ${workspace.error}`)
}else if(command==="status"){
  if(!health){console.log(`CLI Auditor unavailable at ${address}`);process.exitCode=1}
  else {
    console.log(`CLI Auditor ${address} (PID ${health.pid}, CLI ${health.binary.version||"unavailable"})`)
    const workspace=health.targets.find(target=>target.id==="workspace")
    if(workspace?.available) console.log(`Standalone CLI runtime · ${workspace.runtimeDir}`)
    else if(workspace) console.log(`Standalone CLI unavailable · ${workspace.error}`)
  }
}else if(command==="stop"){
  if(health){
    process.kill(health.pid,"SIGTERM")
    for(let i=0;i<120 && await server();i++)await sleep(150)
    if(await server())throw Error("Server is still stopping")
  }
  console.log(`CLI Auditor stopped at ${address}`)
}else throw Error("Use start, status or stop")
