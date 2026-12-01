import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {catalog,run,persist,results,sha} from './runner.mjs';
import {inspectEvidence} from './evidence.mjs';

const [command,...args]=process.argv.slice(2);
try {
  if (command==='list') {
    for(const c of catalog.cases) console.log(c.id+'  '+c.title+'  '+c.expected);
  } else {
    let report;
    if (command==='run') report=await run(args.length?args:undefined);
    else if(command==='snapshot' && args.length===2){
      const {inspectSnapshot}=await import('./snapshot.mjs');
      const rows=await inspectSnapshot(args[0],args[1]);
      report=await persist({version:1,id:randomUUID(),auditor:catalog.name,source:'stored-chat',finishedAt:new Date().toISOString(),rows});
    }
    else if(command==='inspect' && args.length) {
      const input=await readFile(args[0]);
      const rows=await inspectEvidence(JSON.parse(input),args.slice(1));
      report=await persist({version:1,id:randomUUID(),auditor:catalog.name,source:'import',inputSHA256:sha(input),finishedAt:new Date().toISOString(),rows});
    } else throw new Error('用法：list | run [用例编号 ...] | inspect <证据 JSON> [参数]');
    for (const row of report.rows) console.log(row.id+'  '+row.status+'  '+row.title+(row.status==='passed'?'':'  '+(row.diagnostics||[]).join('\n')));
    console.log(results+'/'+report.id+'.json');
    if (!report.rows.length || report.rows.some(c=>c.status!=='passed')) process.exitCode=1;
  }
} catch(e) {console.error(e.message);process.exitCode=2;}
