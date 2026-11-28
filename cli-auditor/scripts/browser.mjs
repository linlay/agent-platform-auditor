import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { mkdir, readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { chromium } from "playwright"
import { address, call, complete, output, save } from "./client.mjs"

const chromePath="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
const executablePath=process.env.CLI_AUDITOR_BROWSER || (existsSync(chromePath)?chromePath:undefined)
const browser=await chromium.launch({executablePath,headless:true})
await mkdir(output,{recursive:true,mode:0o700})
const checks=[]
const ids={}
const messages=[]
const context=await browser.newContext({viewport:{width:1366,height:900},colorScheme:"light",acceptDownloads:true})
const page=await context.newPage()
page.setDefaultTimeout(10000)
page.on("pageerror",error=>messages.push(error.message))
const screenshot=(name,p=page)=>p.screenshot({path:resolve(output,name),animations:"disabled"})
async function choose(label,option,p=page){
  await p.getByRole("combobox",{name:label,exact:true}).click()
  await p.getByRole("option",{name:option}).click()
}
async function launch(button,p=page){
  const [response]=await Promise.all([p.waitForResponse(r=>r.request().method()==="POST" && /\/api\/(runs|free)$/.test(r.url())),button.click()])
  assert.equal(response.status(),202,await response.text())
  const run=await response.json()
  return complete(run.id)
}
const inspector=p=>p.getByRole("complementary",{name:"用例详情"})
async function selectCase(name,p=page){await p.getByRole("button",{name:`查看 ${name}`,exact:true}).click()}
async function waitText(scope,text){await scope.getByText(text,{exact:true}).first().waitFor({state:"visible"})}
function routeText(path,p=page){return inspector(p).getByText(new RegExp(path))}
async function width(p,w){
  const d=await p.evaluate(()=>({outer:document.documentElement.scrollWidth,viewport:innerWidth,
    table:document.querySelector(".table-scroll")?.scrollWidth,tableClient:document.querySelector(".table-scroll")?.clientWidth,
    input:document.querySelector("input[type=search]")?.getBoundingClientRect().height,
    minButton:document.querySelector(".top-actions button")?.getBoundingClientRect().height}))
  assert.equal(d.viewport,w)
  assert.equal(d.outer,w,`layout overflows at ${w}`)
  return d
}
try{
  const res=await page.goto(address)
  assert.equal(res.status(),200)
  await page.getByRole("heading",{name:"Query 多附件与显式引用",exact:true}).waitFor()
  const first=await launch(page.getByRole("button",{name:"运行用例",exact:true}))
  ids.multi=first.id
  assert.equal(first.results["query-multi-upload"].status,"pass")
  await waitText(inspector(page),"预期退出 0，实际退出 0")
  await inspector(page).getByRole("button",{name:"事件与请求"}).click()
  await routeText("3. POST /api/query").click()
  await waitText(inspector(page),"受控服务请求 · 4")
  const multi=await call(`/runs/${first.id}/cases/query-multi-upload`)
  assert.deepEqual(multi.steps[0].requests[2].body.references.map(r=>r.id),["configured","upload-1","upload-2"])
  assert.equal(multi.steps[0].requests[1].fields.chatId,multi.steps[0].requests[0].response.data.chatId)
  await screenshot("desktop-request-success.png")
  await inspector(page).getByRole("button",{name:"逐项断言"}).click()
  await screenshot("desktop-assertions-pass.png")
  await selectCase("Query 第二份上传失败")
  const failedUpload=await launch(inspector(page).getByRole("button",{name:"运行此例"}))
  ids.secondUpload=failedUpload.id
  assert.deepEqual(failedUpload.results["query-second-upload-fails"].exitCodes,[1])
  await waitText(inspector(page),"没有发起 Query")
  await screenshot("desktop-upload-stopped.png")
  checks.push("真实 CLI 多附件上传顺序、引用顺序、退出与中途失败")

  await selectCase("Query 人工等待 · approval")
  const waiting=await launch(inspector(page).getByRole("button",{name:"运行此例"}))
  ids.awaiting=waiting.id
  assert.equal(waiting.results["query-await-approval"].pending[0].awaitingId,"fixture-awaiting")
  await waitText(inspector(page),"待人工处理")
  await screenshot("desktop-awaiting.png")
  await choose("测试集","诊断与取消验收")
  await selectCase("等待回执缺少 awaitingId")
  const bad=await launch(inspector(page).getByRole("button",{name:"运行此例"}))
  ids.bad=bad.id
  await waitText(inspector(page),"等待回执的 awaitingId未满足")
  await screenshot("desktop-assertions-fail.png")
  checks.push("等待与断言失败分别显示")

  await selectCase("Query 长输出")
  const long=await launch(inspector(page).getByRole("button",{name:"运行此例"}))
  ids.large=long.id
  await waitText(inspector(page),"预期退出 0，实际退出 0")
  await inspector(page).getByRole("button",{name:"进程",exact:true}).click()
  await inspector(page).getByRole("button",{name:/显示全部/}).first().click()
  const scroll=await inspector(page).locator("pre").filter({hasText:"CLI_AUDIT_LONG_UNBROKEN_VALUE"}).evaluate(el=>({h:el.scrollHeight,v:el.clientHeight,w:el.scrollWidth,c:el.clientWidth}))
  assert.ok(scroll.h>scroll.v)
  assert.equal(scroll.w,scroll.c)
  checks.push("长输出按需展开且内部独立滚动")

  await page.getByRole("button",{name:"自由测试",exact:true}).click()
  const command=page.getByRole("combobox",{name:"子命令",exact:true})
  await page.getByRole("heading",{name:"自由测试",exact:true}).waitFor()
  await command.focus()
  await page.keyboard.press("End")
  await page.keyboard.press("ArrowUp")
  await page.keyboard.press("Enter")
  assert.match(await command.innerText(),/execute/)
  const message=page.getByRole("textbox",{name:"任务消息",exact:true})
  await message.fill("")
  await page.getByRole("button",{name:"预览参数",exact:true}).click()
  assert.equal(await message.getAttribute("aria-invalid"),"true")
  const described=await message.getAttribute("aria-describedby")
  assert.ok(described)
  await page.locator(`#${described}`).waitFor()
  await message.fill("请交卷 CLI_AUDIT_OK")
  await page.getByRole("button",{name:"预览参数",exact:true}).click()
  await page.getByLabel("参数数组预览").waitFor()
  assert.match(await page.getByLabel("参数数组预览").textContent(),/--output-schema=output.schema.json/)
  const free=await launch(page.getByRole("button",{name:"运行命令",exact:true}))
  ids.free=free.id
  assert.equal(free.results["free-execute"].status,"observe")
  const [draft]=await Promise.all([page.waitForEvent("download"),page.getByRole("button",{name:"导出用例草稿"}).click()])
  assert.equal(draft.suggestedFilename(),"free-execute.json")
  checks.push("自由 Execute、键盘选项、关联错误、参数预览与草稿下载")

  await page.getByRole("button",{name:"用例测试",exact:true}).click()
  await choose("测试集","完整 CLI 协议回归")
  await page.getByRole("checkbox",{name:"选择 Query 多附件与显式引用",exact:true}).check()
  await page.getByRole("checkbox",{name:"选择 Query 第二份上传失败",exact:true}).check()
  const [second,third]=await (async()=>{
    const button=page.getByRole("button",{name:"运行所选（2）",exact:true})
    const base=await launch(button)
    await button.waitFor()
    const target=await launch(button)
    return [base,target]
  })()
  ids.compareBase=second.id;ids.compareTarget=third.id
  assert.equal(Object.keys(third.results).length,2)
  await page.getByRole("button",{name:"历史与对比",exact:true}).click()
  await choose("基准批次",new RegExp(second.id.slice(0,8)))
  await choose("目标批次",new RegExp(third.id.slice(0,8)))
  await page.getByRole("button",{name:"生成对比"}).click()
  await page.getByRole("heading",{name:"运行对比"}).waitFor()
  assert.equal(await page.getByText("结果相同",{exact:true}).count(),2)
  await page.getByRole("button",{name:"对比 Query 多附件与显式引用"}).click()
  const compareDialog=page.getByRole("dialog",{name:"Query 多附件与显式引用"})
  await compareDialog.getByText("冻结输入与预期",{exact:true}).first().waitFor()
  assert.equal(await compareDialog.getByText("冻结输入与预期",{exact:true}).count(),2)
  await compareDialog.getByRole("button",{name:"关闭"}).click()
  await page.getByRole("button",{name:"查看目标"}).click()
  await page.getByRole("button",{name:"导出",exact:true}).click()
  for(const [format,label] of [["html","HTML 离线报告"],["json","JSON 证据"],["zip","反馈 ZIP"]]){
    const [file]=await Promise.all([page.waitForEvent("download"),page.getByRole("link",{name:label}).click()])
    assert.equal(file.suggestedFilename(),`cli-audit-${third.id}.${format}`)
    await file.saveAs(resolve(output,file.suggestedFilename()))
  }
  const standalone=await context.newPage()
  await standalone.goto("file://"+resolve(output,`cli-audit-${third.id}.html`))
  await standalone.getByRole("heading",{name:"完整 CLI 协议回归"}).waitFor()
  await standalone.close()
  const json=JSON.parse(await readFile(resolve(output,`cli-audit-${third.id}.json`),"utf8"))
  assert.equal(json.run.id,third.id)
  assert.equal(json.results.length,2)
  const zip=await readFile(resolve(output,`cli-audit-${third.id}.zip`))
  assert.equal(zip.subarray(0,4).toString("hex"),"504b0304")
  await page.getByRole("button",{name:"关闭",exact:true}).click()
  await screenshot("desktop-history-comparison.png")
  checks.push("多选、冻结历史、按 caseId 对比及三种实际下载")

  await page.getByRole("button",{name:"整集测试",exact:true}).click()
  await page.getByRole("searchbox",{name:"搜索用例"}).fill("第二份")
  const whole=await launch(page.getByRole("button",{name:"运行整集",exact:true}))
  ids.whole=whole.id
  assert.equal(whole.cases.length,54)
  assert.equal(Object.keys(whole.results).length,54)
  await waitText(page,"本批次 · 54 / 54 已完成")
  checks.push("整集不受展示筛选影响")
  await page.getByRole("button",{name:"用例测试",exact:true}).click()
  await page.getByRole("searchbox",{name:"搜索用例"}).fill("")
  for(const w of [1366,1280,1024,760,390,320]){
    await page.setViewportSize({width:w,height:900})
    const dims=await width(page,w)
    assert.equal(dims.input,w<=760?44:32)
    assert.equal(dims.minButton,w<=760?44:28)
    if(w<=390) assert.ok(dims.table>dims.tableClient)
    await screenshot(`layout-${w}.png`)
  }
  await page.setViewportSize({width:390,height:844})
  await page.getByRole("button",{name:"切换深色"}).click()
  assert.equal(await page.locator("html").getAttribute("data-theme"),"dark")
  await page.getByRole("button",{name:"筛选",exact:true}).click()
  const condition=page.getByRole("combobox",{name:"更多条件中的命令"})
  await condition.focus()
  await page.keyboard.press("Home")
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Enter")
  await page.getByRole("button",{name:"完成",exact:true}).click()
  const search=page.getByRole("searchbox",{name:"搜索用例"})
  await search.fill("多附件")
  await selectCase("Query 多附件与显式引用")
  await waitText(inspector(page),"预期退出 0，实际退出 0")
  await screenshot("mobile-dark-detail.png")
  await page.getByRole("button",{name:"返回用例",exact:true}).click()
  assert.equal(await search.inputValue(),"多附件")
  await page.waitForFunction(()=>document.activeElement?.matches("button[data-current=true]"))
  const coarse=await browser.newContext({viewport:{width:1024,height:900},hasTouch:true})
  const touch=await coarse.newPage()
  await touch.goto(address)
  await touch.getByRole("heading",{name:"Query 多附件与显式引用"}).waitFor()
  assert.equal(await touch.evaluate(()=>matchMedia("(pointer:coarse)").matches),true)
  const touchDims=await width(touch,1024)
  assert.equal(touchDims.input,44)
  assert.equal(touchDims.minButton,44)
  await screenshot("coarse-pointer-1024.png",touch)
  await coarse.close()
  await page.setViewportSize({width:1366,height:900})
  await page.keyboard.press("Tab")
  assert.equal(await page.evaluate(()=>getComputedStyle(document.activeElement).outlineWidth),"2px")
  await choose("测试集","真实实例 Smoke")
  await page.getByText("此测试集需要在本地配置中添加命名连接。",{exact:true}).waitFor()
  assert.equal(await page.getByRole("button",{name:"运行用例",exact:true}).isDisabled(),true)
  checks.push("六种宽度、浅深主题、粗指针、键盘焦点、窄屏返回和禁用原因")
  assert.deepEqual(messages,[])
  const evidence={status:"pass",address,browser:browser.version(),checks,ids}
  await save("browser-acceptance.json",evidence)
  console.log(JSON.stringify(evidence,null,2))
}catch(error){
  await screenshot("browser-failure.png").catch(()=>{})
  await save("browser-acceptance.json",{status:"fail",address,checks,ids,error:String(error),messages})
  throw error
}finally{
  await browser.close()
}
