import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

let server
let normalizeUpsertMarkerArgs, mergeBlueprintPatch, runDirectorTools, avoidanceTools, directorSystemInstruction, formatTime

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
  })
  ;({ normalizeUpsertMarkerArgs, mergeBlueprintPatch, runDirectorTools, avoidanceTools, directorSystemInstruction } = await server.ssrLoadModule('/src/ai/avoidanceTools.ts'))
  ;({ formatTime } = await server.ssrLoadModule('/src/utils/time.ts'))
})

after(async () => {
  await server?.close()
})

const existingMarker = {
  id: 'm02',
  name: 'Build-up',
  timeSec: 12,
  color: '#38bdf8',
  initState: { bgColor: '#112233', cameraZoom: 1.1, cameraAngle: 5, bossX: 410, bossY: 170 },
  events: [{ delayTicks: 50, type: 'spawn_emitter', params: { emitterDefId: 'ring-def' } }],
}

test('upsert normalization merges existing state and fills partial event defaults', () => {
  const marker = normalizeUpsertMarkerArgs({
    markerId: 'm02',
    timeSec: '12.5',
    initState: { cameraZoom: 1.2 },
    events: [{ type: 'spawn_emitter', params: { emitterDefId: 'ring-def' } }],
  }, [existingMarker], 3)

  assert.equal(marker.timeSec, 12.5)
  assert.equal(marker.color, '#38bdf8')
  assert.deepEqual(marker.initState, {
    bgColor: '#112233',
    cameraZoom: 1.2,
    cameraAngle: 5,
    bossX: 410,
    bossY: 170,
  })
  assert.deepEqual(marker.events, [{ type: 'spawn_emitter', params: { emitterDefId: 'ring-def' }, delayTicks: 0 }])
})

test('upsert normalization preserves omitted existing values and defaults omitted events', () => {
  const marker = normalizeUpsertMarkerArgs({ markerId: 'm02' }, [existingMarker], 3)

  assert.equal(marker.name, 'Build-up')
  assert.equal(marker.timeSec, 12)
  assert.deepEqual(marker.initState, existingMarker.initState)
  assert.deepEqual(marker.events, existingMarker.events)
})

test('partial AI edits preserve nested background settings and allow explicit resets', () => {
  const background = { type: 'image', color: '#112233', assetId: 'stars', scrollX: 0.3 }
  const existing = { ...existingMarker, initState: { ...existingMarker.initState, background } }
  const edited = normalizeUpsertMarkerArgs({
    markerId: existing.id, initState: { background: { scrollX: 0 }, bgColor: '#ccddee' },
  }, [existing], 0)
  assert.deepEqual(edited.initState.background, { ...background, scrollX: 0, color: '#ccddee' })
  assert.equal(existing.initState.background.scrollX, 0.3)
  assert.equal(edited.initState.bossX, 410)
  const reset = normalizeUpsertMarkerArgs({
    markerId: existing.id, replaceInitState: true, initState: { resetPlayer: false }, events: [],
  }, [existing], 0)
  assert.deepEqual(reset.initState, { resetPlayer: false })
  assert.deepEqual(reset.events, [])
  assert.throws(() => normalizeUpsertMarkerArgs({ initState: { background: null } }, [existing], 0), /background/)
})

test('normalization converts legacy event timings and applies control defaults without mutating input', () => {
  const events = [
    { offsetSec: 1, type: 'control', control: { action: 'morph_block_layout', targetLayoutId: 'map' } },
    { delaySec: 0.2, type: 'screen_effect', params: { shakeIntensity: 2 } },
    { delayTicks: 4, offsetSec: 1, type: 'reset_scene' },
  ]
  const original = structuredClone(events)
  const edited = normalizeUpsertMarkerArgs({ events }, [], 0)
  assert.deepEqual(edited.events.map(event => event.delayTicks), [50, 10, 4])
  assert.equal(edited.events[0].control.durationTicks, 50)
  assert.ok(edited.events.every(event => !('offsetSec' in event) && !('delaySec' in event)))
  assert.deepEqual(events, original)
  assert.throws(() => normalizeUpsertMarkerArgs({
    events: [{ type: 'control', control: { action: 'tween_transform', durationTicks: 0 } }],
  }, [], 0), /durationTicks/)
})

