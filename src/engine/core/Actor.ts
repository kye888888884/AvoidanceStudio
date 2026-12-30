import type { ActorKind, BehaviorModule, EmitterConfig, EntityBlueprint } from '../../types/blueprint'
import { getBlueprintEmitters, legacyObjectFlags, normalizeBlueprintVisual } from '../../types/blueprint'
import type { BulletSpriteType } from '../../types/timeline'
import { createBehaviorModule } from './Modules'
import type { BehaviorModuleInstance } from './Modules'
import type { ActorWorld } from './ActorWorld'
import { parseRgba, toRgbaString } from '../../utils/color'
import { resolveNumberOrRange } from '../../types/randomRange'

export interface ActorOptions {
  instanceId?: string
  tag?: string
  legacyMirror?: boolean
  maxTicks?: number
  visible?: boolean
  angleOffset?: number
  emitterId?: string
  spinSpeedDeg?: number
}

export interface ActorEmitterState {
  id: string
  enabled: boolean
  timerTicks: number
  emittedOnce: boolean
  intervalTicksOverride?: number
  countOverride?: number
  speedOverride?: number
  angleOffsetOverride?: number
  spreadDegOverride?: number
  spawnBlueprintIdOverride?: string
}

let actorSequence = 0

export class Actor {
  id!: string
  instanceId!: string
  tag!: string
  kind!: ActorKind
  collidable!: boolean
  isPlatform!: boolean
  keepAliveOffscreen!: boolean
  x!: number
  y!: number
  localX!: number
  localY!: number
  angle!: number
  speed!: number
  hspeed!: number
  vspeed!: number
  scale!: number
  scaleSpeed!: number
  minScale!: number
  maxScale!: number
  wiggleAmp!: number
  wiggleFreq!: number
  visualWiggleEnabled!: boolean
  wiggleSquash!: boolean
  renderScaleX!: number
  renderScaleY!: number
  followDirection!: boolean
  imageAngleOffset!: number
  imageAngle!: number
  imageAngleSpeed!: number
  renderAngleDeg!: number
  lastMoveDirectionDeg!: number
  lastMoveAngleDeg!: number
  tint!: string
  fillColor!: string
  outlineColor!: string
  sprite!: BulletSpriteType | 'none'
  width!: number
  height!: number
  ageTicks = 0
  maxTicks!: number
  frozen = false
  alive = true
  parent: Actor | null = null
  children: Actor[] = []
  modules!: BehaviorModuleInstance[]
  visible!: boolean
  legacyMirror!: boolean
  ownerEmitterId?: string
  localAngle = 0
  spinSpeedDeg!: number
  spinAngleDeg = 0
  parentId: string | null = null
  localRadius = 0
  localAngleDeg = 0
  usesLocalOffset = false
  localOffsetX = 0
  localOffsetY = 0
  localOffsetRotateWithParent = true
  emittedOnceOnSpawn = false
  emitter?: EmitterConfig
  emitterConfigs!: EmitterConfig[]
  emitterStates!: ActorEmitterState[]
  emitterAccumAngles: number[] = []
  emitterFiredCounts: number[] = []
  attachOrbitSpeedDeg = 0
  attachOffsetX = 0
  attachOffsetY = 0
  previousY!: number
  prevX = 0
  prevY = 0
  prevW = 0
  prevH = 0
  tiledRender = true
  zIndex = 0
  blockTileTilesetId: string | null = null
  blockTileX = 0
  blockTileY = 0
  blockTileSize = 32
  blockTileStrip: Array<{ gx: number; gy: number; spriteId?: string }> = []
  tileStrip: Array<{ gx: number; gy: number; spriteId?: string }> = []
  prevTileStrip: Array<{ gx: number; gy: number; spriteId?: string }> | null = null
  spriteFadeStartTick = -1
  spriteFadeDurationTicks = 0
  carryPlayer = false
  pendingRemove = false
  removeAfterTween = false
  layoutGroupId: string | null = null
  segmentKind: 'corner' | 'h_bar' | 'v_bar' | null = null
  morphRemoveAtEnd = false
  tweenActive = false
  tweenStartTick = 0
  tweenDurationTicks = 50
  tweenEasing = 'easeInOutQuad'
  tweenMask = 0
  tweenStartX = 0
  tweenEndX = 0
  tweenStartY = 0
  tweenEndY = 0
  tweenStartW = 0
  tweenEndW = 0
  tweenStartH = 0
  tweenEndH = 0
  dx = 0
  dy = 0
  active = true
  alpha = 1
  blinkPeriodTicks = 0
  bounceEnabled!: boolean
  bounceCount = 0
  bounceDelayTicks!: number
  maxBounces!: number
  bounceOnExhaust!: 'pass_through' | 'destroy'
  bouncedThisTick = false
  despawnEmitted = false
  private previousX!: number

