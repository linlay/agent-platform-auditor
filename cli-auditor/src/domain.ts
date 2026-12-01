export type Command = "query" | "execute" | "catalog"
export type Status = "pass" | "fail" | "observe" | "insufficient" | "skipped"
export type Check = { label: string; path: string; op: string; value?: unknown }
export type Judgment = Check & { status: Status; actual?: unknown }
export type Sample = { path: string; sha256: string; size: number }
export type Step = { argv: string[]; stdin?: string; checks?: Check[]; fixture?: string; readback?: boolean; bind?: Record<string,string> }
export type Case = { id: string; title: string; purpose: string; source: string; requires?: string[]; steps: Step[]; samples?: Sample[] }
export type TestsetEntry = { category: "ordinary" | "agent" | "provider"; id: string; title: string; description: string; environment: string; count: number }
export type Testset = TestsetEntry & { cases: Case[] }
export type Target = { id: string; label: string; endpoint?: string; providerModel?: string; credentialSource?: string; agent?: string; version?: string; available: boolean; runtimeDir?: string; error?: string; mode?: string }
export type Binary = { path: string; version?: string; sha256?: string; sourceRevision?: string; sourceVersion?: string; sourceModified?: boolean; os: string; arch: string; capabilities: Record<string, boolean>; error?: string }
export type Health = { savedProvider?: {model:string;endpoint:string} | null; savedProviderError?:string; binary: Binary; targets: Target[]; defaultTestset?: string; demoModelError?: string }
export type CatalogEntry = { id: string; name: string; mode?: string; model?: string }
export type WorkspaceCatalog = Record<"agents" | "models" | "skills" | "connectors", CatalogEntry[]>
export type Identity = { chatId?: string; runId?: string; awaitingId?: string; requestId?: string }
export type Summary = { status: Status; reason?: string; exitCodes: (number | null)[]; durationMs: number; pending?: Identity[] }
export type Channel = { text: string; bytes: number; truncated?: boolean; binary?: string }
export type Observation = {
  process: { argv: string[]; stdin: string; cwd: string; stdout: Channel; stderr: Channel; exit: number | null; signal?: string; forced?: boolean; interrupted?: boolean; error?: string; durationMs: number };
  identity: Identity; platformState: string; requests: { method: string; path: string; httpStatus: number; response?: unknown }[];
  events?: Record<string, unknown>[]; json?: unknown; readback?: unknown; checks: Judgment[];
}
export type Result = { id: string; status: Status; reason?: string; steps: Observation[]; durationMs: number }
export type Run = {
  schemaVersion: number; id: string; testsetId: string; title: string; status: string; created: string; finished?: string; error?: string;
  binary: Binary; target: Target; cases: Case[] | null; results: Record<string,Summary>;
}
export type Difference = { caseId: string; title: string; kind: string; changes: string[]; before?: Summary; after?: Summary }
export type Comparison = { id: string; baseRunId: string; targetRunId: string; created?: string; rows: Difference[] }

export const labels: Record<string, string> = {
  pass:"通过", fail:"失败", observe:"仅观察", insufficient:"证据不足", skipped:"待验收", pending:"未运行",
  completed:"已完成", running:"运行中", cancelling:"取消中", cancelled:"已取消", interrupted:"已中断", error:"错误",
  unknown:"未确认", awaiting:"待人工处理", "human-input-exit":"需人工输入，CLI 已退出", "approval-required":"需要审批", "run-cancelled":"Run 已取消", "run-error":"Run 错误", "business-failure":"业务交卷失败", "interrupt-requested":"已请求中断",
  added:"新增", removed:"移除", regression:"通过转失败", fixed:"失败转通过", changed:"实际变化", unchanged:"结果相同",
  "same-failure":"结果相同，两次均失败", "input-changed":"定义变化", "environment-changed":"环境变化",
  argv:"参数", stdin:"stdin", samples:"样本", schema:"Schema", expectations:"预期", execution:"执行方式", capabilities:"能力前提", binary:"被测版本", environment:"环境", actual:"实际", duration:"耗时",
  eq:"等于", ne:"不等于", contains:"包含", absent:"缺省", present:"存在", matches:"匹配", schema_check:"符合 Schema"
}
export function pretty(v: unknown) { return typeof v === "string" ? v : v === undefined ? "—" : JSON.stringify(v, null, 2) }
export function issue(v: unknown) { return v instanceof Error ? v.message : String(v) }
export function stamp(v: string) { return new Date(v).toLocaleString("zh-CN", { hour12: false }) }
export function active(run?: Run) { return run?.status === "running" || run?.status === "cancelling" }
export function expected(item: Case) { return item.steps.map(s => s.checks?.find(c => c.path === "process.exit")?.value ?? "—").join(" / ") }
export async function api<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch("/api" + path, body === undefined ? undefined : {
    method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(body)
  })
  if (!response.ok) {
    const payload: unknown = await response.json().catch(() => null)
    const message = payload && typeof payload === "object" && "error" in payload ? String(payload.error) : `请求失败（HTTP ${response.status}）`
    throw new Error(message)
  }
  return response.json() as Promise<T>
}
