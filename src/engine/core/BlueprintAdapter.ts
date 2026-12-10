import type { BehaviorModule, EntityBlueprint } from '../../types/blueprint'
import type { EmitterDefinition, TimelineEventParams, TimelineProject } from '../../types/timeline'
import type { ActorSpawnOptions } from './ActorWorld'

const LEGACY_EMITTER_PREFIX = 'legacy-emitter:'
const LEGACY_BULLET_PREFIX = 'legacy-bullet:'

function modulesForDefinition(definition: EmitterDefinition, params: TimelineEventParams = {}): BehaviorModule[] {
  const modules: BehaviorModule[] = []
  const direction = params.direction ?? definition.direction
  const hspeedValue = params.hspeed ?? definition.hspeed
  const vspeedValue = params.vspeed ?? definition.vspeed
  if (direction !== undefined || hspeedValue !== undefined || vspeedValue !== undefined) {
    const movementSpeed = params.speed ?? definition.speed
    const hspeed = hspeedValue ?? Math.cos((direction ?? 0) * Math.PI / 180) * movementSpeed
    const vspeed = vspeedValue ?? -Math.sin((direction ?? 0) * Math.PI / 180) * movementSpeed
    const speed = Math.hypot(hspeed, vspeed)
    const angle = 360 - Math.atan2(vspeed, hspeed) * 180 / Math.PI
    modules.push({ type: 'Linear', speed, angle, accel: definition.accel, curve: definition.curve, friction: definition.friction })
  }
  const gravity = params.gravity ?? definition.gravity
  if (gravity !== undefined) {
    modules.push({
      type: 'Gravity',
      ...(hspeedValue !== undefined ? { hspeed: hspeedValue } : {}),
      ...(vspeedValue !== undefined ? { vspeed: vspeedValue } : {}),
      gravity,
      gravityDirection: params.gravityDirection ?? definition.gravityDirection ?? 270,
    })
  }
  const bounceCount = params.bounceCount ?? definition.bounceCount
  if (bounceCount !== undefined) modules.push({ type: 'Bounce', maxBounces: bounceCount })
  if (params.orbitRadius !== undefined || params.angularSpeed !== undefined || params.radialSpeed !== undefined) {
    modules.push({
      type: 'Orbit',
      radius: params.orbitRadius ?? 0,
      angularSpeed: params.orbitAngularSpeed ?? params.angularSpeed ?? 0,
      radialSpeed: params.radialSpeed ?? 0,
      ...(typeof params.anchorX === 'number' ? { anchorX: params.anchorX } : {}),
      ...(typeof params.anchorY === 'number' ? { anchorY: params.anchorY } : {}),
    })
  }
  if (typeof params.waveAmp === 'number' || typeof params.waveFreq === 'number') {
    modules.push({ type: 'Wave', amplitude: params.waveAmp ?? 0, frequency: params.waveFreq ?? 0 })
  }
  const pathPoints = params.pathPoints ?? []
  if (pathPoints.length) modules.push({ type: 'Path', points: pathPoints })
  const behaviorSteps = params.behaviorSteps ?? definition.behaviorSteps
  if (behaviorSteps?.length) {
    modules.push({
      type: 'Timeline',
      steps: behaviorSteps.map(step => ({
        atTick: step.atTick,
        patch: { ...step },
      })),
    })
  }
  return modules
}

export function legacyEmitterBlueprints(definitions: EmitterDefinition[] = []): EntityBlueprint[] {
  return definitions.flatMap(definition => {
    const bulletId = `${LEGACY_BULLET_PREFIX}${definition.id}`
    const spawnBlueprintId = definition.spawnKind === 'emitter' && definition.childEmitterDefId
      ? `${LEGACY_EMITTER_PREFIX}${definition.childEmitterDefId}`
      : bulletId
    const bullet: EntityBlueprint = {
      id: bulletId,
      name: `${definition.name} bullet`,
      kind: 'bullet',
      visual: {
        sprite: definition.sprite ?? 'cherry',
        tint: definition.tint ?? '#ffffff',
        scale: definition.scale ?? 1,
        visible: definition.visible ?? true,
      },
      modules: modulesForDefinition(definition),
    }
    const emitter: EntityBlueprint = {
      id: `${LEGACY_EMITTER_PREFIX}${definition.id}`,
      name: definition.name,
      kind: 'emitter',
      badgeColor: definition.badgeColor,
      visual: { tint: definition.emitterColor ?? definition.badgeColor ?? '#38bdf8', visible: definition.visible ?? true },
      emitter: {
        spawnBlueprintId,
        pattern: definition.pattern,
        intervalTicks: definition.intervalTicks,
        count: definition.count,
        speed: definition.speed,
        angle: definition.angle,
        spreadDeg: definition.spreadDeg,
        spinSpeed: definition.spinSpeed,
        bulletTag: definition.bulletClass,
      },
      modules: modulesForDefinition(definition),
    }
    return [bullet, emitter]
  })
}

