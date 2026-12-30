import type { Player } from './Player'
import { setSpriteTransform } from './SpriteManager'
import type { PreparedCompositeSprite, SpriteManager } from './SpriteManager'
import type { BulletBehaviorStep, SpriteMaskConfig } from '../types/timeline'
import type { TimelineEventParams } from '../types/timeline'
import type { BulletSpriteType } from '../types/timeline'
import { velocityFromDirection } from './Physics'
import { stepMotion50fps } from './Physics2D'
import { SeededRng } from './SeededRng'

interface Bullet {
  readonly poolIndex: number
  x: number
  y: number
  baseX: number
  baseY: number
  vx: number
  vy: number
  hspeed: number
  vspeed: number
  speed: number
  direction: number
  gravity: number
  gravityDirection: number
  friction: number
  angle: number
  active: boolean
  keepAliveOffscreen: boolean
  sprite: BulletSpriteType
  bulletClass: string
  emitterId?: string
  scale: number
  rotation: number
  accel: number
  curve: number
  tint: string
  age: number
  waveAmp: number
  waveFreq: number
  wavePhase: number
  waveOffset: number
  bounceCount: number
  orbitCenterX?: number
  orbitCenterY?: number
  orbitRadius?: number
  orbitAngularSpeed: number
  orbitAngle: number
  splitAfterTicks: number
  splitCount: number
  splitSpeed: number
  splitSprite: BulletSpriteType
  frozen: boolean
  frozenMotion?: { vx: number; vy: number; accel: number; curve: number }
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
  targetX?: number
  targetY?: number
}
const cherrySprites = new Set<BulletSpriteType>([
  'cherry', 'cherry_glow_cyan', 'cherry_red', 'cherry_outline_white',
])
const isCherrySprite = (sprite: BulletSpriteType): sprite is Extract<BulletSpriteType,
  'cherry' | 'cherry_glow_cyan' | 'cherry_red' | 'cherry_outline_white'> => cherrySprites.has(sprite)
interface BulletOptions {
  sprite?: BulletSpriteType
  bulletClass?: string
  emitterId?: string
  keepAliveOffscreen?: boolean
  scale?: number
  rotation?: number
  accel?: number
  curve?: number
  direction?: number
  hspeed?: number
  vspeed?: number
  gravity?: number
  gravityDirection?: number
  friction?: number
  tint?: string
  waveAmp?: number
  waveFreq?: number
  bounceCount?: number
  orbitCenterX?: number
  orbitCenterY?: number
  orbitRadius?: number
  orbitAngularSpeed?: number
  splitAfterTicks?: number
  splitCount?: number
  splitSpeed?: number
  splitSprite?: BulletSpriteType
  anchorX?: number
  anchorY?: number
  radialSpeed?: number
  angularSpeed?: number
  behaviorSteps?: BulletBehaviorStep[]
}
export interface Laser { x: number; y: number; angle: number; width: number; age: number; duration: number }
interface DespawnParticle { x: number; y: number; vx: number; vy: number; life: number }

type Point = { x: number; y: number }
type Box = { left: number; right: number; top: number; bottom: number }

function polygonIntersects(a: Point[], b: Point[]) {
  for (let polygonIndex = 0; polygonIndex < 2; polygonIndex++) {
    const polygon = polygonIndex === 0 ? a : b
    for (let i = 0; i < polygon.length; i++) {
      const current = polygon[i]
      const next = polygon[(i + 1) % polygon.length]
      const axisX = current.y - next.y
      const axisY = next.x - current.x
      let aMin = Infinity, aMax = -Infinity, bMin = Infinity, bMax = -Infinity
      for (const point of a) {
        const projection = point.x * axisX + point.y * axisY
        aMin = Math.min(aMin, projection)
        aMax = Math.max(aMax, projection)
      }
      for (const point of b) {
        const projection = point.x * axisX + point.y * axisY
        bMin = Math.min(bMin, projection)
        bMax = Math.max(bMax, projection)
      }
      if (aMax < bMin || bMax < aMin) return false
    }
  }
  return true
}

function ellipseIntersectsPolygon(polygon: Point[], left: number, right: number, top: number, bottom: number) {
  const rx = (right - left) / 2, ry = (bottom - top) / 2
  if (rx <= 0 || ry <= 0) return false
  const centerX = (left + right) / 2, centerY = (top + bottom) / 2
  let inside = false
  let previousX = (polygon[polygon.length - 1].x - centerX) / rx
  let previousY = (polygon[polygon.length - 1].y - centerY) / ry
  for (let i = 0; i < polygon.length; i++) {
    const currentX = (polygon[i].x - centerX) / rx
    const currentY = (polygon[i].y - centerY) / ry
    if ((currentY > 0) !== (previousY > 0) &&
        0 < (previousX - currentX) * (0 - currentY) / (previousY - currentY) + currentX) inside = !inside
    previousX = currentX
    previousY = currentY
  }
  if (inside) return true
  for (let i = 0; i < polygon.length; i++) {
    const aX = (polygon[i].x - centerX) / rx
    const aY = (polygon[i].y - centerY) / ry
    const next = polygon[(i + 1) % polygon.length]
    const dx = (next.x - centerX) / rx - aX
    const dy = (next.y - centerY) / ry - aY
    const t = Math.max(0, Math.min(1, -(aX * dx + aY * dy) / (dx * dx + dy * dy || 1)))
    if ((aX + t * dx) ** 2 + (aY + t * dy) ** 2 <= 1) return true
  }
  return false
}

