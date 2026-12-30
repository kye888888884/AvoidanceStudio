// Headless end-to-end tests with a real worker, project store, canvas and archive.
// Build output and Vite's data/users live in a fresh disposable directory.
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const temporary = resolve(tmpdir())
const scratch = await mkdtemp(join(temporary, 'avoidance-gml-'))
const cwd = process.cwd()
const config = {
  root, configFile: join(root, 'vite.config.ts'), logLevel: 'error',
  build: { outDir: join(scratch, 'dist') },
}
const executablePath = process.env.GML_BROWSER_PATH
async function launch(canvasOnly) {
  const args = canvasOnly ? ['--disable-webgl'] : ['--enable-unsafe-swiftshader']
  if (executablePath) return chromium.launch({ headless: true, args, executablePath })
  for (const channel of ['chrome', 'msedge', undefined]) {
    try { return await chromium.launch({ headless: true, args, channel }) }
    catch (error) {
      if (!channel) throw new Error('Chrome 또는 Edge를 설치하거나 GML_BROWSER_PATH를 지정하세요.', { cause: error })
    }
  }
}

const pattern = `t++;
probe = studio_frame * 7;
if (studio_frame == 1) scrMakeCircle(x, y, layer, 0, 8, 2, objCherry);`

// Exercise both render backends using the same Step, Draw and surface code.
// The prism shader sends a red source to the blue channel when u_time = pi/2.
const draw = `if (!surface_exists(buf)) {
    buf = surface_create(8, 8);
    copied = surface_create(4, 4);
    surface_resize(copied, 16, 16);
}
surface_set_target(buf);
draw_clear_alpha(c_red, 1);
surface_reset_target();
surface_copy_part(copied, 4, 4, buf, 0, 0, 8, 8);
if (use_fx) {
    shader_set(shdPrism);
    shader_set_uniform_f(u_time, pi / 2);
}
draw_surface(copied, 120, 100);
if (use_fx) shader_reset();`

