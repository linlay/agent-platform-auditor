import {DatabaseSync} from 'node:sqlite';
import {readFile,lstat} from 'node:fs/promises';
import path from 'node:path';
import {finding} from './evidence.mjs';

// Inspect an explicitly selected Chat in a stopped snapshot. Branch and child
// Run rows can legitimately have different projection rules, so check only the
// Chat's indexed last root Run here.
export async function inspectSnapshot(dir, id) {
 const title='Chat 快照的最后一个 Run',expected='活动或归档索引单独持有 Chat，最后一个 Run 的索引、物理记录及正文一致';
 if(!id || /[\\/\0]/.test(id)||id.includes('..')||id==='.')throw Error('需要单个有效 chatId');
 const views=[];let examined=0;
 for(const archived of [false,true]){
  const file=path.join(dir,...(archived?['archive','archive.db']:['chats.db']));let db;
  try{
   try{await lstat(file);}catch(e){if(e.code==='ENOENT')continue;throw e;}
   db=new DatabaseSync(file,{readOnly:true});
   if(db.prepare('PRAGMA application_id').get().application_id!==(archived?0x41504152:0x41504348)||db.prepare('PRAGMA user_version').get().user_version!==1)
    return [finding('SNAPSHOT',title,expected,'insufficient',[],'数据库身份或版本不匹配')];
   examined++;
   const prefix=archived?'ARCHIVED_':'';
   const chat=db.prepare('SELECT LAST_RUN_ID_, LAST_RUN_CONTENT_'+(archived?',JSONL_CONTENT_':'')+' FROM '+prefix+'CHATS WHERE CHAT_ID_=?').get(id);
   if(!chat)continue;
   const run=db.prepare('SELECT ASSISTANT_TEXT_, FINISH_REASON_ FROM '+prefix+'RUNS WHERE CHAT_ID_=? AND RUN_ID_=?').get(id,chat.LAST_RUN_ID_);
   let content=chat.JSONL_CONTENT_;
   if(!archived){
    const f=path.join(dir,id+'.jsonl');
    try{if(!(await lstat(f)).isFile()) throw Error('JSONL 不是普通文件');content=await readFile(f,'utf8');}
    catch(e){if(e.code!=='ENOENT')throw e;content='';}
   }
   let matches=0;
   for(const line of content.split(/\r?\n/).filter(Boolean)){
    const row=JSON.parse(line);if(row.chatId===id&&row.runId===chat.LAST_RUN_ID_)matches++;
   }
   views.push({store:archived?'archive':'active',chatId:id,runId:chat.LAST_RUN_ID_,indexedRun:Boolean(run),finish:run?.FINISH_REASON_,matches,summaryMatches:run?.ASSISTANT_TEXT_===chat.LAST_RUN_CONTENT_});
  } catch(e){return [finding('SNAPSHOT',title,expected,e instanceof SyntaxError?'failed':'insufficient',views,e.message)];}
  finally{db?.close();}
 }
 let status='insufficient',reason='';
 if(views.length>1){status='failed';reason='两份索引同时持有同一个 Chat';}
 else if(views.length===1){
  const v=views[0];
  if(!v.runId || (v.indexedRun && !v.finish)){reason='需要已完成的普通根 Run';}
  else status=v.indexedRun&&v.matches>0&&v.summaryMatches?'passed':'failed';
 }else reason=examined?'快照中没有该 Chat':'未找到可读的 Chat 数据库';
 return [finding('SNAPSHOT',title,expected,status,views,reason)];
}
