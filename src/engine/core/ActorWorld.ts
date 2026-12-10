import type { ActorControlEvent, ActorKind, ActorSpawnEvent, BehaviorModule, EntityBlueprint, RuntimeEmitterOverride, SplitModule } from '../../types/blueprint'
import { getBlueprintEmitters } from '../../types/blueprint'
import type { TimelineEventParams } from '../../types/timeline'
import type { PlatformSurface } from '../PlatformManager'
import type { Player } from '../Player'
import type { PreparedCompositeSprite, SpriteManager } from '../SpriteManager'
import { Actor } from './Actor'
import { createBehaviorModule } from './Modules'
import { SeededRng } from '../SeededRng'
import { resolveNumberOrRange } from '../../types/randomRange'
import { getBlockSpatialGrid } from '../BlockSpatialGrid'
import type { BlockSegment } from '../../types/timeline'
import type { SetEmitterEventParams } from '../../types/timeline'

interface ActorWorldSnapshot {
  sequence: number
  beatCounter: number
  rngState: number
  actors: Array<{
    state: Record<string, unknown>
    parentId: string | null
    children: string[]
    modules: Array<Record<string, unknown>>
  }>
}
export const emitterOverrideKey = (blueprintId: string, emitterId: string) => `${blueprintId}::${emitterId}`

export interface ActorWorldOptions {
  width?: number
  height?: number
}

export interface ActorSpawnOptions extends Partial<ActorSpawnEvent> {
  legacyMirror?: boolean
  visible?: boolean
  maxTicks?: number | { min: number; max: number }
  emitterId?: string
}

const rank: Record<ActorKind, number> = { platform: 0, anchor: 1, emitter: 1, bullet: 2 }
const radians = (degrees: number) => degrees * Math.PI / 180
const overlaps = (aStart: number, aEnd: number, bStart: number, bEnd: number) =>
  aStart < bEnd && aEnd > bStart

type SpawnArea = NonNullable<NonNullable<EntityBlueprint['emitter']>['spawnArea']>

export function sampleSpawnAreaOffset(area: SpawnArea, rng: SeededRng) {
  if (area.shape === 'circle') {
    const radius = Math.max(0, area.radius) * Math.sqrt(rng.next())
    const theta = rng.range(0, Math.PI * 2)
    return { x: Math.cos(theta) * radius, y: Math.sin(theta) * radius }
  }
  return {
    x: rng.range(Math.min(area.minX, area.maxX), Math.max(area.minX, area.maxX)),
    y: rng.range(Math.min(area.minY, area.maxY), Math.max(area.minY, area.maxY)),
  }
}

export class ActorWorld {
  readonly width: number
  readonly height: number
  readonly actors = new Map<string, Actor>()
  readonly blueprints = new Map<string, EntityBlueprint>()
  beatCounter = 0
  player: Player | null = null
  readonly rng = new SeededRng()
  private activeBlockSegment: BlockSegment | null = null
  private sequence = 0
  private readonly stepActors: Actor[] = []
  private runtimeEmitterOverrides: ReadonlyMap<string, RuntimeEmitterOverride> = new Map()
  private readonly spriteMaterials = new WeakMap<Actor, {
    sprite: string
    tint: string
    fillColor: string
    outlineColor: string
    material: PreparedCompositeSprite
  }>()

  constructor(options: ActorWorldOptions = {}) {
    this.width = options.width ?? 800
    this.height = options.height ?? 608
  }

  setBlueprints(blueprints: EntityBlueprint[] = []) {
    this.blueprints.clear()
    for (const blueprint of blueprints) this.registerBlueprint(blueprint)
  }

  setRuntimeEmitterOverrides(overrides: ReadonlyMap<string, RuntimeEmitterOverride>) {
    this.runtimeEmitterOverrides = overrides
  }

  setSeed(seed: number) {
    this.rng.restore(seed >>> 0)
  }

  setActiveBlockSegment(segment: BlockSegment | null) {
    this.activeBlockSegment = segment
  }

