// End-to-end tests run the bundled server and a real browser with a private profile.
// All saves go to scratch projects, never the engine source or the PM2 data directory.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, writeFile, cp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { once } from 'node:events'
import { chromium } from 'playwright-core'

const root = fileURLToPath(new URL('../',import.meta.url))
const scratch = await mkdtemp(join(tmpdir(),'avoidance-local-'))
const profile = join(scratch,'한글 폴더')
const output = process.env.AVOIDANCE_SHOTS
const build = resolve(process.env.AVOIDANCE_BUILD || join(root,'local-build'))
const node = process.env.AVOIDANCE_RUNTIME || process.execPath
const args = [join(build,'localServer.cjs'),'--no-browser','--port','0','--profile',profile]
if (process.env.AVOIDANCE_TEST_YYP) {
  const source = resolve(process.env.AVOIDANCE_TEST_YYP)
  assert.equal(source.toLowerCase().endsWith('.yyp'),true)
  const native = join(scratch,'원본 복사본')
  await cp(dirname(source),native,{recursive:true})
  args.push('--project',native)
}
const server = spawn(node,args,{windowsHide:true,stdio:['ignore','pipe','inherit']})
const readyURL = new Promise((resolve,reject) => {
  const timer = setTimeout(() => reject(new Error('Local server startup timed out')),20000)
  let out = ''
  server.stdout.on('data',chunk => {
    out += chunk.toString()
    const m = out.match(/http:\/\/127\.0\.0\.1:\d+\//)
    if (m) { clearTimeout(timer); resolve(m[0]) }
  })
  server.once('error',reject)
  server.once('exit',code => { clearTimeout(timer); reject(new Error('Local server exited ' + code)) })
})
let browser, page
const screenshot = async name => {
  if (output && page) {
    await mkdir(output,{recursive:true})
    await page.screenshot({path:join(output,name+'.png')})
  }
}
const errors = [], requests = []
try {
  const url = await readyURL
  const args = ['--enable-unsafe-swiftshader']
  if (process.env.GML_BROWSER_PATH) browser = await chromium.launch({ args,executablePath:process.env.GML_BROWSER_PATH })
  else for (const channel of ['chrome','msedge',undefined]) {
    try { browser = await chromium.launch({args,channel}); break } catch (e) { if (!channel) throw e }
  }
  page = await browser.newPage({viewport:{ width:1440,height:900 }})
  page.setDefaultTimeout(45000)
  const by = selector => page.locator(selector)
  const button = name => page.getByRole('button',{ name,exact:true })
  const editor = by('.gm-code .cm-content')
  const ready = () => by('.gm-state.ready').waitFor()
  page.on('pageerror',e => errors.push(e.message))
  page.on('console',e => {
    if (e.type() === 'error' && !e.text().includes('409')) errors.push(e.text())
  })
  page.on('response',r => { if (r.url().includes('/local/') && !r.url().includes('changes')) console.log(r.status(),new URL(r.url()).pathname) })
  page.on('request',r => {
    if (r.url().startsWith('http')) requests.push(r.url())
  })
  async function edit(code) {
    await editor.click()
    await page.keyboard.press('Control+a')
    await page.keyboard.insertText(code)
    await by('.local-state.dirty').waitFor()
  }
  async function save(keyboard = true, expected = 200) {
    const response = page.waitForResponse(r => r.url().endsWith('/local/save'))
    if (keyboard) await page.keyboard.press('Control+s')
    else await by('.save-project').click()
    const res = await response, data = await res.json()
    assert.equal(res.status(),expected,JSON.stringify(data))
    if (expected === 200) await by('.local-state:not(.dirty):not(.problem)').waitFor()
    return data
  }
  await page.goto(url)
  if (process.env.AVOIDANCE_TEST_YYP) {
    await ready()
    assert.equal(await by('.gm-room-picker select').inputValue(),'rSample01')
    await screenshot('local-native')
    await button('열기').click()
  }
  await button('탄막 예제').waitFor()
  await screenshot('local-home')
  await button('탄막 예제').click()
  await ready()
  await editor.filter({hasText:'scrMakeCircle'}).waitFor()
  assert.equal(await by('.user-project-modal, .gm-views button[title=AI]').count(),0)
  const path = await by('.project-select').getAttribute('title')
  assert.ok(path.startsWith(profile))
  const cdp = await page.context().newCDPSession(page)
  async function drop(files) {
    for (const type of ['dragEnter','dragOver','drop']) {
      await cdp.send('Input.dispatchDragEvent', { type,x:300,y:230,data:{items:[],files,dragOperationsMask:1} })
      if (type === 'dragOver') await by('.local-drop').waitFor({timeout:4000})
    }
    await by('.local-drop').waitFor({state:'detached'})
  }
  await button('열기').click()
  await by('.local-open:enabled').waitFor()
  const step = join(dirname(path),'objects','objPattern','Step_0.gml')
  await drop([step])
  await by('.local-warning').filter({hasText:'하나만'}).waitFor()
  await drop([step,path])
  await by('.local-warning').waitFor()
  await rm(join(profile,'recent.json'),{force:true})
  await drop([path])
  await ready()
  assert.equal(await by('.project-select').getAttribute('title'),path)
  await cdp.detach()
  console.log('Chrome file drop OK')
  const original = await readFile(step,'utf8')
  const project = await readFile(path)
  const source = 't++;\nlocal_probe = 322;'
  await edit(source)
  await by('.gm-run').click()
  await ready()
  await button('한 프레임 후').click()
  await by('.gm-debug').filter({hasText:/local_probe\s*322/}).waitFor()
  assert.equal(await readFile(step,'utf8'),original)
  await editor.click()
  const data = await save()
  assert.deepEqual(data.paths,['objects/objPattern/Step_0.gml'])
  assert.equal(await readFile(step,'utf8'),source)
  assert.equal(await readFile(join(data.backup,...data.paths[0].split('/')),'utf8'),original)
  assert.deepEqual(await readFile(path),project)
  await screenshot('local-editor')
  await page.reload()
  await ready()
  await editor.filter({hasText:'local_probe'}).waitFor()
  await button('스크립트 추가').click()
  await by('input[aria-label="리소스 이름"]').fill('scrLocalProbe')
  await button('만들기').click()
  await editor.filter({hasText:'scrLocalProbe'}).waitFor()
  const added = await save(false)
  assert.ok(added.paths.includes('scripts/scrLocalProbe/scrLocalProbe.gml'))
  await by('.gm-resource[title=objPattern]').click()
  await edit('t += 2;')
  await writeFile(step,'t += 7; // external')
  const conflict = await save(true,409)
  assert.match(conflict.error,/Step_0\.gml/)
  await by('.local-banner').waitFor()
  assert.equal(await readFile(step,'utf8'),'t += 7; // external')
  await screenshot('local-conflict')
  page.once('dialog',d => d.accept())
  await button('다시 읽기').click()
  await editor.filter({hasText:'external'}).waitFor()
  await ready()
  await button('룸 배치').click()
  await button('룸 생성 코드 추가').click()
  await edit('global.local_ok = 42;')
  const room = await save()
  assert.ok(room.paths.includes('rooms/rAvoidance/RoomCreationCode.gml'))
  await button('열기').click()
  await by('.local-list button').first().click()
  await ready()
  await button('룸 배치').click()
  await button('룸 생성 코드 편집').click()
  await editor.filter({hasText:'global.local_ok'}).waitFor()
  await by('input[aria-label="배치 검색"]').fill('objPattern')
  await button('생성 코드 추가').click()
  const instanceFile = await editor.getAttribute('aria-label')
  assert.match(instanceFile,/^rooms\/rAvoidance\/InstanceCreationCode_inst_[0-9A-F]{8}\.gml$/)
  await edit('local_instance_probe = 456;')
  const placement = await save()
  assert.ok(placement.paths.includes(instanceFile))
  assert.equal(await readFile(join(dirname(path),instanceFile),'utf8'),'local_instance_probe = 456;')
  await screenshot('local-room')
  await button('리소스').click()
  await by('.gm-example').click()
  await editor.filter({hasText:'surface_set_target'}).waitFor()
  await ready()
  const fx = await save(false)
  assert.ok(fx.paths.includes('shaders/shdPrism/shdPrism.fsh'))
  assert.ok(fx.paths.includes('objects/objPrism/Create_0.gml'))
  await page.reload()
  await ready()
  await by('input[aria-label="리소스 검색"]').fill('objPrism')
  await by('.gm-resource[title=objPrism]').click()
  await editor.filter({hasText:'part_particles_create'}).waitFor()
  await screenshot('local-prism')
  assert.deepEqual(requests.filter(x => !x.startsWith(url) || x.includes('/api/')),[])
  assert.deepEqual(errors,[])
  console.log('Local editor OK: live Step, Ctrl+S, original backup, project reopen, new resources, external conflict, room code and loopback only')
} catch (e) {
  if (page) {
    await screenshot('local-failure')
    console.error(errors, (await page.locator('.local-banner, .local-warning, .gm-state, .gm-error, .gm-debug, .local-state, .gm-file-row').allTextContents()).join(' ').slice(0,1400))
  }
  throw e
} finally {
  await page?.close({runBeforeUnload:false}).catch(() => {})
  await browser?.close()
  if (server.exitCode === null && !server.signalCode) { const exit = once(server,'exit'); server.kill(); await exit }
  if (dirname(scratch) === resolve(tmpdir())) await rm(scratch,{recursive:true,force:true,maxRetries:3})
}