  cloneActorState(): Record<string, unknown> {
    return {
      id: this.id, instanceId: this.instanceId, tag: this.tag, kind: this.kind,
      collidable: this.collidable, isPlatform: this.isPlatform,
      keepAliveOffscreen: this.keepAliveOffscreen, x: this.x, y: this.y,
      localX: this.localX, localY: this.localY, angle: this.angle, speed: this.speed,
      hspeed: this.hspeed, vspeed: this.vspeed, scale: this.scale, scaleSpeed: this.scaleSpeed,
      minScale: this.minScale, maxScale: this.maxScale, wiggleAmp: this.wiggleAmp,
      wiggleFreq: this.wiggleFreq, visualWiggleEnabled: this.visualWiggleEnabled,
      wiggleSquash: this.wiggleSquash, renderScaleX: this.renderScaleX, renderScaleY: this.renderScaleY,
      followDirection: this.followDirection, imageAngleOffset: this.imageAngleOffset,
      imageAngle: this.imageAngle, imageAngleSpeed: this.imageAngleSpeed,
      renderAngleDeg: this.renderAngleDeg, lastMoveDirectionDeg: this.lastMoveDirectionDeg,
      lastMoveAngleDeg: this.lastMoveAngleDeg, tint: this.tint, fillColor: this.fillColor,
      outlineColor: this.outlineColor, sprite: this.sprite, width: this.width, height: this.height,
      ageTicks: this.ageTicks, maxTicks: this.maxTicks, frozen: this.frozen, alive: this.alive,
      visible: this.visible, legacyMirror: this.legacyMirror, ownerEmitterId: this.ownerEmitterId,
      localAngle: this.localAngle, emitter: this.emitter ? { ...this.emitter } : undefined,
      emitterConfigs: this.emitterConfigs.map(config => ({ ...config })),
      emitterStates: this.emitterStates.map(state => ({ ...state })),
      emitterAccumAngles: this.emitterAccumAngles ? [...this.emitterAccumAngles] : [],
      emitterFiredCounts: this.emitterFiredCounts ? [...this.emitterFiredCounts] : [],
      attachOrbitSpeedDeg: this.attachOrbitSpeedDeg,
      attachOffsetX: this.attachOffsetX,
      attachOffsetY: this.attachOffsetY,
      spinSpeedDeg: this.spinSpeedDeg, spinAngleDeg: this.spinAngleDeg,
      parentId: this.parentId, localRadius: this.localRadius, localAngleDeg: this.localAngleDeg,
      usesLocalOffset: this.usesLocalOffset, localOffsetX: this.localOffsetX,
      localOffsetY: this.localOffsetY, localOffsetRotateWithParent: this.localOffsetRotateWithParent,
      emittedOnceOnSpawn: this.emittedOnceOnSpawn,
      previousY: this.previousY, dx: this.dx, dy: this.dy, active: this.active, alpha: this.alpha,
      blinkPeriodTicks: this.blinkPeriodTicks, bounceEnabled: this.bounceEnabled,
      bounceCount: this.bounceCount, bounceDelayTicks: this.bounceDelayTicks, maxBounces: this.maxBounces,
      bounceOnExhaust: this.bounceOnExhaust, bouncedThisTick: this.bouncedThisTick,
      despawnEmitted: this.despawnEmitted,
      previousX: this.previousX,
      prevX: this.prevX, prevY: this.prevY, prevW: this.prevW, prevH: this.prevH,
      tiledRender: this.tiledRender, zIndex: this.zIndex,
      blockTileTilesetId: this.blockTileTilesetId,
      blockTileX: this.blockTileX, blockTileY: this.blockTileY,
      blockTileSize: this.blockTileSize,
      blockTileStrip: this.blockTileStrip.map(tile => ({ ...tile })),
      tileStrip: this.tileStrip.map(tile => ({ ...tile })),
      prevTileStrip: this.prevTileStrip
        ? this.prevTileStrip.map(tile => ({ ...tile }))
        : null,
      spriteFadeStartTick: this.spriteFadeStartTick,
      spriteFadeDurationTicks: this.spriteFadeDurationTicks,
      carryPlayer: this.carryPlayer,
      pendingRemove: this.pendingRemove,
      removeAfterTween: this.removeAfterTween,
      layoutGroupId: this.layoutGroupId,
      segmentKind: this.segmentKind,
      morphRemoveAtEnd: this.morphRemoveAtEnd,
      tweenActive: this.tweenActive, tweenStartTick: this.tweenStartTick,
      tweenDurationTicks: this.tweenDurationTicks, tweenEasing: this.tweenEasing,
      tweenMask: this.tweenMask,
      tweenStartX: this.tweenStartX, tweenEndX: this.tweenEndX,
      tweenStartY: this.tweenStartY, tweenEndY: this.tweenEndY,
      tweenStartW: this.tweenStartW, tweenEndW: this.tweenEndW,
      tweenStartH: this.tweenStartH, tweenEndH: this.tweenEndH,
    }
  }

