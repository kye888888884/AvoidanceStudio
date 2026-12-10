import { before, after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

let server, Player, BulletPool, AvoidanceEngine, ActorWorld, BackgroundManager, CameraFX, PlatformManager, SpriteManager, SfxManager, AudioTimeline, MusicAnalyzer, EmitterManager, demoTimeline, validateProject, normalizeProjectBackgrounds, normalizeBlueprintVisual, sortMarkersByTime, deriveEmitterTimelineSpans
let nextRaf = 0, createBlueprintCopy, getBlueprintEmitters, normalizeBlueprintEmitters
const context = new Proxy({}, { get: (target, key) => target[key] ?? (() => {}), set: (target, key, value) => (target[key] = value, true) })
const canvas = () => ({ width: 800, height: 608, getContext: () => context })

before(async () => {
  globalThis.document = { createElement: canvas }
  globalThis.requestAnimationFrame = callback => { nextRaf = callback; return 1 }
  globalThis.cancelAnimationFrame = () => {}
  server = await createServer({ server: { middlewareMode: true }, appType: 'custom' })
  ;({ Player } = await server.ssrLoadModule('/src/engine/Player.ts'))
  ;({ BulletPool } = await server.ssrLoadModule('/src/engine/BulletPool.ts'))
  ;({ AvoidanceEngine } = await server.ssrLoadModule('/src/engine/AvoidanceEngine.ts'))
  ;({ ActorWorld } = await server.ssrLoadModule('/src/engine/core/ActorWorld.ts'))
  ;({ EmitterManager, deriveEmitterTimelineSpans } = await server.ssrLoadModule('/src/engine/EmitterManager.ts'))
  ;({ BackgroundManager } = await server.ssrLoadModule('/src/engine/BackgroundManager.ts'))
  ;({ CameraFX } = await server.ssrLoadModule('/src/engine/CameraFX.ts'))
  ;({ PlatformManager } = await server.ssrLoadModule('/src/engine/PlatformManager.ts'))
  ;({ SpriteManager } = await server.ssrLoadModule('/src/engine/SpriteManager.ts'))
  ;({ SfxManager } = await server.ssrLoadModule('/src/audio/SfxManager.ts'))
  ;({ AudioTimeline } = await server.ssrLoadModule('/src/audio/AudioTimeline.ts'))
  ;({ MusicAnalyzer } = await server.ssrLoadModule('/src/audio/MusicAnalyzer.ts'))
  ;({ demoTimeline } = await server.ssrLoadModule('/src/presets/demoTimeline.ts'))
  ;({ validateProject } = await server.ssrLoadModule('/src/types/timeline.ts'))
  ;({ normalizeProjectBackgrounds } = await server.ssrLoadModule('/src/types/timeline.ts'))
  ;({ normalizeBlueprintVisual } = await server.ssrLoadModule('/src/types/blueprint.ts'))
  ;({ createBlueprintCopy, getBlueprintEmitters, normalizeBlueprintEmitters } = await server.ssrLoadModule('/src/types/blueprint.ts'))
  ;({ sortMarkersByTime } = await server.ssrLoadModule('/src/types/timeline.ts'))
})
after(async () => { await server.close() })

test('physics advances at 50 ticks per second on 60 Hz and 144 Hz displays', () => {
  for (const hz of [60, 144]) {
    let clock = 0
    const engine = new AvoidanceEngine(canvas(), demoTimeline, () => clock)
    engine.invincible = true
    engine.setRunning(true)
    for (let i = 1; i <= hz * 2; i++) { clock = i / hz; nextRaf(i * 1000 / hz) }
    assert.equal(engine.frame, 100)
    engine.dispose()
  }
})

test('the first marker can start after zero and is entered at its timeline time', () => {
  const project = structuredClone(demoTimeline)
  project.markers[0].timeSec = 1
  project.markers.sort((a, b) => a.timeSec - b.timeSec)
  validateProject(project)
  const engine = new AvoidanceEngine(canvas(), project, () => 0)
  assert.equal(engine.markerIndex, -1)
  engine.seek(0.5)
  assert.equal(engine.markerIndex, -1)
  engine.seek(1)
  assert.equal(engine.markerIndex, 0)
  engine.dispose()
})

test('ActorWorld steps a path anchor, four orbit emitters, timelines, splits and tagged destruction', () => {
  const world = new ActorWorld()
  world.setBlueprints([
    {
      id: 'split-child', name: 'Split child', kind: 'bullet',
      visual: { tint: '#ffffff' },
      modules: [{ type: 'Linear', speed: 2, angle: 0 }],
    },
    {
      id: 'seed', name: 'Timed seed', kind: 'bullet',
      modules: [
        { type: 'Timeline', steps: [{ atTick: 1, patch: { tint: '#ff00aa' } }] },
        { type: 'Split', trigger: 'tick', atTick: 3, spawnBlueprintId: 'split-child', count: 4, spreadDeg: 360, speed: 2 },
      ],
    },
    {
      id: 'orbit-emitter', name: 'Orbit emitter', kind: 'emitter',
      emitter: { spawnBlueprintId: 'seed', pattern: 'ring', intervalTicks: 100, count: 1, speed: 0 },
      modules: [],
    },
    {
      id: 'path-anchor', name: 'Path anchor', kind: 'anchor',
      modules: [{ type: 'Path', loop: true, points: [{ x: 420, y: 200, durationTicks: 5 }, { x: 400, y: 200, durationTicks: 5 }] }],
      attachments: [0, 90, 180, 270].map(startAngleDeg => ({
        blueprintId: 'orbit-emitter', orbitRadius: 60, orbitSpeed: 8, startAngleDeg,
      })),
    },
  ])
  const anchor = world.spawn({ blueprintId: 'path-anchor', instanceId: 'anchor-root', tag: 'anchor', x: 400, y: 200 })
  assert.ok(anchor)
  const initialEmitterPositions = [...world.actors.values()]
    .filter(actor => actor.kind === 'emitter')
    .map(actor => [actor.x, actor.y])
  assert.equal(initialEmitterPositions.length, 4)

  for (let tick = 0; tick < 3; tick++) world.step50fps()
  assert.notEqual(anchor.x, 400)
  assert.ok([...world.actors.values()].some(actor => actor.kind === 'bullet' && actor.tint === '#ff00aa'))
  for (let tick = 0; tick < 2; tick++) world.step50fps()
  assert.equal([...world.actors.values()].filter(actor => actor.id === 'seed').length, 0)
  assert.equal([...world.actors.values()].filter(actor => actor.id === 'split-child').length, 16)
  assert.ok([...world.actors.values()].filter(actor => actor.kind === 'emitter').some((actor, index) =>
    actor.x !== initialEmitterPositions[index][0] || actor.y !== initialEmitterPositions[index][1]))

  world.applyControl({ targetTag: '*', action: 'destroy' })
  world.step50fps()
  assert.equal(world.actors.size, 0)
})

test('multiple emitters stay independently controllable and legacy emitters normalize', () => {
  const legacy = { id: 'legacy', name: 'Legacy', emitter: {
    spawnBlueprintId: 'target', pattern: 'ring', intervalTicks: 1, count: 1, speed: 0,
  }, modules: [] }
  assert.equal(getBlueprintEmitters(legacy)[0].id, 'emitter_1')
  assert.equal(normalizeBlueprintEmitters(legacy).emitters[0].name, '발사기 1')

  const world = new ActorWorld()
  world.setBlueprints([
    { id: 'first', name: 'First', modules: [] },
    { id: 'second', name: 'Second', modules: [] },
    {
      id: 'source', name: 'Source', modules: [], emitters: [
        { id: 'left', name: 'Left', enabled: false, spawnBlueprintId: 'first', pattern: 'ring', intervalTicks: 1, count: 1, speed: 0 },
        { id: 'right', name: 'Right', enabled: false, spawnBlueprintId: 'second', pattern: 'ring', intervalTicks: 1, count: 1, speed: 0 },
      ],
    },
  ])
  world.spawn({ blueprintId: 'source', instanceId: 'source-1', x: 400, y: 200 })
  world.applyEmitterControl({ targetBlueprintId: 'source', emitterId: 'right', enabled: true })
  world.step50fps()
  assert.equal([...world.actors.values()].filter(actor => actor.id === 'first').length, 0)
  assert.equal([...world.actors.values()].filter(actor => actor.id === 'second').length, 1)

  const futureWorld = new ActorWorld()
  futureWorld.setBlueprints([
    { id: 'target', name: 'Target', modules: [] },
    {
      id: 'future-source', name: 'Future source', modules: [], emitters: [
        { id: 'future', enabled: false, spawnBlueprintId: 'target', pattern: 'ring', intervalTicks: 10, count: 1, speed: 0 },
      ],
    },
  ])
  futureWorld.setRuntimeEmitterOverrides(new Map([[
    'future-source::future', { enabled: true, intervalTicks: 1, count: 2 },
  ]]))
  futureWorld.spawn({ blueprintId: 'future-source', instanceId: 'future-source-1', x: 400, y: 200 })
  futureWorld.step50fps()
  assert.equal([...futureWorld.actors.values()].filter(actor => actor.id === 'target').length, 2)
})

test('blueprint copies deeply isolate ranges, emitters, layouts and behavior steps', () => {
  const original = {
    id: 'copy-source', name: 'Source', spinSpeed: { min: 1, max: 4 }, spinRandomSign: true,
    keepAliveOffscreen: true, bounceDelayTicks: { min: 2, max: 5 },
    emitters: [{
      id: 'emitter-a', name: 'A', enabled: false, spawnBlueprintId: 'target',
      pattern: 'ring', intervalTicks: { min: 2, max: 8 }, count: 4, speed: 3,
      armLayout: { enabled: true, armCount: 6, bulletsPerArm: 2, spacing: 9, startRadius: 12 },
    }],
    modules: [{ type: 'Timeline', steps: [{ atTick: 2, patch: { tint: '#ffffff', nested: { value: 1 } } }] }],
  }
  const copy = createBlueprintCopy(original)
  assert.notEqual(copy.id, original.id)
  assert.equal(copy.name, 'Source (복사)')
  assert.deepEqual(copy.emitters, original.emitters)
  assert.deepEqual(copy.spinSpeed, original.spinSpeed)
  copy.emitters[0].intervalTicks.min = 99
  copy.emitters[0].armLayout.spacing = 99
  copy.modules[0].steps[0].patch.nested.value = 99
  copy.bounceDelayTicks.min = 99
  assert.equal(original.emitters[0].intervalTicks.min, 2)
  assert.equal(original.emitters[0].armLayout.spacing, 9)
  assert.equal(original.modules[0].steps[0].patch.nested.value, 1)
  assert.equal(original.bounceDelayTicks.min, 2)
})

test('custom emitter offsets override arm layouts and attached points rotate deterministically', () => {
  const world = new ActorWorld()
  world.setBlueprints([
    { id: 'custom-bullet', name: 'Custom bullet', modules: [] },
    {
      id: 'custom-source', name: 'Custom source', spinSpeed: 90, modules: [],
      emitter: {
        spawnBlueprintId: 'custom-bullet', pattern: 'ring', intervalTicks: 20, count: 8, speed: 0,
        attachToParent: true, emitOnceOnSpawn: true,
        armLayout: { enabled: true, armCount: 4, bulletsPerArm: 2, spacing: 10, startRadius: 10 },
        customOffsets: {
          enabled: true, scale: 2, rotateWithParent: true,
          points: [{ dx: 20, dy: 0 }, { dx: 0, dy: 30, angleDeg: 90 }],
        },
      },
    },
  ])
  world.spawn({ blueprintId: 'custom-source', instanceId: 'custom-source-1', x: 400, y: 200 })
  const bullets = () => [...world.actors.values()].filter(actor => actor.id === 'custom-bullet')
  assert.equal(bullets().length, 2)
  assert.deepEqual(bullets().map(actor => [actor.x, actor.y]), [[440, 200], [400, 260]])
  const snapshot = world.createSnapshot()

  world.step50fps()
  assert.deepEqual(bullets().map(actor => [Math.round(actor.x), Math.round(actor.y)]), [[400, 240], [340, 200]])
  world.step50fps()
  const expected = bullets().map(actor => [Math.round(actor.x), Math.round(actor.y)])
  world.restoreSnapshot(snapshot)
  world.step50fps()
  world.step50fps()
  assert.deepEqual(bullets().map(actor => [Math.round(actor.x), Math.round(actor.y)]), expected)
})

test('Gravity accumulates with a Linear module regardless of their configured order', () => {
  for (const modules of [
    [
      { type: 'Linear', speed: 2, angle: 0 },
      { type: 'Gravity', gravity: 0.2, gravityDirection: 270 },
    ],
    [
      { type: 'Gravity', gravity: 0.2, gravityDirection: 270 },
      { type: 'Linear', speed: 2, angle: 0 },
    ],
  ]) {
    const world = new ActorWorld()
    world.setBlueprints([{ id: 'gravity-bullet', name: 'Gravity bullet', modules }])
    const actor = world.spawn({ blueprintId: 'gravity-bullet', x: 100, y: 100 })
    for (let tick = 0; tick < 10; tick++) world.step50fps()
    assert.ok(actor.y > 110, `expected gravity to accelerate downward; y=${actor.y}`)
  }
})

test('Actor image angle follows motion independently and survives world snapshots', () => {
  const world = new ActorWorld()
  world.setBlueprints([
    {
      id: 'tracked', name: 'Tracked', kind: 'bullet',
      visual: { sprite: 'needle', followDirection: true, imageAngleOffset: 15 },
      modules: [{ type: 'Linear', speed: 2, angle: 90 }],
    },
    {
      id: 'independent', name: 'Independent', kind: 'bullet',
      visual: { followDirection: false, imageAngle: 30, imageAngleSpeed: 2 },
      modules: [{ type: 'Linear', speed: 2, angle: 0 }],
    },
    {
      id: 'legacy-needle', name: 'Legacy needle', kind: 'bullet',
      visual: { sprite: 'needle' }, modules: [],
    },
  ])
  const tracked = world.spawnBlueprint('tracked', { x: 100, y: 100 })
  const independent = world.spawnBlueprint('independent', { x: 100, y: 100 })
  const legacyNeedle = world.spawnBlueprint('legacy-needle', { x: 100, y: 100 })
  world.step50fps()
  assert.ok(Math.abs(tracked.renderAngleDeg - -75) < 0.0001)
  assert.equal(independent.renderAngleDeg, 32)
  assert.equal(legacyNeedle.followDirection, true)
  const snapshot = world.createSnapshot()
  tracked.renderAngleDeg = -1
  tracked.lastMoveDirectionDeg = -1
  world.restoreSnapshot(snapshot)
  const restored = world.actors.get(tracked.instanceId)
  assert.equal(restored.renderAngleDeg, -75)
  assert.ok(Math.abs(restored.lastMoveDirectionDeg - -90) < 0.0001)
})

test('ActorWorld resolves random object fields deterministically and restores RNG snapshots', () => {
  const createWorld = () => {
    const world = new ActorWorld()
    world.setSeed(12345)
    world.setBlueprints([{
      id: 'randomized', name: 'Randomized', kind: 'bullet',
      visual: { scale: { min: 0.5, max: 2 }, imageAngle: { min: -45, max: 45 } },
      modules: [{ type: 'Linear', speed: { min: 1, max: 4 }, angle: { min: 10, max: 20 } }],
    }])
    return world
  }
  const left = createWorld()
  const right = createWorld()
  const firstLeft = left.spawn({ blueprintId: 'randomized', x: { min: 10, max: 20 }, y: 0 })
  const firstRight = right.spawn({ blueprintId: 'randomized', x: { min: 10, max: 20 }, y: 0 })
  assert.deepEqual([firstLeft.x, firstLeft.scale, firstLeft.imageAngle], [firstRight.x, firstRight.scale, firstRight.imageAngle])
  left.step50fps()
  right.step50fps()
  assert.deepEqual([firstLeft.speed, firstLeft.angle], [firstRight.speed, firstRight.angle])

  const snapshot = left.createSnapshot()
  const expected = left.spawn({ blueprintId: 'randomized', x: 0, y: 0 })
  left.restoreSnapshot(snapshot)
  const actual = left.spawn({ blueprintId: 'randomized', x: 0, y: 0 })
  assert.deepEqual([actual.scale, actual.imageAngle], [expected.scale, expected.imageAngle])
})

test('spinning emitters place one attached N-arm formation and restore it deterministically', () => {
  const world = new ActorWorld()
  world.setSeed(17)
  world.setBlueprints([
    { id: 'arm-bullet', name: 'Arm bullet', kind: 'bullet', modules: [] },
    {
      id: 'rotor', name: 'Rotor', kind: 'emitter', spinSpeed: 90,
      emitter: {
        spawnBlueprintId: 'arm-bullet', pattern: 'ring', intervalTicks: 1, count: 1, speed: 4,
        attachToParent: true, emitOnceOnSpawn: true,
        armLayout: { enabled: true, armCount: 4, bulletsPerArm: 2, spacing: 10, startRadius: 10 },
      },
      modules: [],
    },
  ])
  const parent = world.spawn({ blueprintId: 'rotor', x: 100, y: 100 })
  const children = [...world.actors.values()].filter(actor => actor.parentId === parent.instanceId)
  assert.equal(children.length, 8)
  assert.equal(children[0].localRadius, 10)
  assert.equal(children[1].localRadius, 20)
  assert.equal(children[2].localAngleDeg, 90)
  assert.equal(children[0].speed, 0)

  world.step50fps()
  assert.equal(parent.spinAngleDeg, 90)
  assert.ok(Math.abs(children[0].x - 100) < 1e-8)
  assert.ok(Math.abs(children[0].y - 110) < 1e-8)
  assert.equal([...world.actors.values()].filter(actor => actor.parentId === parent.instanceId).length, 8)

  const snapshot = world.createSnapshot()
  world.step50fps()
  const expected = [...world.actors.values()]
    .filter(actor => actor.parentId === parent.instanceId)
    .map(actor => [actor.x, actor.y, actor.spinAngleDeg])
  world.restoreSnapshot(snapshot)
  world.step50fps()
  const restored = [...world.actors.values()]
    .filter(actor => actor.parentId === parent.instanceId)
    .map(actor => [actor.x, actor.y, actor.spinAngleDeg])
  assert.deepEqual(restored, expected)
  const restoredChildren = [...world.actors.values()].filter(actor => actor.parentId === parent.instanceId)
  world.actors.get(parent.instanceId).destroy()
  assert.ok(restoredChildren.every(actor => !actor.alive))
})

test('disabled emitters and behavior modules preserve configuration without running', () => {
  const world = new ActorWorld()
  world.setBlueprints([{
    id: 'target', name: 'Target', kind: 'bullet', modules: [],
  }, {
    id: 'disabled', name: 'Disabled emitter', kind: 'emitter',
    emitter: {
      enabled: false, spawnBlueprintId: '', pattern: 'ring',
      intervalTicks: { min: 2, max: 8 }, count: 4, speed: { min: 1, max: 3 },
    },
    modules: [{ type: 'Linear', enabled: false, speed: 5, angle: 90 }],
  }])
  const actor = world.spawn({ blueprintId: 'disabled', x: 100, y: 120 })
  world.step50fps()
  assert.equal(actor.x, 100)
  assert.equal(actor.y, 120)
  assert.equal(world.actors.size, 1)
  assert.equal(actor.emitter.enabled, false)
  assert.deepEqual(actor.emitter.speed, { min: 1, max: 3 })
})

test('block bounce reflects bullets and applies finite-bounce exhaustion modes', () => {
  const world = new ActorWorld()
  world.setActiveBlockSegment({
    id: 'room', name: 'Room', startSec: 0, endSec: 10,
    blocks: [{ id: 'wall', x: 100, y: 100, w: 32, h: 32, tilesetId: 'tileBasic', tileX: 0, tileY: 0, tileSize: 32 }],
  })
  world.setBlueprints([
    {
      id: 'destroy-on-exhaust', name: 'Destroy', kind: 'bullet',
      visual: { followDirection: true },
      bounce: { enabled: true, maxBounces: 1 },
      modules: [{ type: 'Linear', speed: 15, angle: 0 }],
    },
    {
      id: 'pass-on-exhaust', name: 'Pass', kind: 'bullet',
      bounce: { enabled: true, maxBounces: { min: 1, max: 1 }, onExhaust: 'pass_through' },
      modules: [{ type: 'Linear', speed: 15, angle: 0 }],
    },
  ])
  const destroyer = world.spawn({ blueprintId: 'destroy-on-exhaust', x: 90, y: 120 })
  world.step50fps()
  assert.equal(destroyer.x, 94)
  assert.equal(destroyer.hspeed, -15)
  assert.equal(destroyer.bounceCount, 1)
  assert.equal(Math.abs(destroyer.renderAngleDeg), 180)
  destroyer.setLinearVelocity(15, 0)
  world.step50fps()
  assert.equal(destroyer.alive, false)

  const passer = world.spawn({ blueprintId: 'pass-on-exhaust', x: 90, y: 120 })
  world.step50fps()
  assert.equal(passer.bounceCount, 1)
  passer.setLinearVelocity(15, 0)
  world.step50fps()
  assert.equal(passer.alive, true)
  assert.ok(passer.x > 100)
})

test('block bounce delay passes through blocks until the resolved tick and survives snapshots', () => {
  const world = new ActorWorld()
  world.setActiveBlockSegment({
    id: 'room', name: 'Room', startSec: 0, endSec: 10,
    blocks: [{ id: 'wall', x: 100, y: 100, w: 32, h: 32, tilesetId: 'tileBasic', tileX: 0, tileY: 0, tileSize: 32 }],
  })
  world.setSeed(41)
  world.setBlueprints([{
    id: 'delayed-bounce', name: 'Delayed bounce', kind: 'bullet',
    bounceDelayTicks: { min: 2, max: 2 }, bounce: { enabled: true, maxBounces: 1 },
    modules: [{ type: 'Linear', speed: 15, angle: 0 }],
  }])
  let actor = world.spawn({ blueprintId: 'delayed-bounce', x: 90, y: 120 })
  assert.equal(actor.bounceDelayTicks, 2)

  world.step50fps()
  assert.equal(actor.x, 105)
  assert.equal(actor.bounceCount, 0)
  const snapshot = world.createSnapshot()
  actor.bounceDelayTicks = 0
  world.restoreSnapshot(snapshot)
  actor = world.actors.get(actor.instanceId)
  assert.equal(actor.bounceDelayTicks, 2)

  world.step50fps()
  assert.equal(actor.x, 120)
  assert.equal(actor.bounceCount, 0)
  world.step50fps()
  assert.equal(actor.bounceCount, 1)
  assert.equal(actor.hspeed, -15)
})

test('unified Actors combine collision, emission and platforms with deterministic scale wiggle', () => {
  const world = new ActorWorld()
  world.setBlueprints([
    { id: 'child', name: 'child', modules: [] },
    {
      id: 'hybrid', name: 'hybrid', kind: 'anchor', collidable: true, isPlatform: true,
      visual: { scale: 1, scaleSpeed: 0.1, minScale: 0.1, maxScale: 1.05, wiggleAmp: 0.25, wiggleFreq: 12.5, wiggleSquash: true },
      emitter: { spawnBlueprintId: 'child', pattern: 'ring', intervalTicks: 1, count: 1, speed: 0 },
      modules: [],
    },
    { id: 'legacy-platform', name: 'legacy platform', kind: 'platform', modules: [] },
  ])
  const hybrid = world.spawn({ blueprintId: 'hybrid', x: 400, y: 200 })
  const legacyPlatform = world.spawn({ blueprintId: 'legacy-platform', x: 100, y: 100 })
  assert.ok(hybrid)
  assert.equal(hybrid.constructor.name, 'Actor')
  assert.equal(hybrid.collidable, true)
  assert.equal(hybrid.isPlatform, true)
  assert.equal(legacyPlatform.collidable, false)
  assert.equal(legacyPlatform.isPlatform, true)

  world.step50fps(null)
  assert.equal(world.actors.size, 3)
  assert.equal(hybrid.scale, 1.05)
  assert.ok(Math.abs(hybrid.renderScaleX - 1.3125) < 1e-8)
  assert.ok(Math.abs(hybrid.renderScaleY - 0.7875) < 1e-8)
  assert.equal(world.getPlatformSurfaces().length, 2)
})

test('project validation accepts unified blueprints without a legacy kind and spawn/control events', () => {
  const project = {
    version: 1, title: 'Actor schema', bpm: 120, fps: 50, width: 800, height: 608,
    blueprints: [{
      id: 'actor-bullet', name: 'Actor bullet', collidable: true,
      visual: { scale: 1.2, scaleSpeed: 0.01, wiggleAmp: 0.2, wiggleFreq: 2, wiggleSquash: true },
      modules: [
        { type: 'Scale', scaleSpeed: 0.01, wiggleAmp: 0.2, wiggleFreq: 2, wiggleSquash: true },
        { type: 'Linear', speed: 2, angle: 90 },
        { type: 'Timeline', steps: [{ atTick: 2, patch: { tint: '#ffffff' } }] },
      ],
    }],
    markers: [{
      id: 'start', name: 'Start', timeSec: 0,
      events: [
        { offsetSec: 0, type: 'spawn', params: { spawn: { blueprintId: 'actor-bullet', x: 400, y: 200 } } },
        { offsetSec: 1, type: 'control', params: { control: { targetTag: 'actor-bullet', action: 'destroy' } } },
      ],
    }],
  }
  assert.doesNotThrow(() => validateProject(project))
})

test('legacy cherry sprite IDs normalize to the shared two-layer Cherry visual', () => {
  const tinted = normalizeBlueprintVisual({ sprite: 'cherry_red', tint: '#123456' })
  assert.equal(tinted.sprite, 'cherry')
  assert.equal(tinted.fillColor, 'rgba(18, 52, 86, 1)')
  const outline = normalizeBlueprintVisual({ sprite: 'cherry_outline_white' })
  assert.equal(outline.sprite, 'cherry')
  assert.equal(outline.fillColor, 'rgba(255, 50, 50, 0)')
  assert.equal(outline.outlineColor, 'rgba(255, 255, 255, 1)')
})

test('project validation ignores legacy tempoMap fields', () => {
  const project = structuredClone(demoTimeline)
  project.tempoMap = [{ invalidLegacyData: true }]
  assert.doesNotThrow(() => validateProject(project))
})

test('background and screen effects are validated and reconstructed deterministically when seeking', () => {
  const project = structuredClone(demoTimeline)
  project.markers[0].events.push(
    {
      offsetSec: 0,
      type: 'bg_effect',
      params: {
        type: 'color', color: '#102030', procedural: 'starfield', scrollX: 0.4,
        beatPulse: 0.8, bgZoom: 1.2, bgAngle: 8, durationSec: 0.5,
      },
    },
    {
      offsetSec: 0,
      type: 'screen_effect',
      params: {
        zoom: 1.8, angle: 12, offsetX: 6, shakeIntensity: 10, shakeDurationSec: 0.4,
        vfx: 'chromatic', vfxIntensity: 0.6, flashColor: '#ffffff', flashDurationSec: 0.5,
        durationSec: 0.5,
      },
    },
  )
  assert.doesNotThrow(() => validateProject(project))
  const engine = new AvoidanceEngine(canvas(), project, () => 0)
  engine.seek(0.1)
  const firstSeek = {
    background: { ...engine.getBackgroundManager().currentConfig },
    camera: [engine.camera.zoom, engine.camera.angle, engine.camera.offsetX, engine.camera.shake],
    flash: engine.camera.flash,
    vfx: [...engine.vfx.effects.entries()].map(([effect, state]) => [effect, state.intensity]),
  }
  assert.equal(firstSeek.background.procedural, 'starfield')
  assert.ok(firstSeek.background.bgZoom > 1)
  assert.ok(firstSeek.camera[0] > 1)
  assert.ok(firstSeek.flash > 0)
  assert.deepEqual(firstSeek.vfx, [['chromatic', 0.6]])

  engine.seek(0.1)
  assert.deepEqual({
    background: engine.getBackgroundManager().currentConfig,
    camera: [engine.camera.zoom, engine.camera.angle, engine.camera.offsetX, engine.camera.shake],
    flash: engine.camera.flash,
    vfx: [...engine.vfx.effects.entries()].map(([effect, state]) => [effect, state.intensity]),
  }, firstSeek)
  engine.dispose()
})

test('legacy emitter events are mirrored into ActorWorld without changing the existing bullet runtime', () => {
  const project = {
    version: 1, title: 'Legacy bridge', bpm: 120, fps: 50, width: 800, height: 608,
    emitterDefs: [{
      id: 'legacy-ring', name: 'Legacy ring', pattern: 'ring', intervalTicks: 10, count: 1, speed: 0,
    }],
    markers: [{
      id: 'start', name: 'Start', timeSec: 0,
      events: [{
        offsetSec: 0, type: 'spawn_emitter',
        params: { emitterDefId: 'legacy-ring', instanceId: 'legacy-instance', emitterClass: 'legacy-tag', x: 400, y: 120 },
      }],
    }],
  }
  const engine = new AvoidanceEngine(canvas(), project, () => 0)
  assert.equal(engine.actorWorld.actors.get('legacy-instance')?.kind, 'emitter')
  assert.equal(engine.actorWorld.actors.get('legacy-instance')?.visible, false)
  engine.tick()
  assert.equal(engine.pool.count, 1)
  assert.ok([...engine.actorWorld.actors.values()].some(actor => actor.kind === 'bullet' && actor.legacyMirror))
  engine.dispose()
})

test('marker jump reconstructs active timeline events and reapplies accumulated initial state', () => {
  const engine = new AvoidanceEngine(canvas(), demoTimeline, () => 0)
  engine.seek(10)
  assert.ok(engine.pool.count > 0)
  engine.seek(17)
  assert.equal(engine.frame, 850)
  assert.ok(engine.pool.count > 0)
  assert.ok(engine.emitters.getInstances().length > 0)
  assert.ok(engine.camera.zoom > demoTimeline.markers[2].initState.cameraZoom)
  assert.equal(engine.player.x, 400)
  engine.dispose()
})

test('seeking rebuilds emitter lifecycle and transitions, while retry preserves world state', () => {
  const project = structuredClone(demoTimeline)
  project.emitterDefs = [{
    id: 'phase-emitter', name: 'Phase emitter', pattern: 'ring', intervalTicks: 1, count: 1, speed: 0,
  }]
  project.markers = [
    {
      id: 'start', name: 'Start', timeSec: 0, initState: {}, events: [{
        offsetSec: 0, type: 'spawn_emitter',
        params: { emitterDefId: 'phase-emitter', instanceId: 'ring-a', emitterClass: 'phase-a', x: 400, y: 120 },
      }],
    },
    {
      id: 'pause', name: 'Pause', timeSec: 1, initState: {}, events: [
        { offsetSec: 0, type: 'modify_emitter', params: { targetClass: 'phase-a', paused: true } },
        { offsetSec: 0, type: 'bg_change', params: { color: '#ffffff', durationSec: 2, easing: 'linear' } },
      ],
    },
    {
      id: 'end', name: 'End', timeSec: 3, initState: {}, events: [{
        offsetSec: 0, type: 'destroy_emitter', params: { targetId: 'ring-a', clearBullets: true },
      }],
    },
  ]
  assert.doesNotThrow(() => validateProject(project))
  const engine = new AvoidanceEngine(canvas(), project, () => 0)
  engine.seek(2)
  assert.equal(engine.emitters.getInstances()[0].paused, true)
  assert.equal(engine.getBackgroundManager().currentConfig.color, '#808080')
  const bulletCount = engine.pool.count
  const frame = engine.frame
  engine.player.x = 200
  engine.player.dead = true
  engine.retry()
  assert.equal(engine.frame, frame)
  assert.equal(engine.player.x, 400)
  assert.equal(engine.player.dead, false)
  assert.equal(engine.pool.count, bulletCount)

  engine.seek(4)
  assert.equal(engine.emitters.getInstances().length, 0)
  assert.equal(engine.pool.count, 0)
  engine.dispose()
})

test('emitter definition references resolve current specs again when seeking', () => {
  const project = structuredClone(demoTimeline)
  project.emitterDefs = [{
    id: 'shared-spiral',
    name: 'Shared Spiral',
    pattern: 'spiral',
    intervalTicks: 5,
    count: 3,
    speed: 2,
    angle: 10,
  }]
  project.markers = [
    {
      id: 'start', name: 'Start', timeSec: 0, events: [{
        offsetSec: 0, type: 'spawn_emitter',
        params: { emitterDefId: 'shared-spiral', instanceId: 'shared-a', x: 100, y: 120, angleOffset: 15 },
      }],
    },
    {
      id: 'next', name: 'Next', timeSec: 1, events: [{
        offsetSec: 0, type: 'spawn_emitter',
        params: { emitterDefId: 'shared-spiral', instanceId: 'shared-b', x: 700, y: 120 },
      }],
    },
  ]
  assert.doesNotThrow(() => validateProject(project))
  const engine = new AvoidanceEngine(canvas(), project, () => 0)
  engine.seek(1.2)
  let instances = engine.emitters.getInstances()
  assert.equal(instances.length, 2)
  assert.equal(instances[0].speed, 2)
  assert.equal(instances[0].angle, 25)
  assert.equal(instances[0].baseX, 100)

  const updated = structuredClone(project)
  updated.emitterDefs[0].speed = 7
  engine.setProject(updated)
  engine.seek(1.2)
  instances = engine.emitters.getInstances()
  assert.equal(instances.length, 2)
  assert.ok(instances.every(instance => instance.speed === 7))
  engine.dispose()
})

test('emitter timeline spans honor duration and targeted destruction', () => {
  const spans = deriveEmitterTimelineSpans([
    { id: 'm0', name: 'Start', timeSec: 0, events: [
      { offsetSec: 0, type: 'spawn_emitter', params: { instanceId: 'short', emitterClass: 'group', durationTicks: 100 } },
    ] },
    { id: 'm1', name: 'Second', timeSec: 1, events: [
      { offsetSec: 0, type: 'spawn_emitter', params: { instanceId: 'long', emitterClass: 'group' } },
    ] },
    { id: 'm2', name: 'Stop', timeSec: 3, events: [
      { offsetSec: 0, type: 'destroy_emitter', params: { targetClass: 'group' } },
    ] },
  ], 5)
  assert.deepEqual(spans.map(({ instanceId, startSec, endSec }) => ({ instanceId, startSec, endSec })), [
    { instanceId: 'short', startSec: 0, endSec: 2 },
    { instanceId: 'long', startSec: 1, endSec: 3 },
  ])
})

test('natural marker entry preserves runtime state unless explicit reset flags are enabled', () => {
  const project = structuredClone(demoTimeline)
  project.emitterDefs = [{
    id: 'single-shot', name: 'Single shot', pattern: 'ring', intervalTicks: 10, count: 1, speed: 0,
  }]
  project.markers[0].timeSec = 0
  project.markers[0].events = [{
    offsetSec: 0, type: 'spawn_emitter',
    params: { emitterDefId: 'single-shot', instanceId: 'single-shot-a', x: 400, y: 100 },
  }]
  project.markers[1].timeSec = 0.1
  project.markers[1].initState = {}
  project.markers[1].events = []
  project.markers[2].timeSec = 0.2
  project.markers[2].initState = { resetBullets: true, resetPlayer: true, playerX: 120, playerY: 300 }
  project.markers[2].events = []
  const engine = new AvoidanceEngine(canvas(), project, () => 0)
  engine.player.x = 222
  engine.player.y = 400
  engine.player.jumps = 1
  engine.player.shoot()
  assert.equal(engine.pool.count, 0)

  for (let i = 0; i < 5; i++) engine.tick()
  assert.equal(engine.markerIndex, 1)
  assert.equal(engine.pool.count, 1)
  assert.equal(engine.player.x, 222)
  assert.equal(engine.player.projectiles.length, 1)

  for (let i = 0; i < 5; i++) engine.tick()
  assert.equal(engine.markerIndex, 2)
  assert.equal(engine.pool.count, 0)
  assert.equal(engine.player.x, 120)
  assert.equal(engine.player.y, 300)
  engine.dispose()
})

test('explicit timeline jumps accumulate only declared camera and background values', () => {
  const project = structuredClone(demoTimeline)
  project.markers[0].initState = {
    background: { type: 'color', color: '#101010' },
    cameraZoom: 1.4,
    cameraAngle: 5,
    bossX: 250,
  }
  project.markers[1].initState = {}
  project.markers[2].initState = { cameraAngle: 20 }
  const engine = new AvoidanceEngine(canvas(), project, () => 0)
  engine.seek(16)
  assert.equal(engine.camera.zoom, 1.4)
  assert.equal(engine.camera.angle, 20)
  assert.deepEqual(engine.getBackgroundManager().currentConfig, project.markers[0].initState.background)
  assert.equal(engine.player.x, 400)
  engine.dispose()

  const partial = structuredClone(demoTimeline)
  partial.markers[1].initState = { resetBullets: false, resetPlayer: false }
  partial.markers[1].events = [{ offsetSec: 0, type: 'bullet_control', params: { action: 'despawn', targetClass: 'phase-a' } }]
  assert.doesNotThrow(() => validateProject(partial))
})

test('bullet classes support targeted acceleration, aiming, despawn, and default tags', () => {
  const pool = new BulletPool()
  const player = new Player()
  player.x = 500
  player.y = 200
  pool.spawn(100, 100, 0, 0, { bulletClass: 'held' })
  pool.spawn(100, 120, 0, 2, { bulletClass: 'other' })
  pool.spawn(100, 140, 0, 2)
  assert.equal(pool.bullets[0].bulletClass, 'held')
  assert.equal(pool.bullets[2].bulletClass, 'default')

  pool.controlBullets({ action: 'accelerate', targetClass: 'held', speed: 0, accel: 0.5, curve: 0 }, player)
  pool.update(player, true)
  assert.ok(pool.bullets[0].x > 100)
  assert.equal(pool.bullets[1].x, 102)

  pool.controlBullets({ action: 'aim_player', targetClass: 'held', speed: 4 }, player)
  assert.equal(Math.round(Math.hypot(pool.bullets[0].vx, pool.bullets[0].vy)), 4)
  assert.ok(pool.bullets[0].vy > 0)
  assert.equal(pool.controlBullets({ action: 'despawn', targetClass: 'other' }, player), 1)
  assert.equal(pool.count, 2)
  assert.equal(pool.despawnParticles.length, 1)
})

test('bullet behavior steps transition deterministically with polar motion', () => {
  const pool = new BulletPool()
  const player = new Player()
  pool.spawn(100, 100, 0, 0, {
    anchorX: 100,
    anchorY: 100,
    radialSpeed: 2,
    behaviorSteps: [{ atTick: 1, radialSpeed: -1, speed: 2, angle: 0, tint: '#ff2a85' }],
  })

  pool.update(player, true)
  assert.equal(pool.bullets[0].x, 102)
  assert.equal(pool.bullets[0].y, 100)
  pool.update(player, true)
  assert.equal(pool.bullets[0].x, 103)
  assert.equal(pool.bullets[0].y, 100)
  assert.equal(pool.bullets[0].radialSpeed, -1)
  assert.equal(pool.bullets[0].tint, '#ff2a85')
})

test('bullets and emitters apply gravity and polar behavior steps on the same tick', () => {
  const bullets = new BulletPool()
  const emitted = new BulletPool()
  const emitters = new EmitterManager()
  const player = new Player()
  const behaviorSteps = [{ atTick: 1, gravity: 1, gravityDirection: 270, radialSpeed: 2, angularSpeed: 90 }]
  bullets.spawn(100, 100, 0, 0, { anchorX: 100, anchorY: 100, behaviorSteps })
  const emitter = emitters.spawn({
    instanceId: 'motion', x: 100, y: 100, anchorX: 100, anchorY: 100,
    pattern: 'stream', count: 1, speed: 0, intervalTicks: 100, behaviorSteps,
  })
  assert.ok(emitter)
  for (let tick = 0; tick < 2; tick++) {
    bullets.update(player, true)
    emitters.update(player, emitted)
  }
  assert.ok(Math.abs(bullets.bullets[0].x - 100) < 1e-8)
  assert.ok(Math.abs(bullets.bullets[0].y - 103) < 1e-8)
  assert.ok(Math.abs(emitter.x - bullets.bullets[0].x) < 1e-8)
  assert.ok(Math.abs(emitter.y - bullets.bullets[0].y) < 1e-8)
})

test('emitter path points interpolate positions on fixed ticks', () => {
  const emitters = new EmitterManager()
  const pool = new BulletPool()
  const player = new Player()
  const emitter = emitters.spawn({
    instanceId: 'path-test',
    x: 0,
    y: 0,
    intervalTicks: 100,
    pattern: 'stream',
    count: 1,
    speed: 0,
    pathPoints: [{ x: 20, y: 10, durationTicks: 2 }],
    behaviorSteps: [{ atTick: 1, speed: 4 }],
  })
  assert.ok(emitter)

  emitters.update(player, pool)
  assert.equal(emitter.x, 10)
  assert.equal(emitter.y, 5)
  emitters.update(player, pool)
  assert.equal(emitter.x, 20)
  assert.equal(emitter.y, 10)
  assert.equal(emitter.speed, 4)
})

test('recursive emitters inherit launch velocity and stay under the 64-instance cap', () => {
  const project = structuredClone(demoTimeline)
  project.emitterDefs = [
    { id: 'child', name: 'Child', pattern: 'stream', intervalTicks: 1, count: 1, speed: 0 },
    {
      id: 'parent', name: 'Parent', pattern: 'ring', intervalTicks: 1, count: 100, speed: 3,
      spawnKind: 'emitter', childEmitterDefId: 'child', childDurationTicks: 20,
    },
  ]
  project.markers = [{
    id: 'start', name: 'Start', timeSec: 0, events: [{
      offsetSec: 0, type: 'spawn_emitter',
      params: { emitterDefId: 'parent', instanceId: 'parent-a', x: 400, y: 200 },
    }],
  }]
  assert.doesNotThrow(() => validateProject(project))
  const engine = new AvoidanceEngine(canvas(), project, () => 0)
  engine.tick()
  const instances = engine.emitters.getInstances()
  assert.equal(instances.length, 64)
  const children = instances.filter(instance => instance.instanceId !== 'parent-a')
  assert.equal(children.length, 63)
  assert.ok(Math.abs(children[0].hspeed - 3) < 1e-8)
  assert.ok(Math.abs(children[25].vspeed - 3) < 1e-8)
  engine.tick()
  assert.equal(engine.pool.count, 63)
  engine.dispose()
})

test('inline emitter fallback defaults interval and emits on its first active tick', () => {
  const manager = new EmitterManager()
  const pool = new BulletPool()
  const player = new Player()
  const emitter = manager.spawn({
    instanceId: 'inline', x: 100, y: 100, pattern: 'stream', count: 1, speed: 0, intervalTicks: 0,
  })
  assert.equal(emitter.intervalTicks, 10)
  assert.equal(emitter.gravityDirection, 270)
  manager.update(player, pool)
  assert.equal(pool.count, 1)

  const moving = manager.spawn({
    instanceId: 'moving', x: 10, y: 100, pattern: 'stream', count: 1, speed: 4, direction: 90, gravity: 1,
  })
  manager.update(player, pool)
  assert.equal(moving.gravityDirection, 270)
  assert.ok(moving.y < 100)

  const falling = new BulletPool()
  falling.spawn(100, 100, 0, 0, { gravity: 1, gravityDirection: 270 })
  falling.update(player, true)
  assert.equal(falling.bullets[0].y, 101)
})

test('engine loops the preview at the selected range and marker sorting is chronological', () => {
  const engine = new AvoidanceEngine(canvas(), demoTimeline, () => 0)
  engine.seek(1.98)
  engine.setLoopRange({ startSec: 1, endSec: 2 })
  engine.tick()
  assert.equal(engine.frame, 50)
  engine.dispose()

  const markers = structuredClone(demoTimeline.markers).reverse()
  assert.deepEqual(sortMarkersByTime(markers).map(marker => marker.timeSec), [0, 8, 16])
})

test('legacy backgrounds normalize to their old color and scroll resets on marker seek', () => {
  const legacy = structuredClone(demoTimeline)
  for (const marker of legacy.markers) delete marker.initState.background
  const normalized = normalizeProjectBackgrounds(legacy)
  assert.deepEqual(normalized.markers[0].initState.background, { type: 'color', color: '#000000' })

  const project = structuredClone(demoTimeline)
  project.markers[0].events.unshift({
    offsetSec: 0.04,
    type: 'bg_change',
    params: { type: 'image', color: '#ffffff', assetId: 'bg_stars', fit: 'tile', scrollX: 0.5 },
  })
  validateProject(project)
  const engine = new AvoidanceEngine(canvas(), project, () => 0)
  engine.seek(0.1)
  assert.equal(engine.getBackgroundManager().currentConfig.assetId, 'bg_stars')
  assert.equal(engine.getBackgroundManager().scrollOffset.x, 2)
  engine.seek(0)
  assert.equal(engine.getBackgroundManager().scrollOffset.x, 0)
  assert.equal(engine.getBackgroundManager().currentConfig.type, 'color')
  engine.dispose()

  const background = new BackgroundManager()
  background.reset({ type: 'image', color: '#ffffff', scrollY: -0.25 })
  background.update()
  assert.equal(background.scrollOffset.y, -0.25)
})

test('player supports two jumps, jump release and floor collision', () => {
  const player = new Player()
  assert.equal(player.update(new Set(['ShiftLeft'])), 'jump')
  assert.equal(player.jumps, 1)
  assert.equal(player.vy, -8.1)
  player.update(new Set())
  assert.ok(player.vy > -4)
  assert.equal(player.update(new Set(['ShiftLeft'])), 'doubleJump')
  assert.equal(player.jumps, 2)
  assert.equal(player.vy, -6.6)
  for (let i = 0; i < 100; i++) player.update(new Set())
  assert.equal(player.jumps, 0)
  assert.equal(player.y, 533)
})

test('placed block surfaces stop the player at floors, ceilings, and walls', () => {
  const floor = new Player()
  floor.x = 100
  floor.y = 228
  floor.vy = 5
  floor.update(new Set(), [{
    id: 'block-floor', x: 80, y: 250, previousY: 250, width: 64, height: 32,
    dx: 0, dy: 0, active: true, alpha: 1, color: '#607d8b',
  }])
  assert.equal(floor.y, 229)
  assert.equal(floor.vy, 0)

  const ceiling = new Player()
  ceiling.x = 100
  ceiling.y = 300
  ceiling.vy = -9
  ceiling.update(new Set(), [{
    id: 'block-ceiling', x: 80, y: 260, previousY: 260, width: 64, height: 32,
    dx: 0, dy: 0, active: true, alpha: 1, color: '#607d8b',
  }])
  assert.equal(ceiling.y, 292)
  assert.equal(ceiling.vy, 0)

  const wall = new Player()
  wall.x = 90
  wall.y = 250
  const wallSurface = [{
    id: 'block-wall', x: 100, y: 240, previousY: 240, width: 32, height: 64,
    dx: 0, dy: 0, active: true, alpha: 1, color: '#607d8b',
  }]
  wall.update(new Set(['ArrowRight']), wallSurface)
  wall.update(new Set(['ArrowRight']), wallSurface)
  assert.equal(wall.x, 94.5)
})

test('player shots are single-trigger, capped at four, and expire after 40 ticks', () => {
  const player = new Player()
  for (let i = 0; i < 4; i++) assert.equal(player.shoot(), true)
  assert.equal(player.shoot(), false)
  assert.equal(player.projectiles.length, 4)
  assert.equal(player.projectiles[0].vx, 16)
  assert.equal(player.projectiles[0].life, 40)
  player.update(new Set())
  assert.equal(player.projectiles[0].x, 428)
  assert.equal(player.projectiles[0].life, 39)
  for (let i = 1; i < 40; i++) player.update(new Set())
  assert.equal(player.projectiles.length, 0)

  player.facing = -1
  assert.equal(player.shoot(), true)
  assert.equal(player.projectiles[0].vx, -16)
  player.kill()
  assert.equal(player.projectiles.length, 0)
  player.reset()
  assert.equal(player.shoot(), true)
  player.reset()
  assert.equal(player.projectiles.length, 0)
})

test('engine plays the shoot callback only when a player shot is accepted', () => {
  const engine = new AvoidanceEngine(canvas(), demoTimeline, () => 0)
  const sounds = []
  engine.onSfx = sound => sounds.push(sound)
  for (let i = 0; i < 4; i++) assert.equal(engine.shootPlayerBullet(), true)
  assert.equal(engine.shootPlayerBullet(), false)
  assert.deepEqual(sounds, ['shoot', 'shoot', 'shoot', 'shoot'])
  engine.seek(8)
  assert.equal(engine.player.projectiles.length, 0)
  engine.dispose()
})

test('SFX assets decode through Web Audio and play as overlapping buffer sources', async () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const originalFetch = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
  const paths = []
  const sources = []
  let gainNode
  class FakeAudioContext {
    state = 'suspended'
    destination = {}
    currentTime = 0
    async resume() { this.state = 'running' }
    async close() { this.state = 'closed' }
    createGain() {
      gainNode = { gain: { value: 1 }, connect() {} }
      return gainNode
    }
    decodeAudioData(bytes) { return Promise.resolve({ byteLength: bytes.byteLength }) }
    createBufferSource() {
      const source = { buffer: null, onended: null, connect() {}, disconnect() {}, start() {} }
      sources.push(source)
      return source
    }
  }
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { AudioContext: FakeAudioContext },
  })
  Object.defineProperty(globalThis, 'fetch', {
    configurable: true,
    value: async path => {
      paths.push(path)
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) }
    },
  })
  try {
    const sfx = new SfxManager()
    await sfx.preload()
    assert.equal(await sfx.play('jump'), true)
    assert.equal(await sfx.play('shoot'), true)
    assert.deepEqual(paths, [
      '/assets/audio/sndJump.wav',
      '/assets/audio/sndDJump.wav',
      '/assets/audio/sndShoot.wav',
    ])
    assert.equal(sources.length, 2)
    sfx.setVolume(0.25)
    assert.equal(gainNode.gain.value, 0.25)
    sfx.setMuted(true)
    assert.equal(gainNode.gain.value, 0)
    assert.equal(await sfx.play('doubleJump'), false)
    assert.equal(sources.length, 2)
    sfx.dispose()
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow)
    else delete globalThis.window
    if (originalFetch) Object.defineProperty(globalThis, 'fetch', originalFetch)
    else delete globalThis.fetch
  }
})

