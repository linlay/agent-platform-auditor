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
 const e={chatId:'chat',runId:'r',lastRunId:'r',active:false,liveTextSHA256:'a'.repeat(64),replayTextSHA256:'a'.repeat(64),
  live:[{type:'run.start',runId:'r',seq:1},{type:'run.complete',runId:'r',seq:2}],replay:[{type:'run.complete',runId:'r'}]};
const report={results:[{id:'C11',status:'passed',evidence:[{kind:'audit-replay-v1',...e}]}]};
assert.equal(inspectEvidence(report)[0].status,'passed');
e.live.push({type:'run.complete',runId:'r',seq:3});
assert.equal(inspectEvidence(report)[0].status,'failed');
});