async function exercise(url, canvasOnly) {
  const browser = await launch(canvasOnly)
  const mode = canvasOnly ? 'Canvas 2D' : 'WebGL 2'
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(20_000)
  const errors = []
  let engineDownloads = 0, workerRequests = 0
  const legacyRequests = []
  page.on('request', request => {
    if (/\/assets\/(sprites|audio)\//.test(request.url())) legacyRequests.push(request.url())
  })
  page.on('pageerror', e => errors.push(e.message))
  const by = s => page.locator(s)
  const button = name => page.getByRole('button', { name, exact: true })
  const ready = () => by('.gm-state.ready').filter({ hasText: mode }).waitFor()
  const code = by('.gm-code .cm-content')
  async function edit(value) {
    await code.click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.insertText(value)
  }
  try {
    // Force transient gateway errors on the first request. Retrying a
    // script must not silently rerun a user program after startup.
    await page.route('**/assets/yoyoyo-*.zip', route => {
      engineDownloads++
      return !canvasOnly && engineDownloads === 1 ? route.fulfill({ status: 502 }) : route.continue()
    })
    if (!canvasOnly) {
      await page.route('**/assets/preview.worker-*.js', route => {
        workerRequests++
        return workerRequests === 1 ? route.fulfill({ status: 502 }) : route.continue()
      })
    }
    // Chromium can keep WebGL enabled on OffscreenCanvas workers even when
    // --disable-webgl is set. Simulate only a missing WebGL context, leaving
    // the renderer, worker protocol and real Canvas 2D implementation intact.
    if (canvasOnly) {
      await page.route('**/assets/preview.worker-*.js', async route => {
        const response = await route.fetch()
        const fallback = `{
          const getContext = OffscreenCanvas.prototype.getContext
          OffscreenCanvas.prototype.getContext = function(type, ...args) {
            return type === "webgl2" ? null : getContext.call(this, type, ...args)
          }
        }\n`
        await route.fulfill({ response, body: fallback + await response.text() })
      })
    }
    await page.goto(url, { waitUntil: 'domcontentloaded' })
    await by('.user-project-modal input').first().fill(canvasOnly ? 'Canvas' : 'WebGL')
    await by('.user-project-primary').click()
    await ready()
    await code.filter({ hasText: 'scrMakeCircle' }).waitFor()
    assert.equal(engineDownloads, canvasOnly ? 1 : 2)
    if (!canvasOnly) assert.equal(workerRequests, 2)
    assert.deepEqual(legacyRequests, [])
    await edit('t++;\nprobe = ;')
    await by('.gm-error').filter({ hasText: '2행' }).waitFor()
    await edit(pattern)
    await ready()
    await button('한 프레임 후').click()
    await by('.gm-debug').filter({ hasText: /probe\s*7/ }).waitFor()
    await by('.gm-example').click()
    await code.filter({ hasText: 'part_system_drawit' }).waitFor()
    await ready()
    await edit(draw)
    await page.waitForFunction(isCanvas => {
      const canvas = document.querySelector('canvas[aria-label="탄막 게임 프리뷰"]')
      const pixel = canvas.getContext('2d').getImageData(128, 108, 1, 1).data
      return pixel[isCanvas ? 0 : 2] === 255 && pixel[isCanvas ? 2 : 0] === 0 && pixel[1] === 0
    }, canvasOnly)
    await by('.play-button').click()
    await by('.gm-debug-head').filter({ hasText: /[1-9]\d+ 입자/ }).waitFor()
    await by('.play-button').click()
    await ready()

    if (!canvasOnly) {
      await by('.gm-resource').filter({ hasText:'shdPrism' }).click()
      await code.filter({ hasText:'gl_FragColor' }).waitFor()
      await edit('void main(){\nINVALID;\n}')
      await by('.gm-error').filter({ hasText:'2행' }).waitFor()
      await page.keyboard.press('ControlOrMeta+z')
      await ready()
      await by('.save-project').click()
      await by('.save-status.saved').waitFor()
      await page.reload()
      await ready()
      await code.filter({ hasText: 'probe' }).waitFor()
      const download = page.waitForEvent('download')
      await button('GameMaker ZIP').click()
      const archive = join(scratch, 'test.zip')
      await (await download).saveAs(archive)
      await edit('t = ;')
      await by('.gm-error').waitFor()
      await by('input[accept*=".yyz"]').setInputFiles(archive)
      await page.getByText(/GameMaker 코드를 불러왔습니다/).first().waitFor()
      await ready()
      await code.filter({ hasText:'probe' }).waitFor()
      assert.equal(engineDownloads, 3, 'a reload downloads a fresh pack, ZIP operations reuse it')
      assert.deepEqual(legacyRequests, [])
      await button('기존 편집기').click()
      await by('.inspector').waitFor()
      await page.waitForFunction(() => performance.getEntriesByType('resource').some(r => r.name.includes('/assets/sprites/')))
      await button('GML로 열기').click()
      await ready()
      await code.filter({ hasText:'probe' }).waitFor()
    }
    assert.deepEqual(errors, [])
    console.log(mode, 'OK')
  } catch (error) {
    console.error(mode, errors, await by('.gm-error, .gm-state, .gm-debug, .transport-frame-readout').allTextContents())
    throw error
  } finally {
    await browser.close()
  }
}

let server
try {
  process.chdir(scratch)
  await build(config)
  server = await preview({ ...config, preview: { host: '127.0.0.1', port: 0, strictPort: true } })
  const url = 'http://127.0.0.1:' + server.httpServer.address().port + '/'
  await exercise(url, false)
  await exercise(url, true)
} finally {
  process.chdir(cwd)
  server?.httpServer.closeAllConnections()
  await server?.close()
  if (dirname(resolve(scratch)) === temporary && scratch.startsWith(join(temporary, 'avoidance-gml-'))) {
    await rm(scratch, { recursive: true, force: true, maxRetries: 3 })
  }
}
