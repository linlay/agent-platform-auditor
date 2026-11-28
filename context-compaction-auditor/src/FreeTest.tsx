import { useState } from 'react'
import { FileUp, Import, Plus, Trash2 } from 'lucide-react'
import { send, type Artifact, type Case, type Correction, type Run, type SemanticCriterion, statusLabels } from './domain'

const fields: { id: string; label: string; format: Artifact['format']; help?: string }[] = [
  { id: 'after', label: '会话 JSONL', format: 'jsonl', help: 'Platform /api/chat/jsonl 的原始响应或本地文件' },
  { id: 'before', label: '压缩前 JSONL', format: 'jsonl' },
  { id: 'backup', label: 'Platform 压缩备份', format: 'jsonl' },
  { id: 'events', label: '公开回放事件', format: 'json', help: '/api/chat 的原始 JSON 响应' },
  { id: 'summary', label: '摘要模型调用', format: 'json', help: '数组，每项含 body 和可选 response（SSE 原文）' },
  { id: 'resume', label: '续跑模型调用', format: 'json', help: '数组，每项含原始模型请求 body' },
  { id: 'seed', label: '压缩前模型调用', format: 'json', help: '数组，每项含原始模型请求 body' },
  { id: 'receipt', label: '压缩 HTTP 终态', format: 'json', help: '对象，含 HTTP 状态 http 和响应 body' },
  { id: 'cold', label: '冷启动回读', format: 'jsonl' },
  { id: 'resume-events', label: '续聊 SSE', format: 'sse' },
  { id: 'active-events', label: '活动 Run SSE', format: 'sse' },
  { id: 'mutation', label: '尾部追加或故障注入后的原文', format: 'jsonl' },
]

export function FreeTest({ cases, open }: { cases: Case[]; open: (run: Run) => void }) {
  const [choice, setRule] = useState('')
  const rule = choice || cases[0]?.id || ''
  const [chatId, setChatId] = useState('')
  const [inputs, setInputs] = useState<Record<string, string>>({})
  const [correct, setCorrect] = useState(false)
  const [criteria, setCriteria] = useState<SemanticCriterion[]>([])
  const [correction, setCorrection] = useState<Correction>({ before: '', latest: '', effective: '', reversed: '' })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [fieldError, setFieldError] = useState('')
  async function submit() {
    setLoading(true)
    setError('')
    setFieldError('')
    try {
      const artifacts: Artifact[] = []
      for (const field of fields) {
        const text = inputs[field.id]
        if (!text?.trim()) continue
        if (field.format === 'json') {
          try { JSON.parse(text) } catch { setFieldError(field.id); throw new Error(`${field.label}的 JSON 格式无效`) }
        }
        artifacts.push({ id: field.id, label: field.label, format: field.format, text })
      }
      open(await send<Run>('/api/import', { caseId: rule, chatId: chatId.trim(), artifacts, correction: correct || criteria.length ? { ...correction, criteria } : undefined }))
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setLoading(false) }
  }
  function editCriterion(id: string, patch: Partial<SemanticCriterion>) {
    setCriteria(items => items.map(item => item.id === id ? { ...item, ...patch } : item))
  }
  return <div className="free">
    <div className="page-title"><div><h1>自由测试</h1><p>导入已有会话及配套证据，生成可复核报告</p></div></div>
    <section className="panel standalone-panel">
      <div className="section-line"><h2><FileUp size={17} /> 会话取证</h2></div>
      <form onSubmit={e => { e.preventDefault(); void submit() }}>
        <div className="edit-grid">
          <label>规则集 <select required value={rule} onChange={e => setRule(e.target.value)}>{cases.filter(c => !c.detects?.length).map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label>
          <label>Chat ID（可选）<input value={chatId} onChange={e => setChatId(e.target.value)} /></label>
        </div>
        <div className="import-fields">
          {fields.map((field, index) => <details key={field.id} open={index === 0 ? true : undefined}>
            <summary>{field.label}{inputs[field.id]?.length ? <span className="file-state">已添加</span> : index === 0 ? <span className="file-state">必填</span> : null}</summary>
            <div className="file-body">
              {field.help && <p className="muted">{field.help}</p>}
              <label>选择文件 <input type="file" accept=".json,.jsonl,.sse,.txt" onChange={e => {
                const file = e.currentTarget.files?.[0]
                if (file) void file.text().then(text => setInputs(previous => ({ ...previous, [field.id]: text }))).catch(e => setError(String(e)))
              }} /></label>
              <label>或粘贴原文<textarea aria-label={field.label} aria-invalid={fieldError === field.id ? true : undefined} aria-describedby={fieldError === field.id ? 'import-error' : undefined} required={index === 0} value={inputs[field.id] ?? ''} onChange={e => setInputs(previous => ({ ...previous, [field.id]: e.target.value }))} spellCheck={false} /></label>
            </div>
          </details>)}
        </div>
        <label className="checkbox"><input type="checkbox" checked={correct} onChange={e => setCorrect(e.target.checked)} /> 分析用户纠正与最终要求</label>
        {correct && <div className="edit-grid">
          {([
            ['before', '原始要求（可选）'], ['latest', '最新纠正原文'], ['effective', '有效值标记'], ['reversed', '被替换值标记'],
          ] as const).map(([key, text]) => <label key={key}>{text}<input required={key !== 'before'} value={correction[key]} onChange={e => setCorrection(old => ({ ...old, [key]: e.target.value }))} /></label>)}
        </div>}
        <details className="criteria-panel" open={criteria.length > 0 ? true : undefined}>
          <summary>真实模型语义质量</summary>
          <p className="muted">同时提供摘要模型调用及实际响应。按原始证据填写应保留或错误的原话，等义表述可在报告中复核。</p>
          {criteria.map((criterion, index) => <fieldset key={criterion.id} className="criterion">
            <legend>语义条目 {index + 1}</legend>
            <div className="edit-grid">
              <label>核对事项<input required value={criterion.title} onChange={e => editCriterion(criterion.id, { title: e.target.value })} /></label>
              <label>错误类型<select value={criterion.category} onChange={e => editCriterion(criterion.id, { category: e.target.value })}>{['omission', 'reversal', 'misattribution', 'fabrication'].map(value => <option value={value} key={value}>{statusLabels[value]}</option>)}</select></label>
              <label>应保留的原话<input value={criterion.expected} onChange={e => editCriterion(criterion.id, { expected: e.target.value })} /></label>
              <label>表明错误的原话<input value={criterion.forbidden} onChange={e => editCriterion(criterion.id, { forbidden: e.target.value })} /></label>
            </div>
            <button type="button" className="ghost" onClick={() => setCriteria(items => items.filter(item => item.id !== criterion.id))}><Trash2 size={14} />移除此条</button>
          </fieldset>)}
          <button type="button" className="secondary" disabled={criteria.length >= 32} onClick={() => setCriteria(items => [...items, { id: crypto.randomUUID(), title: '', category: 'omission', expected: '', forbidden: '' }])}><Plus size={15} />添加语义条目</button>
        </details>
        {error && <p className="notice error" id="import-error" role="alert">{error}</p>}
        <div className="form-footer"><button className="primary" aria-busy={loading} disabled={loading || !inputs.after?.trim()}><Import size={15} />{loading ? '处理中…' : '导入并检查'}</button></div>
      </form>
    </section>
  </div>
}
