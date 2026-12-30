import type { SpriteKey, SpriteManager } from './SpriteManager'
import type { SpriteMaskConfig } from '../types/timeline'
import type { PlatformSurface } from './PlatformManager'

type PlayerState = 'idle' | 'run' | 'jump' | 'fall'
type BloodParticle = { x: number; y: number; vx: number; vy: number; life: number; frame: number }
type PlayerBullet = { x: number; y: number; vx: number; life: number }
export type JumpSound = 'jump' | 'doubleJump'

const playerSprites: Record<PlayerState, { key: SpriteKey; fps: number; fallbackFrames: number }> = {
  idle: { key: 'player_idle', fps: 8, fallbackFrames: 4 },
  run: { key: 'player_run', fps: 12, fallbackFrames: 4 },
  jump: { key: 'player_jump', fps: 10, fallbackFrames: 2 },
  fall: { key: 'player_fall', fps: 10, fallbackFrames: 2 },
}

export class Player {
  x = 400
  y = 555
  vx = 0
  vy = 0
  jumps = 0
  dead = false
  graceTicks = 0
  facing: 1 | -1 = 1
  state: PlayerState = 'idle'
  animationTimer = 0
  private jumpHeld = false
  private standingPlatformId: string | null = null
  particles: BloodParticle[] = []
  projectiles: PlayerBullet[] = []

  createSnapshot(): Record<string, unknown> {
    return {
      x: this.x, y: this.y, vx: this.vx, vy: this.vy, jumps: this.jumps,
      dead: this.dead, graceTicks: this.graceTicks, facing: this.facing, state: this.state,
      animationTimer: this.animationTimer, jumpHeld: this.jumpHeld,
      standingPlatformId: this.standingPlatformId,
      particles: this.particles.map(particle => ({ ...particle })),
      projectiles: this.projectiles.map(projectile => ({ ...projectile })),
    }
  }
  restoreSnapshot(snapshot: Record<string, unknown>) {
    Object.assign(this, snapshot, {
      particles: (snapshot.particles as BloodParticle[]).map(particle => ({ ...particle })),
      projectiles: (snapshot.projectiles as PlayerBullet[]).map(projectile => ({ ...projectile })),
    })
  }

  moveTo(x: number, y: number) {
    this.x = Math.max(6, Math.min(794, x))
    this.y = Math.max(0, Math.min(608 - 21, y))
    this.vx = 0
    this.vy = 0
    this.jumps = 0
    this.jumpHeld = false
    this.standingPlatformId = null
    this.state = 'idle'
    this.animationTimer = 0
  }

  reset(x = 400, y = 555) {
    this.x = Math.max(6, Math.min(794, x))
    this.y = Math.max(0, Math.min(608 - 21, y))
    this.vx = 0
    this.vy = 0
    this.jumps = 0
    this.dead = false
    this.graceTicks = 0
    this.facing = 1
    this.state = 'idle'
    this.animationTimer = 0
    this.jumpHeld = false
    this.standingPlatformId = null
    this.particles = []
    this.projectiles = []
  }

  reviveInPlace(graceTicks: number) {
    if (!Number.isFinite(this.x) || !Number.isFinite(this.y) ||
        this.x < 0 || this.x > 800 || this.y < 0 || this.y > 608 - 21) {
      this.reset()
    } else {
      this.dead = false
      this.vx = 0
      this.vy = 0
      this.jumps = 0
      this.state = 'idle'
      this.animationTimer = 0
      this.jumpHeld = false
      this.standingPlatformId = null
      this.particles = []
      this.projectiles = []
    }
    this.graceTicks = Math.max(0, Math.round(graceTicks))
  }

  applyMovingBlockPhysics(platforms: PlatformSurface[]) {
    for (const platform of platforms) {
      if (!platform.active || (Math.abs(platform.dx) < 1e-4 && Math.abs(platform.dy) < 1e-4)) continue
      const prevLeft = platform.previousX ?? platform.x - platform.dx
      const prevTop = platform.previousY
      const prevRight = prevLeft + (platform.previousWidth ?? platform.width)
      const left = platform.x
      const top = platform.y
      const right = left + platform.width
      const bottom = top + platform.height
      const playerLeft = this.x - 5.5
      const playerRight = this.x + 5.5
      const playerBottom = this.y + 21

      const wasOnTop = playerBottom >= prevTop - 1 && playerBottom <= prevTop + 4 &&
        playerRight > prevLeft && playerLeft < prevRight
      if (wasOnTop && platform.carryPlayer === true) {
        // update() already translates a player standing on this same surface.
        if (this.standingPlatformId === platform.id) continue
        const previousWidth = platform.previousWidth ?? prevRight - prevLeft
        const previousCenterX = prevLeft + previousWidth / 2
        const currentCenterX = left + platform.width / 2
        this.x += currentCenterX - previousCenterX
        this.y += platform.dy
      }

      const pushedLeft = this.x - 5.5
      const pushedRight = this.x + 5.5
      const pushedTop = this.y
      const pushedBottom = this.y + 21
      if (pushedRight <= left || pushedLeft >= right || pushedBottom <= top || pushedTop >= bottom) continue

      if (platform.dy > 0 && this.y + 21 <= bottom) {
        this.y = bottom
        this.vy = Math.max(0, this.vy)
        continue
      }
      if (platform.dy < 0 && this.y >= top) {
        this.y = top - 21
        this.vy = Math.min(0, this.vy)
        continue
      }
      if (platform.dx > 0) {
        this.x = right + 5.5
      } else if (platform.dx < 0) {
        this.x = left - 5.5
      } else {
        const fromLeft = pushedRight - left
        const fromRight = right - pushedLeft
        const fromTop = pushedBottom - top
        const fromBottom = bottom - pushedTop
        const minimum = Math.min(fromLeft, fromRight, fromTop, fromBottom)
        if (minimum === fromLeft) this.x = left - 5.5
        else if (minimum === fromRight) this.x = right + 5.5
        else if (minimum === fromTop) this.y = top - 21
        else this.y = bottom
      }
    }
  }