  constructor(blueprint: EntityBlueprint, x: number, y: number, options: ActorOptions = {}) {
    this.applyBlueprint(blueprint, x, y, options)
  }

  reconfigure(blueprint: EntityBlueprint, x: number, y: number, options: ActorOptions = {}) {
    const attachedParent = this.parent
    const localX = this.localX
    const localY = this.localY
    this.applyBlueprint(blueprint, x, y, {
      ...options,
      instanceId: this.instanceId,
      tag: this.tag,
      legacyMirror: this.legacyMirror,
      emitterId: this.ownerEmitterId,
    })
    if (attachedParent) {
      this.localX = localX
      this.localY = localY
    }
    this.emittedOnceOnSpawn = false
    this.spinAngleDeg = 0
    this.dx = 0
    this.dy = 0
    this.active = true
    this.alpha = 1
    this.tweenActive = false
    this.tweenMask = 0
  }

  detachFromParent() {
    if (this.parent) {
      const siblings = this.parent.children
      const index = siblings.indexOf(this)
      if (index >= 0) siblings.splice(index, 1)
    }
    this.parent = null
    this.parentId = null
    this.localRadius = 0
    this.localAngleDeg = 0
    this.usesLocalOffset = false
    this.localOffsetX = 0
    this.localOffsetY = 0
    this.localOffsetRotateWithParent = true
    this.attachOrbitSpeedDeg = 0
    this.attachOffsetX = 0
    this.attachOffsetY = 0
    this.localX = this.x
    this.localY = this.y
  }