function setLocalPoint(target: Point, x: number, y: number, originX: number, originY: number,
  cosine: number, sine: number, scale: number, maskOriginX: number, maskOriginY: number) {
  const dx = x - originX, dy = y - originY
  target.x = (dx * cosine + dy * sine) / scale + maskOriginX
  target.y = (-dx * sine + dy * cosine) / scale + maskOriginY
}

function maskIntersectsBox(box: Box, x: number, y: number, rotation: number, scale: number,
  mask: SpriteMaskConfig, playerPolygon: Point[], bulletPolygon: Point[]) {
  const cosine = Math.cos(rotation), sine = Math.sin(rotation)
  setLocalPoint(playerPolygon[0], box.left, box.top, x, y, cosine, sine, scale, mask.originX, mask.originY)
  setLocalPoint(playerPolygon[1], box.right, box.top, x, y, cosine, sine, scale, mask.originX, mask.originY)
  setLocalPoint(playerPolygon[2], box.right, box.bottom, x, y, cosine, sine, scale, mask.originX, mask.originY)
  setLocalPoint(playerPolygon[3], box.left, box.bottom, x, y, cosine, sine, scale, mask.originX, mask.originY)
  const left = mask.bboxLeft, right = mask.bboxRight, top = mask.bboxTop, bottom = mask.bboxBottom
  if (mask.shape === 'ellipse') return ellipseIntersectsPolygon(playerPolygon, left, right, top, bottom)
  if (mask.shape === 'diamond') {
    bulletPolygon[0].x = (left + right) / 2; bulletPolygon[0].y = top
    bulletPolygon[1].x = right; bulletPolygon[1].y = (top + bottom) / 2
    bulletPolygon[2].x = (left + right) / 2; bulletPolygon[2].y = bottom
    bulletPolygon[3].x = left; bulletPolygon[3].y = (top + bottom) / 2
  } else {
    bulletPolygon[0].x = left; bulletPolygon[0].y = top
    bulletPolygon[1].x = right; bulletPolygon[1].y = top
    bulletPolygon[2].x = right; bulletPolygon[2].y = bottom
    bulletPolygon[3].x = left; bulletPolygon[3].y = bottom
  }
  return polygonIntersects(playerPolygon, bulletPolygon)
}

export class BulletPool {
  private activeBullets = new Set<Bullet>()
  private readonly updateBullets: Bullet[] = []
  private readonly collisionPlayerPolygon: Point[] = Array.from({ length: 4 }, () => ({ x: 0, y: 0 }))
  private readonly collisionBulletPolygon: Point[] = Array.from({ length: 4 }, () => ({ x: 0, y: 0 }))
  private currentBullet: Bullet | null = null
  private legacyOrbitThisTick = false
  private readonly applyCurrentBehaviorStep = (step: BulletBehaviorStep) => {
    if (this.currentBullet) this.applyBehaviorStep(this.currentBullet, step)
  }
  private readonly getCurrentMovementMode = () => {
    const bullet = this.currentBullet
    this.legacyOrbitThisTick = Boolean(bullet && bullet.orbitRadius !== undefined &&
      bullet.orbitCenterX !== undefined && bullet.orbitCenterY !== undefined &&
      bullet.radialSpeed === 0 && bullet.angularSpeed === 0)
    return this.legacyOrbitThisTick ? 'linear' as const : 'bullet' as const
  }
  private readonly spriteMaterials = new WeakMap<Bullet, {
    sprite: BulletSpriteType
    tint: string
    material: PreparedCompositeSprite
  }>()
  private bullets: Bullet[] = Array.from({ length: 6000 }, (_, poolIndex) => ({
    poolIndex,
    x: 0, y: 0, baseX: 0, baseY: 0, vx: 0, vy: 0, hspeed: 0, vspeed: 0, speed: 0, direction: 270,
    gravity: 0, gravityDirection: 270, friction: 0, angle: 0, active: false, keepAliveOffscreen: false,
    sprite: 'cherry', bulletClass: 'default',
    scale: 1, rotation: 0, accel: 0, curve: 0, tint: '#ffffff', age: 0,
    waveAmp: 0, waveFreq: 0, wavePhase: 0, waveOffset: 0, bounceCount: 0, orbitAngularSpeed: 0,
    orbitAngle: 0, splitAfterTicks: 0, splitCount: 0, splitSpeed: 0, splitSprite: 'cherry', frozen: false,
    anchorX: 400, anchorY: 304, radialSpeed: 0, angularSpeed: 0, polarRadius: 0, polarAngle: 0,
    polarOriginX: 0, polarOriginY: 0, behaviorSteps: [], behaviorStepIndex: 0,
  }))
  private despawnParticles: DespawnParticle[] = []
  private readonly particleRng = new SeededRng()
  private cursor = 0
  private fullReported = false
  onFull: () => void = () => {}
  lasers: Laser[] = []
  count = 0

