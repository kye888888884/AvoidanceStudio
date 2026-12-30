import { DEFAULT_MARKER_COLOR, MARKER_COLOR_PALETTE } from '../types/timeline'
import type {
  BulletBehaviorStep,
  EmitterPathPoint,
  EmitterPattern,
  EmitterDefinition,
  EmitterTimelineSpan,
  TimelineEventParams,
  TimelineMarker,
} from '../types/timeline'
import type { BulletPool } from './BulletPool'
import type { Player } from './Player'
import { velocityFromDirection } from './Physics'
import { stepMotion50fps } from './Physics2D'

export const MAX_ACTIVE_EMITTERS = 64

export interface SpawnerInstance {
  instanceId: string
  emitterDefId: string
  emitterClass: string
  bulletClass: string
  x: number
  y: number
  baseX: number
  baseY: number
  vx: number
  vy: number
  hspeed: number
  vspeed: number
  direction: number
  gravity: number
  gravityDirection: number
  friction: number
  orbitCenterX?: number
  orbitCenterY?: number
  orbitRadius?: number
  orbitSpeed: number
  orbitAngle: number
  anchorX: number
  anchorY: number
  radialSpeed: number
  angularSpeed: number
  polarRadius: number
  polarAngle: number
  polarOriginX: number
  polarOriginY: number
  behaviorSteps: BulletBehaviorStep[]
  behaviorStepIndex: number
  pathPoints: EmitterPathPoint[]
  pathIndex: number
  pathElapsed: number
  pathStartX: number
  pathStartY: number
  visible: boolean
  keepAliveOffscreen: boolean
  emitterColor: string
  remainingTicks: number
  intervalTicks: number
  pattern: EmitterPattern
  spawnKind: 'bullet' | 'emitter'
  childEmitterDefId?: string
  childDurationTicks?: number
  count: number
  speed: number
  angle: number
  spinSpeed: number
  spreadDeg: number
  sprite: NonNullable<TimelineEventParams['sprite']>
  tint: string
  scale: number
  accel: number
  curve: number
  bounceCount: number
  paused: boolean
  ageTicks: number
}

const finite = (value: unknown, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback
const radians = (degrees: number) => degrees * Math.PI / 180
const gmDirection = (vx: number, vy: number) =>
  (360 - Math.atan2(vy, vx) * 180 / Math.PI + 360) % 360
const validHex = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)

export class EmitterManager {
  private instances = new Map<string, SpawnerInstance>()
  private definitions: EmitterDefinition[] = []
  private childSequence = 0

  createSnapshot() {
    return {
      instances: [...this.instances.entries()].map(([id, instance]) => [id, { ...instance }] as const),
      definitions: this.definitions.map(definition => ({ ...definition })),
      childSequence: this.childSequence,
    }
  }
  restoreSnapshot(snapshot: ReturnType<EmitterManager['createSnapshot']>) {
    this.instances = new Map(snapshot.instances.map(([id, instance]) => [id, { ...instance }]))
    this.definitions = snapshot.definitions.map(definition => ({ ...definition }))
    this.childSequence = snapshot.childSequence
  }

  reset() {
    this.instances.clear()
    this.definitions = []
    this.childSequence = 0
  }