  private applyBlueprint(blueprint: EntityBlueprint, x: number, y: number, options: ActorOptions) {
    const flags = legacyObjectFlags(blueprint)
    const visual = normalizeBlueprintVisual(blueprint.visual)
    this.id = blueprint.id
    this.instanceId = options.instanceId ?? `${blueprint.id}:${++actorSequence}`
    this.tag = options.tag ?? this.instanceId
    this.kind = blueprint.kind ?? (flags.isPlatform ? 'platform' : blueprint.emitter || blueprint.emitters?.length ? 'emitter' : 'bullet')
    this.isPlatform = flags.isPlatform
    this.keepAliveOffscreen = blueprint.keepAliveOffscreen === true
    this.alpha = typeof blueprint.alpha === 'number'
      ? Math.max(0, Math.min(1, blueprint.alpha))
      : 1
    this.x = x
    this.y = y
    this.localX = x
    this.localY = y
    this.angle = options.angleOffset ?? 0
    this.spinSpeedDeg = options.spinSpeedDeg ?? 0
    this.speed = 0
    this.hspeed = 0
    this.vspeed = 0
    this.scale = Math.max(0.1, Math.min(6, typeof visual.scale === 'number' ? visual.scale : 1))
    this.scaleSpeed = visual.scaleSpeed ?? 0
    this.minScale = visual.minScale ?? 0.1
    this.maxScale = visual.maxScale ?? 8
    this.wiggleAmp = visual.wiggleAmp ?? 0
    this.wiggleFreq = visual.wiggleFreq ?? 0
    this.visualWiggleEnabled = visual.wiggleEnabled ?? this.wiggleAmp > 0
    this.wiggleSquash = visual.wiggleSquash ?? false
    this.renderScaleX = this.scale
    this.renderScaleY = this.scale
    this.followDirection = visual.followDirection ?? false
    this.imageAngleOffset = visual.imageAngleOffset ?? 0
    this.imageAngle = typeof visual.imageAngle === 'number' ? visual.imageAngle : 0
    this.imageAngleSpeed = typeof visual.imageAngleSpeed === 'number' ? visual.imageAngleSpeed : 0
    // The renderer passes this angle straight into Canvas. Physics angles
    // stay counter-clockwise in angle and lastMoveAngleDeg.
    this.lastMoveDirectionDeg = -(options.angleOffset ?? 0)
    this.lastMoveAngleDeg = options.angleOffset ?? 0
    this.renderAngleDeg = this.followDirection
      ? this.lastMoveDirectionDeg + this.imageAngleOffset
      : this.imageAngle
    this.tint = blueprint.visual?.tint ?? blueprint.badgeColor ?? '#ffffff'
    this.fillColor = toRgbaString(parseRgba(visual.fillColor ?? '') ?? { r: 255, g: 50, b: 50, a: 1 })
    this.outlineColor = toRgbaString(parseRgba(visual.outlineColor ?? '') ?? { r: 0, g: 0, b: 0, a: 1 })
    this.sprite = visual.sprite ?? 'cherry'
    this.collidable = flags.collidable && this.sprite !== 'none'
    this.width = blueprint.width ?? visual.width ?? (this.isPlatform ? 32 : 12)
    this.height = blueprint.height ?? visual.height ?? (this.isPlatform ? 32 : 12)
    this.tiledRender = blueprint.tiledRender !== false
    this.zIndex = Number.isFinite(blueprint.zIndex) ? blueprint.zIndex! : 0
    this.blockTileTilesetId = typeof blueprint.blockTileTilesetId === 'string'
      ? blueprint.blockTileTilesetId : null
    this.blockTileX = Number.isFinite(blueprint.blockTileX) ? blueprint.blockTileX! : 0
    this.blockTileY = Number.isFinite(blueprint.blockTileY) ? blueprint.blockTileY! : 0
    this.blockTileSize = Number.isFinite(blueprint.blockTileSize)
      ? Math.max(1, blueprint.blockTileSize!) : 32
    this.carryPlayer = blueprint.carryPlayer === true
    this.maxTicks = options.maxTicks ?? (typeof blueprint.maxTicks === 'number' ? blueprint.maxTicks : 0)
    this.visible = options.visible ?? visual.visible ?? true
    this.legacyMirror = options.legacyMirror ?? false
    this.ownerEmitterId = options.emitterId
    this.modules = blueprint.modules.map(module => createBehaviorModule(module))
    this.emitterConfigs = getBlueprintEmitters(blueprint).map(config => ({ ...config }))
    this.emitterStates = this.emitterConfigs.map(config => ({
      id: config.id,
      enabled: config.enabled !== false,
      timerTicks: 0,
      emittedOnce: false,
    }))
    this.emitterAccumAngles = this.emitterConfigs.map(() => 0)
    this.emitterFiredCounts = this.emitterConfigs.map(() => 0)
    this.emitter = this.emitterConfigs[0]
    this.previousY = y
    this.previousX = x
    this.prevX = x
    this.prevY = y
    this.prevW = this.width
    this.prevH = this.height
    this.blinkPeriodTicks = blueprint.blinkPeriodTicks ?? 0
    this.bounceEnabled = blueprint.bounce?.enabled === true
    this.bounceDelayTicks = typeof blueprint.bounceDelayTicks === 'number'
      ? Math.max(0, Math.floor(blueprint.bounceDelayTicks))
      : 0
    this.maxBounces = typeof blueprint.bounce?.maxBounces === 'number'
      ? Math.max(0, Math.round(blueprint.bounce.maxBounces))
      : 0
    this.bounceOnExhaust = blueprint.bounce?.onExhaust ?? 'destroy'
    if (options.angleOffset !== undefined) {
      const linear = this.modules.find(module => module.definition.type === 'Linear')
      if (linear?.definition.type === 'Linear') {
        linear.definition = { ...linear.definition, angle: options.angleOffset }
      }
    }
  }

