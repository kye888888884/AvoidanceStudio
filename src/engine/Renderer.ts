import type { BackgroundManager } from './BackgroundManager'
import type { BulletPool } from './BulletPool'
import type { CameraFX } from './CameraFX'
import type { EmitterManager } from './EmitterManager'
import type { PlatformManager } from './PlatformManager'
import type { Player } from './Player'
import type { SpriteManager } from './SpriteManager'
import type { VfxRenderer } from './VfxRenderer'
import type { MusicAnalysis } from '../audio/MusicAnalyzer'
import type { ActorWorld } from './core/ActorWorld'
import type { PlacedBlock } from '../types/timeline'
import type { TilesetRegistry } from './TilesetRegistry'

export class Renderer {
  private readonly ctx: CanvasRenderingContext2D
  private readonly sprites: SpriteManager
  private blockCanvas: HTMLCanvasElement | null = null
  private cachedBlocks: PlacedBlock[] | null = null
  private cachedTilesetRevision = -1

  constructor(
    ctx: CanvasRenderingContext2D,
    sprites: SpriteManager,
  ) {
    this.ctx = ctx
    this.sprites = sprites
  }

  clearBlockCache() {
    this.cachedBlocks = null
    this.cachedTilesetRevision = -1
  }

  draw(
    frame: number,
    player: Player,
    bullets: BulletPool,
    camera: CameraFX,
    backgrounds: BackgroundManager,
    platforms: PlatformManager,
    vfx: VfxRenderer,
    showHitboxes: boolean,
    invincible: boolean,
    bossX: number,
    bossY: number,
    bpm: number,
    analysis: MusicAnalysis | null,
    emitters: EmitterManager,
    actorWorld?: ActorWorld,
    blocks: PlacedBlock[] = [],
    tilesets?: TilesetRegistry,
  ) {
    const ctx = this.ctx
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    this.drawBackground(backgrounds, frame, bpm)
    ctx.save()
    camera.apply(ctx, frame)
    if (backgrounds.currentConfig.type === 'grid') {
      ctx.save()
      ctx.globalAlpha = backgrounds.currentConfig.alpha ?? 1
      this.drawGrid(ctx)
      ctx.restore()
    }
    if (tilesets && blocks.length) this.drawBlocks(ctx, blocks, tilesets)
    platforms.draw(ctx)
    ctx.shadowColor = '#ff698e'
    ctx.shadowBlur = 24
    ctx.fillStyle = '#ff8dab'
    ctx.beginPath()
    ctx.arc(bossX, bossY, 8, 0, Math.PI * 2)
    ctx.fill()
    ctx.shadowBlur = 0
    player.drawProjectiles(ctx, this.sprites, frame)
    emitters.draw(ctx, frame)
    actorWorld?.draw(ctx, frame, this.sprites)
    bullets.draw(ctx, false, this.sprites, frame)
    player.draw(ctx, false, invincible, this.sprites)
    ctx.restore()

    if (camera.flash > 0) {
      ctx.globalAlpha = camera.flash
      ctx.fillStyle = camera.flashColor
      ctx.fillRect(0, 0, 800, 608)
      ctx.globalAlpha = 1
    }
    vfx.draw(ctx, frame, player, bpm, analysis)
    if (showHitboxes) {
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.save()
      camera.apply(ctx, frame)
      bullets.drawHitboxes(ctx, this.sprites)
      player.drawHitbox(ctx, this.sprites)
      ctx.restore()
    }
    if (player.dead) {
      ctx.fillStyle = 'rgba(8,9,16,.55)'
      ctx.fillRect(0, 0, 800, 608)
      ctx.textAlign = 'center'
      ctx.fillStyle = '#fff'
      ctx.font = 'bold 34px sans-serif'
      ctx.fillText('GAME OVER', 400, 290)
      ctx.fillStyle = '#b6b7c8'
      ctx.font = '14px sans-serif'
      ctx.fillText('R 키를 눌러 마커에서 다시 시작', 400, 320)
    }
  }

  private drawBlocks(ctx: CanvasRenderingContext2D, blocks: PlacedBlock[], tilesets: TilesetRegistry) {
    const revision = tilesets.getRevision()
    if (!this.blockCanvas) {
      this.blockCanvas = document.createElement('canvas')
      this.blockCanvas.width = 800
      this.blockCanvas.height = 608
    }
    if (this.cachedBlocks !== blocks || this.cachedTilesetRevision !== revision) {
      const layerContext = this.blockCanvas.getContext('2d')
      if (!layerContext) {
        for (const block of blocks) tilesets.draw(ctx, block)
        return
      }
      layerContext.clearRect(0, 0, 800, 608)
      for (const block of blocks) tilesets.draw(layerContext, block)
      this.cachedBlocks = blocks
      this.cachedTilesetRevision = revision
    }
    ctx.drawImage(this.blockCanvas, 0, 0)
  }

