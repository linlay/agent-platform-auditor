import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import { obj, ProtocolError, TimeoutError, EnvironmentError, type Obj } from '../types.js';

// The platform serializes observation, event delivery and the terminal frame
// on one connection. Only frames belonging to this query can advance its state.
export class WsTurn {
  readonly requestId = 'request_' + randomUUID();
  readonly chatId = 'cv_' + randomUUID().replaceAll('-', '');
  runId = '';
  private streamId = '';
  private expectsReceipt = true;
  sent = false;
  terminal = false;
  private seq = 0;
  private blocks = new Map<string, string>();
  constructor(readonly agentKey: string, private readonly trace: (label: string) => void) {}

  query(message: string, observeReceipt: boolean): Obj {
    this.expectsReceipt = observeReceipt;
    return { frame: 'request', type: '/api/query', id: this.requestId, ...(observeReceipt ? { observeReceipt: true } : {}),
      payload: { requestId: this.requestId, chatId: this.chatId, agentKey: this.agentKey, message,
        accessLevel: 'ask_for_approval', editingMode: false } };
  }

  receive(frame: Obj): string | undefined {
    if (frame.frame === 'push' || (frame.id !== this.requestId && !(frame.frame === 'error' && !frame.id))) return;
    if (frame.frame === 'error' || (frame.frame === 'response' && frame.code !== 0)) {
      const code = Number.isInteger(frame.code) ? frame.code : 0;
      this.trace('← error · ' + code);
      if (code === 401 || code === 403) throw new EnvironmentError('平台拒绝了凭据或 Agent 访问权限（' + code + '）');
      throw new Error('平台拒绝了本轮 WS 请求（' + code + '）');
    }
    if (frame.frame === 'response') {
      const receipt = obj(frame.data);
      if (frame.type !== '/api/query' || this.streamId || receipt.status !== 'observing' || receipt.chatId !== this.chatId ||
          !validId(receipt.runId) || !validId(receipt.streamId)) throw new ProtocolError('观察收据与本轮请求不匹配');
      this.runId = receipt.runId;
      this.streamId = receipt.streamId;
      this.trace('← response · observing · ' + this.runId + ' / ' + this.streamId);
      return;
    }
    // Older v2 servers omit observation receipts. Their first request.query
    // carries the payload requestId, chatId and runId on the request's stream.
    if (!this.expectsReceipt && !this.streamId && frame.frame === 'stream') {
      if (!frame.event) throw new ProtocolError('流已结束，未观察到本轮 request.query');
      const event = obj(frame.event);
      if (event.type !== 'request.query') return;
      if (event.requestId !== this.requestId || event.chatId !== this.chatId ||
          !validId(event.runId) || !validId(frame.streamId)) throw new ProtocolError('request.query 无法关联本轮会话与运行');
      this.runId = event.runId;
      this.streamId = frame.streamId;
      this.trace('← request.query · ' + this.runId + ' / ' + this.streamId);
    }
    if (frame.frame !== 'stream' || !this.streamId || frame.streamId !== this.streamId) throw new ProtocolError('WS 流标识与观察收据不匹配');
    if (frame.reason !== undefined) {
      if (frame.event !== undefined || frame.reason !== 'done' || !this.terminal) throw new ProtocolError('WS 流结束时缺少成功终态');
      this.trace('← stream · done');
      const text = [...this.blocks.values()].join('\n');
      if (!text.trim()) throw new ProtocolError('已收到成功终态，但缺少最终助手正文');
      return text;
    }
    const event = obj(frame.event);
    if (event.chatId !== undefined && event.chatId !== this.chatId ||
        event.runId !== undefined && event.runId !== this.runId ||
        event.type === 'request.query' && event.requestId !== this.requestId ||
        event.type === 'run.start' && event.agentKey !== undefined && event.agentKey !== this.agentKey) {
      throw new ProtocolError('WS 事件关联标识与本轮请求不匹配');
    }
    const seq = event.seq;
    if (typeof seq !== 'number' || !Number.isSafeInteger(seq) ||
        (event.type === 'run.activity' ? seq !== 0 : seq <= this.seq)) throw new ProtocolError('WS 事件序号无效');
    if (seq > 0) this.seq = seq;
    const type = event.type;
    if (typeof type !== 'string' || !/^[a-z][a-z0-9_.]{0,63}$/i.test(type)) throw new ProtocolError('WS 事件类型无效');
    this.trace('← #' + seq + ' ' + type);
    if (this.terminal) throw new ProtocolError('成功终态之后收到了额外事件');
    if (type === 'run.error' || type === 'run.cancel') {
      this.terminal = true;
      throw new Error('平台运行以 ' + type + ' 结束');
    }
    if (type === 'awaiting.ask') throw new Error('本轮需要人工答复，已停止验证');
    if (type === 'run.complete') {
      if (event.runId !== this.runId) throw new ProtocolError('成功终态缺少本轮 Run ID');
      this.terminal = true;
    }
    if (!event.taskId && (type === 'content.delta' || type === 'content.snapshot')) {
      const text = type === 'content.delta' ? event.delta : event.text;
      if (!validId(event.contentId) || typeof text !== 'string') throw new ProtocolError('助手正文格式无效');
      const previous = type === 'content.delta' ? this.blocks.get(event.contentId) ?? '' : '';
      this.blocks.set(event.contentId, previous + text);
    }
  }
}
function validId(id: unknown): id is string {
  return typeof id === 'string' && /^[A-Za-z0-9_.:-]{1,200}$/.test(id);
}

