import type { FunctionCall, FunctionDeclaration } from '@google/genai'
import type { EntityBlueprint } from '../types/blueprint'
import type { EventType, TimelineEvent, TimelineInitState, TimelineMarker } from '../types/timeline'
import { isNumberOrRange } from '../types/randomRange'

const objectSchema = <T extends Record<string, unknown>>(properties: T, required: string[] = []) => ({
  type: 'object',
  properties,
  ...(required.length ? { required } : {}),
})
const numberSchema = { type: 'number' }
const numberOrRangeSchema = {
  anyOf: [
    numberSchema,
    objectSchema({ min: numberSchema, max: numberSchema, random: { type: 'boolean' } }, ['min', 'max']),
  ],
}
const stringSchema = { type: 'string' }
const bulletSpriteSchema = {
  type: 'string',
  description: '프로젝트의 스프라이트 ID를 지정하세요. 기본 체리는 cherry, 보이지 않는 발사기는 none입니다.',
}
const eventTypeSchema = {
  type: 'string',
  enum: [
    'spawn_emitter', 'modify_emitter', 'destroy_emitter', 'set_emitter', 'bullet_control', 'bg_change', 'camera_change',
    'vfx_change', 'bg_effect', 'screen_effect', 'platform', 'flash', 'spawn', 'control', 'reset_scene',
  ],
}
const upsertEventTypes = new Set<EventType>([
  'spawn_emitter', 'modify_emitter', 'destroy_emitter', 'set_emitter', 'bullet_control', 'bg_change', 'camera_change',
  'vfx_change', 'bg_effect', 'screen_effect', 'platform', 'flash', 'spawn', 'control', 'reset_scene',
])

const receivedValue = (value: unknown) => {
  if (value === undefined) return '<누락>'
  try { return JSON.stringify(value) ?? String(value) }
  catch { return String(value) }
}

const upsertFieldError = (field: string, value: unknown, detail: string) =>
  new Error(`upsert_markers.${field}: ${detail} (받은 값: ${receivedValue(value)})`)

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const parseNumber = (value: unknown) => {
  if (typeof value === 'number') return value
  if (typeof value === 'string' && value.trim()) return Number(value)
  return Number.NaN
}

// Calls from one response may depend on earlier edits (e.g. create then spawn).
export async function runDirectorTools<T>(
  calls: FunctionCall[],
  execute: (call: FunctionCall) => Promise<T>,
  signal: AbortSignal,
) {
  const results: T[] = []
  for (const call of calls) {
    signal.throwIfAborted()
    results.push(await execute(call))
  }
  signal.throwIfAborted()
  return results
}

// AI fields are a patch. Explicit arrays replace their contents, while omitted
// fields and nested settings survive edits to the same object.
export function mergeBlueprintPatch(patch: EntityBlueprint, blueprints: EntityBlueprint[]): EntityBlueprint {
  const previous = blueprints.find(item => item.id === patch.id)
  if (!previous && (typeof patch.name !== 'string' || !patch.name.trim() || !Array.isArray(patch.modules))) {
    throw new Error('새 오브젝트에는 name 및 modules 배열이 필요합니다.')
  }
  const next = { ...previous, ...patch }
  if (previous) {
    if (patch.visual) next.visual = { ...previous.visual, ...patch.visual }
    if (patch.bounce) next.bounce = { ...previous.bounce, ...patch.bounce }
    if (patch.speedPulse) next.speedPulse = { ...previous.speedPulse, ...patch.speedPulse }
    if (patch.emitters) {
      next.emitters = patch.emitters.map(emitter => ({
        ...previous.emitters?.find(item => item.id === emitter.id),
        ...emitter,
      }))
    } else if (patch.emitter) {
      delete next.emitters
    }
  }
  // normalizeBlueprintEmitters cleans legacy fields in place.
  return structuredClone(next)
}

function mergeInitialState(previous: TimelineInitState | undefined, patch: Record<string, unknown>) {
  if (patch.background !== undefined && !isRecord(patch.background)) {
    throw upsertFieldError('initState.background', patch.background, '객체여야 합니다.')
  }
  const next: TimelineInitState = { ...previous, ...patch }
  if (previous?.background) {
    next.background = {
      ...previous.background,
      ...(typeof patch.bgColor === 'string' ? { color: patch.bgColor } : {}),
      ...patch.background,
    }
  }
  if (next.background?.color && next.bgColor !== undefined) next.bgColor = next.background.color
  return next
}

