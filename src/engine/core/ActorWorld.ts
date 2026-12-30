import type { ActorControlEvent, ActorKind, ActorSpawnEvent, BehaviorModule, EntityBlueprint, RuntimeEmitterOverride, SplitModule, SpawnZoneConfig } from '../../types/blueprint'
import { getBlueprintEmitters } from '../../types/blueprint'
import type { TimelineEventParams } from '../../types/timeline'
import type { PlatformSurface } from '../PlatformManager'
import type { Player } from '../Player'
import type { PreparedCompositeSprite, SpriteManager } from '../SpriteManager'
import { Actor } from './Actor'
import { createBehaviorModule } from './Modules'
import { SeededRng } from '../SeededRng'
import { MAX_ACTIVE_EMITTERS } from '../EmitterManager'
import { resolveNumberOrRange } from '../../types/randomRange'
import { getBlockSpatialGrid } from '../BlockSpatialGrid'
import type { BlockLayoutAsset, PlacedBlock } from '../../types/timeline'
import { decodeBlockLayoutSpriteId } from '../../types/timeline'
import type { SetEmitterEventParams } from '../../types/timeline'
import { tilesetRegistry } from '../TilesetRegistry'
import { decomposeBlockLayout } from '../blockLayoutSegments'
import type { BlockLayoutSegmentKind } from '../blockLayoutSegments'

interface ActorWorldSnapshot {
  sequence: number
  beatCounter: number
  rngState: number
  currentTick: number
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
  angleOffset?: number | { min: number; max: number }
  speed?: number | { min: number; max: number }
  lifeTicks?: number | { min: number; max: number }
}

// Match BulletPool's capacity. Parent links, layouts and child emitters all
// retain full Actor instances and are included in every world keyframe.
export const MAX_ACTIVE_ACTORS = 6000
type CapacityResource = 'actors' | 'emitters'
const rank: Record<ActorKind, number> = { platform: 0, anchor: 1, emitter: 1, bullet: 2 }
const radians = (degrees: number) => degrees * Math.PI / 180
const overlaps = (aStart: number, aEnd: number, bStart: number, bEnd: number) =>
  aStart < bEnd && aEnd > bStart

export function sampleSpawnZoneOffset(zone: SpawnZoneConfig, rng: SeededRng) {
  if (zone.shape === 'circle') {
    const radius = Math.max(0, zone.radius) * Math.sqrt(rng.next())
    const theta = rng.next() * Math.PI * 2
    return {
      dx: zone.cx + Math.cos(theta) * radius,
      dy: zone.cy - Math.sin(theta) * radius,
    }
  }
  const minX = Math.min(zone.xMin, zone.xMax)
  const maxX = Math.max(zone.xMin, zone.xMax)
  const minY = Math.min(zone.yMin, zone.yMax)
  const maxY = Math.max(zone.yMin, zone.yMax)
  return {
    dx: minX + rng.next() * (maxX - minX),
    dy: minY + rng.next() * (maxY - minY),
  }
}

export class ActorWorld {
  readonly width: number
  readonly height: number
  readonly actors = new Map<string, Actor>()
  onCapacityExceeded: (resource: CapacityResource, limit: number) => void = () => {}
  private readonly reportedLimits = new Set<CapacityResource>()
  private readonly activeEmitters = new Set<Actor>()
  readonly blueprints = new Map<string, EntityBlueprint>()
  beatCounter = 0
  currentTick = 0
  player: Player | null = null
  readonly rng = new SeededRng()
  private blockLayouts: BlockLayoutAsset[] = []
  private coordinateLayouts: Array<{ id: string; points: Array<{ dx: number; dy: number }> }> = []
  private blockGridDirty = true
  private blockGrid: ReturnType<typeof getBlockSpatialGrid> | null = null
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

  setBlockLayouts(layouts: BlockLayoutAsset[] = []) {
    this.blockLayouts = layouts.map(layout => ({
      ...layout,
      tiles: layout.tiles.map(tile => ({ ...tile })),
    }))
  }

  setCoordinateLayouts(layouts: Array<{ id: string; points: Array<{ dx: number; dy: number }> }> = []) {
    this.coordinateLayouts = layouts.map(layout => ({
      id: layout.id,
      points: layout.points.map(point => ({ dx: point.dx, dy: point.dy })),
    }))
  }

  setRuntimeEmitterOverrides(overrides: ReadonlyMap<string, RuntimeEmitterOverride>) {
    this.runtimeEmitterOverrides = overrides
  }

  setSeed(seed: number) {
    this.rng.restore(seed >>> 0)
  }

  private getBounceGrid() {
    if (!this.blockGridDirty) return this.blockGrid
    const blocks: PlacedBlock[] = []
    for (const actor of this.actors.values()) {
      if (!actor.alive || !actor.active || !actor.isPlatform) continue
      blocks.push({
        id: actor.instanceId,
        x: actor.x - actor.width * actor.renderScaleX / 2,
        y: actor.y - actor.height * actor.renderScaleY / 2,
        w: actor.width * actor.renderScaleX,
        h: actor.height * actor.renderScaleY,
        width: actor.width * actor.renderScaleX,
        height: actor.height * actor.renderScaleY,
        tilesetId: 'tileBasic',
        tileX: 0,
        tileY: 0,
        tileSize: 32,
      })
    }
    this.blockGridDirty = false
    this.blockGrid = blocks.length ? getBlockSpatialGrid(blocks) : null
    return this.blockGrid
  }