  attach(child: Actor) {
    if (child === this || this.isDescendantOf(child)) throw new Error('Actor 트리에는 순환 부착을 만들 수 없습니다.')
    child.parent?.detach(child)
    const radians = -this.angle * Math.PI / 180
    const dx = child.x - this.x
    const dy = child.y - this.y
    child.localX = dx * Math.cos(radians) - dy * Math.sin(radians)
    child.localY = dx * Math.sin(radians) + dy * Math.cos(radians)
    child.localAngle = child.angle - this.angle
    child.localRadius = Math.hypot(dx, dy)
    child.localAngleDeg = Math.atan2(-dy, dx) * 180 / Math.PI - this.spinAngleDeg
    child.parentId = this.instanceId
    child.parent = this
    this.children.push(child)
    return child
  }

  addModule(module: BehaviorModule | BehaviorModuleInstance) {
    this.modules.push('step' in module ? module : createBehaviorModule(module))
  }

  applyScaleModule(module: Extract<BehaviorModule, { type: 'Scale' }>) {
    this.scaleSpeed = module.scaleSpeed ?? this.scaleSpeed
    this.minScale = module.minScale ?? this.minScale
    this.maxScale = module.maxScale ?? this.maxScale
    this.wiggleAmp = module.wiggleAmp ?? this.wiggleAmp
    this.wiggleFreq = module.wiggleFreq ?? this.wiggleFreq
    this.wiggleSquash = module.wiggleSquash ?? this.wiggleSquash
  }

  capturePreviousRect() {
    this.prevX = this.x
    this.prevY = this.y
    this.prevW = this.width
    this.prevH = this.height
  }

  startTween(startTick: number, durationTicks: number, easing: string, mask: number,
    targets: { x?: { value: number; relative: boolean }; y?: { value: number; relative: boolean };
      width?: { value: number; relative: boolean }; height?: { value: number; relative: boolean } }) {
    this.tweenActive = true
    this.tweenStartTick = startTick
    this.tweenDurationTicks = Math.max(1, Math.floor(durationTicks))
    this.tweenEasing = easing
    this.tweenMask = mask
    this.tweenStartX = this.x
    this.tweenEndX = targets.x
      ? targets.x.relative ? this.x + targets.x.value : targets.x.value
      : this.x
    this.tweenStartY = this.y
    this.tweenEndY = targets.y
      ? targets.y.relative ? this.y + targets.y.value : targets.y.value
      : this.y
    this.tweenStartW = this.width
    this.tweenEndW = targets.width
      ? targets.width.relative ? this.width + targets.width.value : targets.width.value
      : this.width
    this.tweenStartH = this.height
    this.tweenEndH = targets.height
      ? targets.height.relative ? this.height + targets.height.value : targets.height.value
      : this.height
  }