  createSnapshot() {
    return {
      active: [...this.activeBullets].map(bullet => ({
        index: bullet.poolIndex,
        state: { ...bullet, behaviorSteps: [...bullet.behaviorSteps] },
      })),
      despawnParticles: this.despawnParticles.map(particle => ({ ...particle })),
      particleRngState: this.particleRng.snapshot(),
      lasers: this.lasers.map(laser => ({ ...laser })),
      cursor: this.cursor,
      fullReported: this.fullReported,
    }
  }

  restoreSnapshot(snapshot: ReturnType<BulletPool['createSnapshot']>) {
    this.clear()
    for (const saved of snapshot.active) {
      const bullet = this.bullets[saved.index]
      if (!bullet) continue
      Object.assign(bullet, saved.state, { behaviorSteps: [...saved.state.behaviorSteps] })
      this.activeBullets.add(bullet)
    }
    this.despawnParticles = snapshot.despawnParticles.map(particle => ({ ...particle }))
    this.particleRng.restore(snapshot.particleRngState)
    this.lasers = snapshot.lasers.map(laser => ({ ...laser }))
    this.cursor = snapshot.cursor
    this.fullReported = snapshot.fullReported
    this.count = this.activeBullets.size
  }

  private syncMotion(bullet: Bullet) {
    bullet.hspeed = bullet.vx
    bullet.vspeed = bullet.vy
    bullet.speed = Math.hypot(bullet.vx, bullet.vy)
    const direction = 360 - Math.atan2(bullet.vy, bullet.vx) * 180 / Math.PI
    bullet.direction = (direction % 360 + 360) % 360
  }

  clear() {
    for (const b of this.bullets) b.active = false
    this.activeBullets.clear()
    this.lasers = []
    this.despawnParticles = []
    this.particleRng.restore(0x6d2b79f5)
    this.count = 0
    this.cursor = 0
    this.fullReported = false
  }

  spawn(x: number, y: number, angle: number, speed: number, options: BulletOptions = {}) {
    if (this.count === this.bullets.length) {
      if (!this.fullReported) { this.fullReported = true; this.onFull() }
      return
    }
    while (this.bullets[this.cursor].active) this.cursor = (this.cursor + 1) % this.bullets.length
    const b = this.bullets[this.cursor]
    const directed = options.direction !== undefined
      ? velocityFromDirection(speed, options.direction)
      : { vx: Math.cos(angle) * speed, vy: -Math.sin(angle) * speed }
    b.x = x
    b.y = y
    b.vx = options.hspeed ?? directed.vx
    b.vy = options.vspeed ?? directed.vy
    b.active = true
    b.keepAliveOffscreen = options.keepAliveOffscreen === true
    b.baseX = x
    b.baseY = y
    b.angle = angle
    b.sprite = options.sprite ?? 'cherry'
    b.bulletClass = options.bulletClass?.trim() || 'default'
    b.emitterId = options.emitterId
    b.scale = options.scale !== undefined && Number.isFinite(options.scale) ? Math.max(0.1, Math.min(10, options.scale)) : 1
    b.tint = options.tint && /^#[0-9a-f]{6}$/i.test(options.tint) ? options.tint : '#ffffff'
    b.rotation = options.rotation !== undefined && Number.isFinite(options.rotation)
      ? options.rotation
      : Math.atan2(b.vy, b.vx) + Math.PI / 2
    b.accel = options.accel !== undefined && Number.isFinite(options.accel) ? options.accel : 0
    b.curve = options.curve !== undefined && Number.isFinite(options.curve) ? options.curve : 0
    b.gravity = Number.isFinite(options.gravity) ? options.gravity! : 0
    b.gravityDirection = Number.isFinite(options.gravityDirection) ? options.gravityDirection! : 270
    b.friction = Number.isFinite(options.friction) ? Math.max(0, options.friction!) : 0
    b.age = 0
    b.waveAmp = Math.max(-200, Math.min(200, options.waveAmp ?? 0))
    b.waveFreq = Math.max(0, Math.min(10, options.waveFreq ?? 0))
    b.wavePhase = 0
    b.waveOffset = 0
    b.bounceCount = Math.max(0, Math.floor(options.bounceCount ?? 0))
    b.orbitCenterX = options.orbitCenterX
    b.orbitCenterY = options.orbitCenterY
    b.orbitRadius = options.orbitRadius
    b.orbitAngularSpeed = options.orbitAngularSpeed ?? 0
    b.orbitAngle = angle
    b.anchorX = Number.isFinite(options.anchorX) ? options.anchorX! : 400
    b.anchorY = Number.isFinite(options.anchorY) ? options.anchorY! : 304
    const polarX = x - b.anchorX
    const polarY = y - b.anchorY
    b.polarRadius = Math.hypot(polarX, polarY)
    b.polarAngle = Math.atan2(polarY, polarX)
    b.polarOriginX = polarX
    b.polarOriginY = polarY
    b.radialSpeed = Number.isFinite(options.radialSpeed) ? options.radialSpeed! : 0
    b.angularSpeed = Number.isFinite(options.angularSpeed) ? options.angularSpeed! : 0
    b.behaviorSteps = (options.behaviorSteps ?? []).slice().sort((left, right) => left.atTick - right.atTick)
    b.behaviorStepIndex = 0
    b.targetX = undefined
    b.targetY = undefined
    b.splitAfterTicks = Math.max(0, Math.floor(options.splitAfterTicks ?? 0))
    b.splitCount = Math.max(0, Math.floor(options.splitCount ?? 0))
    b.splitSpeed = options.splitSpeed ?? speed
    b.splitSprite = options.splitSprite ?? b.sprite
    b.frozen = false
    b.frozenMotion = undefined
    this.syncMotion(b)
    this.activeBullets.add(b)
    this.count++
    this.cursor = (this.cursor + 1) % this.bullets.length
  }