  spawn(params: TimelineEventParams, definitions: EmitterDefinition[] = []) {
    this.definitions = definitions
    const definition = typeof params.emitterDefId === 'string'
      ? definitions.find(item => item.id === params.emitterDefId)
      : undefined
    if (params.emitterDefId && !definition) return null
    if (this.instances.size >= MAX_ACTIVE_EMITTERS) return null
    if (typeof params.instanceId !== 'string' || !params.instanceId.trim()) return null
    const instanceId = params.instanceId.trim()
    const inlineDefinition: EmitterDefinition = {
      id: `inline:${instanceId}`,
      name: 'Inline emitter',
      pattern: ['ring', 'polygon', 'spiral', 'aimed', 'stream'].includes(String(params.pattern))
        ? params.pattern as EmitterPattern
        : 'ring',
      intervalTicks: Math.max(1, Math.floor(finite(params.intervalTicks, 10))),
      count: Math.max(1, Math.floor(finite(params.count, 1))),
      speed: Math.max(0, finite(params.speed, 2)),
    }
    const resolvedParams: TimelineEventParams = definition
      ? {
          ...definition,
          instanceId,
          x: params.x,
          y: params.y,
          ...(params.durationTicks !== undefined ? { durationTicks: params.durationTicks } : {}),
          ...(params.emitterClass !== undefined ? { emitterClass: params.emitterClass } : {}),
          ...(params.bulletClass !== undefined ? { bulletClass: params.bulletClass } : {}),
          ...(params.visible !== undefined ? { visible: params.visible } : {}),
          ...(params.keepAliveOffscreen !== undefined ? { keepAliveOffscreen: params.keepAliveOffscreen } : {}),
          ...(params.hspeed !== undefined ? { hspeed: params.hspeed } : {}),
          ...(params.vspeed !== undefined ? { vspeed: params.vspeed } : {}),
          angle: finite(definition.angle, 0) + finite(params.angleOffset, 0),
        }
      : {
          ...inlineDefinition,
          ...params,
          angle: finite(params.angle, 0) + finite(params.angleOffset, 0),
        }
    params = resolvedParams
    const pattern = params.pattern
    if (!pattern || !['ring', 'polygon', 'spiral', 'aimed', 'stream'].includes(pattern)) return null
    if (params.spawnKind === 'emitter' &&
        (typeof params.childEmitterDefId !== 'string' ||
         !definitions.some(item => item.id === params.childEmitterDefId))) return null
    const emitterClass = typeof params.emitterClass === 'string' && params.emitterClass.trim()
      ? params.emitterClass.trim()
      : 'default'
    const x = finite(params.x, 0)
    const y = finite(params.y, 0)
    const movementDirection = typeof params.direction === 'number' && Number.isFinite(params.direction)
      ? velocityFromDirection(Math.max(0, finite(params.speed, 2)), params.direction)
      : undefined
    const hasHspeed = typeof params.hspeed === 'number' && Number.isFinite(params.hspeed)
    const hasVspeed = typeof params.vspeed === 'number' && Number.isFinite(params.vspeed)
    const hasOrbit = typeof params.orbitRadius === 'number'
    const orbitCenterX = hasOrbit ? finite(params.orbitCenterX, x) : undefined
    const orbitCenterY = hasOrbit ? finite(params.orbitCenterY, y) : undefined
    const anchorX = finite(params.anchorX, 400)
    const anchorY = finite(params.anchorY, 304)
    const polarX = x - anchorX
    const polarY = y - anchorY
    const instance: SpawnerInstance = {
      instanceId,
      emitterDefId: typeof params.emitterDefId === 'string' ? params.emitterDefId : inlineDefinition.id,
      emitterClass,
      bulletClass: typeof params.bulletClass === 'string' && params.bulletClass.trim()
        ? params.bulletClass.trim()
        : emitterClass === 'default' ? instanceId : emitterClass,
      x,
      y,
      baseX: x,
      baseY: y,
      vx: hasHspeed ? finite(params.hspeed, 0) : movementDirection?.vx ?? finite(params.vx, 0),
      vy: hasVspeed ? finite(params.vspeed, 0) : movementDirection?.vy ?? finite(params.vy, 0),
      hspeed: hasHspeed ? finite(params.hspeed, 0) : movementDirection?.vx ?? finite(params.vx, 0),
      vspeed: hasVspeed ? finite(params.vspeed, 0) : movementDirection?.vy ?? finite(params.vy, 0),
      direction: finite(params.direction, gmDirection(
        hasHspeed ? finite(params.hspeed, 0) : movementDirection?.vx ?? finite(params.vx, 0),
        hasVspeed ? finite(params.vspeed, 0) : movementDirection?.vy ?? finite(params.vy, 0),
      )),
      gravity: finite(params.gravity, 0),
      gravityDirection: finite(params.gravityDirection, 270),
      friction: Math.max(0, finite(params.friction, 0)),
      orbitCenterX,
      orbitCenterY,
      orbitRadius: typeof params.orbitRadius === 'number' ? Math.max(0, params.orbitRadius) : undefined,
      orbitSpeed: finite(params.orbitSpeed, 0),
      orbitAngle: Math.atan2(
        y - (orbitCenterY ?? y),
        x - (orbitCenterX ?? x),
      ),
      anchorX,
      anchorY,
      radialSpeed: finite(params.radialSpeed, 0),
      angularSpeed: finite(params.angularSpeed, 0),
      polarRadius: Math.hypot(polarX, polarY),
      polarAngle: Math.atan2(polarY, polarX),
      polarOriginX: polarX,
      polarOriginY: polarY,
      behaviorSteps: (params.behaviorSteps ?? []).slice().sort((left, right) => left.atTick - right.atTick),
      behaviorStepIndex: 0,
      pathPoints: Array.isArray(params.pathPoints) ? params.pathPoints.map(point => ({ ...point })) : [],
      pathIndex: 0,
      pathElapsed: 0,
      pathStartX: x,
      pathStartY: y,
      visible: params.visible ?? true,
      keepAliveOffscreen: params.keepAliveOffscreen === true,
      emitterColor: validHex(params.emitterColor) ? params.emitterColor : DEFAULT_MARKER_COLOR,
      remainingTicks: Math.max(0, Math.floor(finite(params.durationTicks, 0))),
      intervalTicks: finite(params.intervalTicks, 10) > 0
        ? Math.max(1, Math.floor(finite(params.intervalTicks, 10)))
        : 10,
      pattern,
      spawnKind: params.spawnKind === 'emitter' ? 'emitter' : 'bullet',
      ...(typeof params.childEmitterDefId === 'string' ? { childEmitterDefId: params.childEmitterDefId } : {}),
      ...(typeof params.childDurationTicks === 'number' ? { childDurationTicks: params.childDurationTicks } : {}),
      count: Math.max(1, Math.min(1000, Math.floor(finite(params.count, 1)))),
      speed: Math.max(0, Math.min(100, finite(params.speed, 2))),
      angle: finite(params.angle, 0),
      spinSpeed: finite(params.spinSpeed, 0),
      spreadDeg: Math.max(0, Math.min(360, finite(params.spreadDeg, 0))),
      sprite: params.sprite ?? 'cherry',
      tint: validHex(params.tint) ? params.tint : '#ffffff',
      scale: Math.max(0.1, Math.min(10, finite(params.scale, 1))),
      accel: finite(params.accel, 0),
      curve: finite(params.curve, 0),
      bounceCount: Math.max(0, Math.floor(finite(params.bounceCount, 0))),
      paused: false,
      ageTicks: 0,
    }
    this.instances.set(instanceId, instance)
    return instance
  }

