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
 const row=report.results?.find(r=>r.id==='I04'), ev=row?.evidence||[];
 const submit=ev.filter(e=>e.kind==='workflow-step'&&e.title==='/api/submit');
 const streams=ev.filter(e=>e.kind==='workflow-step'&&Array.isArray(e.events));
 let status='insufficient',seen=[];
 if(row?.status==='failed')status='failed';
 else if(row?.status==='passed'&&submit.length&&streams.length){
  const s=submit[0],req=s.request||{},ack=s.response||{},run=streams.find(e=>e.runId===req.runId);
  if(run&&nonempty(req.awaitingId)&&nonempty(req.submitId)&&nonempty(req.runId)){
   const events=run.events, matches=(type)=>events.filter(e=>e.type===type&&e.awaitingId===req.awaitingId);
   const asks=matches('awaiting.ask'),answers=matches('awaiting.answer'),subs=matches('request.submit'),ends=events.filter(terminal);
   const ok=submit.length===1&&asks.length===1&&asks[0].mode==='question'&&asks[0].runId===req.runId&&subs.length===1&&subs[0].submitId===req.submitId&&
    ack.accepted===true&&ack.awaitingId===req.awaitingId&&ack.runId===req.runId&&ack.submitId===req.submitId&&
    answers.length===1&&answers[0].submitId===req.submitId&&ends.length===1&&ends[0].runId===req.runId&&ends[0].type==='run.complete'&&
    events.indexOf(asks[0])<events.indexOf(subs[0])&&events.indexOf(subs[0])<events.indexOf(answers[0])&&events.indexOf(answers[0])<events.indexOf(ends[0]);
   status=ok?'passed':'failed';seen=[{runId:req.runId,awaitingId:req.awaitingId,submitId:req.submitId,accepted:ack.accepted,questions:asks.length,submissions:subs.length,answers:answers.length,terminals:ends.length}];
  }
 }
 return [finding('CV-I04','人工回答与同 Run 续接','一次问题、同一提交的回执和回答、同一 Run 完成',status,seen,status==='insufficient'?'需要 I04 的完整工作流证据':'')];
}