  controlBullets(params: TimelineEventParams, player: Player) {
    const action = params.action
    if (!['despawn', 'aim_player', 'accelerate', 'freeze', 'resume', 'split_now'].includes(String(action))) return 0
    const targetClass = params.targetClass
    const matches = (bullet: Bullet) => targetClass === undefined || targetClass === '' || targetClass === '*' || bullet.bulletClass === targetClass
    let changed = 0
    const targets = [...this.activeBullets].filter(matches)
    for (const bullet of targets) {
      changed++
      if (action === 'despawn') {
        bullet.active = false
        this.activeBullets.delete(bullet)
        this.count--
        this.despawnParticles.push({ x: bullet.x, y: bullet.y, vx: (this.particleRng.next() - 0.5) * 1.8, vy: (this.particleRng.next() - 0.5) * 1.8, life: 12 })
      } else if (action === 'aim_player') {
        bullet.angle = Math.atan2(-(player.y + 10 - bullet.y), player.x - bullet.x)
        const speed = typeof params.speed === 'number' && Number.isFinite(params.speed)
          ? Math.max(0, Math.min(100, params.speed))
          : Math.hypot(bullet.vx, bullet.vy)
        bullet.vx = Math.cos(bullet.angle) * speed
        bullet.vy = -Math.sin(bullet.angle) * speed
        bullet.rotation = bullet.angle + Math.PI / 2
        this.syncMotion(bullet)
      } else if (action === 'accelerate') {
        const angle = bullet.angle
        if (typeof params.speed === 'number' && Number.isFinite(params.speed)) {
          const speed = Math.max(0, Math.min(100, params.speed))
          bullet.vx = Math.cos(angle) * speed
          bullet.vy = -Math.sin(angle) * speed
        }
        if (typeof params.accel === 'number' && Number.isFinite(params.accel)) bullet.accel = Math.max(-10, Math.min(10, params.accel))
        if (typeof params.curve === 'number' && Number.isFinite(params.curve)) bullet.curve = Math.max(-180, Math.min(180, params.curve))
        this.syncMotion(bullet)
      } else if (action === 'freeze' && !bullet.frozen) {
        bullet.frozenMotion = { vx: bullet.vx, vy: bullet.vy, accel: bullet.accel, curve: bullet.curve }
        bullet.vx = 0; bullet.vy = 0; bullet.accel = 0; bullet.curve = 0
        bullet.frozen = true
        this.syncMotion(bullet)
      } else if (action === 'resume' && bullet.frozen) {
        const motion = bullet.frozenMotion
        if (motion) {
          bullet.vx = motion.vx; bullet.vy = motion.vy; bullet.accel = motion.accel; bullet.curve = motion.curve
        }
        bullet.frozenMotion = undefined
        bullet.frozen = false
        this.syncMotion(bullet)
      } else if (action === 'split_now') {
        this.split(bullet)
      }
    }
    return changed
  }

  clearEmitterBullets(emitterIds: string[]) {
    const ids = new Set(emitterIds)
    let removed = 0
    for (const bullet of [...this.activeBullets]) {
      if (!bullet.emitterId || !ids.has(bullet.emitterId)) continue
      bullet.active = false
      this.activeBullets.delete(bullet)
      this.count--
      removed++
    }
    return removed
  }