export function normalizeUpsertMarkerArgs(
  value: unknown,
  markers: TimelineMarker[],
  currentPlayheadSec: number,
): TimelineMarker {
  if (!isRecord(value)) throw upsertFieldError('arguments', value, '마커 인자는 객체여야 합니다.')

  const rawId = value.markerId ?? value.id
  if (rawId !== undefined && typeof rawId !== 'string') {
    throw upsertFieldError('markerId', rawId, '문자열이어야 합니다.')
  }
  const markerId = typeof rawId === 'string' ? rawId.trim() : ''
  const existing = markerId ? markers.find(marker => marker.id === markerId) : undefined
  let id = markerId || `M${Date.now().toString().slice(-4)}`
  let suffix = 1
  while (!markerId && markers.some(marker => marker.id === id)) {
    id = `M${Date.now().toString().slice(-4)}-${suffix++}`
  }

  const parsedTime = parseNumber(value.timeSec)
  const fallbackTime = existing?.timeSec ?? (Number.isFinite(currentPlayheadSec) ? currentPlayheadSec : 0)
  const timeSec = Math.max(0, Number.isFinite(parsedTime) ? parsedTime : fallbackTime)

  if (value.name !== undefined && typeof value.name !== 'string') {
    throw upsertFieldError('name', value.name, '문자열이어야 합니다.')
  }
  const name = typeof value.name === 'string' && value.name.trim()
    ? value.name.trim()
    : existing?.name ?? `마커 ${markers.length + 1}`

  if (value.color !== undefined &&
      (typeof value.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(value.color))) {
    throw upsertFieldError('color', value.color, '#RRGGBB 형식이어야 합니다.')
  }
  const color = typeof value.color === 'string' ? value.color : existing?.color

  if (value.initState !== undefined && !isRecord(value.initState)) {
    throw upsertFieldError('initState', value.initState, '객체여야 합니다.')
  }
  if (value.replaceInitState !== undefined && typeof value.replaceInitState !== 'boolean') {
    throw upsertFieldError('replaceInitState', value.replaceInitState, 'true 또는 false여야 합니다.')
  }
  const previousState = value.replaceInitState ? undefined : existing?.initState
  const initState = value.initState !== undefined ? mergeInitialState(previousState, value.initState) : previousState

  const rawEvents = value.events === undefined ? existing?.events ?? [] : value.events
  if (!Array.isArray(rawEvents)) throw upsertFieldError('events', rawEvents, '배열이어야 합니다.')
  const events: TimelineEvent[] = value.events === undefined ? structuredClone(rawEvents) : rawEvents.map((event: unknown, index: number) => {
    if (!isRecord(event)) throw upsertFieldError(`events[${index}]`, event, '객체여야 합니다.')
    const { delaySec, offsetSec, ...eventFields } = structuredClone(event)
    const rawDelayTicks = eventFields.delayTicks
    const delayTicks = rawDelayTicks !== undefined ? parseNumber(rawDelayTicks)
      : Math.round(parseNumber(delaySec ?? offsetSec ?? 0) * 50)
    if (!Number.isInteger(delayTicks) || delayTicks < 0) {
      throw upsertFieldError(`events[${index}].delayTicks`, rawDelayTicks,
        '0 이상의 정수 틱이어야 합니다.')
    }
    const rawType = event.type
    const type = rawType === undefined ? 'spawn_emitter' : rawType
    if (typeof type !== 'string' || !upsertEventTypes.has(type as EventType)) {
      throw upsertFieldError(`events[${index}].type`, rawType, '지원하는 이벤트 타입이 아닙니다.')
    }
    const params = eventFields.params === undefined ? {} : eventFields.params
    if (!isRecord(params)) throw upsertFieldError(`events[${index}].params`, params, '객체여야 합니다.')
    if (type === 'spawn_emitter' &&
        (typeof params.emitterDefId !== 'string' || !params.emitterDefId.trim())) {
      throw upsertFieldError(`events[${index}].params.emitterDefId`, params.emitterDefId,
        '기존 emitterDefId를 지정하거나 upsert_blueprint로 오브젝트를 등록한 뒤 spawn을 사용하세요.')
    }
    if (type === 'set_emitter' &&
        (typeof params.targetBlueprintId !== 'string' || !params.targetBlueprintId.trim() ||
          typeof params.emitterId !== 'string' || !params.emitterId.trim() ||
          params.applyScope !== undefined && !['both', 'existing_only', 'future_only'].includes(String(params.applyScope)) ||
          params.enabled !== undefined && typeof params.enabled !== 'boolean')) {
      throw upsertFieldError(`events[${index}].params`, params,
        'set_emitter에는 targetBlueprintId와 emitterId가 필요하며 적용 범위/활성 값이 올바라야 합니다.')
    }
    const control = eventFields.control ?? params.control
    if (type === 'control' && isRecord(control) &&
        control.action === 'transform_blueprint' &&
        (typeof control.newBlueprintId !== 'string' || !control.newBlueprintId.trim() ||
          control.detachFromParent !== undefined && typeof control.detachFromParent !== 'boolean' ||
          control.resetAge !== undefined && typeof control.resetAge !== 'boolean' ||
          control.directionMode !== undefined &&
            !['new_blueprint', 'keep', 'toward_player', 'away_from_player'].includes(String(control.directionMode)) ||
          control.speedOverride !== undefined && !isNumberOrRange(control.speedOverride))) {
      throw upsertFieldError(`events[${index}].control`, control,
        'transform_blueprint에는 유효한 newBlueprintId 및 선택적 방향/초기화/속도 값이 필요합니다.')
    }
    if (type === 'control' && isRecord(control) &&
        control.carryPlayer !== undefined &&
        typeof control.carryPlayer !== 'boolean') {
      throw upsertFieldError(`events[${index}].control.carryPlayer`, control.carryPlayer,
        'carryPlayer는 true 또는 false여야 합니다.')
    }
    if (type === 'control' && isRecord(control) &&
        control.action === 'tween_transform' &&
        (!Number.isInteger(control.durationTicks) ||
          Number(control.durationTicks) < 1)) {
      throw upsertFieldError(`events[${index}].control`, control,
        'tween_transform에는 1 이상의 정수 durationTicks가 필요합니다.')
    }
    if (type === 'control' && isRecord(control) &&
        control.action === 'morph_block_layout' &&
        ((control.targetLayoutId !== undefined &&
          typeof control.targetLayoutId !== 'string') ||
          (control.spriteFadeTicks !== undefined &&
            (!Number.isInteger(control.spriteFadeTicks) ||
              Number(control.spriteFadeTicks) < 0)) ||
          (control.durationTicks !== undefined &&
            (!Number.isInteger(control.durationTicks) ||
              Number(control.durationTicks) < 1)) ||
          (control.easing !== undefined &&
            !['linear', 'easeInOutQuad', 'easeOutCubic', 'easeInOutSine'].includes(String(control.easing))))) {
      throw upsertFieldError(`events[${index}].control`, control,
        'morph_block_layout에는 유효한 targetLayoutId, 1 이상의 정수 durationTicks와 지원되는 easing이 필요합니다.')
    }
    if (type === 'control' && isRecord(control) &&
        control.action === 'morph_block_layout') {
      control.durationTicks ??= 50
      control.easing ??= 'easeInOutQuad'
      control.spriteFadeTicks ??= 25
    }
    return { ...eventFields, delayTicks, type: type as EventType, params } as TimelineEvent
  })

  return {
    id,
    name,
    timeSec,
    ...(color ? { color } : {}),
    ...(initState ? { initState } : {}),
    events,
  }
}
const backgroundSchema = objectSchema({
  type: { type: 'string', enum: ['color', 'gradient', 'image', 'grid'] },
  color: stringSchema,
  gradientTo: stringSchema,
  assetId: stringSchema,
  fit: { type: 'string', enum: ['stretch', 'tile', 'center'] },
  tileX: { type: 'boolean' },
  tileY: { type: 'boolean' },
  scrollX: numberSchema,
  scrollY: numberSchema,
  alpha: numberSchema,
  procedural: { type: 'string', enum: ['none', 'grid', 'starfield', 'pulse_rings'] },
  beatPulse: numberSchema,
  bgZoom: numberSchema,
  bgAngle: numberSchema,
}, ['type', 'color'])

