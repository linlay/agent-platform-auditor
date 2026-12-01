import "./ws-chat.js";
import { mountAppearance } from "./appearance.js";
export {};
type RecordValue = Record<string, unknown>;
interface Case { id: string; title: string; group: string; status: string; durationMs: number; message?: string; evidence: RecordValue[] }
interface Definition { id: string; title: string; group: string; method?: string; path?: string; status?: number; body?: unknown; raw?: string; action: string; steps?: string[] }
interface Report { results: Case[]; startedAt?: string; finishedAt?: string; baseUrl?: string; agentKey?: string; cleanupErrors?: string[] }
const labels: Record<string,string> = { passed:'通过',failed:'失败',skipped:'跳过',environment_error:'环境错误',timeout:'超时',protocol_error:'协议错误',pending:'未执行',running:'运行中' };
const groups: Record<string,string> = { all:'全部用例',protocol:'协议与准入',chat:'对话与会话',capability:'可选能力',multiturn:'多轮业务流程',steer:'Steer 运行中输入',planning:'Planning 计划流程',interrupt:'Interrupt 与恢复' };
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, cls?: string): HTMLElementTagNameMap[K] => { const n=document.createElement(tag); if(text!==undefined)n.textContent=text; if(cls)n.className=cls;return n; };
let report: Report = {results:[]}, definitions: Definition[] = [], selected='', group='all', tab='overview', activeJob='', busy=false;
const chosen = new Set<string>();
let liveCase:Case|undefined, pendingRun:string[]|undefined;
const settings=$<HTMLDialogElement>('settings-dialog');
function badge(status: string){return el('span',labels[status]??status,'badge '+status);}
function notice(text=''){ $('notice').textContent=text; $('notice').hidden=!text; }
const pretty=(value:unknown)=>typeof value==='string'?value:JSON.stringify(value,null,2);
function code(title:string,value:unknown){const box=el('div',undefined,'codebox');box.append(el('div',title,'evidence-heading'),el('pre',pretty(value)));const b=el('button','复制','copy');b.onclick=async()=>{try{await navigator.clipboard.writeText(pretty(value));b.textContent='已复制';}catch{b.textContent='请选中文本复制';}};box.append(b);return box;}
function empty(text:string){return el('div',text,'empty');}
function results():Case[]{return definitions.map(d=>report.results.find(r=>r.id===d.id)??(liveCase?.id===d.id?liveCase:undefined)??{...d,status:'pending',durationMs:0,evidence:[]});}
function render(){
 const all=results();
 const nav=$('groups');nav.replaceChildren();for(const [id,name]of Object.entries(groups)){const b=el('button',undefined,group===id?'active':'');if(group===id)b.setAttribute('aria-current','true');b.append(el('span',name),el('span',String(all.filter(c=>id==='all'||c.group===id).length)));b.onclick=()=>{group=id;render();};nav.append(b);}
 const stats=[
   ['全部用例',all.length,''],
   ['已通过',all.filter(c=>c.status==='passed').length,'pass'],
   ['需关注',all.filter(c=>!['passed','skipped','pending','running'].includes(c.status)).length,'fail'],
   ['已跳过',all.filter(c=>c.status==='skipped').length,'skip'],
 ];
 $('metrics').replaceChildren(...stats.map(([title,value,cls])=>{const n=el('div',undefined,'metric '+cls);n.append(el('div',String(title),'metric-label'),el('div',String(value),'metric-value'));return n;}));
 const query=$<HTMLInputElement>('search').value.toLowerCase(), status=$<HTMLSelectElement>('status').value;
 const filtered=all.filter(c=>(group==='all'||c.group===group)&&(status==='all'||(status==='issues'?!['passed','skipped','pending','running'].includes(c.status):c.status===status))&&`${c.id} ${c.title} ${c.message??''}`.toLowerCase().includes(query));
 $('count').textContent=String(filtered.length);const list=$('cases');list.replaceChildren();
 for (const c of filtered) {
   const wrap = el('div', undefined, 'case-wrap');
   const checkTarget = el('label', undefined, 'case-check');
   const check = document.createElement('input');
   check.type = 'checkbox';
   check.checked = chosen.has(c.id);
   check.setAttribute('aria-label', '选择 ' + c.id);
   check.onchange = () => { check.checked ? chosen.add(c.id) : chosen.delete(c.id); updateButtons(); };
   check.disabled = busy;
   checkTarget.append(check);

   const row = el('button', undefined, 'case-row' + (c.id === selected ? ' selected' : ''));
   row.setAttribute('aria-pressed', String(c.id === selected));
   const name = el('span', undefined, 'case-name');
   name.append(el('span', c.title), el('span', c.id + ' / ' + (groups[c.group] ?? c.group), 'case-code'));
   const end = el('span', undefined, 'case-end');
   const duration = c.status === 'pending' ? '—' : c.durationMs < 1000 ? c.durationMs + ' ms' : (c.durationMs / 1000).toFixed(1) + ' s';
   end.append(el('span', duration, 'duration'), badge(c.status));
   row.append(name, end);
   row.onclick = () => {
     list.querySelector('.selected')?.classList.remove('selected');
     list.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
     selected = c.id;
     tab = 'overview';
     row.classList.add('selected');
     row.setAttribute('aria-pressed', 'true');
     renderDetail();
     if (matchMedia('(max-width: 900px)').matches) $('detail').focus();
   };
   wrap.append(checkTarget, row);
   list.append(wrap);
 }
 if(!filtered.length)list.append(empty('没有匹配的用例，请调整搜索或筛选条件。'));
 const meta=$('run-meta');meta.replaceChildren(el('strong',report.baseUrl??'http://127.0.0.1:11949'),el('br'),el('span',report.startedAt?new Date(report.startedAt).toLocaleString('zh-CN',{hour12:false})+' · 本轮 '+report.results.length+'/'+all.length:'选择用例，开始一次验证'));
 $<HTMLButtonElement>('download').disabled=!report.results.length;
 updateButtons();renderDetail();
}
function updateButtons(){ $<HTMLButtonElement>('refresh').disabled=busy;$<HTMLButtonElement>('import').disabled=busy; $<HTMLButtonElement>('run-selected').disabled=busy||!chosen.size;$('run-selected').textContent=`运行所选 (${chosen.size})`;$<HTMLButtonElement>('run-all').disabled=busy;$<HTMLButtonElement>('stop').disabled=!busy;$<HTMLSelectElement>('reports').disabled=busy; }
function renderDetail(){const panel=$('detail'),c=results().find(r=>r.id===selected);panel.replaceChildren();if(!c){panel.append(empty('点击左侧用例，查看预期、执行结果和完整证据。'));return;}
 const d=definitions.find(v=>v.id===c.id);const head=el('div',undefined,'detail-top');
 const back=el('button','返回用例列表','detail-back');
 back.onclick=()=>($('cases').querySelector<HTMLButtonElement>('.selected')??$('cases')).focus();
 head.append(back);
 head.append(el('div',c.id+' · '+groups[c.group],'case-code'));const title=el('div',undefined,'detail-title');title.append(el('h2',c.title),badge(c.status));head.append(title);const actions=el('div',undefined,'detail-meta');actions.append(el('span','耗时 '+c.durationMs+' ms'),el('span',c.evidence.length+' 组证据'));const run=el('button','▶ 运行此用例');run.disabled=busy;run.onclick=()=>void start([c.id]);actions.append(run);head.append(actions);panel.append(head);
 const tabs=el('div',undefined,'tabs');for(const [id,name]of Object.entries({overview:'概览与断言',http:'请求 / 响应',events:'事件与证据'})){const b=el('button',name,tab===id?'active':'');b.setAttribute('aria-pressed',String(tab===id));b.onclick=()=>{tab=id;renderDetail();panel.querySelector<HTMLButtonElement>('.tabs .active')?.focus();};tabs.append(b);}panel.append(tabs);const body=el('div',undefined,'detail-body');panel.append(body);
 if(tab==='overview'){body.append(el('div','执行结论','section-label'),el('div',c.message??(c.status==='passed'?'该用例已完成，执行器的全部场景断言成立。':c.status==='running'?'流程正在执行，下方展示已观察到的阶段证据。':c.status==='pending'?'尚未执行。可以点击“运行此用例”，或勾选后批量运行。':'当前条件不满足该用例的执行要求。'),'alert '+(c.status==='passed'?'good':c.status==='pending'||c.status==='skipped'||c.status==='running'?'neutral':'')));
 if(d){body.append(el('div','测试定义 / 预期','section-label'));const dl=el('dl',undefined,'kv');for(const[k,v]of [['场景动作',d.action],['请求方法',d.path?`${d.method??'GET'} ${d.path}`:'多步骤行为场景'],['预期结果',d.status?`HTTP ${d.status}`:'最终反馈、终态与场景行为断言']]){dl.append(el('dt',k),el('dd',v));}body.append(dl);if(d.steps){const steps=el('ol',undefined,'workflow-steps');for(const step of d.steps)steps.append(el('li',step));body.append(steps);}if(d.body||d.raw)body.append(code('声明的请求模板',d.raw??d.body));}
 for(const e of c.evidence.filter(e=>e.kind==='workflow-step')){const card=el('div',String(e.title),'step-card');if(e.timestamp)card.append(el('small',new Date(Number(e.timestamp)).toLocaleTimeString('zh-CN')));body.append(card);if(e.text)body.append(code('阶段反馈',e.text));if(e.response)body.append(code('控制响应',e.response));if(e.awaiting)body.append(code('计划 / 工具等待内容',e.awaiting));if(e.request)body.append(code('本阶段输入',e.request));}
 const rounds=c.evidence.filter(e=>e.kind==='round'||e.kind==='mail-final'||e.kind==='nonstream');for(const e of rounds){const data=e.data as RecordValue|undefined;body.append(el('div',e.kind==='round'?'对话反馈':'最终反馈','section-label'));if(e.message)body.append(code('用户输入',e.message));body.append(code('助手最终回答',e.text??data?.content??e));}
 const identity:RecordValue={};for(const e of c.evidence)for(const key of ['requestId','chatId','runId','mailId'])if(e[key])identity[key]=e[key];if(Object.keys(identity).length)body.append(code('关联标识',identity));if(report.cleanupErrors?.length)body.append(code('本次清理异常',report.cleanupErrors));
 }else if(tab==='http'){const evidence=c.evidence.filter(e=>['http','contract-response','conflict-response','receipt','bot-receipt'].includes(String(e.kind)));if(!evidence.length)body.append(empty('该用例没有单独记录 HTTP 证据，请查看事件与证据。'));for(const e of evidence)body.append(code(String(e.kind),e));}
 else {for(const e of c.evidence){if(Array.isArray(e.events)){body.append(el('div','SSE 事件时间线','section-label'));for(const raw of e.events){const ev=raw as RecordValue;const row=el('div',undefined,'event-row');row.append(el('span','#'+ev.seq),el('span',String(ev.type),'event-type'),el('span',new Date(Number(ev.timestamp)).toLocaleTimeString('zh-CN',{hour12:false})));body.append(row);}}const detail=document.createElement('details');detail.append(el('summary',String(e.kind)+' · 展开原始 JSON'),code('原始证据',e));body.append(detail);}if(!c.evidence.length)body.append(empty('暂无执行证据。'));}
}
async function api(path:string,options?:RequestInit){const response=await fetch(path,options);const data:unknown=await response.json();if(!response.ok)throw new Error(String((data as RecordValue).error??'请求失败'));return data;}
function useReport(data:unknown){if(!data||typeof data!=='object'||!Array.isArray((data as Report).results))throw new Error('文件不是有效的验证报告');const candidate=data as Report;for(const c of candidate.results)if(typeof c.id!=='string'||typeof c.title!=='string'||!Array.isArray(c.evidence)||typeof c.status!=='string')throw new Error('报告用例格式无效');report=candidate;selected=report.results.find(c=>!['passed','skipped'].includes(c.status))?.id??report.results[0]?.id??definitions[0]?.id??'';tab='overview';render();}
async function openReport(id:string){useReport(await api('/api/reports/'+encodeURIComponent(id)));$('progress').textContent='正在查看历史报告；点击用例可单独运行，或勾选后批量执行。';}
async function refresh(){try{const data=await api('/api/reports') as {reports:{id:string}[];issues:string[]};const select=$<HTMLSelectElement>('reports');const previous=select.value||new URLSearchParams(location.search).get('report')||'';select.replaceChildren();for(const r of data.reports){const o=document.createElement('option');o.value=r.id;o.textContent=r.id;select.append(o);}if(!data.reports.length){const o=document.createElement('option');o.textContent='尚无历史报告';o.value='';select.append(o);render();}else{select.value=data.reports.some(r=>r.id===previous)?previous:data.reports[0]!.id;await openReport(select.value);}notice(data.issues.join('\n'));}catch(e){notice(String(e));}}
async function start(ids:string[]){if(busy)return;try{notice();const token=$<HTMLInputElement>('token').value.trim();const agentKey=$<HTMLInputElement>('agent').value.trim();if(!token&&ids.some(id=>!['P01','P02'].includes(id))){pendingRun=ids;$('save-settings').textContent='应用并运行';settings.returnValue='';settings.showModal();return;}const response=await api('/api/runs',{method:'POST',headers:{'Content-Type':'application/json','X-Validator-Request':'1'},body:JSON.stringify({ids,token,agentKey})}) as {id:string};activeJob=response.id;const runOption=document.createElement('option');runOption.value=activeJob;runOption.textContent='运行中 · '+activeJob;$<HTMLSelectElement>('reports').append(runOption);$<HTMLSelectElement>('reports').value=activeJob;busy=true;report={results:[],startedAt:new Date().toISOString(),baseUrl:'http://127.0.0.1:11949'};selected=ids[0]??'';render();void poll();}catch(e){notice(String(e));}}
async function poll(){try{const job=await api('/api/runs/'+encodeURIComponent(activeJob)) as {state:string;results:Case[];startedAt:string;cleanupErrors:string[];current?:string;currentStep?:string;liveEvidence?:RecordValue[];error?:string};liveCase=job.state==='running'&&job.current?{id:job.current,title:definitions.find(d=>d.id===job.current)?.title??job.current,group:definitions.find(d=>d.id===job.current)?.group??'',status:'running',durationMs:0,evidence:job.liveEvidence??[]}:undefined;report={...report,results:job.results,startedAt:job.startedAt,cleanupErrors:job.cleanupErrors};$('progress').textContent=job.state==='running'?`正在执行 ${job.current??''} · ${job.currentStep??''} · 已完成 ${job.results.length} 项`:job.state==='cleaning'?'正在清理测试 Chat…':`执行结束 · ${job.results.length} 项结果已保存`;render();if(['running','cleaning'].includes(job.state))setTimeout(()=>void poll(),800);else{busy=false;liveCase=undefined;const option=Array.from($<HTMLSelectElement>('reports').options).find(o=>o.value===activeJob);if(option)option.textContent=activeJob;render();if(job.error)notice(job.error);}}catch(e){notice('读取进度失败，将继续尝试：'+String(e));setTimeout(()=>void poll(),2000);}}
$('search').oninput=render;$('status').onchange=render;$('refresh').onclick=()=>void refresh();$('reports').onchange=()=>{void openReport($<HTMLSelectElement>('reports').value).catch(e=>notice(String(e)));};
$('import').onclick=()=>$<HTMLInputElement>('file').click();$('file').onchange=async()=>{const f=$<HTMLInputElement>('file').files?.[0];if(!f)return;try{if(f.size>20*1024*1024)throw new Error('报告文件不能超过 20 MB');useReport(JSON.parse(await f.text()));notice('正在查看导入文件：'+f.name);}catch(e){notice(String(e));}$<HTMLInputElement>('file').value='';};
$('download').onclick=()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));a.download='chat-validator-report.json';a.click();URL.revokeObjectURL(a.href);};
$('select-all').onclick=()=>{for(const c of results().filter(c=>group==='all'||c.group===group))chosen.add(c.id);render();};$('clear-selection').onclick=()=>{chosen.clear();render();};$('run-selected').onclick=()=>void start([...chosen]);$('run-all').onclick=()=>void start(definitions.map(d=>d.id));$('stop').onclick=async()=>{await api('/api/runs/'+activeJob+'/stop',{method:'POST',headers:{'X-Validator-Request':'1'}});$('progress').textContent='将在当前用例结束后停止后续执行并清理';};
void(async()=>{try{definitions=await api('/api/cases') as Definition[];await refresh();}catch(e){notice(String(e));}})();

$('settings').onclick=()=>{pendingRun=undefined;$('save-settings').textContent='应用设置';settings.returnValue='';settings.showModal();};settings.addEventListener('close',()=>{if(settings.returnValue==='save'&&pendingRun){const ids=pendingRun;pendingRun=undefined;void start(ids);}else pendingRun=undefined;});

const appearance = document.getElementById("appearance-controls");
if (appearance) mountAppearance(appearance, "neutral", "chat-validator-theme");
