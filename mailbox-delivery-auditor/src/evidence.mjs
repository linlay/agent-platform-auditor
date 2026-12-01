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

export function inspectEvidence(input){
 const r=fromCase(input,'C15','audit-mail-retry-v1',e=>{
  if(!['chatId','runId','requestId','originalMailId','replayMailId','beforeRunId','afterRunId'].every(k=>nonempty(e[k]))||!Array.isArray(e.matchingTerminalTypes)||!Number.isInteger(e.beforeCount)||!Number.isInteger(e.afterCount)||typeof e.active!=='boolean')return {status:'insufficient'};
  const ok=e.originalMailId===e.replayMailId&&e.beforeRunId===e.runId&&e.afterRunId===e.runId&&e.beforeCount===1&&e.afterCount===1&&!e.active&&
    e.matchingTerminalTypes.length===1&&e.matchingTerminalTypes[0]==='run.complete';
  return {status:ok?'passed':'failed',observed:[{mailId:e.originalMailId,retryMailId:e.replayMailId,chatId:e.chatId,runId:e.runId,before:e.beforeCount,after:e.afterCount,terminal:e.matchingTerminalTypes}]};
 });
 return [finding('CV-C15','用户邮件重复投递','专用 Chat 的两次投递共享 mailId，最终完成一个 Run',r.status,r.observed,r.message)];
}