  update(player: Player, invincible: boolean, sprites?: SpriteManager) {
    for (let index = 0; index < this.despawnParticles.length; index++) {
      const particle = this.despawnParticles[index]
      particle.x += particle.vx
      particle.y += particle.vy
      particle.life--
    }
    let particleWrite = 0
    for (let index = 0; index < this.despawnParticles.length; index++) {
      const particle = this.despawnParticles[index]
      if (particle.life > 0) this.despawnParticles[particleWrite++] = particle
    }
    this.despawnParticles.length = particleWrite
    const playerBox = sprites ? player.getCollisionBox(sprites) : {
      left: player.x - 5.5, right: player.x + 5.5, top: player.y, bottom: player.y + 21,
    }
    const playerRadius = Math.hypot((playerBox.right - playerBox.left) / 2, (playerBox.bottom - playerBox.top) / 2)
    let bulletCount = 0
    for (const bullet of this.activeBullets) this.updateBullets[bulletCount++] = bullet
    this.updateBullets.length = bulletCount
    for (let bulletIndex = 0; bulletIndex < bulletCount; bulletIndex++) {
      const b = this.updateBullets[bulletIndex]
      if (this.isOutsideHardKillZone(b)) {
        b.active = false
        this.activeBullets.delete(b)
        this.count--
        continue
      }
      if (b.frozen) continue
      this.currentBullet = b
      this.legacyOrbitThisTick = false
      stepMotion50fps(b, b.age, this.applyCurrentBehaviorStep, this.getCurrentMovementMode)
      const legacyOrbit = this.legacyOrbitThisTick
      if (b.accel || b.curve || b.gravity || b.friction) {
        b.angle = Math.atan2(-b.vy, b.vx)
        b.rotation = b.angle + Math.PI / 2
      }
      const direction = Math.atan2(-b.vy, b.vx)
      if (b.waveAmp && b.waveFreq) {
        b.wavePhase += b.waveFreq
        const nextOffset = Math.sin(b.wavePhase) * b.waveAmp
        const offsetDelta = nextOffset - b.waveOffset
        const offsetX = -Math.sin(direction) * offsetDelta
        const offsetY = Math.cos(direction) * offsetDelta
        b.x += offsetX
        b.y += offsetY
        if (!legacyOrbit) {
          b.baseX += offsetX
          b.baseY += offsetY
        }
        b.waveOffset = nextOffset
      }
      if (legacyOrbit && b.orbitRadius !== undefined && b.orbitCenterX !== undefined && b.orbitCenterY !== undefined) {
        b.orbitAngle += b.orbitAngularSpeed * Math.PI / 180
        b.x = b.orbitCenterX + Math.cos(b.orbitAngle) * b.orbitRadius
        b.y = b.orbitCenterY - Math.sin(b.orbitAngle) * b.orbitRadius
        b.angle = b.orbitAngle + Math.PI / 2
        b.rotation = b.angle + Math.PI / 2
      }
      if (this.isOutsideHardKillZone(b)) {
        b.active = false
        this.activeBullets.delete(b)
        this.count--
        continue
      }
      if (b.bounceCount > 0) {
        let bounced = false
        if (b.x < 0 || b.x > 800) {
          const x = Math.max(0, Math.min(800, b.x))
          if (!legacyOrbit) b.baseX += x - b.x
          b.x = x; b.vx *= -1; bounced = true
        }
        if (b.y < 0 || b.y > 608) {
          const y = Math.max(0, Math.min(608, b.y))
          if (!legacyOrbit) b.baseY += y - b.y
          b.y = y; b.vy *= -1; bounced = true
        }
        if (bounced) {
          b.bounceCount--
          b.angle = Math.atan2(-b.vy, b.vx)
          b.rotation = b.angle + Math.PI / 2
        }
      } else if (!b.bounceCount && b.orbitRadius === undefined && b.radialSpeed === 0 &&
          b.angularSpeed === 0 && b.waveAmp === 0 && b.splitAfterTicks === 0 &&
          b.behaviorSteps.length === 0 &&
          !b.keepAliveOffscreen &&
          (b.x < -140 || b.x > 940 || b.y < -140 || b.y > 748)) {
        b.active = false; this.activeBullets.delete(b); this.count--; continue
      }
      this.syncMotion(b)
      b.age++
      if (b.splitAfterTicks > 0 && b.age >= b.splitAfterTicks) {
        this.split(b)
        continue
      }
      if (!invincible && !player.dead) {
        const mask = sprites && (isCherrySprite(b.sprite) || b.sprite === 'bullet') ? sprites.getMask(b.sprite) : undefined
        const radius = mask
          ? Math.hypot(
            Math.max(Math.abs(mask.bboxLeft - mask.originX), Math.abs(mask.bboxRight - mask.originX)),
            Math.max(Math.abs(mask.bboxTop - mask.originY), Math.abs(mask.bboxBottom - mask.originY)),
          ) * b.scale + playerRadius
          : this.baseRadius(b.sprite) * b.scale + playerRadius
        if ((b.x - (playerBox.left + playerBox.right) / 2) ** 2 +
            (b.y - (playerBox.top + playerBox.bottom) / 2) ** 2 > radius ** 2) continue
        let hit: boolean
        if (mask) hit = maskIntersectsBox(playerBox, b.x, b.y, b.rotation, b.scale, mask,
          this.collisionPlayerPolygon, this.collisionBulletPolygon)
        else {
          const nearestX = Math.max(playerBox.left, Math.min(b.x, playerBox.right))
          const nearestY = Math.max(playerBox.top, Math.min(b.y, playerBox.bottom))
          hit = (b.x - nearestX) ** 2 + (b.y - nearestY) ** 2 < 36
        }
        if (hit) player.kill()
      }
    }
    let laserWrite = 0
    for (let index = 0; index < this.lasers.length; index++) {
      const laser = this.lasers[index]
      laser.age++
      if (laser.age > 20 && laser.age <= 20 + laser.duration && !invincible && !player.dead) {
        const dx = (playerBox.left + playerBox.right) / 2 - laser.x
        const dy = (playerBox.top + playerBox.bottom) / 2 - laser.y
        const along = dx * Math.cos(laser.angle) + dy * Math.sin(laser.angle)
        const across = Math.abs(-dx * Math.sin(laser.angle) + dy * Math.cos(laser.angle))
        const projectedHalfWidth = (Math.abs(Math.sin(laser.angle)) * (playerBox.right - playerBox.left) +
          Math.abs(Math.cos(laser.angle)) * (playerBox.bottom - playerBox.top)) / 2
        if (along >= 0 && across < laser.width / 2 + projectedHalfWidth) player.kill()
      }
      if (laser.age <= 20 + laser.duration) this.lasers[laserWrite++] = laser
    }
    this.lasers.length = laserWrite
    this.currentBullet = null
    this.updateBullets.length = 0
  }