  modify(params: TimelineEventParams) {
    const targets = this.select(params)
    for (const instance of targets) {
      if (params.intervalTicks !== undefined) instance.intervalTicks = Math.max(1, Math.floor(params.intervalTicks))
      if (params.speed !== undefined) instance.speed = Math.max(0, Math.min(100, params.speed))
      if (params.spinSpeed !== undefined) instance.spinSpeed = params.spinSpeed
      if (params.hspeed !== undefined) instance.vx = params.hspeed
      else if (params.vx !== undefined) instance.vx = params.vx
      if (params.vspeed !== undefined) instance.vy = params.vspeed
      else if (params.vy !== undefined) instance.vy = params.vy
      if (params.direction !== undefined) {
        const velocity = velocityFromDirection(Math.hypot(instance.vx, instance.vy) || instance.speed, params.direction)
        instance.vx = velocity.vx
        instance.vy = velocity.vy
      }
      if (params.gravity !== undefined) instance.gravity = params.gravity
      if (params.gravityDirection !== undefined) instance.gravityDirection = params.gravityDirection
      if (params.friction !== undefined) instance.friction = Math.max(0, params.friction)
      if (params.accel !== undefined) instance.accel = params.accel
      if (params.curve !== undefined) instance.curve = params.curve
      if (params.radialSpeed !== undefined) instance.radialSpeed = params.radialSpeed
      if (params.angularSpeed !== undefined) instance.angularSpeed = params.angularSpeed
      if (params.paused !== undefined) instance.paused = params.paused
      instance.hspeed = instance.vx
      instance.vspeed = instance.vy
      instance.direction = gmDirection(instance.vx, instance.vy)
    }
    return targets.length
  }

