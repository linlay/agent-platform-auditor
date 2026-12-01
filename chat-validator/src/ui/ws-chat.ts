import type { WsUpdate } from '../scenarios/ws-chat.js';

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const dialog = el<HTMLDialogElement>('ws-dialog');
const token = el<HTMLInputElement>('ws-token');
const agent = el<HTMLInputElement>('ws-agent');
const form = el<HTMLFormElement>('ws-form');
const status = el('ws-status');
const timeline = el('ws-timeline');
const answer = el('ws-answer');
const submit = el<HTMLButtonElement>('send-ws');
el('open-ws').onclick = () => dialog.showModal();
el('close-ws').onclick = () => dialog.close();
dialog.addEventListener('close', () => { token.value = ''; });

const labels = { passed: '通过', failed: '失败', timeout: '超时', environment_error: '环境错误', protocol_error: '协议错误', skipped: '已跳过' };
form.onsubmit = async event => {
  event.preventDefault();
  if (submit.disabled) return;
  submit.disabled = true;
  timeline.replaceChildren();
  answer.hidden = true;
  answer.querySelector('pre')!.textContent = '';
  status.textContent = '正在验证…';
  try {
    const body = JSON.stringify({ token: token.value.trim(), agentKey: agent.value.trim(), message: el<HTMLTextAreaElement>('ws-message').value });
    token.value = '';
    const response = await fetch('/api/ws-chat', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Validator-Request': '1' }, body });
    if (!response.ok) {
      const data = await response.json() as { error: string };
      status.textContent = data.error;
      return;
    }
    if (!response.body) throw new Error();
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '', receivedResult = false;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const lines = (buffer + value).split('\n');
      buffer = lines.pop()!;
      for (const line of lines) {
        const update = JSON.parse(line) as WsUpdate;
        if (update.kind === 'event') {
          const item = document.createElement('li');
          item.textContent = new Date(update.at).toLocaleTimeString('zh-CN') + '  ' + update.label;
          if (timeline.childElementCount >= 250) timeline.firstElementChild?.remove();
          timeline.append(item);
          timeline.scrollTop = timeline.scrollHeight;
        } else if (update.kind === 'result') {
          receivedResult = true;
          const result = update.result;
          status.textContent = [labels[result.status], result.message, result.cleanup].join(' · ');
          answer.hidden = !result.reply;
          answer.querySelector('pre')!.textContent = result.reply;
        }
      }
    }
    if (!receivedResult || buffer) throw new Error();
  } catch { status.textContent = '工作台连接中断，未能确认本轮结果'; }
  finally { submit.disabled = false; }
};
