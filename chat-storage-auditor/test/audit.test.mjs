import assert from 'node:assert/strict';
import test from 'node:test';
import {catalog,selection,observe,verdict} from '../src/runner.mjs';
import {inspectEvidence} from '../src/evidence.mjs';

test('catalog identifiers and selections',()=>{
 assert.equal(new Set(catalog.cases.map(c=>c.id)).size,catalog.cases.length);
 assert.throws(()=>selection(['unknown']));
 assert.throws(()=>selection([]));
 assert.equal(selection([catalog.cases[0].id]).length,1);
});
test('missing test, skipped subcase and absent probe observations cannot pass',()=>{
 const r={test:'TestAudit',probe:true,observed:[],diagnostics:[]};
 assert.equal(verdict(r,true),'insufficient');
 observe(r,{Action:'run',Test:r.test});observe(r,{Action:'pass',Test:r.test});
 assert.equal(verdict(r,true),'insufficient');
 observe(r,{Action:'output',Test:r.test,Output:'file_test.go:7: AUDIT {"effects":1}'});
 assert.equal(verdict(r,true),'passed');
 assert.equal(verdict(r,false),'insufficient');
 observe(r,{Action:'skip',Test:r.test+'/target'});
 assert.equal(verdict(r,true),'skipped');
 observe(r,{Action:'fail',Test:r.test});
 assert.equal(verdict(r,true),'failed');
});
test('missing imported observation stays insufficient',async()=>{
 assert.equal((await inspectEvidence({results:[]}))[0].status,'insufficient');
});
test('independently rechecks imported evidence and detects a corrupted observation',async()=>{
 const {DatabaseSync}=await import('node:sqlite');
const {mkdtemp,writeFile,rm}=await import('node:fs/promises');
const {tmpdir}=await import('node:os');
const {join}=await import('node:path');
const {createHash}=await import('node:crypto');
const dir=await mkdtemp(join(tmpdir(),'auditor-db-'));
try {
 const db=new DatabaseSync(join(dir,'chats.db'));
 db.exec("PRAGMA application_id=0x41504348;PRAGMA user_version=1;CREATE TABLE RUNS(RUN_ID_,CHAT_ID_,ASSISTANT_TEXT_,FINISH_REASON_);INSERT INTO RUNS VALUES('r','c','hello','complete')");db.close();
 await writeFile(join(dir,'c.jsonl'),JSON.stringify({_type:'query',runId:'r',chatId:'c',query:{message:'hi'}}));
 const e={kind:'audit-replay-v1',runId:'r',chatId:'c',physicalChatId:'c',physicalRunId:'r',replay:[{runId:'r',type:'run.complete'}],summaryTextSHA256:createHash('sha256').update('hello').digest('hex')};
 const report={results:[{id:'C11',status:'passed',evidence:[e]}]};
 assert.equal((await inspectEvidence(report,[dir]))[0].status,'passed');
 e.summaryTextSHA256='a'.repeat(64);
 assert.equal((await inspectEvidence(report,[dir]))[0].status,'failed');
} finally {await rm(dir,{recursive:true,force:true});}
});