  destroy(params: TimelineEventParams) {
    const targets = this.select(params)
    for (const instance of targets) this.instances.delete(instance.instanceId)
    return targets
  }

  update(player: Player, pool: BulletPool) {
    for (const instance of [...this.instances.values()]) {
      if (!this.instances.has(instance.instanceId)) continue
      if (!instance.paused) {
        stepMotion50fps(instance, instance.ageTicks, step => this.applyBehaviorStep(instance, player, step), () => {
          if (instance.pathPoints.length || (instance.orbitRadius !== undefined &&
            instance.orbitCenterX !== undefined && instance.orbitCenterY !== undefined &&
            instance.radialSpeed === 0 && instance.angularSpeed === 0)) return 'none'
          return 'emitter'
        })
        instance.hspeed = instance.vx
        instance.vspeed = instance.vy
        instance.direction = gmDirection(instance.vx, instance.vy)
        if (instance.pathPoints.length) {
          this.updatePath(instance)
        } else if (instance.orbitRadius !== undefined && instance.orbitCenterX !== undefined &&
          instance.orbitCenterY !== undefined && instance.radialSpeed === 0 && instance.angularSpeed === 0) {
          instance.orbitAngle += radians(instance.orbitSpeed)
          instance.x = instance.orbitCenterX + Math.cos(instance.orbitAngle) * instance.orbitRadius
          instance.y = instance.orbitCenterY - Math.sin(instance.orbitAngle) * instance.orbitRadius
        }
        instance.angle += instance.spinSpeed
        if (instance.ageTicks === 0 || instance.ageTicks % instance.intervalTicks === 0) {
          this.emit(instance, player, pool)
        }
      }
      instance.ageTicks++
      if (instance.remainingTicks > 0) {
        instance.remainingTicks--
        if (instance.remainingTicks === 0) this.instances.delete(instance.instanceId)
      }
    }
  }

  getInstances() {
    return [...this.instances.values()]
  }

