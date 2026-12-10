import type { TimelineInitState, TransitionEasing } from '../types/timeline'

interface CameraTween {
  fromZoom: number
  fromAngle: number
  fromOffsetX: number
  fromOffsetY: number
  fromShake: number
  zoom: number
  angle: number
  offsetX: number
  offsetY: number
  shake: number
  duration: number
  age: number
  easing: TransitionEasing
}

export class CameraFX {
  zoom = 1
  angle = 0
  offsetX = 0
  offsetY = 0
  shake = 0
  flash = 0
  flashColor = '#ffffff'
  glitch = 0
  private tween: CameraTween | null = null
  private flashDecay = 0
  private pulseZoom = 1
  private pulseShake = 0
  private pulseAge = 0
  private readonly pulseDuration = 12
  private transientShake = 0
  private transientShakeDuration = 0
  private transientShakeAge = 0

  createSnapshot(): Record<string, unknown> {
    return {
      zoom: this.zoom, angle: this.angle, offsetX: this.offsetX, offsetY: this.offsetY,
      shake: this.shake, flash: this.flash, flashColor: this.flashColor, glitch: this.glitch,
      tween: this.tween ? { ...this.tween } : null, flashDecay: this.flashDecay,
      pulseZoom: this.pulseZoom, pulseShake: this.pulseShake, pulseAge: this.pulseAge,
      transientShake: this.transientShake, transientShakeDuration: this.transientShakeDuration,
      transientShakeAge: this.transientShakeAge,
    }
  }
  restoreSnapshot(snapshot: Record<string, unknown>) {
    Object.assign(this, snapshot, {
      tween: snapshot.tween ? { ...(snapshot.tween as CameraTween) } : null,
    })
  }

  reset(state: TimelineInitState = {}) {
    this.zoom = state.cameraZoom ?? 1; this.angle = state.cameraAngle ?? 0
    this.offsetX = 0; this.offsetY = 0
    this.shake = 0; this.flash = 0; this.glitch = 0; this.tween = null
    this.pulseZoom = 1; this.pulseShake = 0; this.pulseAge = this.pulseDuration
    this.transientShake = 0; this.transientShakeDuration = 0; this.transientShakeAge = 0
  }
  applyInitialState(state: TimelineInitState) {
    if (state.cameraZoom !== undefined) this.zoom = state.cameraZoom
    if (state.cameraAngle !== undefined) this.angle = state.cameraAngle
    if (state.cameraZoom !== undefined || state.cameraAngle !== undefined) this.tween = null
  }
  camera(zoom: number, angle: number, duration: number, shake: number, pulseZoom = 1, pulseShake = 0) {
    this.pulseZoom = Math.max(0.1, pulseZoom)
    this.pulseShake = Math.max(0, pulseShake)
    this.pulseAge = 0
    this.transition({ zoom, angle, shake }, duration, 'easeInOut')
  }
  transition(
    target: { zoom?: number; angle?: number; offsetX?: number; offsetY?: number; shake?: number; pulseZoom?: number },
    duration: number,
    easing: TransitionEasing = 'easeInOut',
  ) {
    if (target.pulseZoom !== undefined) {
      this.pulseZoom = Math.max(0.1, target.pulseZoom)
      this.pulseAge = 0
    }
    this.tween = {
      fromZoom: this.zoom,
      fromAngle: this.angle,
      fromOffsetX: this.offsetX,
      fromOffsetY: this.offsetY,
      fromShake: this.shake,
      zoom: target.zoom ?? this.zoom,
      angle: target.angle ?? this.angle,
      offsetX: target.offsetX ?? this.offsetX,
      offsetY: target.offsetY ?? this.offsetY,
      shake: target.shake ?? this.shake,
      duration: Math.max(1, duration),
      age: 0,
      easing,
    }
    if (duration <= 0) this.updateTweenImmediately()
  }
  startFlash(color: string, duration: number, intensity: number, glitch: number) {
    this.flashColor = color; this.flash = intensity; this.flashDecay = intensity / Math.max(1, duration); this.glitch = glitch
  }
  startShake(intensity: number, durationTicks: number) {
    this.transientShake = Math.max(0, intensity)
    this.transientShakeDuration = Math.max(1, Math.round(durationTicks))
    this.transientShakeAge = 0
  }
  update() {
    if (this.tween) {
      const t = Math.min(1, ++this.tween.age / this.tween.duration)
      const eased = this.tween.easing === 'linear' ? t : t * t * (3 - 2 * t)
      this.zoom = this.mix(this.tween.fromZoom, this.tween.zoom, eased)
      this.angle = this.mix(this.tween.fromAngle, this.tween.angle, eased)
      this.offsetX = this.mix(this.tween.fromOffsetX, this.tween.offsetX, eased)
      this.offsetY = this.mix(this.tween.fromOffsetY, this.tween.offsetY, eased)
      this.shake = this.mix(this.tween.fromShake, this.tween.shake, eased)
      if (t === 1) this.tween = null
    }
    this.shake *= 0.95
    this.pulseAge = Math.min(this.pulseDuration, this.pulseAge + 1)
    this.transientShakeAge = Math.min(this.transientShakeDuration, this.transientShakeAge + 1)
    this.flash = Math.max(0, this.flash - this.flashDecay)
    this.glitch *= 0.9
  }
  apply(ctx: CanvasRenderingContext2D, tick: number) {
    const pulse = (1 - this.pulseAge / this.pulseDuration) ** 2
    const shakeEnvelope = this.transientShakeDuration > 0
      ? Math.max(0, 1 - this.transientShakeAge / this.transientShakeDuration)
      : 0
    const shake = this.shake + this.transientShake * shakeEnvelope + this.pulseShake * pulse
    ctx.translate(
      400 + this.offsetX + Math.sin(tick * 9) * shake,
      304 + this.offsetY + Math.cos(tick * 11) * shake,
    )
    ctx.rotate(this.angle * Math.PI / 180)
    ctx.scale(this.zoom * (1 + (this.pulseZoom - 1) * pulse), this.zoom * (1 + (this.pulseZoom - 1) * pulse))
    ctx.translate(-400 + Math.sin(tick * 3) * this.glitch, -304)
  }

  private mix(from: number, to: number, amount: number) {
    return from + (to - from) * amount
  }

  private updateTweenImmediately() {
    if (!this.tween) return
    this.zoom = this.tween.zoom
    this.angle = this.tween.angle
    this.offsetX = this.tween.offsetX
    this.offsetY = this.tween.offsetY
    this.shake = this.tween.shake
    this.tween = null
  }
}
