import { before, after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

let server, SpriteManager
const loadedUrls = []
const originalImage = globalThis.Image
const originalStorageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')

class FakeImage {
  naturalWidth = 0
  naturalHeight = 0
  onload = null
  onerror = null

  set src(url) {
    loadedUrls.push(url)
    const frames = Number(/_strip(\d+)\.png$/.exec(url)?.[1] ?? 1)
    this.naturalWidth = frames * 8
    this.naturalHeight = 12
    queueMicrotask(() => this.onload?.())
  }
}

before(async () => {
  globalThis.Image = FakeImage
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: undefined })
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
  })
  ;({ SpriteManager } = await server.ssrLoadModule('/src/engine/SpriteManager.ts'))
})

after(async () => {
  await server.close()
  if (originalStorageDescriptor) Object.defineProperty(globalThis, 'localStorage', originalStorageDescriptor)
  else delete globalThis.localStorage
  if (originalImage === undefined) delete globalThis.Image
  else globalThis.Image = originalImage
})

test('preloads registered sprite strips and maps legacy cherry IDs to the white Cherry assets', async () => {
  const sprites = new SpriteManager()
  assert.equal(sprites.drawSprite({}, 'player_idle', 0, 0, 0), false)
  await sprites.ready
  assert.equal(sprites.getFrameCount('player_idle'), 4)
  assert.equal(sprites.getFrameCount('cherry'), 2)
  assert.equal(sprites.getFrameCount('cherry_glow_cyan'), 2)
  assert.equal(sprites.getFrameCount('cherry_red'), 2)
  assert.equal(sprites.getFrameCount('cherry_outline_white'), 2)
  assert.equal(sprites.getFrameCount('sprCherry'), 2)
  assert.equal(loadedUrls.includes('/assets/sprites/sprCherry_strip2.png'), true)
  assert.equal(loadedUrls.includes('/assets/sprites/sprCherryOulined_strip2.png'), true)
  for (const name of ['sprPlayerIdle_strip4', 'sprPlayerRun_strip4', 'sprPlayerJump_strip2',
    'sprPlayerFall_strip2', 'sprBullet_strip2', 'sprBlood_strip3']) {
    assert.ok(loadedUrls.includes(`/assets/sprites/${name}.png`))
  }
  assert.equal(new Set(loadedUrls).size, loadedUrls.length, 'each discovered sheet loads only once')
  assert.ok(loadedUrls.every(url => url.startsWith('/assets/sprites/')))
})

test('caches image_blend frames by RGB and applies source alpha masking', async () => {
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const compositeOperations = []
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      createElement: () => {
        let operation = 'source-over'
        const context = {
          drawImage() {},
          fillRect() {},
          getImageData(_x, _y, width, height) { return { data: new Uint8ClampedArray(width * height * 4) } },
          set globalCompositeOperation(value) { operation = value; compositeOperations.push(value) },
          get globalCompositeOperation() { return operation },
        }
        return { width: 0, height: 0, getContext: () => context }
      },
    },
  })
  try {
    const sprites = new SpriteManager()
    await sprites.ready
    const first = sprites.getBlendedSpriteFrame('cherry', 0, 255, 42, 85)
    const operationsAfterFirst = compositeOperations.length
    const second = sprites.getBlendedSpriteFrame('cherry', 0, 255, 42, 85)
    assert.equal(first, second)
    assert.ok(compositeOperations.includes('multiply'))
    assert.ok(compositeOperations.includes('destination-in'))
    assert.equal(compositeOperations.length, operationsAfterFirst)
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument)
    else delete globalThis.document
  }
})

test('draws the selected strip frame crisply with its configured origin', async () => {
  const sprites = new SpriteManager()
  await sprites.ready
  let drawArgs
  let smoothingAtDraw
  let alphaAtDraw
  const context = {
    imageSmoothingEnabled: true,
    globalAlpha: 0.5,
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    scale() {},
    drawImage(...args) {
      drawArgs = args
      smoothingAtDraw = this.imageSmoothingEnabled
      alphaAtDraw = this.globalAlpha
    },
  }
  assert.equal(sprites.drawSprite(context, 'player_run', 4, 8, 5, {
    scaleX: -1,
    alpha: 0.5,
    anchor: 'bottom-center',
  }), true)
  assert.equal(smoothingAtDraw, false)
  assert.equal(alphaAtDraw, 0.25)
  assert.deepEqual(drawArgs.slice(1), [8, 0, 8, 12, -4, -12, 8, 12])
  assert.equal(sprites.drawSprite(context, 'blood', 0, 0, 0), true)
  assert.equal(sprites.drawSprite(context, 'missing', 0, 0, 0), false)
})