  moveActorWithBlockBounce(actor: Actor, dx: number, dy: number) {
    if (actor.ageTicks < actor.bounceDelayTicks) {
      actor.setPosition(actor.x + dx, actor.y + dy)
      return
    }
    const blocks = this.activeBlockSegment?.blocks
    if (!blocks?.length) {
      actor.setPosition(actor.x + dx, actor.y + dy)
      return
    }
    const grid = getBlockSpatialGrid(blocks)
    const startX = actor.x
    const startY = actor.y
    const halfWidth = actor.width * actor.renderScaleX / 2
    const halfHeight = actor.height * actor.renderScaleY / 2
    let bounced = false
    let bouncedX = false
    let bouncedY = false
    let exhausted = false
    const canBounce = actor.maxBounces === 0 || actor.bounceCount < actor.maxBounces || actor.bouncedThisTick
    let resolvedX = startX + dx
    if (dx !== 0) {
      const sweepLeft = Math.min(startX, resolvedX) - halfWidth
      const sweepRight = Math.max(startX, resolvedX) + halfWidth
      grid.forEachCandidate(sweepLeft, startY - halfHeight, sweepRight, startY + halfHeight, block => {
        if (exhausted || !overlaps(startY - halfHeight, startY + halfHeight, block.y, block.y + block.h)) return
        const blockLeft = block.x
        const blockRight = block.x + block.w
        const oldLeft = startX - halfWidth
        const oldRight = startX + halfWidth
        const newLeft = resolvedX - halfWidth
        const newRight = resolvedX + halfWidth
        if (dx > 0 && ((oldRight <= blockLeft && newRight >= blockLeft) ||
            (oldLeft < blockRight && oldRight > blockLeft))) {
          if (!canBounce) { exhausted = true; return }
          resolvedX = Math.min(resolvedX, blockLeft - halfWidth)
          bounced = true
          bouncedX = true
        } else if (dx < 0 && ((oldLeft >= blockRight && newLeft <= blockRight) ||
            (oldLeft < blockRight && oldRight > blockLeft))) {
          if (!canBounce) { exhausted = true; return }
          resolvedX = Math.max(resolvedX, blockRight + halfWidth)
          bounced = true
          bouncedX = true
        }
      })
    }
    if (exhausted) {
      if (actor.bounceOnExhaust === 'destroy') actor.destroy()
      else actor.setPosition(startX + dx, startY + dy)
      return
    }
    actor.setPosition(resolvedX, startY)
    let resolvedY = startY + dy
    if (dy !== 0) {
      const sweepTop = Math.min(startY, resolvedY) - halfHeight
      const sweepBottom = Math.max(startY, resolvedY) + halfHeight
      grid.forEachCandidate(resolvedX - halfWidth, sweepTop, resolvedX + halfWidth, sweepBottom, block => {
        if (exhausted || !overlaps(resolvedX - halfWidth, resolvedX + halfWidth, block.x, block.x + block.w)) return
        const blockTop = block.y
        const blockBottom = block.y + block.h
        const oldTop = startY - halfHeight
        const oldBottom = startY + halfHeight
        const newTop = resolvedY - halfHeight
        const newBottom = resolvedY + halfHeight
        if (dy > 0 && ((oldBottom <= blockTop && newBottom >= blockTop) ||
            (oldTop < blockBottom && oldBottom > blockTop))) {
          if (!canBounce) { exhausted = true; return }
          resolvedY = Math.min(resolvedY, blockTop - halfHeight)
          bounced = true
          bouncedY = true
        } else if (dy < 0 && ((oldTop >= blockBottom && newTop <= blockBottom) ||
            (oldTop < blockBottom && oldBottom > blockTop))) {
          if (!canBounce) { exhausted = true; return }
          resolvedY = Math.max(resolvedY, blockBottom + halfHeight)
          bounced = true
          bouncedY = true
        }
      })
    }
    if (exhausted) {
      if (actor.bounceOnExhaust === 'destroy') actor.destroy()
      else actor.setPosition(startX + dx, startY + dy)
      return
    }
    actor.setPosition(resolvedX, resolvedY)
    if (!bounced) return
    if (bouncedX) actor.hspeed = actor.hspeed === 0 ? -Math.abs(dx) : -actor.hspeed
    if (bouncedY) actor.vspeed = actor.vspeed === 0 ? -Math.abs(dy) : -actor.vspeed
    actor.speed = Math.hypot(actor.hspeed, actor.vspeed)
    actor.angle = (360 - Math.atan2(actor.vspeed, actor.hspeed) * 180 / Math.PI + 360) % 360
    actor.lastMoveDirectionDeg = Math.atan2(actor.vspeed, actor.hspeed) * 180 / Math.PI
    actor.renderAngleDeg = actor.followDirection
      ? actor.lastMoveDirectionDeg + actor.imageAngleOffset
      : actor.renderAngleDeg
    if (!actor.bouncedThisTick) {
      actor.bounceCount++
      actor.bouncedThisTick = true
    }
  }

  registerBlueprint(blueprint: EntityBlueprint) {
    this.blueprints.set(blueprint.id, blueprint)
  }

  reset() {
    for (const actor of this.actors.values()) actor.destroy()
    this.actors.clear()
    this.sequence = 0
    this.beatCounter = 0
  }

  createSnapshot(): ActorWorldSnapshot {
    return {
      sequence: this.sequence,
      beatCounter: this.beatCounter,
      rngState: this.rng.snapshot(),
      actors: [...this.actors.values()].map(actor => ({
        state: actor.cloneActorState(),
        parentId: actor.parent?.instanceId ?? null,
        children: actor.children.map(child => child.instanceId),
        modules: actor.modules.map(module => ({ ...module, definition: { ...module.definition } })),
      })),
    }
  }

  restoreSnapshot(snapshot: ActorWorldSnapshot) {
    this.reset()
    this.sequence = snapshot.sequence
    this.beatCounter = snapshot.beatCounter
    this.rng.restore(snapshot.rngState)
    const relations: Array<{ actor: Actor; parentId: string | null; children: string[] }> = []
    for (const saved of snapshot.actors) {
      const state = saved.state
      const blueprintId = String(state.id)
      const blueprint = this.blueprints.get(blueprintId)
      if (!blueprint) continue
      const actor = new Actor(blueprint, Number(state.x), Number(state.y), {
        instanceId: String(state.instanceId),
        tag: String(state.tag),
      })
      Object.assign(actor, state)
      actor.modules = saved.modules.map(moduleState => {
        const definition = moduleState.definition as BehaviorModule
        const module = createBehaviorModule(definition)
        Object.assign(module, moduleState)
        return module
      })
      this.actors.set(actor.instanceId, actor)
      relations.push({ actor, parentId: saved.parentId, children: saved.children })
    }
    for (const relation of relations) {
      relation.actor.parent = relation.parentId ? this.actors.get(relation.parentId) ?? null : null
      relation.actor.children = relation.children
        .map(id => this.actors.get(id))
        .filter((child): child is Actor => Boolean(child))
    }
  }

  spawn(event: ActorSpawnEvent, options: ActorSpawnOptions = {}) {
    const blueprint = this.blueprints.get(event.blueprintId)
    if (!blueprint) return null
    const player = this.getPlayerPosition()
    const x = resolveNumberOrRange(event.x, event.relativeToPlayerPos ? 0 : 400, this.rng)
    const y = resolveNumberOrRange(event.y, event.relativeToPlayerPos ? 0 : 120, this.rng)
    const spawnX = event.relativeToPlayerPos ? player.x + x : x
    const spawnY = event.relativeToPlayerPos ? player.y + y : y
    const angleOffset = resolveNumberOrRange(event.angleOffset, 0, this.rng)
    const angle = event.relativeToPlayerAngle
      ? this.angleTowardPlayer(spawnX, spawnY, player) + angleOffset
      : angleOffset
    return this.spawnBlueprint(blueprint, {
      ...event, ...options, x: spawnX, y: spawnY, angleOffset: angle,
    })
  }