test('audio timeline decodes waveform without running automatic music analysis', async () => {
  const originalAudioContext = Object.getOwnPropertyDescriptor(globalThis, 'AudioContext')
  const samples = new Float32Array(40_000)
  let context
  let source
  class FakeAudioContext {
    destination = {}
    currentTime = 0
    constructor() { context = this }
    async resume() {}
    async close() {}
    createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} } }
    createBufferSource() {
      source = { buffer: null, playbackRate: { value: 1 }, connect() {}, start() {}, stop() {}, disconnect() {} }
      return source
    }
    async decodeAudioData() {
      return {
        sampleRate: 8_000,
        length: samples.length,
        duration: samples.length / 8_000,
        numberOfChannels: 1,
        getChannelData: () => samples,
      }
    }
  }
  Object.defineProperty(globalThis, 'AudioContext', { configurable: true, value: FakeAudioContext })
  try {
    const timeline = new AudioTimeline()
    const phases = []
    const progresses = []
    timeline.subscribe(status => {
      phases.push(status.loadPhase)
      progresses.push(status.analyzeProgress)
    })
    assert.equal(await timeline.load(new Blob([new Uint8Array([1])]), 'track.wav'), true)
    assert.equal(timeline.loadPhase, 'ready')
    assert.ok(phases.includes('decoding'))
    assert.ok(!phases.includes('analyzing'))
    assert.deepEqual(progresses, [0, 100])
    assert.equal(timeline.musicAnalysis, null)
    await timeline.setLoopRange({ startSec: 1, endSec: 2 })
    await timeline.play()
    assert.equal(source.loop, true)
    assert.equal(source.loopStart, 1)
    assert.equal(source.loopEnd, 2)
    context.currentTime = 3.1
    assert.ok(Math.abs(timeline.currentTime - 1.1) < 1e-8)
    timeline.dispose()
  } finally {
    if (originalAudioContext) Object.defineProperty(globalThis, 'AudioContext', originalAudioContext)
    else delete globalThis.AudioContext
  }
})