  update(keys: Set<string>, platforms: PlatformSurface[] = [], infiniteJump = false): JumpSound | null {
    if (this.dead) {
      let particleWrite = 0
      for (const particle of this.particles) {
        particle.x += particle.vx
        particle.y += particle.vy
        particle.vy += 0.18
        particle.life--
        if (particle.life > 0) this.particles[particleWrite++] = particle
      }
      this.particles.length = particleWrite
      return null
    }
    if (this.graceTicks > 0) this.graceTicks--
    let projectileWrite = 0
    for (const bullet of this.projectiles) {
      bullet.x += bullet.vx
      bullet.life--
      if (bullet.life > 0 && bullet.x >= 0 && bullet.x <= 800 && bullet.y >= 0 && bullet.y <= 608) {
        this.projectiles[projectileWrite++] = bullet
      }
    }
    this.projectiles.length = projectileWrite

    let carriedDy = 0
    if (this.standingPlatformId) {
      const standing = platforms.find(platform => platform.id === this.standingPlatformId && platform.active)
      if (standing) {
        if (standing.carryPlayer === true) {
          const previousWidth = standing.previousWidth ?? standing.width
          const previousCenterX = (standing.previousX ?? standing.x - standing.dx) + previousWidth / 2
          const currentCenterX = standing.x + standing.width / 2
          this.x = Math.max(6, Math.min(794, this.x + currentCenterX - previousCenterX))
          this.y += standing.dy
          carriedDy = standing.dy
        }
      } else {
        this.standingPlatformId = null
      }
    }

    const horizontal = Number(keys.has('ArrowRight') || keys.has('KeyD')) - Number(keys.has('ArrowLeft') || keys.has('KeyA'))
    if (horizontal !== 0) this.facing = horizontal > 0 ? 1 : -1
    const previousX = this.x
    const nextX = Math.max(6, Math.min(794, this.x + horizontal * 3))
    this.x = nextX
    for (const platform of platforms) {
      if (!platform.active || this.y + 21 <= platform.y || this.y >= platform.y + platform.height) continue
      const overlaps = this.x + 5.5 > platform.x && this.x - 5.5 < platform.x + platform.width
      if (!overlaps) continue
      if (horizontal > 0 && previousX + 5.5 <= platform.x) this.x = platform.x - 5.5
      else if (horizontal < 0 && previousX - 5.5 >= platform.x + platform.width) this.x = platform.x + platform.width + 5.5
    }
    const jump = keys.has('ShiftLeft') || keys.has('ShiftRight')
    let jumpSound: JumpSound | null = null
    if (jump && !this.jumpHeld && (infiniteJump || this.jumps < 2)) {
      this.vy = this.jumps === 0 ? -8.5 : -7
      this.jumps++
      this.standingPlatformId = null
      jumpSound = this.jumps === 1 ? 'jump' : 'doubleJump'
    }
    if (!jump && this.jumpHeld && this.vy < 0) this.vy *= 0.45
    this.jumpHeld = jump
    this.vy = Math.min(9, this.vy + 0.4)
    const previousTop = this.y - carriedDy
    const previousBottom = this.y - carriedDy + 21
    this.y += this.vy
    let landed = false
    if (this.vy >= 0) {
      for (const platform of platforms) {
        const overlaps = this.x + 5.5 > platform.x && this.x - 5.5 < platform.x + platform.width
        if (platform.active && overlaps && previousBottom <= platform.previousY + 1 && this.y + 21 >= platform.y) {
          this.y = platform.y - 21
          this.vy = 0
          this.jumps = 0
          this.standingPlatformId = platform.id
          landed = true
          break
        }
      }
    }
    if (this.vy < 0) {
      for (const platform of platforms) {
        const overlaps = this.x + 5.5 > platform.x && this.x - 5.5 < platform.x + platform.width
        if (platform.active && overlaps && previousTop >= platform.y + platform.height &&
            this.y < platform.y + platform.height) {
          this.y = platform.y + platform.height
          this.vy = 0
          break
        }
      }
    }
    if (!landed) this.standingPlatformId = null

    const nextState: PlayerState = this.vy < 0
      ? 'jump'
      : !landed
        ? 'fall'
        : horizontal !== 0 ? 'run' : 'idle'
    if (nextState !== this.state) {
      this.state = nextState
      this.animationTimer = 0
    } else {
      this.animationTimer += 1 / 50
    }
    return jumpSound
  }