  spawnBlueprint(blueprintOrId: EntityBlueprint | string, options: ActorSpawnOptions = {}, depth = 0): Actor | null {
    if (depth > 16) throw new Error('EntityBlueprint attachment depth exceeds 16.')
    const blueprint = typeof blueprintOrId === 'string' ? this.blueprints.get(blueprintOrId) : blueprintOrId
    if (!blueprint) return null
    const sourceEmitters = getBlueprintEmitters(blueprint)
    if (sourceEmitters.some(emitter => {
      const override = this.runtimeEmitterOverrides.get(emitterOverrideKey(blueprint.id, emitter.id))
      return (override?.enabled ?? emitter.enabled !== false) &&
        Boolean(override?.spawnBlueprintId ?? emitter.spawnBlueprintId)
    }) &&
        [...this.actors.values()].filter(actor => actor.alive &&
          actor.emitterStates.some((state, index) => state.enabled &&
            Boolean(actor.emitterConfigs[index]?.spawnBlueprintId))).length >= 64) return null
    const instanceId = options.instanceId?.trim() || `${blueprint.id}:${++this.sequence}`
    if (this.actors.has(instanceId)) return null
    const resolve = (value: number | { min: number; max: number } | undefined, fallback: number) =>
      resolveNumberOrRange(value, fallback, this.rng)
    const x = resolve(options.x, 0)
    const y = resolve(options.y, 0)
    const baseSpin = resolve(blueprint.spinSpeed, 0)
    const spinSpeedDeg = baseSpin * (blueprint.spinRandomSign === true
      ? this.rng.next() < 0.5 ? -1 : 1
      : 1)
    const resolvedEmitters = sourceEmitters.map(emitter => ({
      ...emitter,
      enabled: emitter.enabled !== false,
      intervalTicks: Math.max(1, Math.floor(resolve(emitter.intervalTicks, 10))),
    }))
    const visual = blueprint.visual
    const resolvedBlueprint: EntityBlueprint = {
      ...blueprint,
      emitters: resolvedEmitters,
      ...(visual ? { visual: {
        ...visual,
        scale: resolve(visual.scale, 1),
        imageAngle: resolve(visual.imageAngle, 0),
        imageAngleSpeed: resolve(visual.imageAngleSpeed, 0),
      } } : {}),
      ...(blueprint.maxTicks !== undefined ? { maxTicks: resolve(blueprint.maxTicks, 0) } : {}),
      bounceDelayTicks: Math.max(0, Math.floor(resolveNumberOrRange(blueprint.bounceDelayTicks, 0, this.rng))),
      ...(blueprint.emitter ? { emitter: {
        ...blueprint.emitter,
        intervalTicks: Math.max(1, Math.floor(resolve(blueprint.emitter.intervalTicks, 10))),
      } } : {}),
      modules: blueprint.modules.map(module => module.type === 'Linear'
        ? { ...module, speed: resolve(module.speed, 0), angle: resolve(module.angle, 0) }
        : module),
      ...(blueprint.bounce ? { bounce: {
        ...blueprint.bounce,
        maxBounces: blueprint.bounce.enabled
          ? Math.max(0, Math.round(resolve(blueprint.bounce.maxBounces, 0)))
          : typeof blueprint.bounce.maxBounces === 'number' ? blueprint.bounce.maxBounces : 0,
      } } : {}),
    }
    const spawnAngle = options.angleOffset !== undefined ? resolve(options.angleOffset, 0) : undefined
    const actorOptions = {
      instanceId,
      ...(options.tag ? { tag: options.tag } : {}),
      ...(options.maxTicks !== undefined ? { maxTicks: resolve(options.maxTicks, 0) } : {}),
      ...(options.visible !== undefined ? { visible: options.visible } : {}),
      ...(options.legacyMirror !== undefined ? { legacyMirror: options.legacyMirror } : {}),
      ...(spawnAngle !== undefined ? { angleOffset: spawnAngle } : {}),
      ...(options.emitterId ? { emitterId: options.emitterId } : {}),
      spinSpeedDeg,
    }
    const actor = new Actor(resolvedBlueprint, x, y, actorOptions)
    for (let index = 0; index < actor.emitterStates.length; index++) {
      const state = actor.emitterStates[index]
      const runtimeOverride = this.runtimeEmitterOverrides.get(emitterOverrideKey(actor.id, state.id))
      if (runtimeOverride) this.applyEmitterOverride(state, runtimeOverride)
    }
    if (options.speed !== undefined) {
      actor.setLinearVelocity(resolve(options.speed, 0), spawnAngle ?? 0)
    }
    if (options.lifeTicks !== undefined) actor.maxTicks = Math.max(0, Math.floor(resolve(options.lifeTicks, 0)))
    this.actors.set(instanceId, actor)
    if (options.parentId) {
      const parent = this.actors.get(options.parentId)
      if (parent) parent.attach(actor)
    }
    for (const attachment of blueprint.attachments ?? []) {
      const childBlueprint = this.blueprints.get(attachment.blueprintId)
      if (!childBlueprint) continue
      let childX = x + (attachment.offsetX ?? 0)
      let childY = y + (attachment.offsetY ?? 0)
      const orbitRadius = attachment.orbitRadius
      const orbitSpeed = attachment.orbitSpeed
      const startAngle = attachment.startAngleDeg
      const childModules = [...childBlueprint.modules]
      if (orbitRadius !== undefined || orbitSpeed !== undefined) {
        childModules.push({
          type: 'Orbit',
          radius: orbitRadius ?? Math.hypot(attachment.offsetX ?? 0, attachment.offsetY ?? 0),
          angularSpeed: orbitSpeed ?? 0,
          ...(startAngle !== undefined ? { startAngleDeg: startAngle } : {}),
        })
      }
      const attachedBlueprint = childModules.length === childBlueprint.modules.length
        ? childBlueprint
        : { ...childBlueprint, modules: childModules }
      if (orbitRadius !== undefined) {
        const angle = radians(startAngle ?? 0)
        childX = x + Math.cos(angle) * orbitRadius
        childY = y + Math.sin(angle) * orbitRadius
      }
      const child = this.spawnBlueprint(attachedBlueprint, {
        x: childX,
        y: childY,
        tag: options.legacyMirror ? actor.tag : undefined,
        legacyMirror: options.legacyMirror,
        visible: options.legacyMirror ? false : undefined,
      }, depth + 1)
      if (child) {
        actor.attach(child)
        if (options.legacyMirror) child.visible = false
      }
    }
    for (let index = 0; index < actor.emitterStates.length; index++) {
      const state = actor.emitterStates[index]
      const config = actor.emitterConfigs[index]
      if (state.enabled && config?.emitOnceOnSpawn && (state.spawnBlueprintIdOverride ?? config.spawnBlueprintId)) {
        state.emittedOnce = true
        this.emitFrom(actor, state.id)
      }
    }
    return actor
  }

