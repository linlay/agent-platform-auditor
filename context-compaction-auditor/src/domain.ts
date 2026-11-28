export type Location = { artifact: string; line?: number; pointer?: string }
export type Artifact = { id: string; label: string; format: 'jsonl' | 'json' | 'sse' | 'text'; text: string }
export type Rule = { id: string; title: string; artifact: string; where?: Record<string, unknown>; pointer?: string; pick?: string; op: string; want: unknown }
export type SemanticCriterion = { id: string; title: string; category: string; expected: string; forbidden: string }
export type Correction = { criteria?: SemanticCriterion[]; before: string; latest: string; effective: string; reversed: string }
export type Case = { id: string; title: string; group: string; source: string; scenario: string; rules: Rule[]; detects?: string[]; correction?: Correction; inputHash?: string }
export type Check = { id: string; title: string; status: 'pass' | 'fail' | 'insufficient'; want: unknown; actual: unknown; detail?: string; locations?: Location[] }
export type CycleEvent = { requestId?: string; level?: string; chatId?: string; runId?: string; cycleId?: string; compactId?: string; type: string; detail?: string; order?: number; location: Location }
export type Semantic = { findings?: (SemanticCriterion & { status: string; locations?: Location[] })[]; status: string; stage: string; detail: string; locations?: Location[] }
export type Review = { verdict: string; note: string; at: string }
export type Result = {
  caseId: string
  observation: { origin: string; error?: string; chatId?: string; artifacts: Artifact[] | null }
  checks: Check[]
  timeline: CycleEvent[]
  semantic?: Semantic
}
export type Run = { id: string; created: string; finished?: string; platformHash?: string; ruleHash: string; ruleSnapshot: string; cases: Case[]; results: Result[]; reviews?: Record<string, Review>; error?: string }
export type RunSummary = { id: string; created: string; finished?: string; completed: number; total: number; platformHash?: string; error?: string }
export type Comparison = { rows: { caseId: string; state: string; changes?: string[] }[]; rulesChanged: boolean; platformChanged: boolean }

export const statusLabels: Record<string, string> = {
  pass: '通过', fail: '不符预期', insufficient: '证据不足', pending: '未运行', detected: '检出预置故障',
  sample: '导入样本', platform: '真实 Platform', import: '会话导入', unexecuted: '未执行',
  unchanged: '判断一致', changed: '判断变化', 'input-changed': '输入变化', 'rules-changed': '规则变化', 'not-run': '未运行', removed: '已移除', added: '新增',
  preserved: '合成要求已传递', omission: '遗漏', reversal: '反转', misattribution: '错误归属', fabrication: '捏造',
  equivalent: '等义表达', ambiguous: '有歧义', review: '待人工复核',
}

export function outcome(c: Case, r?: Result): string {
  if (!r) return 'pending'
  const expected = new Set(c.detects ?? [])
  if (r.observation.error || r.checks.some(k => k.status === 'insufficient')) return 'insufficient'
  if (r.checks.some(k => k.status !== (expected.has(k.id) ? 'fail' : 'pass'))) return 'fail'
  return expected.size ? 'detected' : 'pass'
}

export function formatValue(value: unknown): string {
  if (typeof value === 'string') return value
  return JSON.stringify(value) ?? '—'
}

export const prettyDate = (value: string) => new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'medium' }).format(new Date(value))

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init)
  const value: unknown = await response.json()
  if (!response.ok) {
    if (typeof value === 'object' && value !== null && 'error' in value && typeof value.error === 'string') {
      throw new Error(value.error)
    }
    throw new Error(`HTTP ${response.status}`)
  }
  return value as T
}

export function send<T>(url: string, value: unknown, method = 'POST'): Promise<T> {
  return api<T>(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) })
}

// Resolve an RFC 6901 pointer against the displayed JSON without moving bytes.
export function pointerLine(source: string, target: string): number | undefined {
  if (!target) return
  const tokens = source.matchAll(/"(?:[^"\\]|\\[\s\S])*"|[{}\[\]:,]|[^\s{}\[\]:,"]+/g)
  let current = tokens.next().value
  const escaped = (part: string) => part.replaceAll('~', '~0').replaceAll('/', '~1')
  function scan(path: string): number | undefined {
    const token = current
    if (!token) return
    if (path === target) return source.slice(0, token.index).split('\n').length
    current = tokens.next().value
    if (token[0] === '{') {
      while (current && current[0] !== '}') {
        if (current[0] === ',') current = tokens.next().value
        if (!current || current[0][0] !== '"') return
        const key: unknown = JSON.parse(current[0])
        if (typeof key !== 'string') return
        current = tokens.next().value
        if (current?.[0] !== ':') return
        current = tokens.next().value
        const match = scan(`${path}/${escaped(key)}`)
        if (match !== undefined) return match
      }
      current = tokens.next().value
    } else if (token[0] === '[') {
      let index = 0
      while (current && current[0] !== ']') {
        if (current[0] === ',') current = tokens.next().value
        if (!current) return
        const match = scan(`${path}/${index++}`)
        if (match !== undefined) return match
      }
      current = tokens.next().value
    }
  }
  return scan('')
}
