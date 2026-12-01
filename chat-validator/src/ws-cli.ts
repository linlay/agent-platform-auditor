import { loadConfig, localPlatform } from './config.js';
import { runWsChat } from './scenarios/ws-chat.js';

async function main() {
  const config = loadConfig(process.env);
  if (config.baseUrl !== localPlatform) throw new Error('WS 验证仅连接工作台本机 Platform');
  const result = await runWsChat(config, '请只回复 WS_OK，不调用工具。', () => {});
  console.log(result.status + ' · ' + result.message + ' · ' + result.cleanup);
  process.exitCode = result.status === 'passed' ? 0 : 1;
}
main().catch(() => { console.error('请核对本机 Platform 地址与超时设置'); process.exitCode = 2; });