const behaviorModuleSchema = objectSchema({
  type: { type: 'string', enum: ['Linear', 'Gravity', 'Orbit', 'Wave', 'Bounce', 'Path', 'Split', 'Scale', 'Timeline'] },
  enabled: { type: 'boolean' },
  speed: numberOrRangeSchema,
  scaleSpeed: numberSchema, minScale: numberSchema, maxScale: numberSchema,
  wiggleAmp: numberSchema, wiggleFreq: numberSchema, wiggleSquash: { type: 'boolean' },
  wiggleEnabled: { type: 'boolean' },
  angle: numberOrRangeSchema,
  accel: numberSchema,
  curve: numberSchema,
  friction: numberSchema,
  spinSpeed: numberSchema,
  hspeed: numberSchema,
  vspeed: numberSchema,
  gravity: numberSchema,
  gravityDirection: numberSchema,
  radius: numberSchema,
  angularSpeed: numberSchema,
  radialSpeed: numberSchema,
  startAngleDeg: numberSchema,
  anchorX: numberSchema,
  anchorY: numberSchema,
  count: numberSchema,
  amplitude: numberSchema,
  frequency: numberSchema,
  maxBounces: numberSchema,
  edges: { type: 'array', items: { type: 'string', enum: ['left', 'right', 'top', 'bottom'] } },
  loop: { type: 'boolean' },
  points: {
    type: 'array',
    items: objectSchema({ x: numberSchema, y: numberSchema, durationTicks: numberSchema }, ['x', 'y', 'durationTicks']),
  },
  trigger: { type: 'string', enum: ['tick', 'beat', 'manual'] },
  atTick: numberSchema,
  spawnBlueprintId: stringSchema,
  spreadDeg: numberSchema,
  steps: {
    type: 'array',
    items: objectSchema({
      atTick: numberSchema,
      patch: objectSchema({
        x: numberSchema, y: numberSchema, angle: numberSchema, speed: numberSchema,
        hspeed: numberSchema, vspeed: numberSchema, scale: numberSchema, tint: stringSchema,
        color: stringSchema, sprite: bulletSpriteSchema, visible: { type: 'boolean' },
        Linear: objectSchema({ speed: numberSchema, angle: numberSchema, accel: numberSchema, curve: numberSchema }),
        Gravity: objectSchema({ hspeed: numberSchema, vspeed: numberSchema, gravity: numberSchema }),
        Orbit: objectSchema({ radius: numberSchema, radialSpeed: numberSchema, angularSpeed: numberSchema }),
      }, []),
    }, ['atTick', 'patch']),
  },
}, ['type'])
const entityBlueprintSchema = objectSchema({
  id: stringSchema,
  name: stringSchema,
  kind: { type: 'string', enum: ['anchor', 'emitter', 'bullet', 'platform'] },
  blockSource: { type: 'string', enum: ['single', 'layout'] },
  blockLayoutId: stringSchema,
  width: numberSchema,
  height: numberSchema,
  tiledRender: { type: 'boolean' },
  zIndex: numberSchema,
  alpha: numberSchema,
  carryPlayer: { type: 'boolean' },
  collidable: { type: 'boolean' },
  isPlatform: { type: 'boolean' },
  keepAliveOffscreen: { type: 'boolean' },
  spinSpeed: numberOrRangeSchema,
  spinRandomSign: { type: 'boolean' },
  badgeColor: stringSchema,
  visual: objectSchema({
    sprite: bulletSpriteSchema, tint: stringSchema,
    fillColor: stringSchema, outlineColor: stringSchema, scale: numberOrRangeSchema,
    followDirection: { type: 'boolean' }, imageAngleOffset: numberSchema,
    imageAngle: numberOrRangeSchema, imageAngleSpeed: numberOrRangeSchema,
    scaleSpeed: numberSchema, minScale: numberSchema, maxScale: numberSchema,
    wiggleAmp: numberSchema, wiggleFreq: numberSchema, wiggleSquash: { type: 'boolean' },
    wiggleEnabled: { type: 'boolean' },
    width: numberSchema, height: numberSchema, visible: { type: 'boolean' },
  }),
  emitters: {
    type: 'array',
    items: objectSchema({
      id: stringSchema, name: stringSchema, enabled: { type: 'boolean' },
      spawnBlueprintId: stringSchema,
      startDelayTicks: numberOrRangeSchema,
      mode: { type: 'string', enum: ['normal', 'layout'] },
      intervalTicks: numberOrRangeSchema, count: numberOrRangeSchema, speed: numberOrRangeSchema,
      angleDeg: numberOrRangeSchema, angleStepDeg: numberOrRangeSchema,
      spreadDeg: numberOrRangeSchema, bulletTag: stringSchema,
      coordinateLayoutId: stringSchema,
      layoutSpeedMode: { type: 'string', enum: ['fixed', 'arrival_ticks'] },
      arrivalTicks: numberOrRangeSchema,
      attachToParent: { type: 'boolean' },
      emitOnDespawn: { type: 'boolean' },
      emitCount: { type: 'integer', minimum: 0 },
      spawnAtPlayer: { type: 'boolean' }, aimAtPlayer: { type: 'boolean' },
      spawnRadius: numberOrRangeSchema,
      spawnDirectionDeg: numberOrRangeSchema,
      speedPerBullet: { type: 'boolean' },
      spawnZoneMode: { type: 'string', enum: ['one', 'all'] },
      spawnZonesEnabled: { type: 'boolean' },
      spawnZones: {
        type: 'array',
        items: objectSchema({
          id: stringSchema, shape: { type: 'string', enum: ['rect', 'circle'] },
          weight: numberSchema, xMin: numberSchema, xMax: numberSchema,
          yMin: numberSchema, yMax: numberSchema, cx: numberSchema, cy: numberSchema,
          radius: numberSchema, angleOffsetDeg: numberSchema,
        }, ['id', 'shape', 'weight']),
      },
      isCircular: { type: 'boolean' },
      attachRotateSpeedDeg: numberOrRangeSchema,
    }, ['id', 'intervalTicks', 'count', 'speed']),
  },
  modules: { type: 'array', items: behaviorModuleSchema },
  attachments: {
    type: 'array',
    items: objectSchema({
      blueprintId: stringSchema, offsetX: numberSchema, offsetY: numberSchema,
      orbitRadius: numberSchema, orbitSpeed: numberSchema, startAngleDeg: numberSchema,
    }, ['blueprintId']),
  },
  maxTicks: numberOrRangeSchema,
  bounceDelayTicks: numberOrRangeSchema,
  bounce: objectSchema({
    enabled: { type: 'boolean' },
    maxBounces: numberOrRangeSchema,
    onExhaust: { type: 'string', enum: ['pass_through', 'destroy'] },
  }, ['enabled', 'maxBounces']),
  speedPulse: objectSchema({
    enabled: { type: 'boolean' },
    intervalTicks: numberSchema,
    mode: { type: 'string', enum: ['set', 'add'] },
    speed: numberOrRangeSchema,
  }, ['enabled', 'intervalTicks', 'mode', 'speed']),
  blinkPeriodTicks: numberSchema,
}, ['id'])

