import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { BusinessError, createItemStore, reviewInput } from './items.mjs';
import { createPlatformClient, ReviewError, verifyResult } from './platform-client.mjs';

const MAX_BODY = 96 * 1024;

export function validateReport(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('报告必须是对象。');
  if (typeof value.text !== 'string' || !value.text.trim() || value.text.length > 24000) throw new Error('报告内容应为 1–24000 字符。');
  return { input: reviewInput(value.input), text: value.text, chatId: typeof value.chatId === 'string' ? value.chatId.slice(0, 128) : '', runId: typeof value.runId === 'string' ? value.runId.slice(0, 128) : '' };
}

function json(response, status, data) {
  if (response.destroyed) return;
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
}

async function readJSON(request) {
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new BusinessError(415, 'unsupported_media', '请提交 JSON。');
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > MAX_BODY) {
      request.resume();
      throw new BusinessError(413, 'request_too_large', '提交内容超过大小限制。');
    }
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch {
    throw new BusinessError(400, 'invalid_json', '请提交有效的 JSON 对象。');
  }
}

export function createServer(dataRoot, { config = {}, platform, log = console.error } = {}) {
  const store = createItemStore(dataRoot);
  const file = path.join(dataRoot, 'reports.json');
  const skillIds = (config.copilot?.references ?? []).filter(ref => ref.type === 'skill').map(ref => ref.id);
  const pendingReviews = new Set();
  let writes = Promise.resolve();

  async function reports() {
    try { return JSON.parse(await readFile(file, 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  }

  async function review(input, itemId) {
    if (!platform) throw new ReviewError('agent_unavailable', 503, '审阅 Agent 尚未连接。');
    if ((itemId && pendingReviews.has(itemId)) || pendingReviews.size >= 2) {
      throw new ReviewError('agent_busy', 429, '已有审阅在运行，请稍后再试。');
    }
    const requestId = randomUUID();
    const key = itemId ?? requestId;
    pendingReviews.add(key);
    const started = Date.now();
    try {
      return verifyResult(await platform(input, skillIds));
    } catch (cause) {
      const error = cause instanceof ReviewError ? cause : new ReviewError('agent_failed', 502, 'Agent 审阅失败。');
      log(JSON.stringify({ event: 'review_failed', requestId, itemId, code: error.code, upstreamCode: error.upstreamCode, durationMs: Date.now() - started }));
      throw new ReviewError(error.code, error.status, error.message + ' 诊断编号 ' + requestId + '。');
    } finally {
      pendingReviews.delete(key);
    }
  }

  return http.createServer(async (request, response) => {
    const method = request.method;
    try {
      const route = new URL(request.url, 'http://localhost').pathname;
      if (method === 'GET' && route === '/api/health') {
        return json(response, 200, { status: 'ready', storage: 'webapp-data', agent: platform ? 'configured' : 'unavailable', node: process.versions.node });
      }
      const owner = config.authentication?.mode === 'sso' ? request.headers['x-webapp-user'] : 'anonymous';
      if (typeof owner !== 'string' || !owner) throw new BusinessError(401, 'missing_identity', '请登录后访问。');
      if (method === 'GET' && route === '/api/config') {
        return json(response, 200, { appConfig: config.appConfig ?? {}, agentConfigured: Boolean(platform) });
      }
      if (method === 'GET' && route === '/api/skills') return json(response, 200, { items: config.skills ?? [] });
      if (method === 'GET' && route === '/api/items') return json(response, 200, { items: await store.list(owner) });
      if (method === 'POST' && route === '/api/items') return json(response, 201, { item: await store.create(owner, await readJSON(request)) });
      const match = /^\/api\/items\/([0-9a-f-]{36})(\/review)?$/.exec(route);
      if (match) {
        const [, id, action] = match;
        if (!action && method === 'GET') return json(response, 200, { item: await store.get(owner, id) });
        if (!action && method === 'PATCH') return json(response, 200, { item: await store.update(owner, id, await readJSON(request)) });
        if (action && method === 'POST') {
          const { version } = await readJSON(request);
          const item = await store.forReview(owner, id, version);
          const result = await review(item.input, id);
          return json(response, 200, { item: await store.complete(owner, id, version, result) });
        }
      }
      if (method === 'POST' && route === '/api/review') {
        const { input } = await readJSON(request);
        return json(response, 200, await review(reviewInput(input)));
      }
      if (method === 'GET' && route === '/api/reports') {
        await writes;
        return json(response, 200, { items: (await reports()).filter(item => (item.owner || 'anonymous') === owner).map(({ owner, ...item }) => item) });
      }
      if (method === 'POST' && route === '/api/reports') {
        const body = await readJSON(request);
        let value;
        try { value = validateReport(body); }
        catch (error) { throw new BusinessError(400, 'invalid_report', error.message); }
        const report = { id: randomUUID(), createdAt: Date.now(), ...value };
        if (owner !== 'anonymous') report.owner = owner;
        const operation = writes.then(async () => {
          const existing = await reports();
          const owned = existing.filter(item => (item.owner || 'anonymous') === owner);
          const others = existing.filter(item => (item.owner || 'anonymous') !== owner);
          await mkdir(dataRoot, { recursive: true });
          await writeFile(file + '.tmp', JSON.stringify([report, ...owned.slice(0, 19), ...others]), { mode: 0o600 });
          await rename(file + '.tmp', file);
        });
        writes = operation.catch(() => {});
        await operation;
        const { owner: _owner, ...publicReport } = report;
        return json(response, 201, { report: publicReport });
      }
      throw new BusinessError(404, 'not_found', '找不到请求的资源。');
    } catch (error) {
      if (error instanceof BusinessError || error instanceof ReviewError) {
        return json(response, error.status, { error: error.message, code: error.code });
      }
      const requestId = randomUUID();
      log(JSON.stringify({ event: 'business_data_failed', requestId, method, code: /^[A-Z0-9_]{1,32}$/.test(error.code ?? '') ? error.code : 'UNKNOWN' }));
      return json(response, 500, { error: '应用数据暂不可用。诊断编号 ' + requestId + '。', code: 'data_unavailable' });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.env.WEBAPP_DATA_DIR || !process.env.WEBAPP_CONFIG_FILE) throw new Error('请由 Desktop 或 Platform WebApp 宿主启动后端。');
  const config = JSON.parse(await readFile(process.env.WEBAPP_CONFIG_FILE, 'utf8'));
  const server = createServer(process.env.WEBAPP_DATA_DIR, { config, platform: await createPlatformClient() });
  server.listen(Number(process.env.PORT), process.env.HOST);
  process.on('SIGTERM', () => server.close(() => process.exit(0)));
}
