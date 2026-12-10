import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { createServer as createHttpServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { resolve } from 'node:path'

let vite, httpServer, baseUrl, user, sanitizeProjectForSave
const projectId = randomUUID()

before(async () => {
  user = `storage-test-${randomUUID().replaceAll('-', '')}`
  globalThis.localStorage = {
    length: 0,
    getItem: () => '2',
    setItem: () => {},
    key: () => null,
    removeItem: () => {},
  }
  vite = await createServer({ logLevel: 'silent', server: { middlewareMode: true }, appType: 'custom' })
  ;({ sanitizeProjectForSave } = await vite.ssrLoadModule('/src/storage/ProjectStorage.ts'))
  httpServer = createHttpServer(vite.middlewares)
  await new Promise((resolveListen, reject) => {
    httpServer.once('error', reject)
    httpServer.listen(0, '127.0.0.1', resolveListen)
  })
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`
})

after(async () => {
  if (httpServer?.listening) await new Promise(resolveClose => httpServer.close(resolveClose))
  await vite?.close()
  if (user) await rm(resolve(process.cwd(), 'data', 'users', user), { recursive: true, force: true })
})

test('integrated object and effects persist through storage save/load', async () => {
  const project = {
    version: 1,
    title: 'Storage roundtrip',
    bpm: 120,
    fps: 50,
    width: 800,
    height: 608,
    blockSegments: [{
      id: 'room-1', name: 'Metal room', startSec: 0, endSec: 30,
      blocks: [{ id: 'block-1', x: 32, y: 544, w: 32, h: 32, tilesetId: 'tileMetalBasic', tileX: 2, tileY: 1, tileSize: 32 }],
    }],
    blueprints: [
      { id: 'cherry', name: 'Cherry', collidable: true, visual: { sprite: 'cherry_red', scale: 1.4, scaleSpeed: 0.02, wiggleAmp: 0.25, wiggleFreq: 2 }, modules: [] },
      { id: 'boss', name: 'Boss', collidable: false, emitter: { spawnBlueprintId: 'cherry', pattern: 'ring', intervalTicks: 30, count: 12, speed: 2 }, modules: [] },
    ],
    concept: {
      title: 'Test concept', audioImpression: 'steady', colorPalette: ['#ff2244'],
      allowedSprites: ['cherry_red'], vfxDirection: 'glitch', forbiddenRules: [],
      hookScene: { timeSec: 1, description: 'Hook' }, scenes: [],
    },
    markers: [{
      id: 'marker-1', name: 'Effects', timeSec: 0, events: [
        { offsetSec: 0, type: 'spawn', params: {}, spawn: { blueprintId: 'boss', instanceId: 'boss-1', tag: 'boss', x: 400, y: 120 } },
        { offsetSec: 1, type: 'control', params: {}, control: { targetTag: 'boss', action: 'freeze' } },
        { offsetSec: 2, type: 'bg_effect', params: { color: '#112233', procedural: 'grid', scrollX: 0.2 } },
        { offsetSec: 3, type: 'screen_effect', params: { zoom: 1.2, vfx: 'glitch', vfxIntensity: 0.5 } },
      ],
    }],
  }
  const query = `user=${encodeURIComponent(user)}`
  const url = `${baseUrl}/api/storage/projects/${projectId}?${query}`
  const unsafeProject = structuredClone(project)
  unsafeProject.markers[0].runtimeImage = new Date()
  unsafeProject.markers[0].self = unsafeProject.markers[0]
  unsafeProject.markers[0].events[0].params.runtimeNumber = Infinity
  const safeProject = sanitizeProjectForSave({ ...unsafeProject, runtimeActor: { image: new Date() }, invalidRuntimeNumber: Infinity })
  assert.equal('runtimeActor' in safeProject, false)
  assert.equal('invalidRuntimeNumber' in safeProject, false)
  assert.equal('runtimeImage' in safeProject.markers[0], false)
  assert.equal('self' in safeProject.markers[0], false)
  assert.equal('runtimeNumber' in safeProject.markers[0].events[0].params, false)
  const save = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(safeProject),
  })
  assert.equal(save.status, 200, await save.text())
  const loadedResponse = await fetch(url)
  assert.equal(loadedResponse.status, 200)
  const loaded = await loadedResponse.json()
  assert.deepEqual({ ...loaded, updatedAt: undefined }, { ...safeProject, updatedAt: undefined })
})
