import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { createGmlProject, newShader } from '../src/gml/defaults.ts'
import { createServer as createHttpServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { readFile, readdir, rm } from 'node:fs/promises'
import { resolve } from 'node:path'

let vite, httpServer, baseUrl, user, sanitizeProjectForSave, ProjectStorage
const projectId = randomUUID()
const project = (title = 'Storage test') => ({
  version: 1, title, bpm: 140, beatOffsetSec: 0.18, fps: 50, width: 800, height: 608,
  markers: [{ id: 'first', name: 'Start', timeSec: 0, events: [] }],
})

function localStorageFetch(t) {
  const original = globalThis.fetch
  const writes = []
  t.mock.method(globalThis, 'fetch', (path, init) => {
    const url = new URL(path, baseUrl)
    assert.equal(url.origin, baseUrl)
    if (init?.method === 'PUT') writes.push(JSON.parse(init.body))
    return original(url, init)
  })
  return writes
}

before(async () => {
  user = `storage-test-${randomUUID().replaceAll('-', '')}`
  globalThis.localStorage = {
    length: 0,
    getItem: () => '2',
    setItem: () => {},
    key: () => null,
    removeItem: () => {},
  }
  vite = await createServer({ logLevel: 'silent', server: { middlewareMode: true, hmr: false, ws: false, watch: null }, appType: 'custom' })
  ;({ sanitizeProjectForSave, ProjectStorage } = await vite.ssrLoadModule('/src/storage/ProjectStorage.ts'))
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
      { id: 'boss', name: 'Boss', collidable: false, emitter: { spawnBlueprintId: 'cherry', pattern: 'ring', intervalTicks: 30, count: 12, speed: 2, bulletTag: 'intro' }, modules: [] },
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
  const marker = safeProject.markers.find(item => item.id === 'marker-1')
  assert.equal('runtimeImage' in marker, false)
  assert.equal('self' in marker, false)
  assert.equal('runtimeNumber' in marker.events[0].params, false)
  assert.equal(safeProject.blueprints.find(item => item.id === 'boss').emitters[0].bulletTag, 'intro')
  assert.deepEqual(marker.events.filter(item => !item.id).map(event => event.delayTicks), [0, 50, 100, 150])
  assert.equal('blockSegments' in safeProject, false)
  const room = safeProject.blockLayouts.find(layout => layout.name === 'Metal room')
  assert.ok(room.tiles.some(tile => tile.gx === 1 && tile.gy === 17 && tile.spriteId.startsWith('tileMetalBasic:2:1:32')))
  const block = safeProject.blueprints.find(item => item.blockLayoutId === room.id)
  assert.ok(safeProject.markers.some(item => item.timeSec === 0 && item.events.some(e => e.spawn?.blueprintId === block.id)))
  assert.ok(safeProject.markers.some(item => item.timeSec === 30 && item.events.some(e => e.control?.targetBlueprintId === block.id && e.control.action === 'destroy')))
  assert.deepEqual(sanitizeProjectForSave(safeProject), safeProject)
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

test('GML drafts with syntax errors and shaders survive server storage, invalid resource names cannot overwrite them', async t => {
  localStorageFetch(t)
  const id = randomUUID()
  const draft = createGmlProject('Draft')
  draft.gml.objects[0].events.Step_0 = 'if ('
  draft.gml.shaders.push(newShader('shdTest'))
  draft.gml.scripts.push({ name:'shoot', code:'function shoot() {}' })
  draft.gml.instances[0].code = 'spin = 123;'
  await ProjectStorage.saveProject(user, id, draft)
  const reopened = await ProjectStorage.loadProject(user,id)
  assert.equal(reopened.mode,'gml')
  assert.deepEqual(reopened.gml,draft.gml)
  reopened.gml.objects[0].name = '../bad'
  const response = await fetch(`/api/storage/projects/${id}?user=${user}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(reopened),
  })
  assert.equal(response.status,400)
  assert.deepEqual((await ProjectStorage.loadProject(user,id)).gml,draft.gml)
})

test('overlapping saves preserve submission order, coalesce exact duplicates and snapshot inputs', async t => {
  const writes = localStorageFetch(t)
  const id = randomUUID()
  const initial = project('First')
  const first = ProjectStorage.saveProject(user, id, initial)
  const duplicate = ProjectStorage.saveProject(user, id, initial)
  initial.title = 'Second'
  const next = ProjectStorage.saveProject(user, id, initial)
  const loaded = ProjectStorage.loadProject(user, id)
  await Promise.all([first, duplicate, next])
  assert.deepEqual(writes.map(write => write.title), ['First', 'Second'])
  assert.equal((await loaded).title, 'Second')
  assert.equal((await loaded).beatOffsetSec, 0.18)
})

test('invalid project data cannot overwrite the last successful save', async t => {
  localStorageFetch(t)
  const id = randomUUID()
  const saved = project('Original')
  await ProjectStorage.saveProject(user, id, saved)
  const invalid = { ...saved, title: 'Broken', markers: [null] }
  const response = await fetch(`/api/storage/projects/${id}?user=${user}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(invalid),
  })
  assert.equal(response.status, 400)
  assert.equal((await ProjectStorage.loadProject(user, id)).title, 'Original')
  assert.throws(() => sanitizeProjectForSave({ ...saved, bgmFile: 'invalid.mp3' }), /BGM/)
  assert.equal(sanitizeProjectForSave({ ...saved, bgmFile: 'bgm.ogg' }).bgmFile, 'bgm.ogg')
})

test('failed audio replacement leaves the old track and later saves retain the latest upload', async t => {
  localStorageFetch(t)
  const id = randomUUID()
  const save = value => ProjectStorage.saveProject(user, id, value)
  const track = (name, body) => ProjectStorage.saveBgm(user, id, new Blob([body], { type: 'audio/ogg' }), name)
  await save(project())
  const previous = await track('old.ogg', 'old track')
  const stale = await ProjectStorage.loadProject(user, id)
  const failed = track('empty.ogg', '')
  const afterFailure = ProjectStorage.loadBgm(user, id)
  await assert.rejects(failed, /HTTP 400/)
  assert.equal(await (await afterFailure).text(), 'old track')
  const [replacement] = await Promise.all([track('new.ogg', 'new track'), save({ ...stale, title: 'Saved while uploading' })])
  const loaded = await ProjectStorage.loadProject(user, id)
  assert.notEqual(previous.bgmFile, replacement.bgmFile)
  assert.equal(loaded.bgmFile, replacement.bgmFile)
  assert.equal(loaded.bgmName, 'new.ogg')
  assert.equal(loaded.title, 'Saved while uploading')
  assert.equal(await (await ProjectStorage.loadBgm(user, id)).text(), 'new track')
  const files = await readdir(resolve(process.cwd(), 'data', 'users', user, 'projects', id))
  assert.deepEqual(files.sort(), [replacement.bgmFile, 'project.json'].sort())
  await Promise.all([save(loaded), ProjectStorage.deleteProject(user, id)])
  await assert.rejects(ProjectStorage.loadProject(user, id), /HTTP 404/)
})

test('independent clients uploading audio and editing the same project cannot lose each other’s fields', async t => {
  localStorageFetch(t)
  const id = randomUUID()
  await ProjectStorage.saveProject(user, id, project())
  const url = `/api/storage/projects/${id}`
  const upload = name => fetch(`${url}/bgm?user=${user}&filename=${name}.ogg`, {
    method: 'POST', body: name,
  })
  const results = await Promise.all([
    upload('first'),
    fetch(`${url}?user=${user}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(project('Edited')),
    }),
    upload('second'),
  ])
  for (const response of results) assert.equal(response.status, 200, await response.text())
  const loaded = await ProjectStorage.loadProject(user, id)
  assert.equal(loaded.title, 'Edited')
  assert.equal(loaded.bgmName, `${await (await ProjectStorage.loadBgm(user, id)).text()}.ogg`)
  const files = await readdir(resolve(process.cwd(), 'data', 'users', user, 'projects', id))
  assert.deepEqual(files.sort(), [loaded.bgmFile, 'project.json'].sort())
})

test('concurrent background uploads with matching names retain both catalog entries', async () => {
  const url = `${baseUrl}/api/storage/backgrounds?user=${user}`
  const body = await readFile(resolve('public', 'assets', 'tilesets', 'tileBasic.png'))
  const upload = () => fetch(`${url}&name=room.png`, { method: 'POST', body })
  const responses = await Promise.all([upload(), upload()])
  for (const response of responses) assert.equal(response.status, 201, await response.text())
  const { assets } = await (await fetch(url)).json()
  assert.deepEqual(assets.map(asset => asset.id).sort(), ['bg_room', 'bg_room_2'])
})

test('a stale tab cannot silently overwrite or delete a newer project or recreate a deleted one', async t => {
  localStorageFetch(t)
  const id = randomUUID()
  const url = `/api/storage/projects/${id}?user=${user}`
  await ProjectStorage.saveProject(user, id, project('Original'))
  const editing = await ProjectStorage.loadProject(user, id)
  const secondTab = await fetch(url, {
    method: 'PUT', body: JSON.stringify(project('Newer')),
    headers: { 'Content-Type': 'application/json', 'X-Project-Revision': editing.updatedAt },
  })
  assert.equal(secondTab.status, 200)
  assert.notEqual((await secondTab.json()).updatedAt, editing.updatedAt)
  await assert.rejects(ProjectStorage.saveProject(user, id, editing), /HTTP 409/)
  await assert.rejects(ProjectStorage.saveBgm(user, id, new Blob(['track']), 'song.ogg'), /HTTP 409/)
  await assert.rejects(ProjectStorage.deleteProject(user, id), /HTTP 409/)
  const reloaded = await ProjectStorage.loadProject(user, id)
  assert.equal(reloaded.title, 'Newer')
  await ProjectStorage.saveProject(user, id, { ...reloaded, title: 'Reloaded edit' })
  assert.equal((await fetch(url, { method: 'DELETE' })).status, 200)
  await assert.rejects(ProjectStorage.saveProject(user, id, reloaded), /HTTP 409/)
  assert.equal((await fetch(url)).status, 404)
})

test('browser storage failures do not block selecting a user or saving the active project', async t => {
  localStorageFetch(t)
  for (const method of ['setItem', 'getItem', 'removeItem']) {
    t.mock.method(globalThis.localStorage, method, () => { throw new Error('Storage denied') })
  }
  const id = randomUUID()
  ProjectStorage.setUsername(user)
  ProjectStorage.setActiveProjectId(id)
  assert.equal(ProjectStorage.getUsername(), user)
  assert.equal(ProjectStorage.getActiveProjectId(), id)
  await ProjectStorage.saveProject(user, id, project('No browser storage'))
  assert.equal((await ProjectStorage.loadProject(user, id)).title, 'No browser storage')
  ProjectStorage.clearActiveProjectId()
  assert.equal(ProjectStorage.getActiveProjectId(), null)
})
