import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright'

const folder = await mkdtemp(path.join(tmpdir(), 'context-auditor-browser-'))
const server = spawn('./bin/auditor', ['-listen=127.0.0.1:0', '-results=' + folder, '-platform=' + (process.env.AUDIT_PLATFORM ?? 'bin/agent-platform')])
let browser
const measurements = []
const pageErrors = []
const expectText = async (locator, pattern) => {
  await locator.waitFor({ timeout: 20_000 })
  assert.match((await locator.textContent()) ?? '', pattern)
}
try {
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('HTTP server readiness timed out')), 12_000)
    server.once('error', error => { clearTimeout(timer); reject(error) })
    server.once('exit', code => { clearTimeout(timer); reject(new Error('HTTP server exited ' + code)) })
    server.stderr.on('data', data => process.stderr.write(data))
    server.stdout.on('data', data => {
      const match = String(data).match(/http:\/\/127\.0\.0\.1:\d+/)
      if (match) { clearTimeout(timer); resolve(match[0]) }
    })
  })
  browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL ?? 'chrome', headless: true })
  await mkdir('artifacts', { recursive: true })
  const page = await browser.newPage({ viewport: { width: 1366, height: 920 }, colorScheme: 'light' })
  page.on('pageerror', error => pageErrors.push(String(error)))
  page.on('console', message => { if (message.type() === 'error') pageErrors.push(message.text()) })
  await page.goto(url)
  await page.getByRole('heading', { name: '用例工作台' }).waitFor()
  await page.getByRole('button', { name: '历史手动 L2 与冷启动续聊', exact: true }).waitFor()
  for (const width of [1366, 1280, 1024, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 920 })
    const geometry = await page.evaluate(() => ({
      body: document.documentElement.scrollWidth,
      window: window.innerWidth,
      search: document.querySelector('.search input')?.getBoundingClientRect().height,
      run: [...document.querySelectorAll('button')].find(button => button.textContent?.includes('运行整集'))?.getBoundingClientRect().height,
    }))
    assert.equal(geometry.body, geometry.window, `Page overflow at ${width}`)
    assert.equal(geometry.search, width <= 760 ? 44 : 32)
    assert.equal(geometry.run, width <= 760 ? 44 : 28)
    measurements.push({ width, ...geometry })
    if (width === 390) await page.screenshot({ path: 'artifacts/workbench-390.png' })
  }
  await page.setViewportSize({ width: 1366, height: 920 })
  await page.keyboard.press('Tab')
  assert.ok(await page.locator(':focus-visible').count(), 'Keyboard focus is visible')
  await page.screenshot({ path: 'artifacts/workbench-1366.png' })
  await page.getByRole('button', { name: '切换深色' }).click()
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
  await page.screenshot({ path: 'artifacts/workbench-dark.png' })
  await page.getByRole('button', { name: '切换浅色' }).click()

  const touch = await browser.newContext({ viewport: { width: 1280, height: 920 }, hasTouch: true, isMobile: false })
  const touchPage = await touch.newPage()
  await touchPage.goto(url)
  await touchPage.getByRole('button', { name: '运行整集' }).waitFor()
  const coarse = await touchPage.evaluate(() => matchMedia('(pointer: coarse)').matches)
  assert.ok(coarse)
  assert.equal((await touchPage.getByRole('button', { name: '运行整集' }).boundingBox())?.height, 44)
  await touch.close()

  const rowFor = id => page.locator('tbody tr').filter({ has: page.locator(`[title='${id}']`) })
  await page.getByLabel('证据来源').selectOption('sample')
  await page.getByRole('searchbox').fill('sample-auto-exact-fault')
  await page.getByRole('button', { name: '90% 边界与 L1 后恰好 60% · 注入故障', exact: true }).click()
  await page.getByRole('button', { name: '运行当前' }).click()
  await expectText(rowFor('sample-auto-exact-fault').getByText('检出预置故障', { exact: true }), /检出预置故障/)
  const firstFault = page.locator('.check-fail').first()
  await expectText(firstFault, /90%/)
  await firstFault.getByRole('button', { name: '物理 JSONL 第 1 行' }).click()
  assert.equal(await page.locator('.raw-highlight').getAttribute('data-line'), '1')
  await page.getByRole('button', { name: '周期时间线' }).click()
  await expectText(page.locator('.cycle').first(), /cycle-a/)

  await page.getByRole('searchbox').fill('')
  await page.getByLabel('证据来源').selectOption('platform')
  await page.getByLabel('选择 历史手动 L2 与冷启动续聊', { exact: true }).check()
  await page.getByLabel('选择 PDF 改为 Markdown · 摘要故意遗漏', { exact: true }).check()
  await page.getByRole('button', { name: '运行选中 (2)' }).click()
  await expectText(rowFor('history-good').getByText('通过', { exact: true }), /通过/)
  await expectText(rowFor('history-omission').getByText('检出预置故障', { exact: true }), /检出预置故障/)
  await page.getByRole('button', { name: 'PDF 改为 Markdown · 摘要故意遗漏' }).click()
  await page.getByRole('button', { name: '语义质量' }).click()
  await expectText(page.locator('.semantic'), /摘要输出/)
  await page.getByLabel('结论').selectOption('omission')
  await page.getByLabel('复核依据').fill('实际模型摘要漏掉最新 Markdown 要求。')
  await page.getByRole('button', { name: '保存人工复核' }).click()
  await expectText(page.getByText('实际模型摘要漏掉最新 Markdown 要求。', { exact: true }), /Markdown/)
  await page.getByRole('button', { name: '逐条断言' }).click()
  await page.locator('.check-fail').filter({ hasText: '下一次实际模型请求' }).getByRole('button', { name: /续跑模型请求/ }).click()
  assert.match(await page.locator('.pointer').innerText(), /messages\/1\/content/)
  assert.ok(await page.locator('.raw-highlight').count())
  await page.getByLabel('对照证据').selectOption('summary')
  assert.equal(await page.locator('.raw-pair .raw').count(), 2)
  await page.screenshot({ path: 'artifacts/evidence-pair.png' })

  await page.getByRole('button', { name: '自由测试' }).click()
  await page.getByLabel('规则集').selectOption('history-good')
  await page.getByRole('textbox', { name: '会话 JSONL' }).fill('{"_type":"query","chatId":"import-demo","message":"Audit original"}\n')
  await page.getByRole('button', { name: '导入并检查' }).click()
  await page.getByRole('heading', { name: '运行报告' }).waitFor()
  await expectText(page.locator('.inspect-body'), /缺少证据 summary/)
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('link', { name: '导出报告' }).click()
  const download = await downloadPromise
  assert.match(download.suggestedFilename(), /^compaction-audit-.+\.json$/)
  await page.getByRole('button', { name: '返回历史' }).click()
  const history = page.getByRole('table')
  await history.locator('tbody tr').nth(2).waitFor()
  assert.ok(await history.locator('tbody tr').count() >= 3)
  const runs = await (await page.request.get(url + '/api/runs')).json()
  await page.getByLabel('基准').selectOption(runs[1].id)
  await page.getByLabel('目标').selectOption(runs[0].id)
  await page.getByRole('button', { name: '比较运行' }).click()
  await expectText(page.locator('.comparison'), /输入变化/)

  await page.getByRole('button', { name: '自由测试' }).click()
  assert.equal(await page.getByLabel('规则集').inputValue(), 'import-l2')
  await page.getByRole('textbox', { name: '会话 JSONL' }).fill('{"_type":"query","chatId":"semantic-demo","message":"The reviewer checked the evidence"}\n')
  await page.getByText('摘要模型调用', { exact: true }).click()
  await page.getByRole('textbox', { name: '摘要模型调用' }).fill(JSON.stringify([{
    body: { messages: [{ role: 'user', content: 'The reviewer checked the evidence' }] },
    response: JSON.stringify({ choices: [{ message: { content: 'The owner checked the evidence' } }] }),
  }], null, 2))
  await page.getByText('真实模型语义质量', { exact: true }).click()
  await page.getByRole('button', { name: '添加语义条目' }).click()
  await page.getByLabel('核对事项').fill('检查工作归属')
  await page.getByLabel('错误类型').selectOption('misattribution')
  await page.getByLabel('表明错误的原话').fill('The owner checked')
  await page.getByRole('button', { name: '导入并检查' }).click()
  await page.getByRole('heading', { name: '运行报告' }).waitFor()
  await page.getByRole('button', { name: '语义质量' }).click()
  const semantic = page.locator('.semantic')
  await expectText(semantic, /错误归属/)
  await page.getByLabel('复核对象').selectOption({ label: '检查工作归属' })
  await page.getByLabel('结论').selectOption('misattribution')
  await page.getByLabel('复核依据').fill('摘要改写了工作执行者。')
  await page.getByRole('button', { name: '保存人工复核' }).click()
  await expectText(page.getByText('摘要改写了工作执行者。', { exact: true }), /工作执行者/)

  await page.getByRole('button', { name: '用例工作台' }).click()
  const started = page.waitForResponse(response => response.url() === url + '/api/runs' && response.request().method() === 'POST' && response.status() === 202)
  await page.getByRole('button', { name: '运行整集' }).click()
  const suiteRun = await (await started).json()
  await page.waitForFunction(() => document.querySelector('button[aria-busy=true]') === null, undefined, { timeout: 70_000 })
  const recent = (await (await page.request.get(url + '/api/runs')).json()).find(run => run.id === suiteRun.id)
  assert.equal(recent.completed, recent.total)
  assert.ok(recent.total > 30)
  const entire = await (await page.request.get(url + '/api/runs/' + recent.id)).json()
  for (const result of entire.results) {
    const c = entire.cases.find(item => item.id === result.caseId)
    assert.ok(!result.observation.error, result.observation.error)
    for (const check of result.checks) assert.equal(check.status, c.detects?.includes(check.id) ? 'fail' : 'pass', c.id + '/' + check.id)
  }
  assert.deepEqual(pageErrors, [])
  await writeFile('artifacts/browser-validation.json', JSON.stringify({ measurements, coarse, suite: { id: recent.id, completed: recent.completed }, pageErrors }, null, 2) + '\n')
  console.log(`Browser accepted at ${measurements.length} widths, coarse pointer, and ${recent.completed} suite cases. Evidence: artifacts/`)
} finally {
  await browser?.close()
  if (server.exitCode === null) server.kill('SIGTERM')
}
