import {cp,mkdir} from 'node:fs/promises';
await mkdir('dist',{recursive:true});
for(const file of ['src','public','probes','cases.json']) await cp(file,'dist/'+file,{recursive:true});
