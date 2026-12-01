import { createServer } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import { runWsChat, type WsUpdate } from '../src/scenarios/ws-chat.js';
import { obj, type Obj, type Config } from '../src/types.js';

const token = 'opaque-test-credential';
const message = '请回复 🧪';
type Transcript = (socket: WebSocket, request: Obj, send: (frame: Obj) => void) => void;

const dispose: Array<() => Promise<void>> = [];
afterEach(async () => { for (const close of dispose.splice(0)) await close(); });

async function platform(transcript: Transcript, options: { rejectUpgrade?: boolean; cleanupError?: boolean; authDisabled?: boolean; legacy?: boolean } = {}) {
  const requests: { path: string; body: Obj; auth: boolean }[] = [];
  const queries: Obj[] = [];
  const upgrades: { path: string; authenticated: boolean }[] = [];
  const ws = new WebSocketServer({ noServer: true });
  const http = createServer(async (req, res) => {
    const path = req.url ?? '';
    const auth = req.headers.authorization === 'Bearer ' + token;
    let raw = '';
    for await (const chunk of req) raw += String(chunk);
    requests.push({ path, auth, body: raw ? obj(JSON.parse(raw)) : {} });
    if (!auth && !options.authDisabled) { res.writeHead(401).end(); return; }
    const catalog = path === '/api/agents?includeChats=0';
    const cleanup = path === '/api/chat/delete';
    const status = catalog || path === '/api/interrupt' || cleanup && !options.cleanupError ? 200 : 500;
    res.writeHead(status).end(JSON.stringify({ code: 0, data: catalog ? [{ key: 'test', mode: 'GENERAL', engine: 'native' }] : {} }));
  });
  http.on('upgrade', (req, socket, head) => {
    upgrades.push({ path: req.url ?? '', authenticated: req.headers.authorization === 'Bearer ' + token });
    if (options.rejectUpgrade || !upgrades.at(-1)?.authenticated) {
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); return;
    }
    ws.handleUpgrade(req, socket, head, client => {
      client.send(JSON.stringify({ frame: 'push', type: 'connected', data: { protocolVersion: 2, observeReceipt: !options.legacy } }));
      client.on('message', raw => {
        const frame = obj(JSON.parse(raw.toString()));
        queries.push(frame);
        transcript(client, frame, part => client.send(JSON.stringify({ id: frame.id, ...part })));
      });
    });
  });
  await new Promise<void>((resolve, reject) => http.once('error', reject).listen(0, '127.0.0.1', resolve));
  dispose.push(async () => {
    for (const client of ws.clients) client.terminate();
    ws.close();
    http.closeAllConnections();
    await new Promise<void>(resolve => http.close(() => resolve()));
  });
  const address = http.address();
  if (!address || typeof address === 'string') throw new Error('No local test port');
  const config: Config = { baseUrl: 'http://127.0.0.1:' + address.port, token, timeoutMs: 2000, keepChats: false };
  const updates: WsUpdate[] = [];
  const run = () => runWsChat(config, message, update => updates.push(update));
  return { config, requests, queries, upgrades, updates, run };
}

function receipt(request: Obj): Obj {
  return { frame: 'response', type: '/api/query', code: 0,
    data: { status: 'observing', chatId: obj(request.payload).chatId!, runId: 'run_1', streamId: 's_1' } };
}
function event(seq: number, type: string, extra: Obj = {}): Obj {
  return { frame: 'stream', streamId: 's_1', event: { seq, type, runId: 'run_1', ...extra } };
}
const done: Obj = { frame: 'stream', streamId: 's_1', reason: 'done', lastSeq: 9 };
const content = event(2, 'content.delta', { contentId: 'c1', delta: '成功🧪' });
const complete = event(9, 'run.complete', { finishReason: 'stop' });