  step50fps(player: Player | null = this.player, invincible = false) {
    this.player = player
    let actorCount = 0
    for (const actor of this.actors.values()) this.stepActors[actorCount++] = actor
    this.stepActors.length = actorCount
    for (let index = 0; index < actorCount; index++) {
      const actor = this.stepActors[index]
      if (actor.alive && this.actors.get(actor.instanceId) === actor) {
        if (actor.parentId === null && this.isOutsideHardKillZone(actor)) {
          actor.destroy()
          continue
        }
        actor.step50fps(this)
        if (actor.alive && actor.parentId === null && this.isOutsideHardKillZone(actor)) {
          actor.destroy()
          continue
        }
        if (!actor.frozen && actor.alive) this.applySpeedPulse(actor)
      }
    }
    for (let index = 0; index < actorCount; index++) {
      const actor = this.stepActors[index]
      if (!actor.alive || actor.parentId === null) continue
      const parent = this.actors.get(actor.parentId)
      if (!parent?.alive) actor.destroy()
      else {
        actor.syncToAttachedParent(parent)
        if (this.isOutsideHardKillZone(actor)) actor.destroy()
      }
    }
    for (let index = 0; index < actorCount; index++) {
      const actor = this.stepActors[index]
      if (!actor.alive || !actor.collidable || actor.legacyMirror || invincible || !player || player.dead) continue
      if (this.intersectsPlayer(actor, player)) player.kill()
    }
    for (const [id, actor] of this.actors) {
      if (!actor.alive) this.actors.delete(id)
    }
    this.stepActors.length = 0
  }

  private isOutsideHardKillZone(actor: Actor) {
    if (actor.isPlatform || actor.kind === 'platform' || actor.keepAliveOffscreen) return false
    return actor.x < -400 || actor.x > 1200 || actor.y < -400 || actor.y > 1008
  }

  notifyBeat() {
    this.beatCounter++
  }

