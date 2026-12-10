import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

let server
let normalizeUpsertMarkerArgs, avoidanceTools, directorSystemInstruction, formatTime

before(async () => {
  server = await createServer({ server: { middlewareMode: true }, appType: 'custom' })
  ;({ normalizeUpsertMarkerArgs, avoidanceTools, directorSystemInstruction } = await server.ssrLoadModule('/src/ai/avoidanceTools.ts'))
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
  events: [{ offsetSec: 1, type: 'spawn_emitter', params: { emitterDefId: 'ring-def' } }],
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
  assert.deepEqual(marker.events, [{ type: 'spawn_emitter', params: { emitterDefId: 'ring-def' }, offsetSec: 0 }])
})

test('upsert normalization preserves omitted existing values and defaults omitted events', () => {
  const marker = normalizeUpsertMarkerArgs({ markerId: 'm02' }, [existingMarker], 3)

  assert.equal(marker.name, 'Build-up')
  assert.equal(marker.timeSec, 12)
  assert.deepEqual(marker.initState, existingMarker.initState)
  assert.deepEqual(marker.events, existingMarker.events)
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
  }, [existingMarker], 3), /upsert_emitter_def/)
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
  assert.ok(blueprintSchema.properties.blueprint.required.includes('modules'))
  const blueprintProperties = blueprintSchema.properties.blueprint.properties
  assert.ok(blueprintProperties.spinSpeed)
  assert.ok(blueprintProperties.spinRandomSign)
  assert.ok(blueprintProperties.bounceDelayTicks)
  assert.ok(blueprintProperties.emitter.properties.attachToParent)
  assert.ok(blueprintProperties.emitter.properties.emitOnceOnSpawn)
  assert.ok(blueprintProperties.emitter.properties.armLayout.properties.startRadius)
  assert.ok(blueprintProperties.emitter.properties.customOffsets.properties.points.items.properties.dx)
  assert.ok(blueprintProperties.emitters.items.properties.id)
  assert.ok(blueprintProperties.emitters.items.properties.enabled)
  assert.ok(blueprintProperties.emitters.items.properties.customOffsets.properties.rotateWithParent)
  const visualSchema = blueprintSchema.properties.blueprint.properties.visual.properties
  assert.ok(visualSchema.sprite.enum.includes('cherry'))
  for (const sprite of ['cherry_glow_cyan', 'cherry_red', 'cherry_outline_white']) {
    assert.ok(!visualSchema.sprite.enum.includes(sprite))
  }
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