  draw(ctx: CanvasRenderingContext2D, hitboxes: boolean, sprites: SpriteManager, frame: number) {
    const baseTransform = ctx.getTransform()
    const view = this.visibleWorldBounds(ctx, baseTransform)
    for (const b of this.activeBullets) {
      if (view) {
        const cachedMaterial = this.spriteMaterials.get(b)?.material
        const size = cachedMaterial ? Math.max(cachedMaterial.width, cachedMaterial.height) : this.baseRadius(b.sprite) * 2
        const reach = size * Math.abs(b.scale) + 32
        if (b.x < view.left - reach || b.x > view.right + reach || b.y < view.top - reach || b.y > view.bottom + reach) continue
      }
      const animationFrame = Math.floor(frame * 6 / 50)
      if (b.sprite === 'orb' || b.sprite === 'needle' || b.sprite === 'star' || b.sprite === 'block') {
        this.drawVectorBullet(ctx, b, frame, baseTransform)
      } else if (b.sprite === 'none') {
        continue
      } else {
        const options = {
          scaleX: b.scale,
          scaleY: b.scale,
          rotation: b.rotation,
          tint: b.tint,
        }
        let drawn = false
        if (isCherrySprite(b.sprite)) {
          let cached = this.spriteMaterials.get(b)
          if (!cached || cached.sprite !== b.sprite || cached.tint !== b.tint) {
            cached = undefined
            const material = sprites.prepareCompositeSprite(b.sprite, options)
            if (material) {
              cached = { sprite: b.sprite, tint: b.tint, material }
              this.spriteMaterials.set(b, cached)
            }
          }
          drawn = cached
            ? sprites.drawPreparedComposite(ctx, cached.material, b.x, b.y, animationFrame, options, baseTransform)
            : sprites.drawSprite(ctx, b.sprite, b.x, b.y, animationFrame, options)
          if (!cached) ctx.setTransform(baseTransform)
        } else {
          drawn = sprites.drawSprite(ctx, b.sprite, b.x, b.y, animationFrame, options)
          ctx.setTransform(baseTransform)
        }
        if (!drawn) {
          ctx.save()
          ctx.translate(b.x, b.y)
          ctx.rotate(b.rotation)
          ctx.scale(b.scale, b.scale)
          ctx.fillStyle = b.tint === '#ffffff' ? '#dc365b' : b.tint
          ctx.beginPath(); ctx.arc(0, 0, 7, 0, Math.PI * 2); ctx.fill()
          ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(-2, -2, 2, 0, Math.PI * 2); ctx.fill()
          ctx.restore()
        }
      }
      if (hitboxes) {
        const hasSpriteMask = (isCherrySprite(b.sprite) || b.sprite === 'bullet') && sprites.drawMask(ctx, b.sprite, b.x, b.y, {
          scaleX: b.scale,
          scaleY: b.scale,
          rotation: b.rotation,
        })
        if (!hasSpriteMask) {
          ctx.strokeStyle = 'rgba(255,223,134,.8)'
          ctx.lineWidth = 1
          ctx.beginPath()
          ctx.arc(b.x, b.y, this.baseRadius(b.sprite) * b.scale, 0, Math.PI * 2)
          ctx.stroke()
        }
        ctx.fillStyle = 'rgba(255,235,180,.85)'
        ctx.font = '7px monospace'
        ctx.textAlign = 'center'
        ctx.fillText(b.bulletClass, b.x, b.y - 9)
      }
    }
    for (const particle of this.despawnParticles) {
      ctx.globalAlpha = particle.life / 12
      ctx.fillStyle = '#ffb2c1'
      ctx.beginPath()
      ctx.arc(particle.x, particle.y, 1 + (12 - particle.life) / 5, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.globalAlpha = 1
    for (const l of this.lasers) {
      ctx.save(); ctx.translate(l.x, l.y); ctx.rotate(l.angle)
      const warning = l.age <= 20
      ctx.fillStyle = warning ? `rgba(255,104,144,${0.25 + 0.2 * (l.age % 6 < 3 ? 1 : 0)})` : 'rgba(255,77,121,.4)'
      ctx.fillRect(0, -l.width / 2, 1200, l.width)
      ctx.fillStyle = warning ? '#ff8aa3' : '#fff0f3'
      ctx.fillRect(0, warning ? -1 : -l.width / 5, 1200, warning ? 2 : l.width * 0.4)
      ctx.restore()
    }
  }

  drawHitboxes(ctx: CanvasRenderingContext2D, sprites: SpriteManager) {
    for (const bullet of this.activeBullets) {
      const hasMask = (isCherrySprite(bullet.sprite) || bullet.sprite === 'bullet') && sprites.drawMask(ctx, bullet.sprite, bullet.x, bullet.y, {
        scaleX: bullet.scale,
        scaleY: bullet.scale,
        rotation: bullet.rotation,
        color: 'rgba(255,223,134,.8)',
      })
      if (!hasMask) {
        ctx.strokeStyle = 'rgba(255,223,134,.8)'
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.arc(bullet.x, bullet.y, this.baseRadius(bullet.sprite) * bullet.scale, 0, Math.PI * 2)
        ctx.stroke()
      }
      ctx.fillStyle = 'rgba(255,235,180,.85)'
      ctx.font = '7px monospace'
      ctx.textAlign = 'center'
      ctx.fillText(bullet.bulletClass, bullet.x, bullet.y - 9)
    }
  }

  private visibleWorldBounds(ctx: CanvasRenderingContext2D, base: DOMMatrixReadOnly) {
    if (!Number.isFinite(base.a * base.d - base.b * base.c) || Math.abs(base.a * base.d - base.b * base.c) < 1e-9) return null
    const inverse = base.inverse()
    const { width, height } = ctx.canvas
    const corners = [[0, 0], [width, 0], [0, height], [width, height]]
      .map(([x, y]) => inverse.transformPoint({ x, y }))
    return {
      left: Math.min(...corners.map(p => p.x)),
      right: Math.max(...corners.map(p => p.x)),
      top: Math.min(...corners.map(p => p.y)),
      bottom: Math.max(...corners.map(p => p.y)),
    }
  }

  private baseRadius(sprite: BulletSpriteType) {
    if (sprite === 'orb') return 12
    if (sprite === 'needle') return 11
    if (sprite === 'star' || sprite === 'block') return 9
    return sprite === 'bullet' ? 5 : 6
  }

  private isOutsideHardKillZone(bullet: Bullet) {
    return !bullet.keepAliveOffscreen &&
      (bullet.x < -400 || bullet.x > 1200 || bullet.y < -400 || bullet.y > 1008)
  }

  private split(bullet: Bullet) {
    if (!bullet.active) return
    const count = Math.max(2, Math.min(128, bullet.splitCount || 8))
    const speed = Number.isFinite(bullet.splitSpeed) ? bullet.splitSpeed : Math.hypot(bullet.vx, bullet.vy)
    const startAngle = bullet.angle
    const x = bullet.x
    const y = bullet.y
    const options: BulletOptions = {
      sprite: bullet.splitSprite,
      bulletClass: bullet.bulletClass,
      emitterId: bullet.emitterId,
      scale: bullet.scale,
      tint: bullet.tint,
      anchorX: bullet.anchorX,
      anchorY: bullet.anchorY,
      radialSpeed: bullet.radialSpeed,
      angularSpeed: bullet.angularSpeed,
      gravity: bullet.gravity,
      gravityDirection: bullet.gravityDirection,
      friction: bullet.friction,
      behaviorSteps: bullet.behaviorSteps.slice(bullet.behaviorStepIndex)
        .map(step => ({ ...step, atTick: Math.max(0, step.atTick - bullet.age) })),
      ...(bullet.orbitCenterX !== undefined ? { orbitCenterX: bullet.orbitCenterX } : {}),
      ...(bullet.orbitCenterY !== undefined ? { orbitCenterY: bullet.orbitCenterY } : {}),
      ...(bullet.orbitRadius !== undefined ? { orbitRadius: bullet.orbitRadius } : {}),
      orbitAngularSpeed: bullet.orbitAngularSpeed,
    }
    bullet.active = false
    this.activeBullets.delete(bullet)
    this.count--
    for (let index = 0; index < count; index++) {
      this.spawn(x, y, startAngle + index * Math.PI * 2 / count, speed, options)
    }
  }

  private applyBehaviorStep(bullet: Bullet, step: BulletBehaviorStep) {
    if (step.tint !== undefined && /^#[0-9a-f]{6}$/i.test(step.tint)) bullet.tint = step.tint
    if (step.scale !== undefined) bullet.scale = Math.max(0.1, Math.min(10, step.scale))
    const hasTarget = step.targetX !== undefined || step.targetY !== undefined
    if (step.targetX !== undefined) bullet.targetX = step.targetX
    if (step.targetY !== undefined) bullet.targetY = step.targetY
    if (step.speed !== undefined || step.angle !== undefined || hasTarget) {
      const speed = step.speed ?? Math.hypot(bullet.vx, bullet.vy)
      const angle = hasTarget
        ? Math.atan2(-((step.targetY ?? bullet.y) - bullet.y), (step.targetX ?? bullet.x) - bullet.x)
        : step.angle !== undefined ? step.angle * Math.PI / 180 : bullet.angle
      bullet.angle = angle
      bullet.vx = Math.cos(angle) * speed
      bullet.vy = -Math.sin(angle) * speed
      bullet.rotation = angle + Math.PI / 2
    }
    if (step.direction !== undefined) {
      const velocity = velocityFromDirection(step.speed ?? Math.hypot(bullet.vx, bullet.vy), step.direction)
      bullet.vx = velocity.vx
      bullet.vy = velocity.vy
      bullet.angle = Math.atan2(-bullet.vy, bullet.vx)
      bullet.rotation = bullet.angle + Math.PI / 2
    }
    if (step.hspeed !== undefined) bullet.vx = step.hspeed
    if (step.vspeed !== undefined) bullet.vy = step.vspeed
    this.syncMotion(bullet)
  }

  private drawVectorBullet(ctx: CanvasRenderingContext2D, bullet: Bullet, frame: number, baseTransform: DOMMatrixReadOnly) {
    const color = bullet.tint
    const radius = this.baseRadius(bullet.sprite)
    const previousAlpha = ctx.globalAlpha
    const previousShadowColor = ctx.shadowColor
    const previousShadowBlur = ctx.shadowBlur
    const previousFillStyle = ctx.fillStyle
    const previousStrokeStyle = ctx.strokeStyle
    const previousLineWidth = ctx.lineWidth
    setSpriteTransform(
      ctx, baseTransform, bullet.x, bullet.y,
      bullet.sprite === 'star' ? bullet.rotation + frame * 0.045 : bullet.angle,
      bullet.scale, bullet.scale,
    )
    ctx.shadowColor = color
    ctx.shadowBlur = bullet.sprite === 'orb' ? 18 : 8
    ctx.fillStyle = color
    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = bullet.sprite === 'needle' ? 1.5 : 1
    if (bullet.sprite === 'orb') {
      const gradient = ctx.createRadialGradient(-3, -4, 1, 0, 0, 12)
      gradient.addColorStop(0, '#ffffff')
      gradient.addColorStop(0.25, color)
      gradient.addColorStop(1, 'rgba(0,0,0,.15)')
      ctx.fillStyle = gradient
      ctx.beginPath(); ctx.arc(0, 0, radius, 0, Math.PI * 2); ctx.fill()
      ctx.globalAlpha = 0.6
      ctx.beginPath(); ctx.arc(-3, -4, radius * 0.26, 0, Math.PI * 2); ctx.fillStyle = '#ffffff'; ctx.fill()
    } else if (bullet.sprite === 'needle') {
      ctx.beginPath()
      ctx.moveTo(radius * 1.65, 0); ctx.lineTo(-radius, -radius * 0.42)
      ctx.lineTo(-radius * 0.6, 0); ctx.lineTo(-radius, radius * 0.42)
      ctx.closePath(); ctx.fill(); ctx.stroke()
    } else if (bullet.sprite === 'star') {
      ctx.beginPath()
      for (let index = 0; index < 10; index++) {
        const angle = -Math.PI / 2 + index * Math.PI / 5
        const pointRadius = index % 2 === 0 ? radius : radius * 0.43
        const x = Math.cos(angle) * pointRadius
        const y = Math.sin(angle) * pointRadius
        if (index === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y)
      }
      ctx.closePath(); ctx.fill(); ctx.stroke()
    } else {
      ctx.fillRect(-radius * 0.78, -radius * 0.78, radius * 1.56, radius * 1.56)
      ctx.strokeRect(-radius * 0.78, -radius * 0.78, radius * 1.56, radius * 1.56)
    }
    ctx.setTransform(baseTransform)
    ctx.globalAlpha = previousAlpha
    ctx.shadowColor = previousShadowColor
    ctx.shadowBlur = previousShadowBlur
    ctx.fillStyle = previousFillStyle
    ctx.strokeStyle = previousStrokeStyle
    ctx.lineWidth = previousLineWidth
  }
}