  updateTween(currentTick: number) {
    if (!this.tweenActive) return
    const elapsed = Math.max(0, currentTick - this.tweenStartTick)
    const raw = Math.min(1, elapsed / this.tweenDurationTicks)
    let progress = raw
    if (this.tweenEasing === 'easeInOutQuad') {
      progress = raw < 0.5 ? 2 * raw * raw : 1 - Math.pow(-2 * raw + 2, 2) / 2
    } else if (this.tweenEasing === 'easeOutCubic') {
      progress = 1 - Math.pow(1 - raw, 3)
    } else if (this.tweenEasing === 'easeInOutSine') {
      progress = -(Math.cos(Math.PI * raw) - 1) / 2
    }
    if (this.tweenMask & 1) this.x = this.tweenStartX + (this.tweenEndX - this.tweenStartX) * progress
    if (this.tweenMask & 2) this.y = this.tweenStartY + (this.tweenEndY - this.tweenStartY) * progress
    if (this.tweenMask & 4) this.width = Math.max(0, this.tweenStartW + (this.tweenEndW - this.tweenStartW) * progress)
    if (this.tweenMask & 8) this.height = Math.max(0, this.tweenStartH + (this.tweenEndH - this.tweenStartH) * progress)
    if (raw >= 1) {
      this.tweenActive = false
      if (this.removeAfterTween || this.morphRemoveAtEnd) this.destroy()
    }
  }

  step50fps(world: ActorWorld) {
    if (!this.alive || this.frozen) return
    this.bouncedThisTick = false
    const stepStartX = this.x
    const stepStartY = this.y
    const hasLinear = this.parentId === null && this.modules.some(module =>
      module.definition.enabled !== false && module.definition.type === 'Linear')
    const hasGravity = this.parentId === null && this.modules.some(module =>
      module.definition.enabled !== false && module.definition.type === 'Gravity')
    const stepModules = hasLinear && hasGravity
      ? [
        ...this.modules.filter(module => module.definition.type === 'Linear'),
        ...this.modules.filter(module => module.definition.type !== 'Linear' && module.definition.type !== 'Gravity'),
        ...this.modules.filter(module => module.definition.type === 'Gravity'),
      ]
      : this.modules
    for (const module of this.parentId === null ? stepModules : []) {
      if (!this.alive || this.frozen) break
      if (module.definition.enabled === false) continue
      module.step(this, world)
    }
    if (this.alive && !this.frozen) this.afterModules(world)
    if (!this.frozen) this.spinAngleDeg += this.spinSpeedDeg
    if (Math.hypot(this.hspeed, this.vspeed) > 1e-4) {
      this.lastMoveAngleDeg = Math.atan2(-this.vspeed, this.hspeed) * 180 / Math.PI
    }
    if (this.parentId === null && this.parent?.alive) this.syncToParent()
    else if (this.parent && !this.parent.alive) this.destroy()
    this.ageTicks++
    if (this.followDirection) {
      const moveX = this.x - stepStartX
      const moveY = this.y - stepStartY
      if (this.bouncedThisTick) {
        this.lastMoveDirectionDeg = Math.atan2(this.vspeed, this.hspeed) * 180 / Math.PI
      } else if (moveX !== 0 || moveY !== 0) {
        this.lastMoveDirectionDeg = Math.atan2(moveY, moveX) * 180 / Math.PI
      }
      this.renderAngleDeg = this.lastMoveDirectionDeg + this.imageAngleOffset + this.spinAngleDeg
    } else {
      this.renderAngleDeg = this.imageAngle + this.ageTicks * this.imageAngleSpeed + this.spinAngleDeg
    }
    this.scale = Math.max(this.minScale, Math.min(this.maxScale, this.scale + this.scaleSpeed))
    const wiggle = this.wiggleAmp > 0 && this.visualWiggleEnabled
      ? Math.sin(this.ageTicks * (this.wiggleFreq * Math.PI * 2 / 50)) * this.wiggleAmp
      : 0
    this.renderScaleX = Math.max(0.05, this.scale * (1 + wiggle))
    this.renderScaleY = this.wiggleSquash
      ? Math.max(0.05, this.scale * (1 - wiggle))
      : this.renderScaleX
    if (this.isPlatform) {
      this.dx = this.x - this.previousX
      this.dy = this.y - this.previousY
      this.previousX = this.x
      this.previousY = this.y
      if (this.blinkPeriodTicks > 0) {
        const phase = this.ageTicks % this.blinkPeriodTicks
        this.active = phase < this.blinkPeriodTicks * 0.82
        this.alpha = phase >= this.blinkPeriodTicks * 0.65 && this.active
          ? 0.38 + 0.22 * (0.5 + 0.5 * Math.sin(this.ageTicks * 1.8))
          : this.active ? 1 : 0.12
      }
    }
    if (this.maxTicks > 0 && this.ageTicks >= this.maxTicks) {
      world.emitOnDespawn(this)
      this.destroy()
    }
  }