test('laser warning lasts 20 ticks before the beam can kill', () => {
  const pool = new BulletPool()
  const player = new Player()
  pool.lasers.push({ x: player.x, y: 0, angle: Math.PI / 2, width: 20, age: 0, duration: 10 })
  for (let i = 0; i < 20; i++) pool.update(player, false)
  assert.equal(player.dead, false)
  pool.update(player, false)
  assert.equal(player.dead, true)
})

test('bullet collision follows the configured rectangle, ellipse, and diamond masks', () => {
  const sprites = new SpriteManager()
  sprites.setMask('player_idle', {
    originX: 5.5, originY: 21, shape: 'rectangle',
    bboxLeft: 0, bboxRight: 11, bboxTop: 0, bboxBottom: 21,
  })
  const bulletMask = {
    originX: 5, originY: 5,
    bboxLeft: 0, bboxRight: 10, bboxTop: 0, bboxBottom: 10,
  }
  for (const [shape, shouldHit] of [['ellipse', false], ['diamond', false], ['rectangle', true]]) {
    sprites.setMask('cherry', { ...bulletMask, shape })
    const player = new Player()
    const pool = new BulletPool()
    pool.spawn(390, 529, 0, 0)
    pool.update(player, false, sprites)
    assert.equal(player.dead, shouldHit, `${shape} mask collision`)
  }
})