  emitFrom(emitter: Actor, emitterId?: string) {
    for (let emitterIndex = 0; emitterIndex < emitter.emitterConfigs.length; emitterIndex++) {
      const config = emitter.emitterConfigs[emitterIndex]
      const state = emitter.emitterStates[emitterIndex]
      if (!config || !state?.enabled || (emitterId && state.id !== emitterId)) continue
      const spawnBlueprintId = state.spawnBlueprintIdOverride ?? config.spawnBlueprintId
      if (!spawnBlueprintId) continue
      const customOffsets = config.customOffsets?.enabled && config.customOffsets.points?.length
        ? config.customOffsets
        : undefined
      const armLayout = customOffsets ? undefined : config.armLayout?.enabled ? config.armLayout : undefined
      const armCount = armLayout ? Math.max(1, Math.floor(armLayout.armCount)) : 0
      const bulletsPerArm = armLayout ? Math.max(1, Math.floor(armLayout.bulletsPerArm)) : 0
      const customScale = customOffsets
        ? resolveNumberOrRange(customOffsets.scale, 1, this.rng)
        : 1
      const count = customOffsets ? customOffsets.points!.length : armLayout ? armCount * bulletsPerArm
        : Math.max(1, Math.min(1000, Math.floor(state.countOverride ?? config.count)))
      const spreadDeg = state.spreadDegOverride ?? config.spreadDeg ?? 0
      const angleOffset = state.angleOffsetOverride ?? config.angle
      const speed = state.speedOverride ?? config.speed
      const spawnArea = config.spawnArea?.enabled ? config.spawnArea : undefined
      const player = this.getPlayerPosition()
      const originX = customOffsets && config.attachToParent
        ? emitter.x
        : config.spawnRelativeToPlayerPos ? player.x : emitter.x
      const originY = customOffsets && config.attachToParent
        ? emitter.y
        : config.spawnRelativeToPlayerPos ? player.y : emitter.y
      const burstOffset = spawnArea?.randomMode === 'per_burst'
        ? sampleSpawnAreaOffset(spawnArea, this.rng)
        : { x: 0, y: 0 }
      for (let index = 0; index < count; index++) {
        const customPoint = customOffsets?.points?.[index]
        const armIdx = armLayout ? Math.floor(index / bulletsPerArm) : 0
        const stepIdx = armLayout ? index % bulletsPerArm : 0
        const armAngle = armLayout ? (360 / armCount) * armIdx : 0
        const localRadius = armLayout
          ? Math.max(0, armLayout.startRadius) + Math.max(0, armLayout.spacing) * stepIdx
          : 0
        if (armLayout && armLayout.startRadius === 0 && stepIdx === 0 && armIdx > 0) continue
        const offset = spawnArea
          ? spawnArea.randomMode === 'per_burst' ? burstOffset : sampleSpawnAreaOffset(spawnArea, this.rng)
          : { x: 0, y: 0 }
        const customRotationDeg = customOffsets?.rotateWithParent !== false && customOffsets
          ? emitter.spinAngleDeg
          : 0
        const customRotation = customRotationDeg * Math.PI / 180
        const localOffsetX = customPoint ? customPoint.dx * customScale + offset.x : 0
        const localOffsetY = customPoint ? customPoint.dy * customScale + offset.y : 0
        const rotatedOffsetX = customOffsets && !config.attachToParent
          ? localOffsetX * Math.cos(customRotation) - localOffsetY * Math.sin(customRotation)
          : localOffsetX
        const rotatedOffsetY = customOffsets && !config.attachToParent
          ? localOffsetX * Math.sin(customRotation) + localOffsetY * Math.cos(customRotation)
          : localOffsetY
        const baseAngle = resolveNumberOrRange(angleOffset, 0, this.rng) +
          emitter.ageTicks * (config.spinSpeed ?? 0) + customRotationDeg
        const angle = baseAngle + armAngle
        const attachedRad = (angle + emitter.spinAngleDeg) * Math.PI / 180
        const spawnX = originX + offset.x +
          (customPoint
            ? rotatedOffsetX - offset.x
            : armLayout ? Math.cos(attachedRad) * localRadius : 0)
        const spawnY = originY + offset.y +
          (customPoint
            ? rotatedOffsetY - offset.y
            : armLayout ? Math.sin(attachedRad) * localRadius : 0)
        const aimedAngle = config.angleRelativeToPlayer || config.pattern === 'aimed'
          ? this.angleTowardPlayer(spawnX, spawnY, player, 10)
          : 0
        const distributed = customPoint?.angleDeg !== undefined
          ? customPoint.angleDeg
          : armLayout ? 0 : count > 1 && spreadDeg > 0
          ? (index / (count - 1) - 0.5) * spreadDeg
          : config.pattern === 'ring' || config.pattern === 'polygon'
          ? index * 360 / count
          : config.pattern === 'spiral' ? index * (spreadDeg || 18) : 0
        const bulletAngle = aimedAngle + distributed + angle
        const bullet = this.spawnBlueprint(spawnBlueprintId, {
          x: spawnX,
          y: spawnY,
          angleOffset: bulletAngle,
          tag: config.bulletTag ?? emitter.tag,
          emitterId: emitter.instanceId,
          legacyMirror: emitter.legacyMirror,
          visible: emitter.legacyMirror ? false : undefined,
        })
        if (!bullet) continue
        if (config.attachToParent) {
          bullet.parentId = emitter.instanceId
          if (customPoint) {
            bullet.usesLocalOffset = true
            bullet.localOffsetX = localOffsetX
            bullet.localOffsetY = localOffsetY
            bullet.localOffsetRotateWithParent = customOffsets?.rotateWithParent !== false
            bullet.localRadius = Math.hypot(localOffsetX, localOffsetY)
            bullet.localAngleDeg = Math.atan2(localOffsetY, localOffsetX) * 180 / Math.PI
          } else {
            bullet.localRadius = localRadius
            bullet.localAngleDeg = angle
          }
          bullet.parent = emitter
          emitter.children.push(bullet)
          bullet.hspeed = 0
          bullet.vspeed = 0
          bullet.speed = 0
          if (customPoint) {
            bullet.syncToAttachedParent(emitter)
          } else {
            bullet.x = emitter.x + Math.cos(attachedRad) * localRadius
            bullet.y = emitter.y + Math.sin(attachedRad) * localRadius
          }
        } else {
          bullet.setLinearVelocity(resolveNumberOrRange(speed, 0, this.rng), bulletAngle)
        }
        if (emitter.legacyMirror) bullet.visible = false
      }
    }
  }

  applyEmitterControl(command: SetEmitterEventParams) {
    let changed = 0
    for (const actor of this.actors.values()) {
      if (!actor.alive || actor.id !== command.targetBlueprintId ||
          command.targetInstanceId && actor.instanceId !== command.targetInstanceId ||
          command.targetTag && actor.tag !== command.targetTag) continue
      for (let index = 0; index < actor.emitterStates.length; index++) {
        const state = actor.emitterStates[index]
        const config = actor.emitterConfigs[index]
        if (!config || command.emitterId !== 'all' && state.id !== command.emitterId) continue
        const wasEnabled = state.enabled
        this.applyEmitterOverride(state, command)
        if (!wasEnabled && state.enabled && config.emitOnceOnSpawn && !state.emittedOnce) {
          state.emittedOnce = true
          this.emitFrom(actor, state.id)
        }
        changed++
      }
    }
    return changed
  }

  private applyEmitterOverride(
    state: Actor['emitterStates'][number],
    override: Partial<RuntimeEmitterOverride> & Pick<SetEmitterEventParams,
      'override_intervalTicks' | 'override_count' | 'override_speed' |
      'override_angleOffset' | 'override_spreadDeg' | 'override_spawnBlueprintId'>,
  ) {
    if (override.enabled !== undefined) state.enabled = override.enabled
    if (override.override_intervalTicks !== false && override.intervalTicks !== undefined) {
      state.intervalTicksOverride = Math.max(1, Math.floor(resolveNumberOrRange(override.intervalTicks, 10, this.rng)))
    }
    if (override.override_count !== false && override.count !== undefined) {
      state.countOverride = Math.max(1, Math.min(1000, Math.floor(resolveNumberOrRange(override.count, 1, this.rng))))
    }
    if (override.override_speed !== false && override.speed !== undefined) {
      state.speedOverride = Math.max(0, Math.min(100, resolveNumberOrRange(override.speed, 0, this.rng)))
    }
    if (override.override_angleOffset !== false && override.angleOffset !== undefined) {
      state.angleOffsetOverride = resolveNumberOrRange(override.angleOffset, 0, this.rng)
    }
    if (override.override_spreadDeg !== false && override.spreadDeg !== undefined) {
      state.spreadDegOverride = Math.max(0, Math.min(360, resolveNumberOrRange(override.spreadDeg, 0, this.rng)))
    }
    if (override.override_spawnBlueprintId !== false && override.spawnBlueprintId !== undefined) {
      state.spawnBlueprintIdOverride = override.spawnBlueprintId
    }
  }