  moveActorWithBlockBounce(actor: Actor, dx: number, dy: number) {
    const grid = actor.ageTicks < actor.bounceDelayTicks ? null : this.getBounceGrid()
    if (!grid) {
      actor.setPosition(actor.x + dx, actor.y + dy)
      return
    }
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
    this.activeEmitters.clear()
    this.reportedLimits.clear()
    this.sequence = 0
    this.beatCounter = 0
    this.blockGridDirty = true
    this.blockGrid = null
  }

  invalidateBlockGrid() {
    this.blockGridDirty = true
    return this.blockGridDirty
  }

  createSnapshot(): ActorWorldSnapshot {
    return {
      sequence: this.sequence,
      beatCounter: this.beatCounter,
      rngState: this.rng.snapshot(),
      currentTick: this.currentTick,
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
    this.currentTick = snapshot.currentTick ?? 0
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
      // Restored emitters continue ticking and receiving overrides. A later seek
      // must still see the original timers and settings in this keyframe.
      actor.emitterStates = actor.emitterStates.map(state => ({ ...state }))
      actor.emitterConfigs = actor.emitterConfigs.map(config => ({ ...config }))
      actor.emitter = actor.emitterConfigs[0]
      actor.emitterAccumAngles = Array.isArray(state.emitterAccumAngles)
        ? state.emitterAccumAngles.map(value => typeof value === 'number' && Number.isFinite(value) ? value : 0)
        : actor.emitterConfigs.map(() => 0)
      actor.emitterFiredCounts = Array.isArray(state.emitterFiredCounts)
        ? state.emitterFiredCounts.map(value => typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0)
        : actor.emitterConfigs.map(() => 0)
      actor.attachOrbitSpeedDeg = typeof state.attachOrbitSpeedDeg === 'number'
        && Number.isFinite(state.attachOrbitSpeedDeg) ? state.attachOrbitSpeedDeg : 0
      actor.attachOffsetX = typeof state.attachOffsetX === 'number' ? state.attachOffsetX : 0
      actor.attachOffsetY = typeof state.attachOffsetY === 'number' ? state.attachOffsetY : 0
      actor.modules = saved.modules.map(moduleState => {
        const definition = moduleState.definition as BehaviorModule
        const module = createBehaviorModule(definition)
        Object.assign(module, moduleState, { definition: { ...definition } })
        return module
      })
      this.actors.set(actor.instanceId, actor)
      this.trackEmitter(actor)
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
    const angle = event.relativeToPlayerAngle
      ? this.angleTowardPlayer(spawnX, spawnY, player)
      : undefined
    if (blueprint.blockSource === 'layout') {
      const layout = this.blockLayouts.find(item => item.id === blueprint.blockLayoutId)
      if (!layout) return null
      const groupTag = event.tag ?? `block-layout:${layout.id}`
      let first: Actor | null = null
      const segments = decomposeBlockLayout(layout)
      for (let index = 0; index < segments.length; index++) {
        const segment = segments[index]
        const decoded = decodeBlockLayoutSpriteId(segment.spriteId)
        const tileBlueprint: EntityBlueprint = {
          ...blueprint,
          blockSource: 'single',
          width: segment.kind === 'h_bar' ? segment.width : segment.kind === 'v_bar' ? segment.width : decoded.width,
          height: segment.kind === 'h_bar' ? segment.height : segment.kind === 'v_bar' ? segment.height : decoded.height,
          tiledRender: decoded.tiledRender,
          zIndex: segment.kind === 'corner' ? 10 : decoded.zIndex,
          blockTileTilesetId: decoded.tilesetId,
          blockTileX: decoded.tileX,
          blockTileY: decoded.tileY,
          blockTileSize: decoded.tileSize,
          visual: {
            ...blueprint.visual,
            sprite: 'block',
            width: decoded.width,
            height: decoded.height,
            visible: blueprint.visual?.visible !== false,
          },
        }
        const actor = this.spawnBlueprint(tileBlueprint, {
          ...options,
          instanceId: event.instanceId
            ? `${event.instanceId}:${index}`
            : `${layout.id}:${index}:${++this.sequence}`,
          tag: groupTag,
          x: spawnX + segment.x + segment.width / 2,
          y: spawnY + segment.y + segment.height / 2,
          ...(angle !== undefined ? { angleOffset: angle } : {}),
        })
        if (actor) {
          actor.layoutGroupId = `${layout.id}:${event.instanceId ?? ''}`
          actor.segmentKind = segment.kind
          actor.tileStrip = segment.tileStrip.map(tile => ({ ...tile }))
          actor.blockTileStrip = actor.tileStrip
        }
        if (first === null) first = actor
      }
      return first
    }
    return this.spawnBlueprint(blueprint, {
      instanceId: event.instanceId,
      tag: event.tag,
      parentId: event.parentId,
      ...options,
      x: spawnX,
      y: spawnY,
      ...(angle !== undefined ? { angleOffset: angle } : {}),
    })
  }

  private resolveActorBlueprint(blueprint: EntityBlueprint) {
    const resolve = (value: number | { min: number; max: number } | undefined, fallback: number) =>
      resolveNumberOrRange(value, fallback, this.rng)
    const baseSpin = resolve(blueprint.spinSpeed, 0)
    const spinSpeedDeg = baseSpin * (blueprint.spinRandomSign === true
      ? this.rng.next() < 0.5 ? -1 : 1
      : 1)
    const resolvedEmitters = getBlueprintEmitters(blueprint).map(emitter => ({
      ...emitter,
      enabled: emitter.enabled !== false,
      intervalTicks: Math.max(1, Math.floor(resolve(emitter.intervalTicks, 10))),
      startDelayTicks: Math.max(0, Math.round(resolve(emitter.startDelayTicks, 0))),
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
    return { blueprint: resolvedBlueprint, spinSpeedDeg }
  }

  private reportCapacity(resource: CapacityResource) {
    if (this.reportedLimits.has(resource)) return
    this.reportedLimits.add(resource)
    this.onCapacityExceeded(resource, resource === 'actors' ? MAX_ACTIVE_ACTORS : MAX_ACTIVE_EMITTERS)
  }

  private trackEmitter(actor: Actor) {
    if (actor.alive && actor.emitterStates.some((state, index) => state.enabled &&
      Boolean(state.spawnBlueprintIdOverride ?? actor.emitterConfigs[index]?.spawnBlueprintId))) {
      this.activeEmitters.add(actor)
    } else {
      this.activeEmitters.delete(actor)
    }
  }

  private canSpawn(blueprint: EntityBlueprint) {
    if (this.actors.size >= MAX_ACTIVE_ACTORS) {
      this.reportCapacity('actors')
      return false
    }
    if (this.activeEmitters.size < MAX_ACTIVE_EMITTERS) return true
    const emits = getBlueprintEmitters(blueprint).some(emitter => {
      const override = this.runtimeEmitterOverrides.get(emitterOverrideKey(blueprint.id, emitter.id))
      return (override?.enabled ?? emitter.enabled !== false) &&
        Boolean(override?.spawnBlueprintId ?? emitter.spawnBlueprintId)
    })
    if (!emits) return true
    // Commands may destroy a parent and its children before end-of-tick cleanup.
    for (const actor of this.activeEmitters) if (!actor.alive) this.activeEmitters.delete(actor)
    if (this.activeEmitters.size < MAX_ACTIVE_EMITTERS) return true
    this.reportCapacity('emitters')
    return false
  }

  spawnBlueprint(blueprintOrId: EntityBlueprint | string, options: ActorSpawnOptions = {}, depth = 0): Actor | null {
    if (depth > 16) throw new Error('EntityBlueprint attachment depth exceeds 16.')
    const blueprint = typeof blueprintOrId === 'string' ? this.blueprints.get(blueprintOrId) : blueprintOrId
    if (!blueprint || !this.canSpawn(blueprint)) return null
    const instanceId = options.instanceId?.trim() || `${blueprint.id}:${++this.sequence}`
    if (this.actors.has(instanceId)) return null
    const resolve = (value: number | { min: number; max: number } | undefined, fallback: number) =>
      resolveNumberOrRange(value, fallback, this.rng)
    const x = resolve(options.x, 0)
    const y = resolve(options.y, 0)
    const { blueprint: resolvedBlueprint, spinSpeedDeg } = this.resolveActorBlueprint(blueprint)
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
    if (actor.emitterStates.length) this.trackEmitter(actor)
    if (actor.isPlatform) this.blockGridDirty = true
    if (options.parentId && options.parentId !== instanceId) {
      const parent = this.actors.get(options.parentId)
      if (parent) parent.attach(actor)
    }
    for (const attachment of blueprint.attachments ?? []) {
      if (this.actors.size >= MAX_ACTIVE_ACTORS) {
        this.reportCapacity('actors')
        break
      }
      const childBlueprint = this.blueprints.get(attachment.blueprintId)
      if (!childBlueprint) continue
      let childX = x + (attachment.offsetX ?? 0)
      let childY = y + (attachment.offsetY ?? 0)
      const orbitRadius = attachment.orbitRadius
      const orbitSpeed = attachment.orbitSpeed
      const startAngle = attachment.startAngleDeg
      if (orbitRadius !== undefined) {
        const angle = radians(startAngle ?? 0)
        childX = x + Math.cos(angle) * orbitRadius
        childY = y - Math.sin(angle) * orbitRadius
      }
      const child = this.spawnBlueprint(childBlueprint, {
        x: childX,
        y: childY,
        tag: options.legacyMirror ? actor.tag : undefined,
        legacyMirror: options.legacyMirror,
        visible: options.legacyMirror ? false : undefined,
      }, depth + 1)
      if (child) {
        actor.attach(child)
        child.attachOrbitSpeedDeg = orbitSpeed ?? 0
        if (options.legacyMirror) child.visible = false
      }
    }
    return actor
  }

  step50fps(player: Player | null = this.player, invincible = false) {
    this.player = player
    // A platform can be edited between ticks. Within a tick all bounces
    // share one index until a platform actually changes.
    this.blockGridDirty = true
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
        actor.capturePreviousRect()
        const prevActive = actor.active
        const prevScaleX = actor.renderScaleX
        const prevScaleY = actor.renderScaleY
        actor.updateTween(this.currentTick)
        actor.step50fps(this)
        if (actor.isPlatform && (!actor.alive || actor.active !== prevActive ||
          actor.prevX !== actor.x || actor.prevY !== actor.y || actor.prevW !== actor.width ||
          actor.prevH !== actor.height || actor.renderScaleX !== prevScaleX || actor.renderScaleY !== prevScaleY)) {
          this.blockGridDirty = true
        }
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
      if (!actor.alive) {
        if (actor.isPlatform) this.blockGridDirty = true
        this.activeEmitters.delete(actor)
        this.actors.delete(id)
      }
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

  emitOnDespawn(actor: Actor) {
    if (actor.despawnEmitted || actor.maxTicks <= 0 || actor.ageTicks < actor.maxTicks) return
    actor.despawnEmitted = true
    for (let index = 0; index < actor.emitterConfigs.length; index++) {
      const config = actor.emitterConfigs[index]
      const state = actor.emitterStates[index]
      if (config?.emitOnDespawn !== true || !state?.enabled) continue
      if (!state.spawnBlueprintIdOverride && !config.spawnBlueprintId) continue
      this.emitFrom(actor, state.id)
    }
  }

  emitFrom(emitter: Actor, emitterId?: string) {
    for (let emitterIndex = 0; emitterIndex < emitter.emitterConfigs.length; emitterIndex++) {
      const config = emitter.emitterConfigs[emitterIndex]
      const state = emitter.emitterStates[emitterIndex]
      if (!config || !state?.enabled || (emitterId && state.id !== emitterId)) continue
      const spawnBlueprintId = state.spawnBlueprintIdOverride ?? config.spawnBlueprintId
      if (!spawnBlueprintId) continue
      const target = this.blueprints.get(spawnBlueprintId)
      if (!target || !this.canSpawn(target)) continue
      // Bound the intermediate zone × formation expansion, not only the
      // live actor map. Attachments may consume the remaining slots earlier.
      const available = MAX_ACTIVE_ACTORS - this.actors.size
      const baseAngle = resolveNumberOrRange(config.angleDeg, 0, this.rng)
      const accumAngle = emitter.emitterAccumAngles[emitterIndex] ?? 0
      const playerX = this.player?.x ?? emitter.x
      const playerY = this.player?.y ?? emitter.y
      const spawnRadius = resolveNumberOrRange(config.spawnRadius, 0, this.rng)
      const spawnDirection = resolveNumberOrRange(config.spawnDirectionDeg, 0, this.rng) * Math.PI / 180
      const baseOriginX = config.spawnAtPlayer
        ? playerX + Math.cos(spawnDirection) * spawnRadius
        : emitter.x
      const baseOriginY = config.spawnAtPlayer
        ? playerY - Math.sin(spawnDirection) * spawnRadius
        : emitter.y
      const spawns: Array<{ x: number; y: number; angle: number; speed: number; attached?: boolean; rx?: number; ry?: number; orbitSpd?: number }> = []
      const zones = config.spawnZonesEnabled === true
        ? (config.spawnZones ?? []).filter(zone => zone && typeof zone === 'object')
        : []
      const originPoints: Array<{ x: number; y: number; angleOffset: number }> = []
      if (zones.length > 0) {
        if (config.spawnZoneMode === 'all') {
          for (const zone of zones) {
            if (originPoints.length >= available) {
              this.reportCapacity('actors')
              break
            }
            const offset = sampleSpawnZoneOffset(zone, this.rng)
            originPoints.push({ x: baseOriginX + offset.dx, y: baseOriginY + offset.dy, angleOffset: zone.angleOffsetDeg ?? 0 })
          }
        } else {
          const totalWeight = zones.reduce((sum, zone) => sum + Math.max(0, zone.weight), 0)
          if (totalWeight > 0) {
            let roll = this.rng.next() * totalWeight
            let selectedZone = zones[zones.length - 1]
            for (const zone of zones) {
              roll -= Math.max(0, zone.weight)
              if (roll < 0) { selectedZone = zone; break }
            }
            const offset = sampleSpawnZoneOffset(selectedZone, this.rng)
            originPoints.push({ x: baseOriginX + offset.dx, y: baseOriginY + offset.dy, angleOffset: selectedZone.angleOffsetDeg ?? 0 })
          }
        }
      } else {
        originPoints.push({ x: baseOriginX, y: baseOriginY, angleOffset: 0 })
      }

      for (const origin of originPoints) {
        if (spawns.length >= available) {
          this.reportCapacity('actors')
          break
        }
        const aimAngle = config.aimAtPlayer && this.player
          ? Math.atan2(-(this.player.y - origin.y), this.player.x - origin.x) * 180 / Math.PI
          : 0
        const currentFireAngle = (config.mode === 'layout' && config.attachToParent === true)
          ? 0
          : aimAngle + baseAngle + accumAngle + (origin.angleOffset ?? 0)
        if ((config.mode ?? 'normal') === 'layout') {
          const layout = this.coordinateLayouts.find(item => item.id === config.coordinateLayoutId)
          if (layout && layout.points.length) {
            const count = Math.min(layout.points.length, available - spawns.length)
            if (count < layout.points.length) this.reportCapacity('actors')
            if (config.attachToParent === true) {
              const orbitSpd = resolveNumberOrRange(config.attachRotateSpeedDeg, 0, this.rng)
              for (let i = 0; i < count; i++) {
                const point = layout.points[i]
                spawns.push({
                  x: emitter.x + point.dx, y: emitter.y + point.dy, angle: 0, speed: 0,
                  attached: true, rx: point.dx, ry: point.dy, orbitSpd,
                })
              }
            } else {
              const rad = currentFireAngle * Math.PI / 180
              const cos = Math.cos(rad)
              const sin = Math.sin(rad)
              for (let i = 0; i < count; i++) {
                const point = layout.points[i]
                const rx = point.dx * cos + point.dy * sin
                const ry = point.dy * cos - point.dx * sin
                if (config.layoutSpeedMode === 'arrival_ticks') {
                  const ticks = Math.max(1, Math.round(resolveNumberOrRange(config.arrivalTicks, 50, this.rng)))
                  const dist = Math.hypot(rx, ry)
                  const spd = dist / ticks
                  const dirDeg = dist > 0.0001 ? Math.atan2(-ry, rx) * 180 / Math.PI : currentFireAngle
                  spawns.push({ x: origin.x, y: origin.y, angle: dirDeg, speed: spd })
                } else {
                  const spd = resolveNumberOrRange(state.speedOverride ?? config.speed, 4, this.rng)
                  spawns.push({ x: origin.x + rx, y: origin.y + ry, angle: currentFireAngle, speed: spd })
                }
              }
            }
          }
        } else {
        const n = Math.max(1, Math.round(resolveNumberOrRange(state.countOverride ?? config.count, 1, this.rng)))
        const spread = resolveNumberOrRange(state.spreadDegOverride ?? config.spreadDeg, 0, this.rng)
        const sharedSpd = config.speedPerBullet === true
          ? 0
          : resolveNumberOrRange(state.speedOverride ?? config.speed, 4, this.rng)
        const count = Math.min(n, available - spawns.length)
        if (count < n) this.reportCapacity('actors')
        for (let i = 0; i < count; i++) {
          const spd = config.speedPerBullet === true
            ? resolveNumberOrRange(state.speedOverride ?? config.speed, 4, this.rng)
            : sharedSpd
          let angle: number
          if (config.isCircular === true) {
            angle = currentFireAngle + (360 / n) * i
            if (spread !== 0) angle += (this.rng.next() - 0.5) * spread
          } else {
            angle = n === 1
              ? currentFireAngle
              : spread >= 360
                ? currentFireAngle + (360 / n) * i
                : currentFireAngle - spread * 0.5 + (spread / (n - 1)) * i
          }
          spawns.push({ x: origin.x, y: origin.y, angle, speed: spd })
        }
      }
      }

      for (const spawn of spawns) {
        const bullet = this.spawnBlueprint(target, {
          x: spawn.x,
          y: spawn.y,
          angleOffset: spawn.angle,
          tag: config.bulletTag ?? emitter.tag,
          emitterId: emitter.instanceId,
          parentId: spawn.attached ? emitter.instanceId : undefined,
          legacyMirror: emitter.legacyMirror,
          visible: emitter.legacyMirror ? false : undefined,
        })
        if (!bullet) {
          if (!this.canSpawn(target)) break
          continue
        }
        if (spawn.attached) {
          bullet.usesLocalOffset = true
          bullet.localOffsetX = spawn.rx ?? 0
          bullet.localOffsetY = spawn.ry ?? 0
          bullet.attachOffsetX = spawn.rx ?? 0
          bullet.attachOffsetY = spawn.ry ?? 0
          bullet.attachOrbitSpeedDeg = spawn.orbitSpd ?? 0
          bullet.localOffsetRotateWithParent = false
          bullet.speed = 0
          bullet.hspeed = 0
          bullet.vspeed = 0
        } else {
          bullet.setLinearVelocity(spawn.speed, spawn.angle)
        }
        if (emitter.legacyMirror) bullet.visible = false
      }

      const attachedLayout = (config.mode ?? 'normal') === 'layout' && config.attachToParent === true
      const step = attachedLayout ? 0 : resolveNumberOrRange(config.angleStepDeg, 0, this.rng)
      emitter.emitterAccumAngles[emitterIndex] = attachedLayout
        ? 0
        : (accumAngle + step) % 360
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
        this.applyEmitterOverride(state, command)
        changed++
      }
      this.trackEmitter(actor)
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
    return (Math.atan2(-dy, dx) * 180 / Math.PI + 360) % 360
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

  private startTweenTransform(actor: Actor, command: ActorControlEvent) {
    if (command.carryPlayer !== undefined) actor.carryPlayer = command.carryPlayer
    let mask = 0
    const targets: {
      x?: { value: number; relative: boolean }
      y?: { value: number; relative: boolean }
      width?: { value: number; relative: boolean }
      height?: { value: number; relative: boolean }
    } = {}
    if (command.targetX?.enabled) {
      mask |= 1
      targets.x = { value: command.targetX.value, relative: command.targetX.relative === true }
    }
    if (command.targetY?.enabled) {
      mask |= 2
      targets.y = { value: command.targetY.value, relative: command.targetY.relative === true }
    }
    if (command.targetWidth?.enabled) {
      mask |= 4
      targets.width = { value: command.targetWidth.value, relative: command.targetWidth.relative === true }
    }
    if (command.targetHeight?.enabled) {
      mask |= 8
      targets.height = { value: command.targetHeight.value, relative: command.targetHeight.relative === true }
    }
    if (mask === 0) return false
    actor.startTween(
      this.currentTick,
      command.durationTicks ?? 50,
      command.easing ?? 'easeInOutQuad',
      mask,
      targets,
    )
    return true
  }

  private morphBlockLayout(command: ActorControlEvent) {
    const targetLayout = command.targetLayoutId
      ? this.blockLayouts.find(layout => layout.id === command.targetLayoutId)
      : undefined
    if (!targetLayout) return
    const targetSegments = decomposeBlockLayout(targetLayout)
    const kinds: BlockLayoutSegmentKind[] = ['corner', 'h_bar', 'v_bar']
    const targetBlueprintId = command.targetBlueprintId?.trim() ?? ''
    const sourceActors = [...this.actors.values()].filter(actor =>
      actor.alive && !actor.pendingRemove && actor.id === targetBlueprintId)
    const durationTicks = Math.max(1, Math.floor(command.durationTicks ?? 50))
    const easing = command.easing ?? 'easeInOutQuad'

    for (const kind of kinds) {
      const sources = sourceActors.filter(actor => actor.segmentKind === kind)
      const targets = targetSegments.filter(segment => segment.kind === kind)
      const pairs: Array<{ si: number; ti: number; distSq: number }> = []

      for (let si = 0; si < sources.length; si++) {
        const sourceLeft = sources[si].x - sources[si].width * 0.5
        const sourceTop = sources[si].y - sources[si].height * 0.5
        const scx = sourceLeft + sources[si].width * 0.5
        const scy = sourceTop + sources[si].height * 0.5
        for (let ti = 0; ti < targets.length; ti++) {
          const tcx = targets[ti].x + targets[ti].width * 0.5
          const tcy = targets[ti].y + targets[ti].height * 0.5
          const dx = scx - tcx
          const dy = scy - tcy
          pairs.push({ si, ti, distSq: dx * dx + dy * dy })
        }
      }
      pairs.sort((a, b) => a.distSq - b.distSq)

      const matchedSources = new Set<number>()
      const matchedTargets = new Set<number>()
      for (const pair of pairs) {
        if (matchedSources.has(pair.si) || matchedTargets.has(pair.ti)) continue
        matchedSources.add(pair.si)
        matchedTargets.add(pair.ti)
        const source = sources[pair.si]
        const target = targets[pair.ti]
        const targetX = target.x + target.width * 0.5
        const targetY = target.y + target.height * 0.5
        source.segmentKind = target.kind
        const nextTileStrip = target.tileStrip.map(tile => ({ ...tile }))
        const stripsDiffer = JSON.stringify(source.tileStrip) !== JSON.stringify(nextTileStrip)
        const fadeTicks = Math.max(0, Math.round(command.spriteFadeTicks ?? 25))
        if (stripsDiffer && fadeTicks > 0) {
          source.prevTileStrip = source.tileStrip
            ? source.tileStrip.map(tile => ({ ...tile }))
            : null
          source.spriteFadeStartTick = this.currentTick
          source.spriteFadeDurationTicks = fadeTicks
        } else {
          source.prevTileStrip = null
          source.spriteFadeStartTick = -1
          source.spriteFadeDurationTicks = 0
        }
        source.tileStrip = nextTileStrip
        source.blockTileStrip = source.tileStrip
        source.tweenActive = true
        source.tweenStartTick = this.currentTick
        source.tweenDurationTicks = durationTicks
        source.tweenEasing = easing
        source.tweenMask = 15
        source.tweenStartX = source.x
        source.tweenEndX = targetX
        source.tweenStartY = source.y
        source.tweenEndY = targetY
        source.tweenStartW = source.width
        source.tweenEndW = target.width
        source.tweenStartH = source.height
        source.tweenEndH = target.height
        source.removeAfterTween = false
        source.morphRemoveAtEnd = false
        source.carryPlayer = Boolean(command.carryPlayer)
      }

      for (let si = 0; si < sources.length; si++) {
        if (matchedSources.has(si)) continue
        const source = sources[si]
        const centerX = source.x
        const centerY = source.y
        source.tweenActive = true
        source.tweenStartTick = this.currentTick
        source.tweenDurationTicks = durationTicks
        source.tweenEasing = easing
        source.tweenMask = 15
        source.tweenStartX = source.x
        source.tweenEndX = centerX
        source.tweenStartY = source.y
        source.tweenEndY = centerY
        source.tweenStartW = source.width
        source.tweenEndW = 0
        source.tweenStartH = source.height
        source.tweenEndH = 0
        source.removeAfterTween = true
        source.morphRemoveAtEnd = true
      }

      for (let ti = 0; ti < targets.length; ti++) {
        if (matchedTargets.has(ti)) continue
        const target = targets[ti]
        const targetBlueprint = targetBlueprintId ? this.blueprints.get(targetBlueprintId) : undefined
        if (!targetBlueprint) continue
        const decoded = decodeBlockLayoutSpriteId(target.spriteId)
        const tileBlueprint: EntityBlueprint = {
          ...targetBlueprint,
          blockSource: 'single',
          width: 0,
          height: 0,
          tiledRender: decoded.tiledRender,
          zIndex: target.kind === 'corner' ? 10 : decoded.zIndex,
          blockTileTilesetId: decoded.tilesetId,
          blockTileX: decoded.tileX,
          blockTileY: decoded.tileY,
          blockTileSize: decoded.tileSize,
          visual: {
            ...targetBlueprint.visual,
            sprite: 'block',
            width: 0,
            height: 0,
            visible: targetBlueprint.visual?.visible !== false,
          },
        }
        const targetX = target.x + target.width * 0.5
        const targetY = target.y + target.height * 0.5
        const actor = this.spawnBlueprint(tileBlueprint, {
          x: targetX,
          y: targetY,
          tag: `block-layout:${targetLayout.id}`,
        })
        if (!actor) continue
        actor.layoutGroupId = `block-layout:${targetLayout.id}`
        actor.segmentKind = target.kind
        actor.tileStrip = target.tileStrip.map(tile => ({ ...tile }))
        actor.blockTileStrip = actor.tileStrip
        actor.prevTileStrip = null
        actor.spriteFadeStartTick = -1
        actor.spriteFadeDurationTicks = 0
        actor.carryPlayer = Boolean(command.carryPlayer)
        actor.tweenActive = true
        actor.tweenStartTick = this.currentTick
        actor.tweenDurationTicks = durationTicks
        actor.tweenEasing = easing
        actor.tweenMask = 15
        actor.tweenStartX = targetX
        actor.tweenEndX = targetX
        actor.tweenStartY = targetY
        actor.tweenEndY = targetY
        actor.tweenStartW = 0
        actor.tweenEndW = target.width
        actor.tweenStartH = 0
        actor.tweenEndH = target.height
        actor.removeAfterTween = false
      }
    }
  }

  applyControl(command: ActorControlEvent) {
    const matches = this.findControlTargets(command)
    if (command.action === 'morph_block_layout') {
      this.morphBlockLayout(command)
      return matches.length
    }
    for (const actor of matches) {
      switch (command.action) {
        case 'destroy': actor.destroy(); break
        case 'freeze': actor.frozen = true; break
        case 'resume': actor.frozen = false; break
        case 'split': this.splitActor(actor); break
        case 'aim_player':
          if (this.player) {
            const angle = Math.atan2(-(this.player.y + 10 - actor.y), this.player.x - actor.x) * 180 / Math.PI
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
        case 'transform_blueprint':
          this.transformActorBlueprint(actor, command)
          break
        case 'tween_transform':
          this.startTweenTransform(actor, command)
          break
      }
    }
    return matches.length
  }

  private transformActorBlueprint(actor: Actor, command: ActorControlEvent) {
    const blueprint = command.newBlueprintId ? this.blueprints.get(command.newBlueprintId) : undefined
    if (!blueprint) return false

    const x = actor.x
    const y = actor.y
    const wasMoving = Math.hypot(actor.hspeed, actor.vspeed) > 1e-4
    const previousAngle = wasMoving
      ? Math.atan2(-actor.vspeed, actor.hspeed) * 180 / Math.PI
      : Number.isFinite(actor.angle) ? actor.angle : 0
    if (command.detachFromParent !== false) actor.detachFromParent()

    const { blueprint: resolvedBlueprint, spinSpeedDeg } = this.resolveActorBlueprint(blueprint)
    actor.reconfigure(resolvedBlueprint, x, y, { spinSpeedDeg })
    for (let index = 0; index < actor.emitterStates.length; index++) {
      const state = actor.emitterStates[index]
      const runtimeOverride = this.runtimeEmitterOverrides.get(emitterOverrideKey(actor.id, state.id))
      if (runtimeOverride) this.applyEmitterOverride(state, runtimeOverride)
    }

    this.trackEmitter(actor)
    const defaultLinear = resolvedBlueprint.modules.find(module => module.type === 'Linear')
    const defaultAngle = defaultLinear?.type === 'Linear' && typeof defaultLinear.angle === 'number'
      ? defaultLinear.angle : 0
    let angle = defaultAngle
    switch (command.directionMode ?? 'new_blueprint') {
      case 'keep':
        angle = previousAngle
        break
      case 'toward_player': {
        const player = this.getPlayerPosition()
        const dx = player.x - x
        const dy = player.y - y
        angle = dx === 0 && dy === 0
          ? Number.isFinite(previousAngle) ? previousAngle : 0
          : (Math.atan2(-dy, dx) * 180 / Math.PI + 360) % 360
        break
      }
      case 'away_from_player': {
        const player = this.getPlayerPosition()
        const dx = x - player.x
        const dy = y - player.y
        angle = dx === 0 && dy === 0
          ? 0
          : (Math.atan2(-dy, dx) * 180 / Math.PI + 360) % 360
        break
      }
    }
    const defaultSpeed = defaultLinear?.type === 'Linear' && typeof defaultLinear.speed === 'number'
      ? defaultLinear.speed : 0
    const speed = command.speedOverride !== undefined
      ? resolveNumberOrRange(command.speedOverride, defaultSpeed, this.rng)
      : defaultSpeed
    actor.setLinearVelocity(speed, angle)
    actor.lastMoveAngleDeg = angle
    actor.lastMoveDirectionDeg = -angle
    actor.renderAngleDeg = actor.followDirection ? actor.lastMoveDirectionDeg + actor.imageAngleOffset : actor.imageAngle
    if (command.resetAge !== false) {
      actor.ageTicks = 0
      actor.bounceCount = 0
      actor.bouncedThisTick = false
    }

    return true
  }

  applyLegacyControl(params: TimelineEventParams, command: ActorControlEvent | null) {
    if (!command) return 0
    const matches = this.findControlTargets(command).filter(actor => actor.collidable)
    for (const actor of matches) {
      if (command.action === 'destroy') actor.destroy()
      else if (command.action === 'split') this.splitActor(actor)
      else if (command.action === 'aim_player' && this.player) {
        const angle = Math.atan2(-(this.player.y + 10 - actor.y), this.player.x - actor.x) * 180 / Math.PI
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
        id: actor.instanceId, x: 0, y: 0, previousX: 0, previousY: 0, width: 0, height: 0,
        dx: 0, dy: 0, active: true, alpha: 1, color: '', previousWidth: 0, carryPlayer: false,
      })
      surface.id = actor.instanceId
      surface.x = actor.x - actor.width * actor.renderScaleX / 2
      surface.y = actor.y - actor.height * actor.renderScaleY / 2
      surface.previousX = actor.prevX - actor.prevW * actor.renderScaleX / 2
      surface.previousWidth = actor.prevW * actor.renderScaleX
      surface.previousY = actor.prevY - actor.prevH * actor.renderScaleY / 2
      surface.width = actor.width * actor.renderScaleX
      surface.height = actor.height * actor.renderScaleY
      surface.dx = surface.x - surface.previousX
      surface.dy = surface.y - surface.previousY
      surface.active = actor.active
      surface.alpha = actor.alpha
      surface.color = actor.tint
      surface.carryPlayer = actor.carryPlayer
      writeIndex++
    }
    target.length = writeIndex
    return target
  }

  clearKind(kind: ActorKind) {
    for (const actor of this.actors.values()) {
      if (actor.kind === kind) actor.destroy()
    }
    for (const [id, actor] of this.actors) {
      if (actor.alive) continue
      this.activeEmitters.delete(actor)
      this.actors.delete(id)
    }
  }

  draw(ctx: CanvasRenderingContext2D, frame: number, sprites?: SpriteManager) {
    const baseTransform = ctx.getTransform()
    const ordered = [...this.actors.values()]
      .filter(actor => actor.alive && actor.visible && !actor.legacyMirror)
      .sort((left, right) => rank[left.kind] - rank[right.kind] || left.zIndex - right.zIndex)
    for (const actor of ordered) {
      if (actor.isPlatform) {
        ctx.save()
        ctx.globalAlpha = actor.alpha
        ctx.beginPath()
        ctx.rect(actor.x - actor.width / 2, actor.y - actor.height / 2, actor.width, actor.height)
        ctx.clip()
        const left = actor.x - actor.width / 2
        const top = actor.y - actor.height / 2
        const cols = Math.ceil(actor.width / 32)
        const rows = Math.ceil(actor.height / 32)
        const tileset = actor.blockTileTilesetId
          ? tilesetRegistry.get(actor.blockTileTilesetId)
          : null
        const image = tileset?.image
        const sourceSize = actor.blockTileSize
        ctx.imageSmoothingEnabled = false
        if (actor.width > 0 && actor.height > 0) {
          const strip = actor.tileStrip.length > 0 ? actor.tileStrip : actor.blockTileStrip
          let fadeT = 1
          if (actor.prevTileStrip && actor.spriteFadeDurationTicks > 0) {
            fadeT = Math.min(1, Math.max(0,
              (frame - actor.spriteFadeStartTick) / actor.spriteFadeDurationTicks))
          }
          if (fadeT >= 1 && actor.prevTileStrip) {
            actor.prevTileStrip = null
            actor.spriteFadeDurationTicks = 0
            actor.spriteFadeStartTick = -1
          }
          const drawStrip = (tileStrip: typeof strip, alpha: number) => {
            if (!tileStrip.length) return
            ctx.globalAlpha = alpha
            if (actor.segmentKind === 'v_bar') {
              for (let r = 0; r < rows; r++) {
                const tile = tileStrip[r % tileStrip.length]
                const decoded = decodeBlockLayoutSpriteId(tile.spriteId ?? '')
                const tileTileset = decoded.tilesetId ? tilesetRegistry.get(decoded.tilesetId) : null
                if (!tileTileset?.image) continue
                ctx.drawImage(
                  tileTileset.image,
                  decoded.tileX * decoded.tileSize,
                  decoded.tileY * decoded.tileSize,
                  32,
                  32,
                  left,
                  top + r * 32,
                  32,
                  32,
                )
              }
            } else {
              for (let c = 0; c < cols; c++) {
                const tile = tileStrip[c % tileStrip.length]
                const decoded = decodeBlockLayoutSpriteId(tile.spriteId ?? '')
                const tileTileset = decoded.tilesetId ? tilesetRegistry.get(decoded.tilesetId) : null
                if (!tileTileset?.image) continue
                ctx.drawImage(
                  tileTileset.image,
                  decoded.tileX * decoded.tileSize,
                  decoded.tileY * decoded.tileSize,
                  32,
                  32,
                  left + c * 32,
                  top,
                  32,
                  32,
                )
              }
            }
          }
          if (strip.length > 0) {
            const baseAlpha = actor.alpha
            if (actor.prevTileStrip && fadeT < 1) {
              drawStrip(actor.prevTileStrip, baseAlpha * (1 - fadeT))
              drawStrip(strip, baseAlpha * fadeT)
            } else {
              drawStrip(strip, baseAlpha)
            }
            ctx.globalAlpha = baseAlpha
          } else if (image && actor.blockTileX >= 0 && actor.blockTileY >= 0) {
            const sourceX = actor.blockTileX * sourceSize
            const sourceY = actor.blockTileY * sourceSize
            for (let r = 0; r < rows; r++) {
              for (let c = 0; c < cols; c++) {
                ctx.drawImage(image, sourceX, sourceY, sourceSize, sourceSize,
                  left + c * 32, top + r * 32, 32, 32)
              }
            }
          } else {
            ctx.fillStyle = actor.tint
            ctx.fillRect(left, top, actor.width, actor.height)
          }
        }
        ctx.restore()
        continue
      }
      const key = actor.sprite
      if (key === 'none') continue
      let drawn = false
      if (key && sprites) {
        const options = {
          scaleX: actor.renderScaleX,
          scaleY: actor.renderScaleY,
          rotation: radians(actor.renderAngleDeg),
          alpha: actor.alpha,
          tint: actor.tint,
          fillColor: actor.fillColor,
          outlineColor: actor.outlineColor,
        }
        if (key === 'cherry') {
          let cached = this.spriteMaterials.get(actor)
          if (!cached || cached.sprite !== actor.sprite || cached.tint !== actor.tint ||
              cached.fillColor !== actor.fillColor || cached.outlineColor !== actor.outlineColor) {
            cached = undefined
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
      ctx.globalAlpha *= actor.alpha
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
