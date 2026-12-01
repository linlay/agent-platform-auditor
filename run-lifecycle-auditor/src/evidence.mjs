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
 const r=fromCase(input,'C11','audit-replay-v1',e=>{
  if(!nonempty(e.runId)||!nonempty(e.chatId)||!Array.isArray(e.live)||!Array.isArray(e.replay)||!digest(e.liveTextSHA256)||!digest(e.replayTextSHA256)||typeof e.active!=='boolean')return {status:'insufficient'};
  const live=e.live.filter(terminal), cold=e.replay.filter(v=>v.runId===e.runId&&terminal(v));
  const seq=e.live.filter(v=>v.type!=='run.activity').map(v=>v.seq);
  const ok=seq.length>0&&seq.every((n,i)=>Number.isSafeInteger(n)&&n>0&&(!i||n>seq[i-1])) &&
    e.live.some(v=>v.type==='run.start'&&v.runId===e.runId)&&live.length===1&&live[0].runId===e.runId&&live[0].type==='run.complete'&&
    cold.length===1&&cold[0].type==='run.complete'&&!e.active&&e.lastRunId===e.runId&&e.liveTextSHA256===e.replayTextSHA256;
  return {status:ok?'passed':'failed',observed:[{chatId:e.chatId,runId:e.runId,publicEvents:seq.length,liveTerminals:live.length,replayTerminals:cold.length,textMatches:e.liveTextSHA256===e.replayTextSHA256}]};
 });
 return [finding('CV-C11','实时执行与冷回放','同一 Run、一个终态、严格递增的公开 seq 和一致的答案摘要',r.status,r.observed,r.message)];
}