test('stores per-sprite masks and renders relative to the configured origin', async () => {
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const values = new Map()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) },
  })
  try {
    const sprites = new SpriteManager()
    await sprites.ready
    assert.equal(sprites.getMask('cherry').shape, 'ellipse')
    assert.equal(sprites.getMask('player_idle').originY, 12)
    const customMask = {
      originX: 2, originY: 3, shape: 'rectangle',
      bboxLeft: 1, bboxRight: 7, bboxTop: 2, bboxBottom: 11,
    }
    sprites.setMask('player_run', customMask)
    assert.deepEqual(JSON.parse(values.get('avoidance-studio.sprite-masks.v1')).player_run, customMask)

    let drawArgs
    const context = {
      imageSmoothingEnabled: true,
      globalAlpha: 1,
      save() {}, restore() {}, translate() {}, rotate() {}, scale() {},
      drawImage(...args) { drawArgs = args },
    }
    assert.equal(sprites.drawSprite(context, 'player_run', 4, 8, 0), true)
    assert.deepEqual(drawArgs.slice(5), [-2, -3, 8, 12])

    const reloaded = new SpriteManager()
    assert.deepEqual(reloaded.getMask('player_run'), customMask)
    await reloaded.ready
    assert.deepEqual(reloaded.getMask('player_run'), customMask)
  } finally {
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage)
    else delete globalThis.localStorage
  }
})

test('auto-fits the union of visible pixels across all strip frames', async () => {
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      createElement: () => ({
        getContext: () => ({
          drawImage() {},
          getImageData(_x, _y, width, height) {
            const data = new Uint8ClampedArray(width * height * 4)
            for (const [x, y] of [[2, 3], [10, 4], [20, 6]]) {
              if (x < width) data[(y * width + x) * 4 + 3] = 255
            }
            return { data }
          },
        }),
      }),
    },
  })
  try {
    const sprites = new SpriteManager()
    await sprites.ready
    const fitted = sprites.autoFitMask('player_idle')
    assert.deepEqual(
      [fitted.bboxLeft, fitted.bboxRight, fitted.bboxTop, fitted.bboxBottom],
      [2, 5, 3, 7],
    )
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument)
    else delete globalThis.document
  }
})

test('preloaded sheet labels cannot break saving an edited sprite mask', async () => {
  const sprites = new SpriteManager()
  await sprites.ready
  sprites.setMask('cherry', { ...sprites.getMask('cherry'), originX: 3 })
  const { sanitizeProjectForSave } = await server.ssrLoadModule('/src/storage/ProjectStorage.ts')
  const { demoTimeline } = await server.ssrLoadModule('/src/presets/demoTimeline.ts')
  const saved = sanitizeProjectForSave({ ...demoTimeline, spriteMasks: sprites.getMasks() })
  assert.equal(saved.spriteMasks.cherry.originX, 3)
  assert.ok(saved.spriteMasks.player_jump)
})

test('switching projects restores missing mask defaults and invalidates cached origins', async t => {
  const sprites = new SpriteManager({})
  t.mock.method(sprites, 'getCompositeSpriteFrame', () => ({}))
  await sprites.ready
  const base = sprites.getMasks()
  const material = sprites.prepareCompositeSprite('cherry')
  assert.equal(material.originX, base.cherry.originX)
  sprites.setMask('cherry', { ...base.cherry, originX: 3 })
  assert.equal(sprites.prepareCompositeSprite('cherry').originX, 3)
  let left
  const ctx = { globalAlpha: 1, drawImage: (_, x) => { left = x } }
  sprites.drawPreparedComposite(ctx, material, 100, 0, 0, {}, {})
  assert.equal(left, 97)
  sprites.applyMasks({ player_idle: { ...base.player_idle, originY: 0 } })
  assert.equal(sprites.getMask('player_idle').originY, 0)
  assert.equal(sprites.prepareCompositeSprite('cherry').originX, base.cherry.originX)
  sprites.applyMasks({})
  assert.deepEqual(sprites.getMasks(), base)
})
