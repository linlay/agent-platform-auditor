import { execFileSync } from "node:child_process"
import { mkdirSync } from "node:fs"
import { resolve } from "node:path"

const project=resolve(import.meta.dirname,"..")
const source=resolve(process.env.CLI_AUDITOR_PLATFORM_SOURCE || resolve(project,"../../agent-platform"))
const destination=resolve(project,"bin",process.platform==="win32"?"agent-platform-local.exe":"agent-platform-local")
mkdirSync(resolve(project,"bin"),{recursive:true})
execFileSync("go",["build","-mod=readonly","-o",destination,"./cmd/agent-platform"],{
  cwd:source,stdio:"inherit",env:{...process.env,CGO_ENABLED:"0"},
})
console.log(destination)
