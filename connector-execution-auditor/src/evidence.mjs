export function finding(id,title,expected,status,observed=[],message='') {
  return {id,title,expected,status,observed,diagnostics:message?[message]:[]};
}

export function fromCase(report, caseId, kind, evaluate) {
  const result=report.results?.find(r=>r.id===caseId);
  if (!result || result.status!=='passed') return {status:result?.status==='failed'?'failed':'insufficient',message:'缺少通过且带原始观察的 '+caseId+' 记录'};
  const evidence=result.evidence?.filter(e=>e.kind===kind);
  if (!evidence || evidence.length!==1) return {status:'insufficient',message:'需要唯一的 '+kind+' 证据'};
  return evaluate(evidence[0]);
}

export const nonempty = value => typeof value==='string' && value.length>0;
export const digest = value => typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
export const terminal = e => ['run.complete','run.cancel','run.error'].includes(e.type);

export function inspectEvidence(report){
 const row=report.rows?.find(r=>r.id==='E01');
 const e=row?.observed?.[0];
 let status='insufficient';
 if(report.auditor==='connector-execution-auditor'&&report.source==='platform-go-integration'&&e&&Number.isInteger(e.upstreamEffects)&&nonempty(e.initialOutcome)&&nonempty(e.retryOutcome)){
   status=row.status==='failed'?'failed':row.status!=='passed'?'insufficient':e.upstreamEffects===1&&e.initialOutcome==='invocation_outcome_unknown'&&e.retryOutcome==='invocation_outcome_unknown'?'passed':'failed';
 }
 return [finding('MCP-RETRY','丢失响应的执行记录复核','调用被取消，外部服务收到一次副作用，重试维持未知',status,e?[{upstreamEffects:e.upstreamEffects,initialOutcome:e.initialOutcome,retryOutcome:e.retryOutcome}]:[],status==='insufficient'?'需要 E01 实际采集的对端计数与回执':'')];
}