export function exchange(baseUrl: string, token: string, message: string, timeout: number, turn: WsTurn,
  trace: (label: string) => void): Promise<string> {
  const url = new URL('/ws?source=WebClient&locale=zh-CN', baseUrl);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, { headers: { Authorization: 'Bearer ' + token }, followRedirects: false,
      perMessageDeflate: false, maxPayload: 8 * 1024 * 1024 });
    let finished = false;
    const finish = (result: Error | string) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (socket.readyState === WebSocket.OPEN) socket.close();
      else if (socket.readyState === WebSocket.CONNECTING) socket.terminate();
      if (result instanceof Error) reject(result);
      else resolve(result);
    };
    const timer = setTimeout(() => finish(new TimeoutError(turn.runId
      ? '已关联本轮运行，等待最终回复或流终态超时' : '等待 WS 握手或观察收据超时')), timeout);
    socket.on('unexpected-response', (_req, res) => {
      const status = res.statusCode;
      res.destroy();
      finish(new EnvironmentError(status === 401 || status === 403 ? 'WS 握手鉴权失败（' + status + '）' : 'WS 升级失败（HTTP ' + status + '）'));
    });
    socket.on('error', () => finish(new EnvironmentError('WS 连接失败')));
    socket.on('close', (code, reason) => finish(new EnvironmentError(code === 1008 && reason.toString() === 'token expired'
      ? '平台凭据已过期' : 'WS 连接提前关闭（' + code + '）')));
    let totalBytes = 0;
    socket.on('message', (data, binary) => {
      if (finished) return;
      try {
        const raw = data.toString();
        totalBytes += Buffer.byteLength(raw);
        if (binary || totalBytes > 32 * 1024 * 1024) throw new ProtocolError('WS 数据格式或大小超出限制');
        let frame: Obj;
        try { frame = obj(JSON.parse(raw)); } catch { throw new ProtocolError('无效的 WS JSON 帧'); }
        if (!turn.sent) {
          const hello = obj(frame.data);
          if (frame.frame !== 'push' || frame.type !== 'connected' || hello.protocolVersion !== 2 ||
              (hello.lane !== undefined && hello.lane !== 'main')) throw new ProtocolError('需要 Platform v2 主聊天连接');
          trace('← connected · v2');
          socket.send(JSON.stringify(turn.query(message, hello.observeReceipt === true)));
          turn.sent = true;
          trace('→ /api/query · ' + turn.requestId + ' / ' + turn.chatId);
          return;
        }
        const text = turn.receive(frame);
        if (text !== undefined) finish(text);
      } catch (error) { finish(error instanceof Error ? error : new ProtocolError('无法解析 WS 帧')); }
    });
  });
}
