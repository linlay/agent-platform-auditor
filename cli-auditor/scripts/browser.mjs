import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { mkdir } from "node:fs/promises"
import { resolve } from "node:path"
import { chromium } from "playwright"
import { address, call, complete, output, save } from "./client.mjs"

const chromePath="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
const executablePath=process.env.CLI_AUDITOR_BROWSER || (existsSync(chromePath)?chromePath:undefined)
const browser=await chromium.launch({executablePath,headless:true})
const context=await browser.newContext({viewport:{width:1366,height:900},colorScheme:"light",acceptDownloads:true})
const page=await context.newPage()
page.setDefaultTimeout(10000)
const errors=[]
page.on("pageerror",error=>errors.push(error.message))
await mkdir(resolve(output,"layout-after"),{recursive:true,mode:0o700})
const screenshot=(name)=>page.screenshot({path:resolve(output,name),animations:"disabled"})
const inspector=()=>page.getByRole("complementary",{name:"用例详情"})
const pageHeading=()=>page.locator(".workspace .page-heading")
const navigation=name=>page.getByRole("navigation").getByRole("button",{name,exact:true})
async function assertSingleHeading(title){
  await pageHeading().getByRole("heading",{name:title,exact:true}).waitFor()
  const metrics=await pageHeading().evaluate(el=>({height:el.offsetHeight,width:el.clientWidth,scrollWidth:el.scrollWidth}))
  assert.ok(metrics.height<=54,JSON.stringify(metrics))
  assert.equal(metrics.width,metrics.scrollWidth)
}
async function assertRunPlacement(button){
  const toolbar=page.locator(".case-toolbar")
  const [row,search,action]=await Promise.all([toolbar.boundingBox(),toolbar.getByRole("searchbox").boundingBox(),button.boundingBox()])
  assert.ok(Math.abs(search.y+search.height/2-action.y-action.height/2)<2)
  assert.ok(Math.abs(row.x+row.width-action.x-action.width)<2)
  assert.equal(await page.locator(".topbar .run-action").count(),0)
}