  private drawBackground(backgrounds: BackgroundManager, frame: number, bpm: number) {
    const ctx = this.ctx
    const config = backgrounds.currentConfig
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.globalAlpha = 1
    ctx.fillStyle = '#000000'
    ctx.fillRect(0, 0, 800, 608)
    ctx.translate(400, 304)
    ctx.rotate((config.bgAngle ?? 0) * Math.PI / 180)
    ctx.scale(config.bgZoom ?? 1, config.bgZoom ?? 1)
    ctx.translate(-400, -304)

    if (config.type === 'color') {
      ctx.globalAlpha = config.alpha ?? 1
      ctx.fillStyle = config.color || '#000000'
      ctx.fillRect(0, 0, 800, 608)
    } else if (config.type === 'gradient') {
      ctx.globalAlpha = config.alpha ?? 1
      const gradient = ctx.createLinearGradient(0, 0, 0, 608)
      gradient.addColorStop(0, config.color || '#000000')
      gradient.addColorStop(1, config.gradientTo || '#000000')
      ctx.fillStyle = gradient
      ctx.fillRect(0, 0, 800, 608)
    } else if (config.type === 'image') {
      const image = config.assetId ? backgrounds.getImage(config.assetId) : null
      if (image) {
        const { x: offsetX, y: offsetY } = backgrounds.scrollOffset
        const fit = config.fit ?? 'stretch'
        ctx.globalAlpha = config.alpha ?? 1
        if (fit === 'stretch') {
          const xOffset = ((offsetX % 800) + 800) % 800
          const yOffset = ((offsetY % 608) + 608) % 608
          for (let x = -xOffset; x < 800; x += 800) {
            for (let y = -yOffset; y < 608; y += 608) ctx.drawImage(image, x, y, 800, 608)
          }
        } else if (fit === 'center') {
          ctx.drawImage(image, (800 - image.naturalWidth) / 2 + offsetX, (608 - image.naturalHeight) / 2 + offsetY)
        } else {
          const tileX = config.tileX ?? true
          const tileY = config.tileY ?? true
          const startX = tileX ? -((offsetX % image.naturalWidth + image.naturalWidth) % image.naturalWidth) : (800 - image.naturalWidth) / 2
          const startY = tileY ? -((offsetY % image.naturalHeight + image.naturalHeight) % image.naturalHeight) : (608 - image.naturalHeight) / 2
          const endX = tileX ? 800 : startX + image.naturalWidth
          const endY = tileY ? 608 : startY + image.naturalHeight
          for (let x = startX; x < endX; x += image.naturalWidth) {
            for (let y = startY; y < endY; y += image.naturalHeight) ctx.drawImage(image, x, y)
          }
        }
        if (config.color && config.color.toLowerCase() !== '#ffffff') {
          ctx.globalAlpha = 1
          ctx.globalCompositeOperation = 'multiply'
          ctx.fillStyle = config.color
          ctx.fillRect(0, 0, 800, 608)
          ctx.globalCompositeOperation = 'source-over'
        }
      }
    }
    this.drawProceduralBackground(ctx, backgrounds, frame, bpm)
    ctx.restore()
  }

  private drawProceduralBackground(
    ctx: CanvasRenderingContext2D,
    backgrounds: BackgroundManager,
    frame: number,
    bpm: number,
  ) {
    const config = backgrounds.currentConfig
    const procedural = config.procedural ?? 'none'
    const pulse = Math.max(0, Math.sin(frame * Math.PI * 2 * bpm / 3000))
    const strength = config.beatPulse ?? 0
    if (strength > 0 && pulse > 0) {
      ctx.save()
      ctx.globalCompositeOperation = 'screen'
      ctx.globalAlpha = strength * pulse * 0.14
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, 800, 608)
      ctx.restore()
    }
    if (procedural === 'none') return
    const alpha = 0.18 + pulse * strength * 0.55
    const { x: scrollX, y: scrollY } = backgrounds.scrollOffset
    ctx.save()
    ctx.globalAlpha = alpha
    ctx.shadowBlur = 12
    ctx.shadowColor = '#38d9ff'
    ctx.strokeStyle = '#38d9ff'
    ctx.fillStyle = '#b7f5ff'
    if (procedural === 'grid') {
      ctx.lineWidth = 1
      const shiftX = ((scrollX % 40) + 40) % 40
      const shiftY = ((scrollY % 40) + 40) % 40
      for (let x = -40 + shiftX; x <= 840; x += 40) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 608); ctx.stroke()
      }
      for (let y = -40 + shiftY; y <= 648; y += 40) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(800, y); ctx.stroke()
      }
    } else if (procedural === 'starfield') {
      for (let index = 0; index < 96; index++) {
        const x = ((index * 127.1 + scrollX * (1 + index % 3)) % 800 + 800) % 800
        const y = ((index * 311.7 + scrollY * (1 + index % 2)) % 608 + 608) % 608
        const twinkle = 0.35 + 0.65 * Math.abs(Math.sin(frame * 0.037 + index * 12.9898))
        ctx.globalAlpha = alpha * twinkle
        ctx.beginPath()
        ctx.arc(x, y, 0.8 + (index % 4) * 0.35, 0, Math.PI * 2)
        ctx.fill()
      }
    } else {
      const beatTicks = 3000 / Math.max(1, bpm)
      ctx.lineWidth = 2
      for (let index = 0; index < 5; index++) {
        const phase = ((frame + index * beatTicks / 5) % beatTicks) / beatTicks
        const radius = phase * 520
        ctx.globalAlpha = alpha * (1 - phase)
        ctx.beginPath()
        ctx.arc(400, 304, radius, 0, Math.PI * 2)
        ctx.stroke()
      }
    }
    ctx.restore()
  }

  private drawGrid(ctx: CanvasRenderingContext2D) {
    ctx.strokeStyle = 'rgba(170,190,228,.06)'
    ctx.lineWidth = 1
    for (let x = 0; x <= 800; x += 40) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 608); ctx.stroke()
    }
    for (let y = 0; y <= 608; y += 40) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(800, y); ctx.stroke()
    }
  }
}
