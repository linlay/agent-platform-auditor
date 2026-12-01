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
 const ids={runId:'r',awaitingId:'a',submitId:'s'};
const events=['awaiting.ask','request.submit','awaiting.answer','run.complete'].map(type=>({...ids,type,mode:'question'}));
const report={results:[{id:'I04',status:'passed',evidence:[{kind:'workflow-step',title:'/api/submit',request:ids,response:{...ids,accepted:true}},{kind:'workflow-step',runId:'r',events}]}]};
assert.equal(inspectEvidence(report)[0].status,'passed');
events[2].submitId='other';
assert.equal(inspectEvidence(report)[0].status,'failed');
});
