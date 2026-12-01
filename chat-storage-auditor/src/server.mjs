import http from 'node:http';
import {readFile,readdir} from 'node:fs/promises';
import path from 'node:path';
import {catalog,root,run,results,selection,sha,persist} from './runner.mjs';

import {randomUUID} from 'node:crypto';
import {inspectEvidence} from './evidence.mjs';

const port=Number(process.env.AUDITOR_PORT||catalog.port);
const host='127.0.0.1';
let pending=false, lastError='';
const app=http.createServer(async(req,res)=>{
  function send(code,data,type='application/json; charset=utf-8') {
    res.writeHead(code,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"});
    res.end(type.startsWith('application/json')?JSON.stringify(data):data);
  }
  try {
    if(req.headers.host!==host+':'+app.address().port) return send(403,{error:'本机地址不匹配'});
    const url=new URL(req.url,'http://localhost');
    if(req.method==='POST' && url.pathname==='/api/import') {
      if(req.headers.origin!=='http://'+req.headers.host || req.headers['content-type']!=='application/json') return send(403,{error:'仅限本机工作台'});
      const chunks=[];let length=0;
      for await(const chunk of req) {
        length+=chunk.length;
        if(length>32*1024*1024)return send(413,{error:'报告超过 32 MiB，可使用 CLI 复核'});
        chunks.push(chunk);
      }
      const raw=Buffer.concat(chunks), report=JSON.parse(raw.toString('utf8'));
      const args=process.env.AUDITOR_CHATS_SNAPSHOT?[process.env.AUDITOR_CHATS_SNAPSHOT]:[];
      const rows=await inspectEvidence(report,args);
      const saved=await persist({version:1,id:randomUUID(),auditor:catalog.name,source:'import',inputSHA256:sha(raw),finishedAt:new Date().toISOString(),rows});
      return send(201,{id:saved.id});
    }
    if(req.method==='POST' && url.pathname==='/api/run') {
      if(req.headers.origin!=='http://'+req.headers.host || req.headers['content-type']!=='application/json')return send(403,{error:'仅限本机工作台'});
      if(pending)return send(409,{error:'审计正在运行'});
      let body='';for await(const chunk of req){body+=chunk;if(body.length>4096)return send(413,{error:'请求过大'});}
      const {ids}=JSON.parse(body);selection(ids);
      if(pending)return send(409,{error:'审计正在运行'});
      pending=true; lastError='';
      run(ids).catch(e=>{lastError=e.message;}).finally(()=>{pending=false;});
      return send(202,{started:true});
    }
    if(req.method!=='GET')return send(405,{error:'方法不支持'});
    if(url.pathname==='/api/state'){
      const names=await readdir(results).catch(e=>{if(e.code==='ENOENT')return [];throw e;});
      const reports=[];
      for(const n of names.filter(n=>/^[0-9a-f-]{36}\.json$/.test(n))){
        const r=JSON.parse(await readFile(path.join(results,n),'utf8'));
        if(r.auditor===catalog.name)reports.push({id:r.id,time:r.finishedAt,passed:r.rows.filter(x=>x.status==='passed').length,total:r.rows.length,source:r.source});
      }
      reports.sort((a,b)=>b.time.localeCompare(a.time));
      return send(200,{catalog,reports,pending,lastError});
    }
    if(/^\/api\/report\/[0-9a-f-]{36}$/.test(url.pathname)){
      return send(200,JSON.parse(await readFile(path.join(results,path.basename(url.pathname)+'.json'),'utf8')));
    }
    const assets={'/':['index.html','text/html'],'/app.js':['app.js','text/javascript'],'/style.css':['style.css','text/css']};
    if(Object.hasOwn(assets,url.pathname)){
      const [file,type]=assets[url.pathname];return send(200,await readFile(path.join(root,'public',file)),type+'; charset=utf-8');
    }
    send(404,{error:'未找到'});
  } catch(e){send(e.code==='ENOENT'?404:400,{error:e.message});}
});
app.listen(port,host,()=>console.log('http://'+host+':'+app.address().port));