test('pool handles 2,000 bullets and reports exhaustion', () => {
  const pool = new BulletPool()
  let warnings = 0
  pool.onFull = () => warnings++
  for (let i = 0; i < 2000; i++) pool.spawn(400, 200, 0, 0)
  pool.update(new Player(), true)
  assert.equal(pool.count, 2000)
  for (let i = 0; i < 4002; i++) pool.spawn(400, 200, 0, 0)
  assert.equal(pool.count, 6000)
  assert.equal(warnings, 1)
  pool.clear()
  assert.equal(pool.count, 0)
})

test('bullet acceleration and curvature advance in fixed ticks', () => {
  const pool = new BulletPool()
  pool.spawn(400, 200, 0, 2, { accel: 0.5, curve: 10 })
  pool.update(new Player(), true)
  const bullet = pool.bullets.find(item => item.active)
  assert.ok(Math.abs(Math.hypot(bullet.vx, bullet.vy) - 2.5) < 1e-8)
  assert.ok(Math.abs(Math.atan2(bullet.vy, bullet.vx) - Math.PI / 18) < 1e-8)
})

test('bullets support wave motion, finite wall bounces, freeze/resume, and splitting', () => {
  const pool = new BulletPool()
  const player = new Player()
  pool.spawn(100, 100, 0, 2, { waveAmp: 10, waveFreq: Math.PI / 2 })
  pool.update(player, true)
  assert.equal(pool.bullets[0].x, 102)
  assert.ok(Math.abs(pool.bullets[0].y - 110) < 1e-8)

  pool.clear()
  pool.spawn(799, 100, 0, 2, { bounceCount: 1 })
  pool.update(player, true)
  assert.equal(pool.bullets[0].x, 800)
  assert.equal(pool.bullets[0].vx, -2)
  assert.equal(pool.bullets[0].bounceCount, 0)

  pool.clear()
  pool.spawn(100, 100, 0, 2, { bulletClass: 'hold' })
  pool.controlBullets({ action: 'freeze', targetClass: 'hold' }, player)
  pool.update(player, true)
  assert.equal(pool.bullets[0].x, 100)
  pool.controlBullets({ action: 'resume', targetClass: 'hold' }, player)
  pool.update(player, true)
  assert.equal(pool.bullets[0].x, 102)

  pool.clear()
  pool.spawn(100, 100, 0, 2, { splitAfterTicks: 1, splitCount: 4, splitSpeed: 3, splitSprite: 'star' })
  pool.update(player, true)
  assert.equal(pool.count, 4)
  assert.ok(pool.bullets.filter(bullet => bullet.active).every(bullet => bullet.sprite === 'star'))

  pool.clear()
  pool.spawn(100, 100, 0, 2, { splitCount: 3, bulletClass: 'burst' })
  pool.controlBullets({ action: 'split_now', targetClass: 'burst' }, player)
  assert.equal(pool.count, 3)
})

