import { randomUUID } from 'node:crypto';
import { readAccessToken } from '../platform/client.js';
import { exchange, WsTurn } from '../platform/ws-turn.js';
import { redact } from '../reporting/report.js';
import { Runner, classify } from './runner.js';
import { EnvironmentError, type Config, type Status } from '../types.js';

export interface WsResult {
  status: Status;
  message: string;
  reply: string;
  cleanup: string;
}
export type WsUpdate = { kind: 'event'; at: number; label: string } | { kind: 'result'; result: WsResult };

function display(text: string, token: string): string {
  const clean = text.replaceAll(token, '[REDACTED]').replace(/(?:https?|wss?):\/\/[^\s<>"']*[?&](?:t|ticket|token|access_token)=[^\s<>"']*/gi, '[REDACTED_URL]')
    .replace(/([?&]ticket=)[^&\s"']+/gi, '$1[REDACTED]');
  return String(redact(clean));
}

export async function runWsChat(config: Config, message: string, emit: (update: WsUpdate) => void): Promise<WsResult> {
  const result: WsResult = { status: 'environment_error', message: '', reply: '', cleanup: '未创建测试会话' };
  let turn: WsTurn | undefined;
  let runner: Runner | undefined;
  let token = '';
  try {
    token = (await readAccessToken(config))?.trim() ?? '';
    if (!token) throw new EnvironmentError('需要在本机提供 access token 才能执行真实 WS 验证');
    if (!/^[\x21-\x7e]{1,16000}$/.test(token)) throw new EnvironmentError('access token 格式无效');
    if (!message.trim() || message.length > 4000) throw new EnvironmentError('请输入 1 至 4000 字的测试消息');
    // Use the same principal for discovery, upgrade, interrupt and deletion.
    const { tokenFile: _file, ...settings } = config;
    runner = new Runner({ ...settings, token, keepChats: false });
    const anonymous = await runner.client.raw('/api/agents?includeChats=0', 'GET', undefined, false);
    if (anonymous.status !== 401 && anonymous.status !== 403) throw new EnvironmentError('无法确认平台要求用户鉴权（匿名目录 HTTP ' + anonymous.status + '）');
    let agentKey: string;
    try { agentKey = await runner.agent(); }
    catch (error) {
      if (error instanceof EnvironmentError && error.message.includes('authentication/authorization')) throw new EnvironmentError('目录鉴权失败，请检查 token 和 Agent 访问权限');
      throw new EnvironmentError('无法读取测试 Agent，请确认指定的普通 Native Agent 对该用户可见');
    }
    const trace = (label: string) => emit({ kind: 'event', at: Date.now(), label: display(label, token) });
    trace('已核对 Agent · ' + agentKey);
    turn = new WsTurn(agentKey, trace);
    result.reply = display(await exchange(config.baseUrl, token, message, config.timeoutMs, turn, trace), token);
    result.status = 'passed';
    result.message = '已收到本轮助手回复、run.complete 和 done';
  } catch (error) {
    result.status = classify(error);
    // Only the protocol reader and our own preflight produce user-visible diagnostics.
    result.message = error instanceof Error && (turn || error instanceof EnvironmentError)
      ? (token ? display(error.message, token) : error.message) : '无法执行 WS 验证';
  } finally {
    if (turn?.sent && runner) {
      let interruptFailed = false;
      if (turn.runId && !turn.terminal) {
        try {
          await runner.client.json('/api/interrupt', 'POST', { agentKey: turn.agentKey, chatId: turn.chatId,
            runId: turn.runId, requestId: 'cancel_' + randomUUID(), message: 'chat-validator WS validation stopped' });
        } catch { interruptFailed = true; }
      }
      runner.chats.add(turn.chatId);
      const errors = await runner.cleanup();
      result.cleanup = errors.length ? '测试会话清理失败 · ' + turn.chatId : '测试会话已清理';
      if (interruptFailed) result.cleanup += '；未确认运行已中断 · ' + turn.chatId;
      if (result.status === 'passed' && errors.length) {
        result.status = 'failed';
        result.message = 'WS 聊天已完成，测试会话清理失败';
      }
    }
  }
  emit({ kind: 'result', result });
  return result;
}
