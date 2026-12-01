import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const platform=path.resolve(process.env.PLATFORM_SOURCE||path.join(root,'../../agent-platform'));
const directory=path.join(root,'reports','auditor-'+randomUUID());
await mkdir(directory,{recursive:true});
const scratch=await mkdtemp(path.join(tmpdir(),'validator-overlay-'));
try {
 const overlay=path.join(scratch,'overlay.json');
 await writeFile(overlay,JSON.stringify({Replace:{[path.join(platform,'internal/server/zz_validator_auditor_test.go')]:path.join(root,'test/fixtures/auditor_server_test.go')}}));
 const child=spawnSync('go',['test','-count=1','-timeout=90s','-overlay',overlay,'-run','^TestAuditorValidatorEvidence$','-v','./internal/server'],
   {cwd:platform,stdio:'inherit',env:{...process.env,GOWORK:'off',GOFLAGS:'-mod=readonly',AUDITOR_NODE:process.execPath,AUDITOR_CLI:path.join(root,'dist/src/cli.js'),AUDITOR_REPORT:directory}});
 if(child.error)throw child.error;
 console.log(directory);process.exitCode=child.status??1;
}finally{await rm(scratch,{recursive:true,force:true});}