test('platforms patrol, blink, and carry the player on landing', () => {
  const platforms = new PlatformManager()
  platforms.apply({
    action: 'spawn', platformId: 'moving', x: 100, y: 300, width: 200,
    vx: 1, patrolDistX: 2, blinkPeriodTicks: 10,
  })
  const player = new Player()
  player.reset(150, 260)
  for (let tick = 0; tick < 30; tick++) {
    platforms.update()
    player.update(new Set(), platforms.getSurfaces())
  }
  assert.equal(player.y, 279)
  assert.equal(player.jumps, 0)
  assert.equal(player.standingPlatformId, 'moving')
  assert.ok(platforms.getSurfaces()[0].x <= 102)

  while (platforms.getSurfaces()[0].active) platforms.update()
  assert.equal(platforms.getSurfaces()[0].active, false)
  platforms.apply({ action: 'clear', platformId: 'moving' })
  platforms.update()
  assert.equal(platforms.getSurfaces().length, 0)
})

test('camera pulse zoom eases back to its base zoom', () => {
  const camera = new CameraFX()
  camera.reset({ cameraZoom: 1, cameraAngle: 0 })
  camera.camera(1, 0, 50, 0, 1.08, 0)
  const scales = []
  const context = { translate() {}, rotate() {}, scale: (x, y) => scales.push([x, y]) }
  camera.apply(context, 0)
  assert.ok(Math.abs(scales[0][0] - 1.08) < 1e-8)
  for (let tick = 0; tick < 12; tick++) camera.update()
  camera.apply(context, 13)
  assert.ok(Math.abs(scales[1][0] - 1) < 1e-8)
})