export function integrateLegacyBlueprints(project: TimelineProject): TimelineProject {
  const generated = legacyEmitterBlueprints(project.emitterDefs ?? [])
  const existing = new Map((project.blueprints ?? []).map(blueprint => [blueprint.id, blueprint]))
  const generatedIds = new Set(generated.map(blueprint => blueprint.id))
  const blueprints = generated.map(blueprint => existing.get(blueprint.id) ?? blueprint)
  for (const blueprint of project.blueprints ?? []) {
    if (!generatedIds.has(blueprint.id)) blueprints.push(blueprint)
  }
  return { ...project, blueprints }
}

export function adaptLegacyEmitterSpawn(
  params: TimelineEventParams,
  definitions: EmitterDefinition[] = [],
): { blueprint: EntityBlueprint; options: ActorSpawnOptions } | null {
  const definition = definitions.find(item => item.id === params.emitterDefId)
  const instanceId = typeof params.instanceId === 'string' && params.instanceId.trim()
    ? params.instanceId.trim()
    : 'legacy-instance'
  const base = definition ?? {
    id: `inline-${instanceId}`,
    name: 'Inline emitter',
    pattern: ['ring', 'polygon', 'spiral', 'aimed', 'stream'].includes(String(params.pattern))
      ? params.pattern as EmitterDefinition['pattern']
      : 'ring',
    intervalTicks: typeof params.intervalTicks === 'number' && params.intervalTicks > 0 ? params.intervalTicks : 10,
    count: typeof params.count === 'number' ? params.count : 1,
    speed: typeof params.speed === 'number' ? params.speed : 2,
  } satisfies EmitterDefinition
  const bulletId = `${LEGACY_BULLET_PREFIX}${base.id}`
  const spawnBlueprintId = base.spawnKind === 'emitter' && base.childEmitterDefId
    ? `${LEGACY_EMITTER_PREFIX}${base.childEmitterDefId}`
    : bulletId
  const emitterConfig = {
    spawnBlueprintId,
    pattern: params.pattern ?? base.pattern,
    intervalTicks: params.intervalTicks ?? base.intervalTicks,
    count: params.count ?? base.count,
    speed: params.speed ?? base.speed,
    angle: (params.angle ?? base.angle ?? 0) + (params.angleOffset ?? 0),
    spreadDeg: params.spreadDeg ?? base.spreadDeg,
    spinSpeed: params.spinSpeed ?? base.spinSpeed,
    bulletTag: params.bulletClass ?? base.bulletClass,
  } satisfies NonNullable<EntityBlueprint['emitter']>
  const blueprint: EntityBlueprint = {
    id: `${LEGACY_EMITTER_PREFIX}${base.id}`,
    name: base.name,
    kind: 'emitter',
    badgeColor: base.badgeColor,
    visual: {
      tint: typeof params.emitterColor === 'string' ? params.emitterColor : base.emitterColor ?? base.badgeColor ?? '#38bdf8',
      visible: params.visible === true,
    },
    emitter: emitterConfig,
    modules: modulesForDefinition(base, params),
    maxTicks: typeof params.durationTicks === 'number' ? Math.max(0, Math.floor(params.durationTicks)) : 0,
  }
  return {
    blueprint,
    options: {
      instanceId,
      tag: typeof params.emitterClass === 'string' ? params.emitterClass : instanceId,
      x: typeof params.x === 'number' ? params.x : 0,
      y: typeof params.y === 'number' ? params.y : 0,
      maxTicks: typeof params.durationTicks === 'number' ? Math.max(0, Math.floor(params.durationTicks)) : 0,
      visible: false,
      legacyMirror: true,
    },
  }
}

export function adaptLegacyControl(params: TimelineEventParams) {
  const targetTag = typeof params.targetClass === 'string' && params.targetClass
    ? params.targetClass
    : typeof params.targetId === 'string' && params.targetId ? params.targetId : '*'
  const action = params.action
  if (action === 'despawn') return { targetTag, action: 'destroy' as const }
  if (action === 'split_now') return { targetTag, action: 'split' as const }
  if (action === 'aim_player') return { targetTag, action: 'aim_player' as const, value: params.speed }
  if (action === 'accelerate') return { targetTag, action: 'accelerate' as const, value: params.speed ?? params.accel }
  if (action === 'freeze' || action === 'resume') return { targetTag, action }
  return null
}
