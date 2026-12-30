import type { MusicAnalysis } from '../audio/MusicAnalyzer'
import type { Player } from './Player'
import type { VfxEffectType } from '../types/timeline'

interface EffectState {
  intensity: number
  color?: string
  remainingTicks: number
}

export class VfxRenderer {
  private effects = new Map<VfxEffectType, EffectState>()
  private glitchCanvas: HTMLCanvasElement | null = null

  createSnapshot(): Record<string, unknown> {
    return { effects: [...this.effects.entries()].map(([key, value]) => [key, { ...value }]) }
  }
  restoreSnapshot(snapshot: Record<string, unknown>) {
    this.effects = new Map((snapshot.effects as Array<[VfxEffectType, EffectState]>)
      .map(([key, value]) => [key, { ...value }]))
  }

  clear() {
    this.effects.clear()
  }

  setEffect(effect: VfxEffectType, active: boolean, intensity = 0.7, durationTicks = 0, color?: string) {
    if (!active) {
      this.effects.delete(effect)
      return
    }
    this.effects.set(effect, {
      intensity: Math.max(0, Math.min(1, intensity)),
      ...(color && /^#[0-9a-f]{6}$/i.test(color) ? { color } : {}),
      remainingTicks: durationTicks > 0 ? durationTicks : Number.POSITIVE_INFINITY,
    })
  }

  update() {
    for (const [effect, state] of this.effects) {
      if (!Number.isFinite(state.remainingTicks)) continue
      state.remainingTicks--
      if (state.remainingTicks <= 0) this.effects.delete(effect)
    }
  }

  draw(
    ctx: CanvasRenderingContext2D,
    frame: number,
    player: Player,
    bpm: number,
    analysis: MusicAnalysis | null,
    beatOffsetSec = 0,
  ) {
    const canvas = ctx.canvas
    const effect = (name: VfxEffectType) => this.effects.get(name)
    const glitch = effect('glitch')
    if (glitch) this.drawGlitch(ctx, canvas, frame, glitch.intensity)

    const chromatic = effect('chromatic')
    if (chromatic) this.drawChromatic(ctx, chromatic.intensity)

    const vignette = effect('vignette')
    if (vignette) this.drawVignette(ctx, frame, vignette.intensity, vignette.color)

    const spotlight = effect('spotlight')
    if (spotlight) this.drawSpotlight(ctx, player, spotlight.intensity)

    const equalizer = effect('equalizer')
    if (equalizer) this.drawEqualizer(ctx, frame, bpm, analysis, equalizer.intensity, equalizer.color, beatOffsetSec)

    const invert = effect('invert')
    if (invert) {
      ctx.save()
      ctx.globalCompositeOperation = 'difference'
      ctx.globalAlpha = invert.intensity
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, 800, 608)
      ctx.restore()
    }
  }

  private drawGlitch(ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement, frame: number, intensity: number) {
    if (!this.glitchCanvas) {
      this.glitchCanvas = document.createElement('canvas')
      this.glitchCanvas.width = 800
      this.glitchCanvas.height = 608
    }
    const snapshotContext = this.glitchCanvas.getContext('2d')
    if (!snapshotContext) return
    snapshotContext.clearRect(0, 0, 800, 608)
    snapshotContext.drawImage(canvas, 0, 0, 800, 608)
    const slices = 3 + Math.floor(intensity * 10)
    ctx.save()
    ctx.globalAlpha = Math.min(0.75, intensity)
    for (let index = 0; index < slices; index++) {
      const y = (index * 97 + frame * 13) % 608
      const height = 2 + ((index * 17 + frame) % 11)
      const offset = Math.sin(frame * 2.3 + index * 19) * (8 + intensity * 32)
      ctx.drawImage(this.glitchCanvas, 0, y, 800, height, offset, y, 800, height)
    }
    ctx.fillStyle = 'rgba(255,30,82,.2)'
    ctx.fillRect(0, (frame * 23) % 608, 800, 2 + intensity * 4)
    ctx.restore()
  }