try{
  const health=await call("/health")
  assert.equal(health.targets[0].mode,"local")
  assert.equal(health.targets[0].endpoint,undefined)
  const response=await page.goto(address)
  assert.equal(response.status(),200)
  await page.getByRole("heading",{name:"读取本地 Agent 目录",exact:true}).waitFor()
  const header=page.locator(".topbar")
  assert.equal(Math.round((await header.boundingBox()).height),40)

  const help=page.getByRole("button",{name:"查看运行说明"})
  await help.click()
  await page.getByRole("note").waitFor()
  assert.match(await page.getByRole("note").textContent(),/本地 Runtime/)
  await page.keyboard.press("Escape")
  assert.equal(await help.getAttribute("aria-expanded"),"false")

  await page.getByRole("button",{name:"查看目录",exact:true}).click()
  const catalog=page.getByRole("dialog",{name:"本地 CLI 目录"})
  await catalog.getByText("工作区助手",{exact:true}).waitFor()
  await catalog.getByRole("button",{name:/^模型（/}).click()
  await catalog.getByText("本地结构化",{exact:true}).waitFor()
  await catalog.getByRole("button",{name:"关闭",exact:true}).click()
  await assertSingleHeading("用例测试")
  await page.getByRole("checkbox",{name:"选择 读取本地 Agent 目录",exact:true}).check()
  await page.getByRole("checkbox",{name:"选择 读取本地技能目录",exact:true}).check()
  const selectedButton=page.getByRole("button",{name:"运行所选（2）",exact:true})
  await assertRunPlacement(selectedButton)
  const [selected]=await Promise.all([
    page.waitForResponse(r=>r.url().endsWith("/api/runs")&&r.request().method()==="POST"),
    selectedButton.click(),
  ])
  assert.equal(selected.status(),202)
  const selection=await complete((await selected.json()).id)
  assert.deepEqual(selection.cases.map(item=>item.id),["workspace-agents","workspace-skills"])
  await page.getByRole("button",{name:"运行所选（2）",exact:true}).waitFor()
  const details=await inspector().boundingBox()
  const list=await page.locator(".list-panel").boundingBox()
  assert.ok(details.width/(details.width+list.width)>.45)
  await page.getByRole("button",{name:"进程",exact:true}).click()
  const stdout=inspector().locator("pre[aria-label^=stdout]")
  await stdout.waitFor()
  const scroll=await stdout.evaluate(el=>{
    const main=el.closest("main")
    main.scrollTop+=el.getBoundingClientRect().top-main.getBoundingClientRect().top-130
    const box=el.getBoundingClientRect()
    return {x:box.x+box.width/2,y:Math.min(box.y+30,innerHeight-50),start:main.scrollTop}
  })
  await page.mouse.move(scroll.x,scroll.y)
  await page.mouse.wheel(0,470)
  await page.waitForFunction(start=>document.querySelector("main").scrollTop>start,scroll.start)
  assert.equal(await stdout.evaluate(el=>el.scrollTop),0)
  await page.locator("main").evaluate(el=>el.scrollTop=0)
  await screenshot("layout-after/1-cases.png")

  await navigation("整集测试").click()
  await assertSingleHeading("整集测试")
  await assertRunPlacement(page.getByRole("button",{name:"运行整集",exact:true}))
  const [batchResponse]=await Promise.all([
    page.waitForResponse(r=>r.url().endsWith("/api/runs")&&r.request().method()==="POST"),
    page.getByRole("button",{name:"运行整集",exact:true}).click(),
  ])
  assert.equal(batchResponse.status(),202,await batchResponse.text())
  const batch=await complete((await batchResponse.json()).id)
  assert.ok(Object.values(batch.results).every(result=>result.status==="pass"))
  await page.getByText(`已完成 ${batch.cases.length}/${batch.cases.length}`,{exact:true}).waitFor()
  await page.getByRole("button",{name:"查看 本地 Query 新开、切换模型与续聊",exact:true}).click()
  await inspector().getByRole("button",{name:"运行记录",exact:true}).click()
  await inspector().getByLabel("本地 Run 记录").waitFor()
  assert.match(await inspector().getByLabel("本地 Run 记录").textContent(),/runtime JSONL/)
  await inspector().getByRole("button",{name:"进程",exact:true}).click()
  const argv=await inspector().getByLabel("argv", {exact:true}).textContent()
  assert.match(argv,/--runtime-dir=/)
  assert.doesNotMatch(argv,/--remote|--profile/)
  const [download]=await Promise.all([
    page.waitForEvent("download"),
    (async()=>{await page.getByRole("button",{name:"导出",exact:true}).click();await page.getByRole("link",{name:"HTML 离线报告"}).click()})(),
  ])
  assert.equal(download.suggestedFilename(),`cli-audit-${batch.id}.html`)
  await page.getByRole("dialog",{name:"导出运行报告"}).getByRole("button",{name:"关闭"}).click()

  await page.locator("main").evaluate(el=>el.scrollTop=0)
  await screenshot("layout-after/3-batch.png")
  await navigation("自由测试").click()
  await assertSingleHeading("自由测试")
  await page.getByRole("combobox",{name:"Agent key *"}).click()
  await page.getByRole("option",{name:"文档审阅员"}).click()
  await page.getByRole("button",{name:"预览参数",exact:true}).click()
  const preview=page.getByLabel("参数数组预览")
  await preview.waitFor()
  assert.match(await preview.textContent(),/--agent=document-reviewer/)
  assert.match(await preview.textContent(),/--runtime-dir=/)
  await page.locator("main").evaluate(el=>el.scrollTop=0)
  await screenshot("layout-after/2-free.png")
  await navigation("历史与对比").click()
  await assertSingleHeading("历史与对比")
  const chosen=page.getByRole("combobox",{name:"查看批次",exact:true})
  await chosen.click()
  await page.getByRole("option",{name:new RegExp(batch.id.slice(0,8))}).click()
  await page.getByText("冻结用例",{exact:true}).waitFor()
  await page.getByRole("button",{name:"对比",exact:true}).click()
  const compareDialog=page.getByRole("dialog",{name:"运行对比"})
  await compareDialog.getByRole("combobox",{name:"基准批次"}).click()
  await page.getByRole("option",{name:new RegExp(selection.id.slice(0,8))}).click()
  await compareDialog.getByRole("combobox",{name:"目标批次"}).click()
  await page.getByRole("option",{name:new RegExp(batch.id.slice(0,8))}).click()
  await compareDialog.getByRole("button",{name:"生成对比"}).click()
  await compareDialog.waitFor({state:"hidden"})
  await page.getByRole("heading",{name:"运行对比",exact:true}).waitFor()
  await assertSingleHeading("历史与对比")
  await screenshot("layout-after/4-history.png")
  await navigation("用例测试").click()
  const layouts=[]
  for(const width of [1366,1280,1024,760,390,320]){
    await page.setViewportSize({width,height:860})
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
    const height=Math.round((await header.boundingBox()).height)
    assert.equal(height,width>760?40:47)
    await assertSingleHeading("用例测试")
    await assertRunPlacement(page.getByRole("button",{name:"运行所选（2）",exact:true}))
    const table=page.locator(".list-panel .table-scroll")
    assert.equal(await table.evaluate(el=>el.scrollHeight-el.clientHeight),0)
    if(width<575)assert.ok(await table.evaluate(el=>el.scrollWidth>el.clientWidth))
    layouts.push({width,header:height})
  }
  const phoneHelp=page.getByRole("button",{name:"查看运行说明"})
  await phoneHelp.click()
  const bubble=await page.getByRole("note").boundingBox()
  assert.ok(bubble?.x>=0 && bubble.x+bubble.width<=320)
  await page.keyboard.press("Escape")
  await screenshot("layout-after/mobile.png")
  for(const title of ["自由测试","整集测试","历史与对比"]){
    await navigation(title).click()
    await assertSingleHeading(title)
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320)
  }
  assert.deepEqual(errors,[])
  await save("standalone-browser.json",{address,browser:browser.version(),batch:batch.id,layouts,detailWidth:Math.round(details.width),status:"pass"})
  console.log(JSON.stringify({status:"pass",batch:batch.id,layouts}))
}finally{
  await browser.close()
}
