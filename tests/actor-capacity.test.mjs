import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

let server, ActorWorld, MAX_ACTIVE_ACTORS, MAX_ACTIVE_EMITTERS

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
  })
  ;({ ActorWorld, MAX_ACTIVE_ACTORS } = await server.ssrLoadModule('/src/engine/core/ActorWorld.ts'))
  ;({ MAX_ACTIVE_EMITTERS } = await server.ssrLoadModule('/src/engine/EmitterManager.ts'))
})

after(async () => { await server?.close() })

const shot = { id: 'shot', name: 'Shot', modules: [] }
const source = {
  id: 'source', name: 'Source', modules: [],
  emitters: [{ id: 'spray', spawnBlueprintId: 'shot', intervalTicks: 1, count: 1000, speed: 0 }],
}

test('a persistent zero-speed spray stops growing and releases its capacity on cleanup', () => {
  const world = new ActorWorld()
  const warnings = []
  world.onCapacityExceeded = (...args) => warnings.push(args)
  world.setBlueprints([shot, source])
  const emitter = world.spawn({ blueprintId: 'source', x: 400, y: 304 })
  for (let tick = 0; tick < 10; tick++) world.step50fps()
  assert.equal(world.actors.size, MAX_ACTIVE_ACTORS)
  assert.deepEqual(warnings, [['actors', MAX_ACTIVE_ACTORS]])
  world.clearKind('bullet')
  assert.equal(world.actors.size, 1)
  assert.ok(emitter.alive)
  world.step50fps()
  assert.equal(world.actors.size, 1001)
})

test('attached layouts share the actor budget, even when one burst would exceed it', () => {
  const world = new ActorWorld()
  const warnings = []
  world.onCapacityExceeded = (...args) => warnings.push(args)
  world.setCoordinateLayouts([{ id: 'pair', points: [{ dx: 20, dy: 0 }, { dx: 0, dy: 20 }] }])
  world.setBlueprints([shot, { ...source, emitters: [{
    ...source.emitters[0], mode: 'layout', coordinateLayoutId: 'pair', attachToParent: true,
  }] }])
  const emitter = world.spawn({ blueprintId: 'source', x: 400, y: 304 })
  for (let i = 0; i < MAX_ACTIVE_ACTORS - 2; i++) world.spawnBlueprint('shot')
  world.emitFrom(emitter)
  world.emitFrom(emitter)
  assert.equal(world.actors.size, MAX_ACTIVE_ACTORS)
  assert.equal(emitter.children.length, 1)
  assert.deepEqual(warnings, [['actors', MAX_ACTIVE_ACTORS]])
})

test('emitter slots follow activation, destruction, transformation and repeated restore', () => {
  const world = new ActorWorld()
  const warnings = []
  world.onCapacityExceeded = (...args) => warnings.push(args)
  world.setBlueprints([shot, source])
  const first = world.spawnBlueprint('source')
  for (let i = 1; i < MAX_ACTIVE_EMITTERS; i++) assert.ok(world.spawnBlueprint('source'))
  const full = world.createSnapshot()
  assert.equal(world.spawnBlueprint('source'), null)
  assert.ok(world.spawnBlueprint('shot'))
  assert.deepEqual(warnings, [['emitters', MAX_ACTIVE_EMITTERS]])
  world.applyEmitterControl({ targetBlueprintId: 'source', targetInstanceId: first.instanceId,
    emitterId: 'all', enabled: false })
  const replacement = world.spawnBlueprint('source')
  assert.ok(replacement)
  replacement.destroy()
  assert.ok(world.spawnBlueprint('source'))
  for (let i = 0; i < 2; i++) {
    world.restoreSnapshot(full)
    assert.equal(world.spawnBlueprint('source'), null)
    world.applyControl({ action: 'transform_blueprint', newBlueprintId: 'shot', targetId: first.instanceId })
    assert.ok(world.spawnBlueprint('source'))
    assert.equal(world.spawnBlueprint('source'), null)
  }
})
