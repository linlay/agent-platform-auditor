const byId=id=>document.getElementById(id);
const label={passed:'通过',failed:'失败',skipped:'跳过',insufficient:'证据不足'};
let loaded='',running=false;
async function json(url,options){const r=await fetch(url,options);const data=await r.json();if(!r.ok)throw Error(data.error);return data;}
function element(tag,text){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;}
async function show(id){const report=await json('/api/report/'+id);if(byId('history').value!==id)return;
  const root=byId('details');root.replaceChildren(element('p',[report.source,report.revision,report.environment,report.dirty?'含本地修改':''].filter(Boolean).join(' · ')));
  for(const row of report.rows){const d=element('details');d.open=row.status!=='passed';d.append(element('summary',row.id+' · '+(label[row.status]||row.status)+' · '+row.title),element('p',row.expected),element('pre',JSON.stringify({source:row.file,test:row.test,sha256:row.sourceSHA256,observations:row.observed,diagnostics:row.diagnostics},null,2)));root.append(d);}
}
async function refresh(){
  const {catalog,reports,pending,lastError}=await json('/api/state');document.title=catalog.title;document.querySelector('h1').textContent=catalog.title;byId('description').textContent=catalog.description;
  if(!byId('cases').children.length) for(const c of catalog.cases){const l=element('label'),i=element('input');i.type='checkbox';i.checked=true;i.value=c.id;const span=element('span',c.id+' '+c.title);span.append(element('small',c.expected));l.append(i,span);byId('cases').append(l);}
  const hist=byId('history'),previous=hist.value;hist.replaceChildren();
  for(const r of reports){const o=element('option',new Date(r.time).toLocaleString()+' · '+r.passed+'/'+r.total+' 通过');o.value=r.id;hist.append(o);}
  if(previous && !(running&&!pending) && reports.some(r=>r.id===previous))hist.value=previous;
  if(hist.value && loaded!==hist.value){loaded=hist.value;await show(loaded);}
  byId('run').disabled=pending;byId('status').textContent=lastError||(pending?'正在运行…':'');running=pending;
}
byId('history').onchange=()=>{loaded=byId('history').value;show(loaded).catch(fail);};
function fail(e){byId('status').textContent=e.message;}
byId('run').onclick=async()=>{try{const ids=[...document.querySelectorAll('input:checked')].map(i=>i.value);if(!ids.length)throw Error('请至少选择一项');byId('run').disabled=true;await json('/api/run',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids})});running=true;await refresh();}catch(e){byId('run').disabled=false;fail(e);}};
async function poll(){try{await refresh();}catch(e){fail(e);}setTimeout(poll,2000);}
poll();

byId('import').onchange=async event=>{
  const file=event.target.files[0];if(!file)return;
  try{
    const {id}=await json('/api/import',{method:'POST',headers:{'Content-Type':'application/json'},body:file});
    await refresh();byId('history').value=id;loaded=id;await show(id);
  }catch(e){fail(e);}finally{event.target.value='';}
};