test('patching a blueprint leaves unrelated visuals, modules and emitter options intact', () => {
  const original = {
    id: 'beam', name: 'Beam', visual: { sprite: 'cherry', scale: 1.5 },
    modules: [{ type: 'Linear', speed: 1 }],
    emitters: [{ id: 'burst', spawnBlueprintId: 'orb', intervalTicks: 20, count: 5, speed: 2 }],
  }
  const edited = mergeBlueprintPatch({
    id: 'beam', visual: { scale: 2 }, emitters: [{ id: 'burst', speed: 3 }],
  }, [original])
  assert.deepEqual(edited.visual, { sprite: 'cherry', scale: 2 })
  assert.deepEqual(edited.modules, original.modules)
  assert.deepEqual(edited.emitters, [{ ...original.emitters[0], speed: 3 }])
  edited.modules[0].speed = 4
  assert.equal(original.modules[0].speed, 1)
  assert.deepEqual(mergeBlueprintPatch({ id: 'beam', emitters: [] }, [original]).emitters, [])
  assert.throws(() => mergeBlueprintPatch({ id: 'missing' }, [original]), /modules/)
})

test('director runs dependent calls in order and never edits after project cancellation', async () => {
  const calls = [{ name: 'upsert_blueprint' }, { name: 'upsert_markers' }]
  const log = []
  const controller = new AbortController()
  await runDirectorTools(calls, async ({ name }) => {
    log.push(name)
    await Promise.resolve()
    log.push('done')
  }, controller.signal)
  assert.deepEqual(log, ['upsert_blueprint', 'done', 'upsert_markers', 'done'])
  log.length = 0
  await assert.rejects(runDirectorTools(calls, async ({ name }) => {
    log.push(name)
    await Promise.resolve()
    controller.abort()
  }, controller.signal), { name: 'AbortError' })
  assert.deepEqual(log, ['upsert_blueprint'])
  await assert.rejects(runDirectorTools(calls, async () => log.push('edited'), controller.signal), { name: 'AbortError' })
  assert.deepEqual(log, ['upsert_blueprint'])
})

test('upsert normalization generates a missing ID and falls back from an invalid time', () => {
  const marker = normalizeUpsertMarkerArgs({ markerId: '', timeSec: 'invalid' }, [], 5.4)

  assert.match(marker.id, /^M\d{4}(?:-\d+)?$/)
  assert.equal(marker.timeSec, 5.4)
  assert.deepEqual(marker.events, [])
})

test('upsert normalization rejects direct bullet events and emitter placements without a definition', () => {
  assert.throws(() => normalizeUpsertMarkerArgs({
    markerId: 'm02',
    events: [{ type: 'ring', params: { count: 8 } }],
  }, [existingMarker], 3), /지원하는 이벤트 타입/)
  assert.throws(() => normalizeUpsertMarkerArgs({
    markerId: 'm02',
    events: [{ type: 'spawn_emitter', params: { count: 8 } }],
  }, [existingMarker], 3), /upsert_blueprint/)
})

test('director exposes one array-based read and upsert tool and a concise prompt', () => {
  const names = avoidanceTools.map(tool => tool.name)
  assert.equal(names.filter(name => name === 'read_markers').length, 1)
  assert.equal(names.filter(name => name === 'upsert_markers').length, 1)
  for (const oldName of ['read_marker', 'upsert_marker', 'batch_upsert_markers']) {
    assert.ok(!names.includes(oldName))
  }
  for (const [name, field] of [['read_markers', 'markerIds'], ['upsert_markers', 'markers']]) {
    const schema = avoidanceTools.find(tool => tool.name === name).parametersJsonSchema
    assert.ok(schema.required.includes(field))
    assert.equal(schema.properties[field].type, 'array')
    assert.equal(schema.properties[field].minItems, 1)
  }
  assert.ok(directorSystemInstruction.length <= 7581 * 0.7)
})