const eventParamsSchema = objectSchema({
  instanceId: stringSchema,
  blueprintId: stringSchema,
  tag: stringSchema,
  parentId: stringSchema,
  targetTag: stringSchema,
  targetBlueprintId: stringSchema,
  targetInstanceId: stringSchema,
  emitterId: stringSchema,
  applyScope: { type: 'string', enum: ['both', 'existing_only', 'future_only'] },
  enabled: { type: 'boolean' },
  spawn: objectSchema({
    blueprintId: stringSchema, instanceId: stringSchema, tag: stringSchema,
    x: numberOrRangeSchema, y: numberOrRangeSchema, parentId: stringSchema,
    relativeToPlayerPos: { type: 'boolean' },
    relativeToPlayerAngle: { type: 'boolean' },
  }, ['blueprintId', 'x', 'y']),
  control: objectSchema({
    targetTag: stringSchema,
    targetTagOrId: stringSchema,
    targetId: stringSchema,
    target: stringSchema,
    targetBlueprintId: stringSchema,
    action: { type: 'string', enum: ['destroy', 'freeze', 'resume', 'split', 'aim_player', 'accelerate', 'transform_blueprint', 'tween_transform', 'morph_block_layout'] },
    value: numberSchema,
    newBlueprintId: stringSchema,
    detachFromParent: { type: 'boolean' },
    directionMode: { type: 'string', enum: ['new_blueprint', 'keep', 'toward_player', 'away_from_player'] },
    speedOverride: numberOrRangeSchema,
    resetAge: { type: 'boolean' },
    durationTicks: numberSchema,
    easing: { type: 'string', enum: ['linear', 'easeInOutQuad', 'easeOutCubic', 'easeInOutSine'] },
    carryPlayer: { type: 'boolean' },
    spriteFadeTicks: numberSchema,
    targetX: objectSchema({ enabled: { type: 'boolean' }, value: numberSchema, relative: { type: 'boolean' } }),
    targetY: objectSchema({ enabled: { type: 'boolean' }, value: numberSchema, relative: { type: 'boolean' } }),
    targetWidth: objectSchema({ enabled: { type: 'boolean' }, value: numberSchema, relative: { type: 'boolean' } }),
    targetHeight: objectSchema({ enabled: { type: 'boolean' }, value: numberSchema, relative: { type: 'boolean' } }),
    targetLayoutId: stringSchema,
  }, ['action']),
  emitterDefId: stringSchema,
  angleOffset: numberOrRangeSchema,
  emitterClass: stringSchema,
  targetId: stringSchema,
  intervalTicks: numberOrRangeSchema,
  count: numberOrRangeSchema,
  speed: numberOrRangeSchema,
  angle: numberSchema,
  direction: numberSchema,
  hspeed: numberSchema,
  vspeed: numberSchema,
  gravity: numberSchema,
  gravityDirection: numberSchema,
  friction: numberSchema,
  orbitSpeed: numberSchema,
  visible: { type: 'boolean' },
  emitterColor: stringSchema,
  durationTicks: numberSchema,
  spinSpeed: numberSchema,
  spreadDeg: numberOrRangeSchema,
  spawnBlueprintId: stringSchema,
  override_intervalTicks: { type: 'boolean' },
  override_count: { type: 'boolean' },
  override_speed: { type: 'boolean' },
  override_angleOffset: { type: 'boolean' },
  override_spreadDeg: { type: 'boolean' },
  override_spawnBlueprintId: { type: 'boolean' },
  paused: { type: 'boolean' },
  clearBullets: { type: 'boolean' },
  resetPlayer: { type: 'boolean' },
  resetEffects: { type: 'boolean' },
  easing: { type: 'string', enum: ['linear', 'easeInOut'] },
  type: { type: 'string', enum: ['color', 'gradient', 'image', 'grid'] },
  fit: { type: 'string', enum: ['stretch', 'tile', 'center'] },
  tileX: { type: 'boolean' },
  tileY: { type: 'boolean' },
  scrollX: numberSchema,
  scrollY: numberSchema,
  imageId: stringSchema,
  procedural: { type: 'string', enum: ['none', 'grid', 'starfield', 'pulse_rings'] },
  beatPulse: numberSchema,
  bgZoom: numberSchema,
  bgAngle: numberSchema,
  alpha: numberSchema,
  gradientTo: stringSchema,
  assetId: stringSchema,
  offsetX: numberSchema,
  offsetY: numberSchema,
  pulseZoom: numberSchema,
  anchorX: numberSchema,
  anchorY: numberSchema,
  radialSpeed: numberSchema,
  angularSpeed: numberSchema,
  behaviorSteps: {
    type: 'array',
    items: objectSchema({
      atTick: numberSchema,
      speed: numberSchema,
      direction: numberSchema,
      hspeed: numberSchema,
      vspeed: numberSchema,
      gravity: numberSchema,
      gravityDirection: numberSchema,
      friction: numberSchema,
      accel: numberSchema,
      angle: numberSchema,
      curve: numberSchema,
      radialSpeed: numberSchema,
      angularSpeed: numberSchema,
      targetX: numberSchema,
      targetY: numberSchema,
      tint: stringSchema,
      scale: numberSchema,
    }, ['atTick']),
  },
  pathPoints: {
    type: 'array',
    items: objectSchema({ x: numberSchema, y: numberSchema, durationTicks: numberSchema }, ['x', 'y', 'durationTicks']),
  },
  macro: {
    type: 'string',
    enum: ['vortex_contract_expand', 'jump_wave_wall', 'time_stop_bloom', 'cage_escape', 'rhythm_meteor_rain'],
  },
  shape: { type: 'string', enum: ['circle', 'star', 'heart'] },
  bloomAction: { type: 'string', enum: ['aim', 'split', 'radial'] },
  expandTint: stringSchema,
  outerRadius: numberSchema,
  minRadius: numberSchema,
  contractTicks: numberSchema,
  radius: numberSchema,
  safeAngleDeg: numberSchema,
  safeGapDeg: numberSchema,
  rows: numberSchema,
  minY: numberSchema,
  maxY: numberSchema,
  bloomTicks: numberSchema,
  meteorLanes: numberSchema,
  x: numberSchema,
  y: numberSchema,
  points: numberSchema,
  step: numberSchema,
  interval: numberSchema,
  repeat: numberSchema,
  rotation: numberSchema,
  spread: numberSchema,
  angleStep: numberSchema,
  scale: numberSchema,
  accel: numberSchema,
  curve: numberSchema,
  width: numberSchema,
  height: numberSchema,
  duration: numberSchema,
  durationSec: numberSchema,
  zoom: numberSchema,
  shake: numberSchema,
  shakeIntensity: numberSchema,
  shakeDurationSec: numberSchema,
  pulseShake: numberSchema,
  intensity: numberSchema,
  vfxIntensity: numberSchema,
  glitch: numberSchema,
  color: stringSchema,
  flashColor: stringSchema,
  flashDurationSec: numberSchema,
  vfx: { type: 'string', enum: ['none', 'invert', 'glitch', 'chromatic', 'spotlight', 'vignette', 'equalizer'] },
  tint: stringSchema,
  sprite: bulletSpriteSchema,
  splitSprite: bulletSpriteSchema,
  bulletClass: stringSchema,
  targetClass: stringSchema,
  action: { type: 'string', enum: ['destroy', 'freeze', 'resume', 'split', 'aim_player', 'accelerate', 'despawn', 'split_now', 'spawn', 'clear'] },
  waveAmp: numberSchema,
  waveFreq: numberSchema,
  bounceCount: numberSchema,
  orbitCenterX: numberSchema,
  orbitCenterY: numberSchema,
  orbitRadius: numberSchema,
  orbitAngularSpeed: numberSchema,
  splitAfterTicks: numberSchema,
  splitCount: numberSchema,
  splitSpeed: numberSchema,
  effect: { type: 'string', enum: ['invert', 'glitch', 'chromatic', 'spotlight', 'vignette', 'equalizer'] },
  active: { type: 'boolean' },
  platformId: stringSchema,
  vx: numberSchema,
  vy: numberSchema,
  patrolDistX: numberSchema,
  patrolDistY: numberSchema,
  blinkPeriodTicks: numberSchema,
  background: backgroundSchema,
})

