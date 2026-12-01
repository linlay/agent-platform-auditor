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

import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';

export async function inspectEvidence(input,args=[]){
 const title='SQLite、JSONL 与公开回放对账', expected='同一 Chat/Run 的原始 query、完成状态和最终正文可对应';
 const r=fromCase(input,'C11','audit-replay-v1',e=>{
  if(!nonempty(e.runId)||!nonempty(e.chatId)||!digest(e.summaryTextSHA256)||!Array.isArray(e.replay))return {status:'insufficient'};
  return {status:'ready',e};
 });
 if(r.status!=='ready'||args.length!==1)return [finding('DB-C11',title,expected,r.status==='failed'?'failed':'insufficient',[],r.message||'需要 C11 报告和同次已完成测试的 chats 目录副本')];
 const e=r.e, id=e.chatId;
 if(!/^[A-Za-z0-9_-]+$/.test(id))return [finding('DB-C11',title,expected,'failed',[],'无效 Chat 标识')];
 const root=path.resolve(args[0]);let db;
 try{
  db=new DatabaseSync(path.join(root,'chats.db'),{readOnly:true});
  const identity=db.prepare('PRAGMA application_id').get().application_id;
  const version=db.prepare('PRAGMA user_version').get().user_version;
  if(identity!==0x41504348||version!==1)return [finding('DB-C11',title,expected,'insufficient',[],'快照数据库类型或版本不匹配')];
  const stored=db.prepare('SELECT CHAT_ID_, ASSISTANT_TEXT_, FINISH_REASON_ FROM RUNS WHERE RUN_ID_=?').get(e.runId);
  const text=await readFile(path.join(root,id+'.jsonl'),'utf8');
  const rows=text.trim().split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
  const hasQuery=rows.some(row=>row._type==='query'&&row.query&&row.chatId===id&&row.runId===e.runId);
  const hash=stored?createHash('sha256').update(stored.ASSISTANT_TEXT_).digest('hex'):null;
  const end=e.replay.filter(v=>v.runId===e.runId&&terminal(v));
  const ok=hasQuery&&stored?.CHAT_ID_===id&&stored.FINISH_REASON_==='complete'&&hash===e.summaryTextSHA256&&e.physicalChatId===id&&e.physicalRunId===e.runId&&end.length===1&&end[0].type==='run.complete';
  return [finding('DB-C11',title,expected,ok?'passed':'failed',[{chatId:id,runId:e.runId,physicalQuery:hasQuery,storedFinish:stored?.FINISH_REASON_,storedSHA256:hash,publicSummarySHA256:e.summaryTextSHA256,replayTerminals:end.length}])];
 }catch(err){return [finding('DB-C11',title,expected,err instanceof SyntaxError?'failed':'insufficient',[],err.message)];}finally{db?.close();}
}