  shoot(): boolean {
    if (this.dead || this.projectiles.length >= 4) return false
    this.projectiles.push({
      x: this.x + this.facing * 12,
      y: this.y + 10.5,
      vx: this.facing * 16,
      life: 40,
    })
    return true
  }

  kill() {
    if (this.dead) return
    this.dead = true
    this.projectiles = []
    for (let i = 0; i < 24; i++) {
      const angle = i * Math.PI * 2 / 24
      const speed = 1.5 + (i % 5) * 0.65
      this.particles.push({ x: this.x, y: this.y + 10, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 1, life: 32 + i % 12, frame: i % 3 })
    }
  }

  getCollisionBox(sprites: SpriteManager): { left: number; right: number; top: number; bottom: number } {
    const mask = sprites.getMask('player_idle')
    if (!mask) return { left: this.x - 5.5, right: this.x + 5.5, top: this.y, bottom: this.y + 21 }
    return this.getBoxFromMask(mask)
  }

  private getBoxFromMask(mask: SpriteMaskConfig) {
    const worldOriginX = this.x
    const worldOriginY = this.y + 21
    const localLeft = (mask.bboxLeft - mask.originX) * this.facing
    const localRight = (mask.bboxRight - mask.originX) * this.facing
    return {
      left: worldOriginX + Math.min(localLeft, localRight),
      right: worldOriginX + Math.max(localLeft, localRight),
      top: worldOriginY + mask.bboxTop - mask.originY,
      bottom: worldOriginY + mask.bboxBottom - mask.originY,
    }
  }

  drawProjectiles(ctx: CanvasRenderingContext2D, sprites: SpriteManager, frame: number) {
    const animationFrame = Math.floor(frame * 12 / 50)
    for (const bullet of this.projectiles) {
      if (!sprites.drawSprite(ctx, 'bullet', bullet.x, bullet.y, animationFrame, {
        rotation: bullet.vx > 0 ? Math.PI / 2 : -Math.PI / 2,
      })) {
        ctx.fillStyle = '#ffe36b'
        ctx.beginPath()
        ctx.arc(bullet.x, bullet.y, 2, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  }

  draw(ctx: CanvasRenderingContext2D, hitboxes: boolean, invincible: boolean, sprites: SpriteManager) {
    if (this.dead) {
      for (const p of this.particles) {
        if (!sprites.drawSprite(ctx, 'blood', p.x, p.y, p.frame, { alpha: Math.min(1, p.life / 32) })) {
          ctx.fillStyle = '#ff4b72'
          ctx.fillRect(p.x, p.y, 3, 3)
        }
      }
      return
    }

    const animation = playerSprites[this.state]
    const frameCount = sprites.getFrameCount(animation.key) ?? animation.fallbackFrames
    const animationFrame = Math.floor(this.animationTimer * animation.fps) % frameCount
    const alpha = this.graceTicks > 0 && Math.floor(this.graceTicks / 5) % 2 === 0 ? 0.4 : 1
    const previousAlpha = ctx.globalAlpha
    ctx.globalAlpha = alpha
    if (!sprites.drawSprite(ctx, animation.key, this.x, this.y + 21, animationFrame, {
      scaleX: this.facing,
      alpha,
    })) {
      ctx.fillStyle = invincible ? '#79f5e1' : '#f1f5ff'
      ctx.fillRect(this.x - 5, this.y + 6, 10, 13)
      ctx.fillRect(this.x - 4, this.y, 8, 8)
      ctx.fillStyle = '#111321'
      ctx.fillRect(this.x + 1, this.y + 2, 2, 2)
      ctx.fillStyle = '#ff7291'
      ctx.fillRect(this.x - 5, this.y + 18, 4, 3)
      ctx.fillRect(this.x + 1, this.y + 18, 4, 3)
    }
    ctx.globalAlpha = previousAlpha
    if (hitboxes) {
      const box = this.getCollisionBox(sprites)
      if (!sprites.drawMask(ctx, 'player_idle', this.x, this.y + 21, { scaleX: this.facing, color: '#78f5de' })) {
        ctx.strokeStyle = '#78f5de'
        ctx.lineWidth = 1
        ctx.strokeRect(box.left, box.top, box.right - box.left, box.bottom - box.top)
      }
    }
  }

  drawHitbox(ctx: CanvasRenderingContext2D, sprites: SpriteManager) {
    if (this.dead) return
    const box = this.getCollisionBox(sprites)
    if (!sprites.drawMask(ctx, 'player_idle', this.x, this.y + 21, {
      scaleX: this.facing,
      color: '#78f5de',
    })) {
      ctx.strokeStyle = '#78f5de'
      ctx.lineWidth = 1
      ctx.strokeRect(box.left, box.top, box.right - box.left, box.bottom - box.top)
    }
  }
}