test('project validation rejects duplicate frames and malformed parameters', () => {
  const project = structuredClone(demoTimeline)
  validateProject(project)
  project.markers[0].events = [
    { offsetSec: 0, type: 'spawn_emitter', params: { emitterDefId: 'demo-ring', instanceId: 'validation-a', x: 400, y: 120, sprite: 'orb' } },
    { offsetSec: 0.5, type: 'vfx_change', params: { effect: 'spotlight', active: true, intensity: 0.8, durationSec: 1 } },
    { offsetSec: 1, type: 'platform', params: { action: 'spawn', x: 120, y: 380, width: 180, vx: 1, patrolDistX: 40, blinkPeriodTicks: 400 } },
  ]
  assert.doesNotThrow(() => validateProject(project))
  project.markers[0].events[0].params.sprite = 'triangle'
  assert.throws(() => validateProject(project), /탄종/)
  project.markers[0].events = [{ offsetSec: 0, type: 'ring', params: { sprite: 'cherry' } }]
  assert.throws(() => validateProject(project), /이벤트 형식/)
  project.markers[0].events = [{
    offsetSec: 0, type: 'spawn_emitter',
    params: { emitterDefId: 'demo-ring', instanceId: 'validation-a', x: 400, y: 120 },
  }]
  project.markers[1].timeSec = 0.001
  assert.throws(() => validateProject(project), /프레임/)
  project.markers[1].timeSec = 8
  project.markers[0].events[0].params.speed = 'fast'
  assert.throws(() => validateProject(project), /speed/)
  project.markers[0].events[0].params.speed = 2
  project.spriteMasks = { cherry: { originX: 2, originY: 2, shape: 'ellipse', bboxLeft: 0, bboxRight: 4, bboxTop: 0, bboxBottom: 4 } }
  validateProject(project)
  project.spriteMasks.cherry.shape = 'triangle'
  assert.throws(() => validateProject(project), /마스크/)
})

