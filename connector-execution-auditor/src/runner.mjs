import { spawn, execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { mkdtemp, mkdir, readFile, writeFile, rename, rm } from 'node:fs/promises';
import { tmpdir, platform, arch } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const catalog = JSON.parse(await readFile(new URL('../cases.json', import.meta.url), 'utf8'));
export const results = path.resolve(process.env.AUDITOR_RESULTS || 'results');
export const target = path.resolve(process.env.PLATFORM_SOURCE || '../../agent-platform');
export const sha = data => createHash('sha256').update(data).digest('hex');

export function selection(ids) {
  if (ids === undefined) return catalog.cases;
  if (!Array.isArray(ids) || ids.length === 0 || ids.some(id => !catalog.cases.some(c => c.id === id))) {
    throw new Error('请选择清单中的用例编号');
  }
  return catalog.cases.filter(c => ids.includes(c.id));
}

export function observe(record, event) {
  if (event.Action === 'run' && event.Test === record.test) record.started = true;
  if (event.Action === 'output') {
    const line = String(event.Output || '').trim();
    const match = /^.*?_test\.go:\d+: AUDIT (\{.*\})$/.exec(line);
    if (match) record.observed.push(JSON.parse(match[1]));
    if (line && !line.startsWith('===') && !line.startsWith('---') && !match) {
      record.diagnostics.push(line.slice(0, 800));
      if (record.diagnostics.length > 12) record.diagnostics.shift();
    }
  }
  if (event.Action === 'skip') record.skipped = true;
  if (event.Action === 'fail') record.failed = true;
  if (event.Test === record.test && ['pass','fail','skip'].includes(event.Action)) {
    record.finished = event.Action;
    record.seconds = event.Elapsed;
  }
}

export function verdict(row, packageOK) {
  if (row.failed || row.finished === 'fail') return 'failed';
  if (row.skipped || row.finished === 'skip') return 'skipped';
  if (!row.started || row.finished !== 'pass' || !packageOK || (row.probe && !row.observed.length)) return 'insufficient';
  return 'passed';
}

function git(args) {
  try { return execFileSync('git', ['-C',target,...args], {encoding:'utf8',maxBuffer:32*1024*1024,stdio:['ignore','pipe','ignore']}).trim(); }
  catch { return ''; }
}

async function runPackage(pkg, rows, scratch) {
  const args = ['test','-json','-count=1','-timeout=100s'];
  const probe = rows.find(c => c.probe);
  if (probe) {
    const replacement = path.join(root,'probes',pkg+'_test.go');
    const virtual = path.join(target,'internal',pkg,'zz_external_auditor_test.go');
    const overlay = path.join(scratch,pkg+'.json');
    await writeFile(overlay,JSON.stringify({Replace:{[virtual]:replacement}}));
    args.push('-overlay',overlay);
  }
  args.push('-run','^('+rows.map(c => c.test).join('|')+')$','./internal/'+pkg);
  const env = {...process.env, GOWORK:'off', GOFLAGS:'-mod=readonly'};
  const proc = spawn('go',args,{cwd:target,env,stdio:['ignore','pipe','pipe']});
  let stderr='', parseError='', packagePassed=false;
  proc.stderr.on('data', b => { stderr=(stderr+b).slice(-4000); });
  const finished = new Promise((resolve,reject) => {
    proc.once('error', reject);
    proc.once('close', (code,signal) => resolve({code,signal}));
  });
  const timer = setTimeout(() => proc.kill('SIGKILL'), 300000);
  try {
    const consume = async () => {
      for await(const line of createInterface({input:proc.stdout,crlfDelay:Infinity})) {
        try {
          const event = JSON.parse(line);
          if (event.Package !== 'agent-platform/internal/'+pkg) continue;
          if (!event.Test) {
            if (event.Action === 'pass') packagePassed = true;
            if (event.Action === 'output') stderr=(stderr+event.Output).slice(-4000);
            continue;
          }
          const row=rows.find(c => c.test === event.Test.split('/')[0]);
          if (row) observe(row,event);
        } catch(error) { parseError=String(error); }
      }
    };
    const [{code,signal}] = await Promise.all([finished,consume()]);
    for (const row of rows) {
      // Per-case passes survive a different case's assertion failure. An unfinished
      // package (crash, compile error, timeout) cannot certify missing evidence.
      const complete=packagePassed || (code===1 && rows.some(c=>c.finished==='fail'));
      row.status = verdict(row,complete && !signal && !parseError);
      if (row.status === 'passed') row.diagnostics=[];
      if (row.status === 'insufficient') row.diagnostics.push(parseError || stderr.trim() || '未取得该用例的完整 Go 测试事件');
    }
  } finally { clearTimeout(timer); }
}

export async function persist(report) {
  await mkdir(results,{recursive:true});
  const staging=path.join(results,report.id+'.tmp');
  await writeFile(staging,JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600});
  await rename(staging,path.join(results,report.id+'.json'));
  return report;
}

export async function run(ids) {
  const rows=selection(ids).map(c=>({...c,started:false,status:'insufficient',observed:[],diagnostics:[]}));
  const dirt=git(['status','--porcelain','--untracked-files=normal']);
  const report={version:1,auditor:catalog.name,id:randomUUID(),startedAt:new Date().toISOString(),source:'platform-go-integration',
    target,revision:git(['rev-parse','HEAD']),dirty:Boolean(dirt),environment:platform()+'/'+arch(),
    catalogSHA256:sha(await readFile(path.join(root,'cases.json'))),rows};
  const scratch=await mkdtemp(path.join(tmpdir(),'platform-audit-'));
  try {
    for (const pkg of new Set(rows.map(c=>c.package))) {
      const group=rows.filter(c=>c.package===pkg);
      try {
        for (const c of group) c.sourceSHA256=sha(await readFile(c.probe?path.join(root,'probes',pkg+'_test.go'):path.join(target,c.file)));
        await runPackage(pkg,group,scratch);
      } catch(e) { for(const row of group) row.diagnostics.push(String(e)); }
    }
    report.finishedAt=new Date().toISOString();
    return await persist(report);
  } finally { await rm(scratch,{recursive:true,force:true}); }
}