export const avoidanceTools = [
  {
    name: 'update_project_concept',
    description: '프로젝트의 확정 컨셉과 구간별 장면 콘티를 생성하거나 수정합니다. 사용자 선택이나 수정 지시를 반영한 완전한 ProjectConcept를 전달하세요.',
    parametersJsonSchema: objectSchema({
      title: stringSchema,
      audioImpression: stringSchema,
      colorPalette: { type: 'array', minItems: 1, items: stringSchema },
      allowedSprites: { type: 'array', minItems: 1, items: bulletSpriteSchema },
      vfxDirection: stringSchema,
      forbiddenRules: { type: 'array', items: stringSchema },
      hookScene: objectSchema({ timeSec: numberSchema, description: stringSchema }, ['timeSec', 'description']),
      scenes: {
        type: 'array',
        items: objectSchema({
          id: stringSchema,
          name: stringSchema,
          startSec: numberSchema,
          endSec: numberSchema,
          color: stringSchema,
          intensity: { type: 'string', enum: ['silence', 'low', 'mid', 'high'] },
          visualImage: stringSchema,
          playerChoreography: stringSchema,
          motifNote: stringSchema,
        }, ['id', 'name', 'startSec', 'endSec', 'color', 'intensity', 'visualImage', 'playerChoreography', 'motifNote']),
      },
    }, ['title', 'audioImpression', 'colorPalette', 'allowedSprites', 'vfxDirection', 'forbiddenRules', 'hookScene', 'scenes']),
  },
  {
    name: 'get_timeline_overview',
    description: '전체 프로젝트의 마커·오브젝트·사용 tag 요약, BPM 및 타임라인 길이를 조회합니다.',
  },
  {
    name: 'upsert_blueprint',
    description: '오브젝트를 생성하거나 수정합니다. 새 오브젝트에는 id, name, modules를 지정하세요. 기존 ID의 생략 필드는 유지하며 modules, attachments, emitters 배열은 명시하면 전체를 교체합니다. 수치 필드는 고정 숫자 또는 {min,max} 랜덤 범위를 지원하며 SeededRng로 결정론적으로 추출됩니다. 발사기는 mode=normal 또는 layout으로 설정합니다. normal은 count, spreadDeg, speed를 사용하고 layout은 coordinateLayoutId와 fixed 또는 arrival_ticks 속도 방식으로 좌표 배치를 발사합니다. angleDeg는 기본 각도이며 angleStepDeg는 매 발사마다 누적됩니다.',
    parametersJsonSchema: objectSchema({ blueprint: entityBlueprintSchema }, ['blueprint']),
  },
  {
    name: 'delete_blueprint',
    description: 'ID로 오브젝트를 삭제합니다. 타임라인 이벤트나 다른 오브젝트에서 참조 중이면 먼저 연결을 해제해야 합니다.',
    parametersJsonSchema: objectSchema({ blueprintId: stringSchema }, ['blueprintId']),
  },
  {
    name: 'read_markers',
    description: 'ID 목록에 해당하는 하나 이상의 마커의 초기 상태와 전체 이벤트를 조회합니다.',
    parametersJsonSchema: objectSchema({ markerIds: { type: 'array', minItems: 1, items: stringSchema } }, ['markerIds']),
  },
  {
    name: 'upsert_markers',
    description: '하나 이상의 마커를 원자적으로 생성/수정합니다. spawn 이벤트는 오브젝트 블루프린트 기본 설정을 사용하며 x/y와 상대 위치·방향 옵션만 지정할 수 있습니다. 생성 순간 SeededRng로 결정론적으로 평가됩니다. set_emitter 이벤트는 targetBlueprintId와 emitterId(또는 all)로 발사기를 선택하고 applyScope로 현재/향후 인스턴스 적용 범위를 지정하며 enabled 및 선택적 발사 옵션을 변경합니다. control 이벤트는 targetBlueprintId와 선택적 tag/instance ID로 대상을 필터링합니다. action=transform_blueprint이면 control.newBlueprintId를 등록된 새 Blueprint ID로 지정하고 directionMode(new_blueprint/keep/toward_player/away_from_player), detachFromParent, resetAge, 선택적 speedOverride(NumberOrRange)를 설정할 수 있습니다. markerId를 생략하면 새 ID를 만들고 생략한 필드는 기존 값 또는 기본값을 사용합니다. initState는 지정한 필드만 수정합니다. 전체 교체는 replaceInitState=true로 지정하세요. events를 전달하면 해당 마커의 이벤트 목록 전체를 교체합니다.',
    parametersJsonSchema: objectSchema({
      markers: {
        type: 'array',
        minItems: 1,
        items: objectSchema({
          markerId: stringSchema,
          name: stringSchema,
          timeSec: numberSchema,
          color: stringSchema,
          replaceInitState: { type: 'boolean' },
          initState: objectSchema({
            bgColor: stringSchema,
            cameraZoom: numberSchema,
            cameraAngle: numberSchema,
            bossX: numberSchema,
            bossY: numberSchema,
            background: objectSchema(backgroundSchema.properties),
            resetBullets: { type: 'boolean' },
            resetPlayer: { type: 'boolean' },
            playerX: numberSchema,
            playerY: numberSchema,
          }),
          events: {
            type: 'array',
            items: objectSchema({
              id: stringSchema,
              delayTicks: { type: 'integer', minimum: 0 },
              type: eventTypeSchema,
              params: eventParamsSchema,
              spawn: eventParamsSchema.properties.spawn,
              control: eventParamsSchema.properties.control,
            }, ['type']),
          },
        }),
      },
    }, ['markers']),
  },
  {
    name: 'delete_marker',
    description: 'ID로 마커를 삭제합니다. 타임라인의 필수 0초 마커는 삭제할 수 없습니다.',
    parametersJsonSchema: objectSchema({ markerId: stringSchema }, ['markerId']),
  },
  {
    name: 'jump_preview',
    description: '프리뷰와 오디오 타임라인을 지정한 초로 이동합니다.',
    parametersJsonSchema: objectSchema({ timeSec: numberSchema }, ['timeSec']),
  },
  {
    name: 'analyze_music_window',
      description: '지정 구간의 박자, 마디, 섹션, 저/중/고 타격점, 정적(silences), 롱톤(sustains)을 조회합니다. 패턴 설계 전에 먼저 호출하세요.',
    parametersJsonSchema: objectSchema({ startSec: numberSchema, endSec: numberSchema }, ['startSec', 'endSec']),
  },
] satisfies FunctionDeclaration[]