test('project validation accepts complete concept storyboards and rejects malformed scenes', () => {
  const project = structuredClone(demoTimeline)
  project.concept = {
    title: '고장 난 흑백 시계탑',
    audioImpression: '낮은 신스와 짧은 드럼 브레이크가 점점 고조됩니다.',
    colorPalette: ['#111111', '#f8fafc', '#f43f5e'],
    allowedSprites: ['orb', 'needle'],
    vfxDirection: '절제된 비네트와 드랍 순간의 색 반전',
    forbiddenRules: ['원색 네온 금지'],
    hookScene: { timeSec: 24, description: '시계 문자판이 붉은 파편으로 터집니다.' },
    scenes: [{
      id: 'intro',
      name: '멈춘 초침',
      startSec: 0,
      endSec: 8,
      color: '#111111',
      intensity: 'low',
      visualImage: '검은 시계판 위에 은빛 궤적이 멈춰 있습니다.',
      playerChoreography: '좌우 유도 후 더블점프로 파도를 넘깁니다.',
      motifNote: '느린 needle 고리',
    }],
  }
  assert.doesNotThrow(() => validateProject(project))
  project.concept.scenes[0].intensity = 'extreme'
  assert.throws(() => validateProject(project), /장면/)
  project.concept.scenes[0].intensity = 'high'
  project.concept.colorPalette[0] = 'red'
  assert.throws(() => validateProject(project), /컨셉/)
})