  moveBy(dx: number, dy: number, world?: ActorWorld) {
    if (this.bounceEnabled && world) {
      world.moveActorWithBlockBounce(this, dx, dy)
      return
    }
    if (this.parent) {
      const radians = -this.parent.angle * Math.PI / 180
      this.localX += dx * Math.cos(radians) - dy * Math.sin(radians)
      this.localY += dx * Math.sin(radians) + dy * Math.cos(radians)
      this.syncToParent()
    } else {
      this.setPosition(this.x + dx, this.y + dy)
    }
  }

  setPosition(x: number, y: number) {
    if (this.parent) {
      const radians = -this.parent.angle * Math.PI / 180
      const dx = x - this.parent.x
      const dy = y - this.parent.y
      this.localX = dx * Math.cos(radians) - dy * Math.sin(radians)
      this.localY = dx * Math.sin(radians) + dy * Math.cos(radians)
      this.syncToParent()
    } else {
      this.x = x
      this.y = y
      this.localX = x
      this.localY = y
    }
  }

  destroy() {
    if (!this.alive) return
    this.alive = false
    for (const child of [...this.children]) child.destroy()
    this.parent?.detach(this)
  }

  patchModules(modules: BehaviorModule[]) {
    this.modules = modules.map(module => createBehaviorModule(module))
  }

  setLinearVelocity(speed: number, angle: number) {
    this.speed = speed
    this.angle = angle
    this.hspeed = Math.cos(angle * Math.PI / 180) * speed
    this.vspeed = -Math.sin(angle * Math.PI / 180) * speed
    if (speed > 1e-4) this.lastMoveAngleDeg = angle
    const linear = this.modules.find(module => module.definition.type === 'Linear')
    if (linear?.definition.type === 'Linear') linear.definition = { ...linear.definition, speed, angle }
    else this.addModule({ type: 'Linear', speed, angle })
  }

