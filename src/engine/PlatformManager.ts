import type { TimelineEventParams } from '../types/timeline'

export interface PlatformSurface {
  id: string
  x: number
  y: number
  previousX?: number
  previousWidth?: number
  previousY: number
  width: number
  height: number
  dx: number
  dy: number
  active: boolean
  alpha: number
  color: string
  carryPlayer?: boolean
}

interface Platform extends PlatformSurface {
  originX: number
  originY: number
  vx: number
  vy: number
  patrolDistX: number
  patrolDistY: number
  age: number
  blinkPeriodTicks: number
}

const finite = (value: unknown, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback

export class PlatformManager {
  private platforms = new Map<string, Platform>()
  private nextId = 1
  private surfaces: PlatformSurface[] = []

  createSnapshot() {
    return { platforms: [...this.platforms.entries()].map(([id, platform]) => [id, { ...platform }] as const), nextId: this.nextId }
  }
  restoreSnapshot(snapshot: ReturnType<PlatformManager['createSnapshot']>) {
    this.platforms = new Map(snapshot.platforms.map(([id, platform]) => [id, { ...platform }]))
    this.nextId = snapshot.nextId
    this.publishSurfaces()
  }

  reset() {
    this.platforms.clear()
    this.surfaces = []
    this.nextId = 1
  }

  apply(params: TimelineEventParams) {
    if (params.action === 'clear') {
      if (typeof params.platformId === 'string' && params.platformId) this.platforms.delete(params.platformId)
      else this.platforms.clear()
      this.publishSurfaces()
      return
    }
    if (params.action !== 'spawn') return

    const id = typeof params.platformId === 'string' && params.platformId.trim()
      ? params.platformId.trim()
      : `platform_${this.nextId++}`
    const width = Math.max(1, Math.min(800, finite(params.width, 120)))
    const height = Math.max(4, Math.min(80, finite(params.height, 12)))
    const x = Math.max(0, Math.min(800 - width, finite(params.x, 0)))
    const y = Math.max(0, Math.min(608 - height, finite(params.y, 0)))
    const platform: Platform = {
      id,
      x,
      y,
      previousY: y,
      width,
      height,
      dx: 0,
      dy: 0,
      active: true,
      alpha: 1,
      color: typeof params.color === 'string' && /^#[0-9a-f]{6}$/i.test(params.color)
        ? params.color
        : '#69e9d1',
      originX: x,
      originY: y,
      vx: Math.max(-20, Math.min(20, finite(params.vx, 0))),
      vy: Math.max(-20, Math.min(20, finite(params.vy, 0))),
      patrolDistX: Math.max(0, Math.min(800, finite(params.patrolDistX, 0))),
      patrolDistY: Math.max(0, Math.min(608, finite(params.patrolDistY, 0))),
      age: 0,
      blinkPeriodTicks: Math.max(0, Math.floor(finite(params.blinkPeriodTicks, 0))),
    }
    this.platforms.set(id, platform)
    this.publishSurfaces()
  }

  update() {
    for (const platform of this.platforms.values()) {
      const previousX = platform.x
      platform.previousY = platform.y
      this.moveAxis(platform, 'x')
      this.moveAxis(platform, 'y')
      platform.dx = platform.x - previousX
      platform.dy = platform.y - platform.previousY
      platform.age++
      const period = platform.blinkPeriodTicks
      if (period > 0) {
        const phase = platform.age % period
        const warnAt = period * 0.65
        const offAt = period * 0.82
        platform.active = phase < offAt
        platform.alpha = phase >= warnAt && phase < offAt
          ? 0.38 + 0.22 * (0.5 + 0.5 * Math.sin(platform.age * 1.8))
          : platform.active ? 1 : 0.12
      } else {
        platform.active = true
        platform.alpha = 1
      }
    }
    this.publishSurfaces()
  }

  getSurfaces() {
    return this.surfaces
  }

  draw(ctx: CanvasRenderingContext2D) {
    for (const platform of this.platforms.values()) {
      ctx.save()
      ctx.globalAlpha = platform.alpha
      ctx.shadowColor = platform.color
      ctx.shadowBlur = platform.active ? 12 : 4
      ctx.fillStyle = platform.color
      ctx.fillRect(platform.x, platform.y, platform.width, platform.height)
      ctx.shadowBlur = 0
      ctx.fillStyle = 'rgba(255,255,255,.55)'
      ctx.fillRect(platform.x + 2, platform.y + 1, Math.max(0, platform.width - 4), 1)
      ctx.restore()
    }
  }

  private moveAxis(platform: Platform, axis: 'x' | 'y') {
    const positionKey = axis
    const velocityKey = axis === 'x' ? 'vx' : 'vy'
    const distanceKey = axis === 'x' ? 'patrolDistX' : 'patrolDistY'
    const origin = axis === 'x' ? platform.originX : platform.originY
    const distance = platform[distanceKey]
    platform[positionKey] += platform[velocityKey]
    const screenLimit = axis === 'x' ? 800 - platform.width : 608 - platform.height
    const low = Math.max(0, distance > 0 ? origin - distance : 0)
    const high = Math.min(screenLimit, distance > 0 ? origin + distance : screenLimit)
    if (platform[positionKey] < low) {
      platform[positionKey] = low
      platform[velocityKey] = Math.abs(platform[velocityKey])
    } else if (platform[positionKey] > high) {
      platform[positionKey] = high
      platform[velocityKey] = -Math.abs(platform[velocityKey])
    }
  }

  private publishSurfaces() {
    this.surfaces = [...this.platforms.values()].map(({ id, x, y, previousY, width, height, dx, dy, active, alpha, color }) =>
      ({ id, x, y, previousY, width, height, dx, dy, active, alpha, color }))
  }
}