test('project validation checks emitter definitions and referenced IDs', () => {
  const project = structuredClone(demoTimeline)
  project.emitterDefs = [{
    id: 'shared-ring',
    name: 'Shared Ring',
    pattern: 'ring',
    intervalTicks: 12,
    count: 16,
    speed: 2,
  }]
  project.markers = [{ id: 'start', name: 'Start', timeSec: 0, events: [] }]
  project.markers[0].events = [{
    offsetSec: 0,
    type: 'spawn_emitter',
    params: { emitterDefId: 'shared-ring', instanceId: 'ring-a', x: 400, y: 120 },
  }]
  assert.doesNotThrow(() => validateProject(project))
  project.markers[0].events[0].params.emitterDefId = 'missing'
  assert.throws(() => validateProject(project), /spawn_emitter/)
  project.markers[0].events = [{ offsetSec: 0, type: 'ring', params: {} }]
  assert.throws(() => validateProject(project), /이벤트 형식/)
})

test('music analyzer estimates beat grid and extracts bounded sections and band onsets', async () => {
  const sampleRate = 8_000
  const samples = new Float32Array(sampleRate * 10)
  for (let beat = 0; beat < 20; beat++) {
    const start = beat * sampleRate / 2
    for (let index = start; index < start + 320; index++) {
      samples[index] = 0.8 * Math.sin(2 * Math.PI * 100 * index / sampleRate)
    }
  }
  const buffer = {
    sampleRate,
    length: samples.length,
    duration: 10,
    numberOfChannels: 1,
    getChannelData: () => samples,
  }
  const analysis = await MusicAnalyzer.analyze(buffer)
  assert.ok(analysis.bpm >= 115 && analysis.bpm <= 125, `estimated ${analysis.bpm} BPM`)
  assert.ok(analysis.beatSec > 0)
  assert.ok(analysis.beats.length >= 18)
  assert.ok(analysis.downbeats.length >= 4)
  assert.ok(analysis.sections.length > 0)
  assert.ok(analysis.sections.every(section => section.avgEnergy >= 0 && section.avgEnergy <= 1))
  assert.ok(analysis.onsets.some(onset => onset.band === 'low' && onset.strength > 0))
})

test('music analyzer detects silence breaks and sustained tones by frequency band', async () => {
  const sampleRate = 8_000
  const samples = new Float32Array(sampleRate * 2)
  for (let index = 0; index < samples.length; index++) {
    const time = index / sampleRate
    if (time < 0.8 || time >= 1.2) samples[index] = 0.7 * Math.sin(2 * Math.PI * 440 * time)
  }
  const analysis = await MusicAnalyzer.analyzeChannels([samples], sampleRate, 2)

  assert.ok(analysis.silences.some(segment => segment.startSec <= 0.8 && segment.endSec >= 1.1 && segment.durationSec >= 0.25))
  assert.ok(analysis.sustains.some(segment => segment.band === 'mid' && segment.endSec - segment.startSec >= 0.6))
})