test('director exposes blueprint composition tools and normalizes modern actor events', () => {
  const names = avoidanceTools.map(tool => tool.name)
  assert.ok(names.includes('upsert_blueprint'))
  assert.ok(names.includes('delete_blueprint'))
  assert.ok(!names.includes('upsert_emitter_def'))
  const blueprintSchema = avoidanceTools.find(tool => tool.name === 'upsert_blueprint').parametersJsonSchema
  assert.ok(blueprintSchema.required.includes('blueprint'))
  assert.ok(blueprintSchema.properties.blueprint.required.includes('id'))
  const blueprintProperties = blueprintSchema.properties.blueprint.properties
  assert.equal(blueprintProperties.modules.type, 'array')
  assert.ok(blueprintProperties.spinSpeed)
  assert.ok(blueprintProperties.spinRandomSign)
  assert.ok(blueprintProperties.bounceDelayTicks)
  const emitter = blueprintProperties.emitters.items.properties
  for (const field of ['id', 'enabled', 'spawnBlueprintId', 'emitCount', 'attachToParent', 'coordinateLayoutId', 'arrivalTicks']) {
    assert.ok(emitter[field], `missing emitter field: ${field}`)
  }
  assert.deepEqual(emitter.mode.enum, ['normal', 'layout'])
  assert.deepEqual(emitter.layoutSpeedMode.enum, ['fixed', 'arrival_ticks'])
  for (const removed of ['emitOnceOnSpawn', 'armLayout', 'customOffsets']) {
    assert.ok(!(removed in emitter))
  }
  const visualSchema = blueprintSchema.properties.blueprint.properties.visual.properties
  assert.equal(visualSchema.sprite.type, 'string')
  assert.match(visualSchema.sprite.description, /cherry/)
  assert.equal(visualSchema.sprite.enum, undefined, 'the sprite registry also accepts custom asset IDs')
  assert.ok(visualSchema.fillColor)
  assert.ok(visualSchema.outlineColor)

  const marker = normalizeUpsertMarkerArgs({
    markerId: 'm02',
    events: [
      { type: 'spawn', params: { spawn: { blueprintId: 'bullet', x: 120, y: 80, tag: 'wave' } } },
      { type: 'control', params: { control: { targetTag: 'wave', action: 'freeze' } } },
      { type: 'reset_scene', params: {} },
    ],
  }, [existingMarker], 3)
  assert.deepEqual(marker.events.map(event => event.type), ['spawn', 'control', 'reset_scene'])
  assert.match(directorSystemInstruction, /ProjectConcept/)
  assert.match(directorSystemInstruction, /upsert_blueprint/)
  assert.match(directorSystemInstruction, /visual\.fillColor/)
  assert.match(directorSystemInstruction, /visual\.outlineColor/)
})

test('AI marker tools accept bg_effect and screen_effect and describe the new object terminology', () => {
  const markerSchema = avoidanceTools.find(tool => tool.name === 'upsert_markers').parametersJsonSchema
  const eventSchema = markerSchema.properties.markers.items.properties.events.items
  const paramsSchema = eventSchema.properties.params.properties
  assert.ok(eventSchema.properties.type.enum.includes('bg_effect'))
  assert.ok(eventSchema.properties.type.enum.includes('screen_effect'))
  assert.ok(eventSchema.properties.type.enum.includes('set_emitter'))
  for (const field of ['targetBlueprintId', 'targetInstanceId', 'emitterId', 'applyScope', 'intervalTicks', 'count', 'speed', 'angleOffset', 'spreadDeg', 'spawnBlueprintId', 'override_intervalTicks', 'override_count', 'override_speed', 'override_angleOffset', 'override_spreadDeg', 'override_spawnBlueprintId']) {
    assert.ok(paramsSchema[field], `missing set_emitter parameter schema: ${field}`)
  }
  for (const field of ['imageId', 'procedural', 'beatPulse', 'bgZoom', 'bgAngle', 'shakeIntensity', 'vfx', 'flashColor']) {
    assert.ok(paramsSchema[field], `missing AI event parameter schema: ${field}`)
  }
  assert.deepEqual(
    normalizeUpsertMarkerArgs({
      markerId: 'm02',
      events: [
        { type: 'bg_effect', params: { procedural: 'pulse_rings', beatPulse: 0.7 } },
        { type: 'screen_effect', params: { zoom: 1.2, vfx: 'vignette', shakeIntensity: 4 } },
      ],
    }, [existingMarker], 3).events.map(event => event.type),
    ['bg_effect', 'screen_effect'],
  )
  assert.match(directorSystemInstruction, /오브젝트\(Object\)/)
  assert.match(directorSystemInstruction, /bg_effect/)
  assert.match(directorSystemInstruction, /screen_effect/)
})

test('time formatting preserves millisecond, centisecond and compact displays', () => {
  assert.equal(formatTime(61.2349), '01:01.234')
  assert.equal(formatTime(61.2349, 2), '01:01.23')
  assert.equal(formatTime(61.2349, 0), '1:01')
  assert.equal(formatTime(-1), '00:00.000')
})
