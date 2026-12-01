import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlatformClient, verifyResult } from '../backend/platform-client.mjs';

const report = '## 审阅结论\n一项不足。\n## 发现\n缺少证据。\n## 修改建议\n补充证据。\n## 验收清单\n比对报告。';
const run = { text: report, chatId: 'chat-id', runId: 'run-id' };

test('accepts a complete attributed report and rejects partial responses or empty sections', () => {
  assert.deepEqual(verifyResult(run), run);
  for (const result of [
    { ...run, text: report.replace('补充证据。', '') },
    { ...run, text: report.split('\n## 验收清单')[0] },
    { ...run, text: report + '\n## 其他\n额外章节' },
    { ...run, runId: '' },
    { ...run, text: report + 'a'.repeat(24001) }
  ]) {
    assert.throws(() => verifyResult(result), { code: 'report_incomplete' });
  }
});

test('invokes the managed SDK with a fixed skill scope and protects upstream errors', async () => {
  let supplied;
  const env = { DESKTOP_ACTION_BRIDGE_URL: 'http://127.0.0.1:99/webapps', DESKTOP_ACTION_BRIDGE_TOKEN: 'synthetic' };
  const adapter = await createPlatformClient(env, async () => ({
    createBackendClient: options => {
      assert.deepEqual(options, { url: env.DESKTOP_ACTION_BRIDGE_URL, token: 'synthetic' });
      return { agent: { query: async args => { supplied = args; return run; } } };
    }
  }));
  assert.deepEqual(await adapter('待审内容', ['review-checklist']), run);
  assert.deepEqual(Object.keys(supplied).sort(), ['message', 'skillIds']);
  assert.deepEqual(supplied.skillIds, ['review-checklist']);
  assert.match(supplied.message, /待审内容$/);
  assert.equal(await createPlatformClient({}), null);

  const failed = await createPlatformClient(env, async () => ({
    createBackendClient: () => ({
      agent: { query: async () => { throw Object.assign(new Error('private-upstream-message'), { code: 'assistant_timeout' }); } }
    })
  }));
  await assert.rejects(failed('text', []), error =>
    error.status === 504 && error.code === 'agent_timeout' &&
    error.upstreamCode === 'assistant_timeout' && !error.message.includes('private-upstream-message'));
});
