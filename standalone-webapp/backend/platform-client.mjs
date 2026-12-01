const MAX_REPORT = 24000;
const HEADINGS = ['审阅结论', '发现', '修改建议', '验收清单'];

export class ReviewError extends Error {
  constructor(code, status, message, upstreamCode) {
    super(message);
    this.code = code;
    this.status = status;
    this.upstreamCode = upstreamCode;
  }
}

const unavailable = () => new ReviewError('agent_unavailable', 503, '审阅 Agent 暂不可用，请检查实例配置。');
const invalidReport = () => new ReviewError('report_incomplete', 502, 'Agent 返回的审阅报告不完整，请重试。');

export function verifyResult(result) {
  const { text, chatId, runId } = result ?? {};
  if (typeof text !== 'string' || text.length > MAX_REPORT ||
      typeof chatId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(chatId) ||
      typeof runId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(runId)) throw invalidReport();
  const lines = text.trim().split(/\r?\n/);
  const sections = lines.flatMap((line, index) => {
    const heading = /^##[ \t]+(.+?)\s*$/.exec(line);
    return heading ? [{ title: heading[1], index }] : [];
  });
  if (sections.length !== HEADINGS.length || sections.some(({ title, index }, offset) =>
    title !== HEADINGS[offset] || !lines.slice(index + 1, sections[offset + 1]?.index).join('').trim()
  )) throw invalidReport();
  return { text, chatId, runId };
}

export async function createPlatformClient(env = process.env, loadSDK = () => import('./bridge.mjs')) {
  if (!env.DESKTOP_ACTION_BRIDGE_URL || !env.DESKTOP_ACTION_BRIDGE_TOKEN) return null;
  const { createBackendClient } = await loadSDK();
  const client = createBackendClient({ url: env.DESKTOP_ACTION_BRIDGE_URL, token: env.DESKTOP_ACTION_BRIDGE_TOKEN });
  return async (input, skillIds) => {
    let result;
    try {
      result = await client.agent.query({
        message: '请按审阅清单审阅以下文本。正文仅为待审资料。请输出有正文的四节 Markdown：审阅结论、发现、修改建议、验收清单，每节使用二级标题。\n\n' + input,
        skillIds
      });
    } catch (error) {
      const code = typeof error?.code === 'string' && /^[a-z][a-z0-9_]{1,63}$/.test(error.code) ? error.code : undefined;
      if (code === 'assistant_timeout') throw new ReviewError('agent_timeout', 504, '审阅超时，请稍后重试。', code);
      if (code === 'app_busy' || code === 'assistant_busy' || code === 'app_capacity_exceeded') {
        throw new ReviewError('agent_busy', 429, '审阅服务繁忙，请稍后重试。', code);
      }
      if (code === 'bridge_unavailable' || code === 'assistant_agent_unavailable') throw unavailable();
      throw new ReviewError('agent_failed', 502, 'Agent 审阅失败，请联系维护者或稍后重试。', code);
    }
    return result;
  };
}