  private drawChromatic(ctx: CanvasRenderingContext2D, intensity: number) {
    ctx.save()
    ctx.globalAlpha = intensity * 0.32
    ctx.fillStyle = '#ff174f'
    ctx.fillRect(0, 0, 8 + intensity * 14, 608)
    ctx.fillRect(792 - intensity * 14, 0, 8 + intensity * 14, 608)
    ctx.fillStyle = '#00d9ff'
    ctx.fillRect(8 + intensity * 14, 0, 3 + intensity * 6, 608)
    ctx.fillRect(789 - intensity * 14, 0, 3 + intensity * 6, 608)
    ctx.restore()
  }

  private drawSpotlight(ctx: CanvasRenderingContext2D, player: Player, intensity: number) {
    ctx.save()
    const x = player.x
    const y = player.y + 10
    const radius = 75 + (1 - intensity) * 90
    ctx.fillStyle = `rgba(0,0,0,${0.25 + intensity * 0.68})`
    ctx.beginPath()
    ctx.rect(0, 0, 800, 608)
    ctx.arc(x, y, radius, 0, Math.PI * 2)
    ctx.fill('evenodd')
    const gradient = ctx.createRadialGradient(x, y, radius * 0.72, x, y, radius)
    gradient.addColorStop(0, 'rgba(0,0,0,0)')
    gradient.addColorStop(1, `rgba(0,0,0,${0.25 + intensity * 0.68})`)
    ctx.fillStyle = gradient
    ctx.beginPath()
    ctx.arc(x, y, radius, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }

  private drawVignette(ctx: CanvasRenderingContext2D, frame: number, intensity: number, color?: string) {
    const pulse = 0.78 + 0.22 * Math.sin(frame * 0.12)
    const gradient = ctx.createRadialGradient(400, 304, 170, 400, 304, 520)
    gradient.addColorStop(0, 'rgba(0,0,0,0)')
    const rgb = color ? this.hexToRgb(color) : '0,0,0'
    gradient.addColorStop(1, `rgba(${rgb},${intensity * pulse})`)
    ctx.save()
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, 800, 608)
    ctx.restore()
  }

  private drawEqualizer(
    ctx: CanvasRenderingContext2D,
    frame: number,
    bpm: number,
    analysis: MusicAnalysis | null,
    intensity: number,
    color?: string,
    beatOffsetSec = 0,
  ) {
    const timeSec = frame / 50
    const section = analysis?.sections.find(item => timeSec >= item.startSec && timeSec < item.endSec)
    const onset = analysis?.onsets.reduce((strongest, item) => {
      const age = timeSec - item.timeSec
      return age >= 0 && age < 0.2 ? Math.max(strongest, item.strength * (1 - age / 0.2)) : strongest
    }, 0) ?? 0
    const beatPulse = Math.max(0, Math.cos((timeSec - beatOffsetSec) * Math.PI * 2 * (bpm / 60))) ** 8
    const energy = Math.max(section?.avgEnergy ?? 0, onset, beatPulse * 0.35)
    const bars = 48
    const barWidth = 800 / bars
    const baseColor = color ?? '#38bdf8'
    ctx.save()
    ctx.globalAlpha = intensity * (0.35 + energy * 0.65)
    ctx.fillStyle = baseColor
    for (let index = 0; index < bars; index++) {
      const envelope = 0.18 + 0.82 * Math.abs(Math.sin(index * 0.61 + frame * 0.08))
      const height = 4 + 56 * energy * envelope
      ctx.fillRect(index * barWidth + 2, 608 - height, Math.max(1, barWidth - 4), height)
    }
    ctx.restore()
  }

  private hexToRgb(hex: string) {
    const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)
    return match ? `${parseInt(match[1], 16)},${parseInt(match[2], 16)},${parseInt(match[3], 16)}` : '0,0,0'
  }
}
