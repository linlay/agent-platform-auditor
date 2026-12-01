import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer, validateReport } from '../backend/server.mjs';

test('report input rejects malformed and oversized data', () => {
  for (const value of [null, [], {}, { input: ' ', text: 'report' }, { input: 'a'.repeat(9001), text: 'report' }, { input: 'valid', text: 'r'.repeat(24001) }]) {
    assert.throws(() => validateReport(value));
  }
});

test('concurrent saves remain durable and history keeps only the latest 20', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'auditor-reports-'));
  const server = createServer(directory);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const invalid = await fetch(base + '/api/reports', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{broken' });
    assert.equal(invalid.status, 400);
    const results = await Promise.all(Array.from({ length: 25 }, (_, i) => fetch(base + '/api/reports', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ input: `input ${i}`, text: `report ${i}`, runId: `run-${i}` })
    })));
    assert.ok(results.every((response) => response.status === 201));
    const { items } = await (await fetch(base + '/api/reports')).json();
    assert.equal(items.length, 20);
    assert.equal(new Set(items.map((item) => item.id)).size, 20);
    assert.deepEqual(JSON.parse(await readFile(path.join(directory, 'reports.json'), 'utf8')), items);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true });
  }
});

const reportText = '## 审阅结论\n一项不足。\n## 发现\n缺少证据。\n## 修改建议\n补充证据。\n## 验收清单\n比对报告。';
const result = { text: reportText, chatId: 'chat-1', runId: 'run-2' };
const config = { copilot: { agentKey: 'auditor', references: [{ type: 'skill', id: 'review-checklist' }] } };

test('legacy review API fixes the application skill and ignores browser-supplied Platform options', async (t) => {
  let call;
  const { request } = await workspace(t, { config, platform: async (...args) => { call = args; return result; } });
  const response = await request('/api/review', 'POST', { input: '方案正文', agentKey: 'other', chatId: 'existing', model: { key: 'foreign' } });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), result);
  assert.deepEqual(call, ['方案正文', ['review-checklist']]);
});

test('SSO report history is isolated by host identity',async()=>{
 const directory=await mkdtemp(path.join(tmpdir(),'auditor-owners-'));
 const server=createServer(directory,{config:{authentication:{mode:'sso'}}});await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
 try{
  assert.equal((await fetch(base+'/api/reports')).status,401);
  assert.equal((await fetch(base+'/api/reports',{method:'POST',headers:{'Content-Type':'application/json','X-Webapp-User':'one'},body:JSON.stringify({input:'private',text:'report'})})).status,201);
  const list=async(user)=>(await(await fetch(base+'/api/reports',{headers:{'X-Webapp-User':user}})).json()).items;
  assert.equal((await list('one')).length,1);assert.equal((await list('two')).length,0);
 }finally{await new Promise(r=>server.close(r));await rm(directory,{recursive:true});}
});

async function workspace(t, options) {
  const directory = await mkdtemp(path.join(tmpdir(), 'auditor-workspace-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const start = async () => {
    const server = createServer(directory, options);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = 'http://127.0.0.1:' + server.address().port;
    const close = () => server.listening && new Promise(resolve => server.close(resolve));
    t.after(close);
    return {
      close,
      request: (route, method = 'GET', payload, owner) => fetch(url + route, {
        method, headers: { 'Content-Type': 'application/json', ...(owner ? { 'X-Webapp-User': owner } : {}) },
        body: payload === undefined ? undefined : JSON.stringify(payload)
      })
    };
  };
  return { directory, start, ...await start() };
}

test('manages an item and its report across restart, content edit, archive and restore', async (t) => {
  const env = await workspace(t, { config, platform: async () => result });
  let { request } = env;
  const create = await request('/api/items', 'POST', { title: '上线方案', input: '待审材料' });
  assert.equal(create.status, 201);
  const { item } = await create.json();
  const route = '/api/items/' + item.id;
  const reviewed = await request(route + '/review', 'POST', { version: item.version, input: 'ignored' });
  assert.equal(reviewed.status, 200);
  const first = (await reviewed.json()).item;
  assert.equal(first.report.text, reportText);
  assert.equal(first.version, item.version + 1);
  assert.equal((await request(route, 'PATCH', { version: item.version, archived: true })).status, 409);

  await env.close();
  ({ request } = await env.start());
  assert.deepEqual((await (await request(route)).json()).item, first);
  const list = (await (await request('/api/items')).json()).items;
  assert.equal(list[0].lastReviewedAt, first.report.createdAt);
  assert.equal('input' in list[0], false);

  const edit = await request(route, 'PATCH', { version: first.version, title: '修订方案', input: '新材料' });
  const changed = (await edit.json()).item;
  assert.equal(changed.report.stale, true);
  assert.equal(changed.report.text, reportText);

  const archived = (await (await request(route, 'PATCH', { version: changed.version, archived: true })).json()).item;
  assert.equal(archived.archived, true);
  assert.equal((await request(route + '/review', 'POST', { version: archived.version })).status, 409);
  const restored = (await (await request(route, 'PATCH', { version: archived.version, archived: false })).json()).item;
  assert.equal(restored.archived, false);
});

test('takes no invalid report and isolates business items by authenticated owner', async (t) => {
  const events = [];
  const { request } = await workspace(t, {
    config: { ...config, authentication: { mode: 'sso' } },
    platform: async () => ({ ...result, text: 'partial private payload' }),
    log: entry => events.push(JSON.parse(entry))
  });
  assert.equal((await request('/api/items')).status, 401);
  const { item } = await (await request('/api/items', 'POST', { title: 'private title', input: 'private input' }, 'one')).json();
  const route = '/api/items/' + item.id;
  assert.equal((await request(route, 'GET', undefined, 'two')).status, 404);
  assert.deepEqual((await (await request('/api/items', 'GET', undefined, 'two')).json()).items, []);
  const failed = await request(route + '/review', 'POST', { version: item.version }, 'one');
  assert.equal(failed.status, 502);
  const response = await failed.json();
  assert.equal(response.code, 'report_incomplete');
  assert.match(response.error, new RegExp(events[0].requestId));
  assert.equal(JSON.stringify(events).includes('private'), false);
  assert.deepEqual((await (await request(route, 'GET', undefined, 'one')).json()).item, item);
});

test('an edit made during Agent execution prevents attaching the stale report', async (t) => {
  const active = Promise.withResolvers();
  const release = Promise.withResolvers();
  const { request } = await workspace(t, { config, platform: () => { active.resolve(); return release.promise; } });
  const { item } = await (await request('/api/items', 'POST', { title: '事项', input: '初稿' })).json();
  const route = '/api/items/' + item.id;
  const pending = request(route + '/review', 'POST', { version: item.version });
  await active.promise;
  try {
    const editing = await request(route, 'PATCH', { title: '事项', input: '更新', version: item.version });
    assert.equal(editing.status, 200);
  } finally {
    release.resolve(result);
  }
  assert.equal((await pending).status, 409);
  assert.equal((await (await request(route)).json()).item.report, null);
});