  draw(ctx: CanvasRenderingContext2D, frame: number) {
    for (const instance of this.instances.values()) {
      if (!instance.visible) continue
      const pulse = 0.82 + Math.sin(frame * 0.1 + instance.ageTicks * 0.04) * 0.18
      ctx.save()
      ctx.translate(instance.x, instance.y)
      ctx.rotate(radians(instance.angle))
      ctx.globalAlpha = instance.paused ? 0.45 : 0.8
      ctx.strokeStyle = instance.emitterColor
      ctx.fillStyle = instance.emitterColor
      ctx.shadowColor = instance.emitterColor
      ctx.shadowBlur = 14
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.arc(0, 0, 12 * pulse, 0, Math.PI * 2)
      ctx.stroke()
      for (let index = 0; index < 4; index++) {
        ctx.rotate(Math.PI / 2)
        ctx.beginPath()
        ctx.moveTo(-3, -18)
        ctx.lineTo(0, -23)
        ctx.lineTo(3, -18)
        ctx.stroke()
      }
      ctx.shadowBlur = 0
      ctx.beginPath()
      ctx.arc(0, 0, 3.5 * pulse, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
    }
  }

  private select(params: TimelineEventParams) {
    const targetClass = params.targetClass === '*' ? undefined : params.targetClass
    const hasSelector = Boolean(params.targetId || targetClass)
    return [...this.instances.values()].filter(instance => {
      if (!hasSelector) return true
      return (!params.targetId || instance.instanceId === params.targetId) &&
        (!targetClass || instance.emitterClass === targetClass ||
          instance.bulletClass === targetClass || instance.emitterDefId === targetClass)
    })
  }

  private emit(instance: SpawnerInstance, player: Player, pool: BulletPool) {
    const total = instance.pattern === 'stream' ? Math.min(1, instance.count) : instance.count
    const aimed = instance.pattern === 'aimed'
      ? Math.atan2(-(player.y + 10 - instance.y), player.x - instance.x) * 180 / Math.PI
      : instance.angle
    const options = {
      sprite: instance.sprite,
      bulletClass: instance.bulletClass,
      emitterId: instance.instanceId,
      tint: instance.tint,
      scale: instance.scale,
      accel: instance.accel,
      curve: instance.curve,
      gravity: instance.gravity,
      gravityDirection: instance.gravityDirection,
      friction: instance.friction,
      bounceCount: instance.bounceCount,
      anchorX: instance.anchorX,
      anchorY: instance.anchorY,
      radialSpeed: instance.radialSpeed,
      angularSpeed: instance.angularSpeed,
      behaviorSteps: instance.behaviorSteps,
      keepAliveOffscreen: instance.keepAliveOffscreen,
    }
    for (let index = 0; index < total; index++) {
      let angle = aimed
      if (instance.pattern === 'ring' || instance.pattern === 'polygon') {
        angle += index * 360 / total
      } else if (instance.pattern === 'aimed' || instance.pattern === 'stream') {
        const spread = total > 1 ? instance.spreadDeg / (total - 1) : 0
        angle += (index - (total - 1) / 2) * spread
      } else if (instance.pattern === 'spiral') {
        angle += index * (instance.spreadDeg || 18)
      }
      if (instance.spawnKind === 'emitter') {
        this.childSequence++
        this.spawn({
          emitterDefId: instance.childEmitterDefId,
          instanceId: `child:${instance.instanceId}:${instance.ageTicks}:${index}:${this.childSequence}`,
          x: instance.x,
          y: instance.y,
          hspeed: Math.cos(radians(angle)) * instance.speed,
          vspeed: -Math.sin(radians(angle)) * instance.speed,
          ...(instance.childDurationTicks !== undefined ? { durationTicks: instance.childDurationTicks } : {}),
        }, this.definitions)
      } else {
        pool.spawn(instance.x, instance.y, radians(angle), instance.speed, options)
      }
    }
  }

  private updatePath(instance: SpawnerInstance) {
    const point = instance.pathPoints[instance.pathIndex]
    if (!point) return
    instance.pathElapsed++
    const raw = Math.min(1, instance.pathElapsed / point.durationTicks)
    const eased = raw * raw * (3 - 2 * raw)
    instance.x = instance.pathStartX + (point.x - instance.pathStartX) * eased
    instance.y = instance.pathStartY + (point.y - instance.pathStartY) * eased
    if (raw >= 1) {
      instance.pathStartX = point.x
      instance.pathStartY = point.y
      instance.pathIndex++
      instance.pathElapsed = 0
    }
  }

  private applyBehaviorStep(instance: SpawnerInstance, player: Player, step: BulletBehaviorStep) {
    if (step.speed !== undefined) instance.speed = Math.max(0, Math.min(100, step.speed))
    if (step.direction !== undefined) {
      const velocity = velocityFromDirection(instance.speed, step.direction)
      instance.vx = velocity.vx
      instance.vy = velocity.vy
    }
    if (step.hspeed !== undefined) instance.vx = step.hspeed
    if (step.vspeed !== undefined) instance.vy = step.vspeed
    if (step.direction !== undefined) {
      const velocity = velocityFromDirection(Math.hypot(instance.vx, instance.vy) || instance.speed, step.direction)
      instance.vx = velocity.vx
      instance.vy = velocity.vy
    }
    if (step.angle !== undefined) instance.angle = step.angle
    if (step.tint !== undefined && validHex(step.tint)) instance.tint = step.tint
    if (step.scale !== undefined) instance.scale = Math.max(0.1, Math.min(10, step.scale))
    if (step.targetX !== undefined || step.targetY !== undefined) {
      const targetX = step.targetX ?? player.x
      const targetY = step.targetY ?? player.y + 10
      instance.angle = Math.atan2(-(targetY - instance.y), targetX - instance.x) * 180 / Math.PI
    }
  }
}

export function deriveEmitterTimelineSpans(
  markers: TimelineMarker[],
  durationSec: number,
  definitions: EmitterDefinition[] = [],
): EmitterTimelineSpan[] {
  const events = markers.flatMap((marker, markerIndex) => marker.events.map((event, eventIndex) => ({
    timeSec: marker.timeSec + (event.delayTicks !== undefined
      ? event.delayTicks / 50
      : 0),
    markerIndex,
    eventIndex,
    event,
  }))).filter(item => item.event.type === 'spawn_emitter' || item.event.type === 'destroy_emitter')
    .sort((left, right) => left.timeSec - right.timeSec || left.markerIndex - right.markerIndex || left.eventIndex - right.eventIndex)
  const active = new Map<string, EmitterTimelineSpan>()
  const spans: EmitterTimelineSpan[] = []
  const close = (instanceId: string, endSec: number) => {
    const span = active.get(instanceId)
    if (!span) return
    span.endSec = Math.max(span.startSec, Math.min(durationSec, endSec))
    if (span.endSec > span.startSec) spans.push(span)
    active.delete(instanceId)
  }

  for (const { timeSec, event } of events) {
    for (const [instanceId, span] of active) {
      if (span.endSec <= timeSec) close(instanceId, span.endSec)
    }
    const params = event.params
    if (event.type === 'spawn_emitter' && typeof params.instanceId === 'string') {
      close(params.instanceId, timeSec)
      const definition = definitions.find(item => item.id === params.emitterDefId)
      const emitterColor = params.emitterColor ?? definition?.emitterColor
      const color = validHex(emitterColor)
        ? emitterColor
        : MARKER_COLOR_PALETTE[active.size % MARKER_COLOR_PALETTE.length]
      active.set(params.instanceId, {
        instanceId: params.instanceId,
        ...(typeof params.emitterClass === 'string' ? { emitterClass: params.emitterClass } : {}),
        ...(typeof params.bulletClass === 'string' || typeof definition?.bulletClass === 'string'
          ? { bulletClass: params.bulletClass ?? definition?.bulletClass }
          : {}),
        ...(typeof params.emitterDefId === 'string' ? { emitterDefId: params.emitterDefId } : {}),
        startSec: timeSec,
        endSec: Math.min(durationSec, params.durationTicks ? timeSec + params.durationTicks / 50 : durationSec),
        color,
      })
    } else if (event.type === 'destroy_emitter') {
      const targetClass = params.targetClass === '*' ? undefined : params.targetClass
      const matches = [...active.values()].filter(span =>
        (!params.targetId && !targetClass) ||
        (!params.targetId || span.instanceId === params.targetId) &&
        (!targetClass || span.emitterClass === targetClass ||
          span.bulletClass === targetClass || span.emitterDefId === targetClass),
      )
      for (const span of matches) close(span.instanceId, timeSec)
    }
  }
  for (const span of active.values()) {
    span.endSec = Math.max(span.startSec, Math.min(durationSec, span.endSec))
    if (span.endSec > span.startSec) spans.push(span)
  }
  return spans
}