  private getPlayerPosition() {
    const x = this.player?.x
    const y = this.player?.y
    return {
      x: Number.isFinite(x) ? x! : 400,
      y: Number.isFinite(y) ? y! : 555,
    }
  }

  private angleTowardPlayer(x: number, y: number, player: { x: number; y: number }, yOffset = 0) {
    const dx = player.x - x
    const dy = player.y + yOffset - y
    if (Math.hypot(dx, dy) <= 1e-4) return 0
    return (360 - Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360
  }

  private applySpeedPulse(actor: Actor) {
    const pulse = this.blueprints.get(actor.id)?.speedPulse
    if (!pulse?.enabled || !Number.isInteger(pulse.intervalTicks) || pulse.intervalTicks < 1 ||
        actor.ageTicks === 0 || actor.ageTicks % pulse.intervalTicks !== 0) return
    const pulseSpeed = resolveNumberOrRange(pulse.speed, 8, this.rng)
    const currentSpeed = Math.hypot(actor.hspeed, actor.vspeed)
    const direction = currentSpeed > 1e-4
      ? Math.atan2(-actor.vspeed, actor.hspeed)
      : actor.lastMoveAngleDeg * Math.PI / 180
    const targetSpeed = pulse.mode === 'add' ? currentSpeed + pulseSpeed : pulseSpeed
    const directionDeg = direction * 180 / Math.PI
    actor.speed = targetSpeed
    actor.angle = directionDeg
    actor.hspeed = Math.cos(direction) * targetSpeed
    actor.vspeed = -Math.sin(direction) * targetSpeed
    actor.lastMoveAngleDeg = directionDeg
    const linear = actor.modules.find(module => module.definition.type === 'Linear')
    if (linear?.definition.type === 'Linear') {
      linear.definition = { ...linear.definition, speed: targetSpeed, angle: directionDeg }
    }
    if (actor.followDirection) {
      actor.lastMoveDirectionDeg = Math.atan2(actor.vspeed, actor.hspeed) * 180 / Math.PI
      actor.renderAngleDeg = actor.lastMoveDirectionDeg + actor.imageAngleOffset
    }
  }

  splitActor(actor: Actor, definition?: SplitModule) {
    if (!actor.alive) return 0
    const split = definition ?? actor.modules.find(module =>
      module.definition.enabled !== false && module.definition.type === 'Split')?.definition as SplitModule | undefined
    if (!split) return 0
    const count = Math.max(1, Math.min(128, Math.floor(split.count)))
    const spread = split.spreadDeg ?? 360
    const baseAngle = actor.angle
    let spawned = 0
    for (let index = 0; index < count; index++) {
      const angle = baseAngle + (count === 1 ? 0 : (index / count - 0.5) * spread)
      const child = this.spawnBlueprint(split.spawnBlueprintId, {
        x: actor.x,
        y: actor.y,
        angleOffset: angle,
        tag: actor.tag,
        legacyMirror: actor.legacyMirror,
        visible: actor.legacyMirror ? false : undefined,
      })
      if (!child) continue
      child.setLinearVelocity(split.speed ?? actor.speed, angle)
      spawned++
    }
    actor.destroy()
    return spawned
  }

  applyControl(command: ActorControlEvent) {
    const matches = this.findControlTargets(command)
    for (const actor of matches) {
      switch (command.action) {
        case 'destroy': actor.destroy(); break
        case 'freeze': actor.frozen = true; break
        case 'resume': actor.frozen = false; break
        case 'split': this.splitActor(actor); break
        case 'aim_player':
          if (this.player) {
            const angle = 360 - Math.atan2(this.player.y + 10 - actor.y, this.player.x - actor.x) * 180 / Math.PI
            actor.setLinearVelocity(command.value ?? actor.speed, angle)
          }
          break
        case 'accelerate':
          actor.speed = Math.max(0, actor.speed + (command.value ?? 0))
          actor.hspeed = Math.cos(actor.angle * Math.PI / 180) * actor.speed
          actor.vspeed = -Math.sin(actor.angle * Math.PI / 180) * actor.speed
          for (const module of actor.modules) {
            if (module.definition.type === 'Linear') {
              module.definition = { ...module.definition, speed: actor.speed }
            }
          }
          break
      }
    }
    return matches.length
  }

  applyLegacyControl(params: TimelineEventParams, command: ActorControlEvent | null) {
    if (!command) return 0
    const matches = this.findControlTargets(command).filter(actor => actor.collidable)
    for (const actor of matches) {
      if (command.action === 'destroy') actor.destroy()
      else if (command.action === 'split') this.splitActor(actor)
      else if (command.action === 'aim_player' && this.player) {
        const angle = 360 - Math.atan2(this.player.y + 10 - actor.y, this.player.x - actor.x) * 180 / Math.PI
        actor.setLinearVelocity(typeof command.value === 'number' ? command.value : actor.speed, angle)
      } else if (command.action === 'accelerate') {
        const speed = typeof params.speed === 'number'
          ? params.speed
          : actor.speed + (typeof params.accel === 'number' ? params.accel : 0)
        actor.setLinearVelocity(Math.max(0, speed), actor.angle)
        const linear = actor.modules.find(module => module.definition.type === 'Linear')
        if (linear?.definition.type === 'Linear') {
          linear.definition = {
            ...linear.definition,
            ...(typeof params.accel === 'number' ? { accel: params.accel } : {}),
            ...(typeof params.curve === 'number' ? { curve: params.curve } : {}),
          }
        }
      } else if (command.action === 'freeze') actor.frozen = true
      else if (command.action === 'resume') actor.frozen = false
    }
    return matches.length
  }

  private findControlTargets(command: ActorControlEvent) {
    const blueprintId = command.targetBlueprintId?.trim()
    const query = (command.targetTagOrId ?? command.targetTag ?? command.targetId ?? command.target)?.trim() ?? ''
    if (!blueprintId && !query) return []
    return [...this.actors.values()].filter(actor => {
      if (!actor.alive) return false
      if (blueprintId && actor.id !== blueprintId) return false
      if (!query) return true
      if (query === '*' && !blueprintId) return true
      return actor.instanceId === query || actor.tag === query
    })
  }

  destroyLegacyEmitters(params: TimelineEventParams, clearBullets: boolean) {
    const target = typeof params.targetId === 'string' && params.targetId
      ? params.targetId
      : typeof params.targetClass === 'string' && params.targetClass ? params.targetClass : '*'
    const emitters = [...this.actors.values()].filter(actor =>
      actor.emitterStates.length > 0 && (target === '*' || actor.tag === target || actor.instanceId === target),
    )
    for (const emitter of emitters) emitter.destroy()
    if (clearBullets) {
      const ownerIds = new Set(emitters.map(emitter => emitter.instanceId))
      for (const actor of this.actors.values()) {
        if (actor.collidable && actor.legacyMirror && actor.ownerEmitterId && ownerIds.has(actor.ownerEmitterId)) actor.destroy()
      }
    }
    return emitters.length
  }

  clearLegacyPlatforms(platformId?: string) {
    for (const actor of this.actors.values()) {
      if (!actor.isPlatform || !actor.legacyMirror) continue
      if (!platformId || actor.tag === `legacy-platform:${platformId}`) actor.destroy()
    }
  }

  modifyLegacyEmitter(params: TimelineEventParams) {
      const target = typeof params.targetClass === 'string' && params.targetClass
        ? params.targetClass
        : typeof params.targetId === 'string' ? params.targetId : '*'
      let changed = 0
      for (const actor of this.actors.values()) {
        if (!actor.emitterStates.length ||
            (target !== '*' && actor.tag !== target && actor.instanceId !== target)) continue
        for (const state of actor.emitterStates) {
          if (params.intervalTicks !== undefined) state.intervalTicksOverride = params.intervalTicks > 0 ? Math.floor(params.intervalTicks) : 10
          if (params.count !== undefined) state.countOverride = Math.max(1, Math.floor(params.count))
          if (params.speed !== undefined) state.speedOverride = Math.max(0, params.speed)
          if (params.angle !== undefined) state.angleOffsetOverride = params.angle
          if (params.spreadDeg !== undefined) state.spreadDegOverride = params.spreadDeg
        }
        if (params.paused !== undefined) actor.frozen = params.paused
        changed++
      }
      return changed
  }

  applyPatch(actor: Actor, patch: Record<string, any>) {
    const x = typeof patch.x === 'number' && Number.isFinite(patch.x) ? patch.x : actor.x
    const y = typeof patch.y === 'number' && Number.isFinite(patch.y) ? patch.y : actor.y
    if (patch.x !== undefined || patch.y !== undefined) actor.setPosition(x, y)
    if (typeof patch.angle === 'number' && Number.isFinite(patch.angle)) actor.angle = patch.angle
    if (typeof patch.speed === 'number' && Number.isFinite(patch.speed)) actor.speed = Math.max(0, patch.speed)
    if (typeof patch.hspeed === 'number' && Number.isFinite(patch.hspeed)) actor.hspeed = patch.hspeed
    if (typeof patch.vspeed === 'number' && Number.isFinite(patch.vspeed)) actor.vspeed = patch.vspeed
    if (typeof patch.scale === 'number' && Number.isFinite(patch.scale) && patch.scale > 0) actor.scale = patch.scale
    if (typeof patch.tint === 'string' && /^#[0-9a-f]{6}$/i.test(patch.tint)) actor.tint = patch.tint
    if (['cherry', 'bullet', 'orb', 'needle', 'star', 'block'].includes(String(patch.sprite))) {
      actor.sprite = patch.sprite
    }
    if (typeof patch.width === 'number' && Number.isFinite(patch.width) && patch.width > 0) actor.width = patch.width
    if (typeof patch.height === 'number' && Number.isFinite(patch.height) && patch.height > 0) actor.height = patch.height
    if (typeof patch.visible === 'boolean') actor.visible = patch.visible
    if (typeof patch.frozen === 'boolean') actor.frozen = patch.frozen
    const modulePatch = patch.modules
    const patchModules = Array.isArray(modulePatch)
      ? modulePatch as BehaviorModule[]
      : modulePatch && typeof modulePatch === 'object'
        ? Object.entries(modulePatch as Record<string, Record<string, unknown>>).map(([type, values]) =>
            ({ type, ...values }) as unknown as BehaviorModule)
        : []
    for (const module of patchModules) {
      const index = actor.modules.findIndex(instance => instance.definition.type === module.type)
      if (index >= 0) actor.modules[index].definition = { ...actor.modules[index].definition, ...module } as BehaviorModule
      else actor.addModule(module)
    }
    for (const key of ['Linear', 'Gravity', 'Orbit'] as const) {
      const values = patch[key]
      if (!values || typeof values !== 'object') continue
      const index = actor.modules.findIndex(instance => instance.definition.type === key)
      if (index >= 0) actor.modules[index].definition = { ...actor.modules[index].definition, ...values } as BehaviorModule
    }
    const linear = actor.modules.find(module => module.definition.type === 'Linear')
    if (linear?.definition.type === 'Linear') {
      const linearPatch = Array.isArray(modulePatch)
        ? modulePatch.find(module => module.type === 'Linear')
        : modulePatch && typeof modulePatch === 'object'
          ? (modulePatch as Record<string, Record<string, unknown>>).Linear
          : patch.Linear
      const speed = typeof patch.speed === 'number' ? actor.speed : linearPatch?.speed
      const angle = typeof patch.angle === 'number' ? actor.angle : linearPatch?.angle
      if (typeof speed === 'number' && Number.isFinite(speed)) actor.speed = linear.definition.speed = speed
      if (typeof angle === 'number' && Number.isFinite(angle)) actor.angle = linear.definition.angle = angle
      if (typeof speed === 'number' || typeof angle === 'number') {
        actor.hspeed = Math.cos(actor.angle * Math.PI / 180) * actor.speed
        actor.vspeed = -Math.sin(actor.angle * Math.PI / 180) * actor.speed
      }
    }
  }

  getPlatformSurfaces(target: PlatformSurface[] = []): PlatformSurface[] {
    let writeIndex = 0
    for (const actor of this.actors.values()) {
      if (!actor.isPlatform || !actor.alive || actor.legacyMirror) continue
      const surface = target[writeIndex] ?? (target[writeIndex] = {
        id: actor.instanceId, x: 0, y: 0, previousY: 0, width: 0, height: 0,
        dx: 0, dy: 0, active: true, alpha: 1, color: '',
      })
      surface.id = actor.instanceId
      surface.x = actor.x - actor.width * actor.renderScaleX / 2
      surface.y = actor.y - actor.height * actor.renderScaleY / 2
      surface.previousY = actor.previousY - actor.height * actor.renderScaleY / 2
      surface.width = actor.width * actor.renderScaleX
      surface.height = actor.height * actor.renderScaleY
      surface.dx = actor.dx
      surface.dy = actor.dy
      surface.active = actor.active
      surface.alpha = actor.alpha
      surface.color = actor.tint
      writeIndex++
    }
    target.length = writeIndex
    return target
  }

  clearKind(kind: ActorKind) {
    for (const actor of this.actors.values()) {
      if (actor.kind === kind) actor.destroy()
    }
    for (const [id, actor] of this.actors) if (!actor.alive) this.actors.delete(id)
  }

  draw(ctx: CanvasRenderingContext2D, frame: number, sprites?: SpriteManager) {
    const baseTransform = ctx.getTransform()
    const ordered = [...this.actors.values()]
      .filter(actor => actor.alive && actor.visible && !actor.legacyMirror)
      .sort((left, right) => rank[left.kind] - rank[right.kind])
    for (const actor of ordered) {
      if (actor.isPlatform) {
        ctx.save()
        ctx.globalAlpha = actor.alpha
        ctx.fillStyle = actor.tint
        ctx.fillRect(actor.x - actor.width / 2, actor.y - actor.height / 2, actor.width, actor.height)
        ctx.restore()
        continue
      }
      const key = actor.sprite === 'bullet' || actor.sprite === 'cherry' ? actor.sprite : undefined
      if (actor.sprite === 'none') continue
      let drawn = false
      if (key && sprites) {
        const options = {
          scaleX: actor.renderScaleX,
          scaleY: actor.renderScaleY,
          rotation: radians(actor.renderAngleDeg),
          tint: actor.tint,
          fillColor: actor.fillColor,
          outlineColor: actor.outlineColor,
        }
        if (key === 'cherry') {
          let cached = this.spriteMaterials.get(actor)
          if (!cached || cached.sprite !== actor.sprite || cached.tint !== actor.tint ||
              cached.fillColor !== actor.fillColor || cached.outlineColor !== actor.outlineColor) {
            const material = sprites.prepareCompositeSprite(key, options)
            if (material) {
              cached = {
                sprite: actor.sprite,
                tint: actor.tint,
                fillColor: actor.fillColor,
                outlineColor: actor.outlineColor,
                material,
              }
              this.spriteMaterials.set(actor, cached)
            }
          }
          drawn = cached
            ? sprites.drawPreparedComposite(ctx, cached.material, actor.x, actor.y, Math.floor(frame * 6 / 50), options, baseTransform)
            : sprites.drawSprite(ctx, key, actor.x, actor.y, Math.floor(frame * 6 / 50), options)
          if (!cached) ctx.setTransform(baseTransform)
        } else {
          drawn = sprites.drawSprite(ctx, key, actor.x, actor.y, Math.floor(frame * 6 / 50), options)
          ctx.setTransform(baseTransform)
        }
      }
      if (drawn) continue
      ctx.save()
      ctx.translate(actor.x, actor.y)
      ctx.rotate(radians(actor.renderAngleDeg))
      ctx.scale(actor.renderScaleX, actor.renderScaleY)
      ctx.fillStyle = actor.fillColor
      ctx.strokeStyle = actor.outlineColor
      ctx.beginPath()
      ctx.ellipse(0, 0, actor.width / 2, actor.height / 2, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      ctx.restore()
    }
  }

  private intersectsPlayer(actor: Actor, player: Player) {
    const averageScale = (actor.renderScaleX + actor.renderScaleY) / 2
    const halfWidth = actor.width * averageScale / 2
    const halfHeight = actor.height * averageScale / 2
    return actor.x + halfWidth >= player.x - 5.5 &&
      actor.x - halfWidth <= player.x + 5.5 &&
      actor.y + halfHeight >= player.y &&
      actor.y - halfHeight <= player.y + 21
  }
}
