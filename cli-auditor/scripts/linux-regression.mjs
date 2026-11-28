import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { resolve } from "node:path"

const project=resolve(import.meta.dirname,"..")
const binary=resolve(process.env.CLI_AUDITOR_LINUX_BINARY || resolve(project,"../../agent-platform/build/linux-arm64-v0.5.71/agent-platform"))
const evidence=resolve(project,"artifacts/linux")
const image=process.env.CLI_AUDITOR_LINUX_IMAGE || "busybox:latest"
if(!existsSync(binary))throw Error("Set CLI_AUDITOR_LINUX_BINARY to an existing Linux ARM64 executable")
await mkdir(resolve(project,"bin"),{recursive:true})
await mkdir(evidence,{recursive:true})
execFileSync("go",["build","-o","bin/cli-auditor-linux-arm64","./cmd/server"],{cwd:project,stdio:"inherit",env:{...process.env,GOOS:"linux",GOARCH:"arm64",CGO_ENABLED:"0"}})

const protocol=String.raw`
bin/cli-auditor-linux-arm64 -project /audit -results /evidence/results -cli /platform > /evidence/service.log 2>&1 &
audit_pid=$!
trap 'kill "$audit_pid" 2>/dev/null || true' EXIT
for n in $(seq 1 100); do
  if wget -qO /evidence/health.json http://127.0.0.1:5187/api/health 2>/dev/null; then break; fi
  sleep .2
done
wget -qO /evidence/run-start.json --header 'Origin: http://127.0.0.1:5187' --header 'Content-Type: application/json' --post-data "{\"testsetId\":\"cli-protocol\",\"targetId\":\"fixture\",\"operationId\":\"linux-$(date +%s)-$$\"}" http://127.0.0.1:5187/api/runs
id=$(sed -n 's/.*"schemaVersion":1,"id":"\([^"]*\)".*/\1/p' /evidence/run-start.json)
test -n "$id"
for n in $(seq 1 120); do
  wget -qO /evidence/run.json "http://127.0.0.1:5187/api/runs/$id"
  if grep -q '"finished":' /evidence/run.json; then break; fi
  sleep .25
done
wget -qO /evidence/report.json "http://127.0.0.1:5187/api/runs/$id/export/json"
`
execFileSync("docker",["run","--rm","--pull","never","--network","none","--platform","linux/arm64","--entrypoint","/bin/sh",
  "--mount",`type=bind,source=${project},target=/audit,readonly`,
  "--mount",`type=bind,source=${evidence},target=/evidence`,
  "--mount",`type=bind,source=${binary},target=/platform,readonly`,
  "-w","/audit",image,"-ec",protocol],{stdio:"inherit"})
const report=JSON.parse(await readFile(resolve(evidence,"report.json"),"utf8"))
const failed=report.results.filter(c=>c.status!=="pass").map(c=>({id:c.id,status:c.status,failures:c.steps.flatMap(o=>o.checks.filter(j=>j.status!=="pass"))}))
const summary={runId:report.run.id,binary:report.run.binary,total:report.run.cases.length,passed:report.results.length-failed.length,failed}
await writeFile(resolve(evidence,"protocol-acceptance.json"),JSON.stringify(summary,null,2)+"\n")
console.log(JSON.stringify(summary,null,2))
assert.equal(report.run.status,"completed")
assert.equal(summary.passed,summary.total)
assert.equal(report.results.find(c=>c.id==="entry-profile")?.status,"pass")