describe('single-turn Platform WS client over a loopback fixture', () => {
  it('sends one authenticated query, streams only its own assistant reply and deletes its own chat', async () => {
    const f = await platform((_s, req, send) => {
      send(receipt(req));
      send({ ...complete, id: 'elsewhere' });
      send({ frame: 'push', type: 'notification', data: { token } });
      send(event(1, 'request.query', { chatId: obj(req.payload).chatId!, requestId: req.id! }));
      send(content);
      send(event(3, 'content.snapshot', { contentId: 'c1', text: '最终 ' + token + ' http://example.test/a?ticket=hidden' }));
      send(event(4, 'content.delta', { contentId: 'task', taskId: 't1', delta: 'task output' }));
      send(complete);
      send(done);
    });
    const result = await f.run();
    expect(result).toMatchObject({ status: 'passed', reply: '最终 [REDACTED] [REDACTED_URL]', cleanup: '测试会话已清理' });
    expect(f.upgrades).toEqual([{ path: '/ws?source=WebClient&locale=zh-CN', authenticated: true }]);
    expect(f.queries).toHaveLength(1);
    const q = f.queries[0]!;
    expect(q).toMatchObject({ frame: 'request', type: '/api/query', observeReceipt: true,
      payload: { requestId: q.id, chatId: expect.stringMatching(/^cv_/), editingMode: false, accessLevel: 'ask_for_approval', agentKey: 'test', message } });
    expect(f.requests.map(r => r.path)).toEqual(['/api/agents?includeChats=0', '/api/agents?includeChats=0', '/api/chat/delete']);
    expect(f.requests.at(-1)).toMatchObject({ auth: true, body: { chatId: obj(q.payload).chatId } });
    expect(f.updates.at(-1)).toEqual({ kind: 'result', result });
    expect(JSON.stringify(f.updates)).not.toContain(token);
    expect(JSON.stringify(f.updates)).not.toContain('ticket=hidden');
  });
  it('binds legacy v2 streams through an identified request.query when receipts are unavailable', async () => {
    const f = await platform((_s, req, send) => {
      send(event(1, 'request.query', { requestId: req.id!, chatId: obj(req.payload).chatId! }));
      send(content); send(complete); send(done);
    }, { legacy: true });
    expect(await f.run()).toMatchObject({ status: 'passed', reply: '成功🧪' });
    expect(f.queries[0]).not.toHaveProperty('observeReceipt');
  });
  it('requires an access token and enforced authentication before sending a message', async () => {
    const f = await platform(() => {}, { authDisabled: true });
    expect((await f.run()).status).toBe('environment_error');
    delete f.config.token;
    expect((await f.run()).message).toContain('access token');
    expect(f.queries).toHaveLength(0);
    expect(f.upgrades).toHaveLength(0);
  });
  it('reports an upgrade 401 and never creates or deletes a chat', async () => {
    const f = await platform(() => {}, { rejectUpgrade: true });
    expect(await f.run()).toMatchObject({ status: 'environment_error', message: expect.stringContaining('401') });
    expect(f.requests).toHaveLength(2);
  });
  it.each([
    ['收据为空正文', [complete, done], 'protocol_error'],
    ['仅有子任务正文', [event(2, 'content.delta', { taskId: 't', contentId: 'c1', delta: 'text' }), complete, done], 'protocol_error'],
    ['错配流', [{ ...content, streamId: 's_2' }], 'protocol_error'],
    ['错配 Run', [event(2, 'content.delta', { runId: 'other' })], 'protocol_error'],
    ['错配 Chat', [event(2, 'run.start', { chatId: 'other' })], 'protocol_error'],
    ['错配请求', [event(2, 'request.query', { requestId: 'other' })], 'protocol_error'],
    ['无成功事件', [content, done], 'protocol_error'],
    ['重复终态', [content, complete, complete, done], 'protocol_error'],
    ['取消终态', [content, event(3, 'run.cancel')], 'failed'],
    ['服务端错误', [content, event(3, 'run.error')], 'failed'],
    ['等待审批', [event(2, 'awaiting.ask')], 'failed'],
    ['流提前结束', [content, complete, { ...done, reason: 'detached' }], 'protocol_error'],
    ['鉴权错误帧', [{ frame: 'error', code: 403, msg: token }], 'environment_error'],
  ] as const)('%s', async (_name, frames, status) => {
    const f = await platform((_s, req, send) => { send(receipt(req)); for (const frame of frames) send(frame); });
    expect(await f.run()).toMatchObject({ status, reply: '' });
    expect(JSON.stringify(f.updates)).not.toContain(token);
    expect(f.requests.at(-1)?.path).toBe('/api/chat/delete');
  });
  it.each(['timeout', 'disconnect'] as const)('interrupts only the bound run after receipt and %s', async failure => {
    const f = await platform((s, req, send) => { send(receipt(req)); if (failure === 'disconnect') s.close(); });
    f.config.timeoutMs = 450;
    expect((await f.run()).status).toBe(failure === 'timeout' ? 'timeout' : 'environment_error');
    const chatId = obj(f.queries[0]!.payload).chatId;
    expect(f.requests.slice(-2)).toMatchObject([
      { path: '/api/interrupt', auth: true, body: { chatId, runId: 'run_1', agentKey: 'test' } },
      { path: '/api/chat/delete', auth: true, body: { chatId } }
    ]);
  });
  it('fails the validation if a completed chat cannot be cleaned', async () => {
    const f = await platform((_s, req, send) => { send(receipt(req)); send(content); send(complete); send(done); }, { cleanupError: true });
    expect(await f.run()).toMatchObject({ status: 'failed', reply: '成功🧪', cleanup: expect.stringContaining('cv_') });
  });
});