  protected afterModules(world: ActorWorld) {
    for (let index = 0; index < this.emitterStates.length; index++) {
      const state = this.emitterStates[index]
      const config = this.emitterConfigs[index]
      if (!state.enabled || !config) continue
      const maxCount = Math.max(0, Math.round(config.emitCount ?? 0))
      const firedCount = this.emitterFiredCounts[index] ?? 0
      if (maxCount >= 1 && firedCount >= maxCount) continue
      const startDelay = typeof config.startDelayTicks === 'number'
        ? Math.max(0, Math.round(config.startDelayTicks))
        : Math.max(0, Math.round(resolveNumberOrRange(config.startDelayTicks, 0, world.rng)))
      if (this.ageTicks < startDelay) continue
      const intervalTicks = state.intervalTicksOverride ??
        (typeof config.intervalTicks === 'number' && config.intervalTicks > 0
          ? Math.max(1, Math.floor(config.intervalTicks)) : 10)
      if (maxCount === 1) {
        if (firedCount === 0) {
          this.emitterFiredCounts[index] = 1
          world.emitFrom(this, state.id)
        }
      } else if (maxCount === 0) {
        if (state.timerTicks % intervalTicks === 0) world.emitFrom(this, state.id)
        state.timerTicks++
      } else if (state.timerTicks % intervalTicks === 0) {
        this.emitterFiredCounts[index] = firedCount + 1
        world.emitFrom(this, state.id)
        state.timerTicks++
      } else {
        state.timerTicks++
      }
    }
  }

  syncToAttachedParent(parent: Actor) {
    if (this.usesLocalOffset) {
      if (!this.frozen && this.attachOrbitSpeedDeg !== 0) {
        const orbitRadians = -this.attachOrbitSpeedDeg * Math.PI / 180
        const orbitCos = Math.cos(orbitRadians)
        const orbitSin = Math.sin(orbitRadians)
        const nextOffsetX = this.localOffsetX * orbitCos - this.localOffsetY * orbitSin
        const nextOffsetY = this.localOffsetX * orbitSin + this.localOffsetY * orbitCos
        this.localOffsetX = nextOffsetX
        this.localOffsetY = nextOffsetY
        this.attachOffsetX = nextOffsetX
        this.attachOffsetY = nextOffsetY
      }
      const radians = (this.localOffsetRotateWithParent ? -parent.spinAngleDeg : 0) * Math.PI / 180
      this.x = parent.x + this.localOffsetX * Math.cos(radians) - this.localOffsetY * Math.sin(radians)
      this.y = parent.y + this.localOffsetX * Math.sin(radians) + this.localOffsetY * Math.cos(radians)
      return
    }
    if (!this.frozen) this.localAngleDeg += this.attachOrbitSpeedDeg
    const rad = (this.localAngleDeg + parent.spinAngleDeg) * Math.PI / 180
    this.x = parent.x + Math.cos(rad) * this.localRadius
    this.y = parent.y - Math.sin(rad) * this.localRadius
  }

  private syncToParent() {
    if (!this.parent) return
    const radians = this.parent.angle * Math.PI / 180
    this.x = this.parent.x + this.localX * Math.cos(radians) - this.localY * Math.sin(radians)
    this.y = this.parent.y + this.localX * Math.sin(radians) + this.localY * Math.cos(radians)
    this.angle = this.parent.angle + this.localAngle
  }

  private isDescendantOf(actor: Actor): boolean {
    for (let parent = this.parent; parent; parent = parent.parent) {
      if (parent === actor) return true
    }
    return false
  }

  private detach(child: Actor) {
    this.children = this.children.filter(item => item !== child)
    if (child.parent === this) child.parent = null
  }
}

export class AnchorActor extends Actor {}

export class EmitterActor extends Actor {
  constructor(blueprint: EntityBlueprint, x: number, y: number, options: ActorOptions = {}) {
    super(blueprint, x, y, options)
    if (this.emitterConfigs.some(emitter => emitter.enabled !== false && !emitter.spawnBlueprintId)) {
      throw new Error(`Emitter 오브젝트 "${blueprint.id}"에 발사 대상이 없습니다.`)
    }
  }
}

export class BulletActor extends Actor {}

export class PlatformActor extends Actor {
  constructor(blueprint: EntityBlueprint, x: number, y: number, options: ActorOptions = {}) {
    super(blueprint, x, y, options)
  }
}