export const directorSystemInstruction = `당신은 AvoidanceStudio의 오브젝트(Object) 기반 회피 타임라인 AI 디렉터입니다. 필요한 도구를 호출하고 결과를 한국어로 간결히 설명하세요. 채팅 본문에는 JSON 코드 블록이나 도구 인자를 출력하지 마세요.

- 불명확한 프로젝트 정보는 get_timeline_overview와 read_markers로 확인하세요. 기존 패턴을 튜닝할 때 먼저 대상을 읽고 요청된 값만 변경하며 다른 이벤트와 설정은 유지하세요.
- 오브젝트 편집의 최상위 구분은 탄막과 블럭입니다. 탄막은 isPlatform=false, collidable=true이고 블럭은 isPlatform=true, collidable=false로 설정합니다. 스프라이트가 none인 탄막은 런타임에서 충돌하지 않는 순수 발사기로 동작합니다.
- 발사 기능은 emitters[]의 spawnBlueprintId로 결정합니다. 먼저 발사 대상 오브젝트를 등록한 뒤 해당 ID를 지정하고, 비활성화할 때는 enabled=false로 설정하세요. 발사 대상과 attachments의 blueprintId는 이미 등록된 오브젝트 ID여야 합니다.
- 탄막 생성·발사·외형의 지원 숫자 필드는 고정 숫자 또는 {min,max} 범위로 지정할 수 있습니다. 범위는 프로젝트 시드와 Mulberry32 SeededRng를 사용해 개별 생성/발사 순간에 결정론적으로 평가합니다. 여러 발 발사의 spreadDeg는 균등한 부채꼴 간격이며, angle 범위와 함께 쓰면 그 각도에 개별 편차가 더해집니다.
- 모든 탄막·블럭·보스 기믹은 반드시 upsert_blueprint로 필요한 BehaviorModule과 attachments를 조립해 등록한 뒤, 해당 마커의 spawn 이벤트에 blueprintId, tag, x, y를 지정해 배치하세요. 등록되지 않은 오브젝트를 spawn하지 마세요. 오브젝트 삭제 전에는 참조를 해제하세요.
- 기존 kind 값은 저장 데이터 호환용 선택 필드입니다. 크기 변화를 위해 visual의 scale/scaleSpeed 및 wiggleAmp/wiggleFreq/wiggleSquash 또는 Scale BehaviorModule을 사용하고, 내부 Actor + BehaviorModule 실행 코어와 50fps 틱을 유지하세요.
- 패턴 설계·수정 전 analyze_music_window로 박자, 타격점, silences, sustains를 확인하세요. 여러 마커는 첫 마커부터 마지막 마커+4초까지 분석하고 upsert_markers로 원자적으로 적용하세요. delayTicks는 마커 시작 기준 정수 틱이며 50틱은 1초입니다.
- 프로젝트의 확정 ProjectConcept를 엄격히 따르세요. colorPalette, allowedSprites, forbiddenRules를 준수하고 각 마커가 속한 scenes의 visualImage와 playerChoreography를 반영하세요. 컨셉을 생성·수정할 때 update_project_concept로 전체 컨셉을 저장합니다.
- 새 타임라인에서는 오브젝트 spawn/control과 bg_effect(색/이미지, grid/starfield/pulse_rings, 스크롤·비트 펄스), screen_effect(카메라 트윈·흔들림, VFX 필터, 페이드 플래시)를 조합해 음악 구간마다 깊이 있는 연출을 만드세요. 필요한 경우 기존 bg_change, camera_change, vfx_change, flash도 호환 목적으로 유지할 수 있습니다. 기존 spawn_emitter, modify_emitter, destroy_emitter, set_emitter, bullet_control, platform 데이터도 계속 읽고 수정할 수 있습니다. set_emitter는 emitters[]의 개별 발사기 ON/OFF와 런타임 옵션 변경에 사용하고, control action은 destroy/freeze/resume/split/aim_player/accelerate/transform_blueprint/tween_transform/morph_block_layout을 지원합니다. transform_blueprint는 새 Blueprint의 필드와 발사기 설정을 적용해 기존 Actor를 제자리에서 전환합니다.
- 새 마커 시간은 50fps 프레임 단위로 고유해야 합니다. 첫 마커도 0초 이후로 이동할 수 있으며, 그 이전 구간은 마커 이벤트 없이 진행됩니다. 마커 수정에는 기존 markerId를 지정하세요. 생략 필드는 기존 값 또는 안전 기본값을 유지합니다. 오류가 반환되면 해당 필드를 고쳐 재호출하세요.
- 시뮬레이션 영역은 800×608, 바닥 y=544, 플레이어 히트박스는 11×21입니다. 1단 점프 높이는 약 85px, 더블점프는 약 155px이므로 모든 패턴에 검증 가능한 안전 경로를 남기세요. 정적·롱톤 구간은 여백과 Telegraph 예고, freeze/resume, VFX 또는 느린 극좌표 운동으로 표현하세요.
- 기본 체리 스프라이트는 실제 흰색 2레이어를 합성하는 단일 ID cherry입니다. visual.fillColor와 visual.outlineColor에 rgba(r,g,b,a) 또는 #RRGGBB[AA]를 지정해 채우기/외곽선 색과 투명도를 각각 조절하세요. visual.followDirection=true이면 실제 이동 방향에 visual.imageAngleOffset(deg)을 더해 이미지를 회전합니다. false이면 이동 방향과 독립적으로 visual.imageAngle(deg)에서 시작해 매 틱 visual.imageAngleSpeed(deg/tick)만큼 자전합니다. 투명 발사기는 none, 커스텀 sprite는 프로젝트에서 확인한 ID를 사용하세요. scale은 0.1~6 범위입니다. 카메라·배경 트윈과 VFX·flash는 음악에 맞추고, 기존 emitter 이벤트가 있는 프로젝트의 호환 동작은 깨뜨리지 마세요.
- 선택 구간에 대한 포괄적 요청도 음악 분석과 안전 경로를 고려한 초안을 적용하세요. 방향 선택이 꼭 필요하면 응답 끝에 [[OPTIONS: 선택지1 | 선택지2 | 선택지3]]을 붙이세요.`
