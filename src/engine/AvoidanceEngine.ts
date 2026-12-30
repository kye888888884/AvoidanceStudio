import type { TimelineEvent, TimelineMarker, TimelineProject } from '../types/timeline'
import type { BackgroundConfig } from '../types/timeline'
import type { VfxEffectType } from '../types/timeline'
import type { MusicAnalysis } from '../audio/MusicAnalyzer'
import { TimelineSchedule } from './TimelineSchedule'
import { BackgroundManager } from './BackgroundManager'
import { BulletPool } from './BulletPool'
import { CameraFX } from './CameraFX'
import { EmitterManager } from './EmitterManager'
import { PlatformManager } from './PlatformManager'
import type { PlatformSurface } from './PlatformManager'
import { Player } from './Player'
import type { JumpSound } from './Player'
import { Renderer } from './Renderer'
import { SpriteManager } from './SpriteManager'
import { VfxRenderer } from './VfxRenderer'
import { ActorWorld } from './core/ActorWorld'
import { adaptLegacyControl, adaptLegacyEmitterSpawn, legacyEmitterBlueprints } from './core/BlueprintAdapter'
import type { ActorControlEvent, EntityBlueprint, RuntimeEmitterOverride } from '../types/blueprint'
import { getBlueprintEmitters } from '../types/blueprint'
import type { SetEmitterEventParams } from '../types/timeline'
import { tilesetRegistry } from './TilesetRegistry'
import { gmlEnabled } from '../types/gml'
import { GmlBridge } from '../gml/bridge'
import type { GmlStatus } from '../gml/messages'
import type { SoundEvent } from '../gml/runtime'

export const FIXED_DT = 20
export interface EngineLoopRange {
  startSec: number
  endSec: number
}
export type EngineFrameListener = (timeSec: number, activeBulletCount: number) => void
interface EngineSnapshot {
  tick: number
  markerIndex: number
  actorWorld: ReturnType<ActorWorld['createSnapshot']>
  bullets: ReturnType<BulletPool['createSnapshot']>
  emitters: ReturnType<EmitterManager['createSnapshot']>
  platforms: ReturnType<PlatformManager['createSnapshot']>
  player: Record<string, unknown>
  background: ReturnType<BackgroundManager['createSnapshot']>
  camera: Record<string, unknown>
  vfx: Record<string, unknown>
  bossX: number
  bossY: number
  legacyActorSequence: number
  runtimeEmitterOverrides: Array<[string, RuntimeEmitterOverride]>
}
const number = (value: unknown, fallback: number, min = -10000, max = 10000) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback
const EMPTY_KEYS = new Set<string>()
const cloneEmitterOverride = (override: RuntimeEmitterOverride): RuntimeEmitterOverride => ({
  ...override,
  ...(typeof override.intervalTicks === 'object' ? { intervalTicks: { ...override.intervalTicks } } : {}),
  ...(typeof override.count === 'object' ? { count: { ...override.count } } : {}),
  ...(typeof override.speed === 'object' ? { speed: { ...override.speed } } : {}),
  ...(typeof override.angleOffset === 'object' ? { angleOffset: { ...override.angleOffset } } : {}),
  ...(typeof override.spreadDeg === 'object' ? { spreadDeg: { ...override.spreadDeg } } : {}),
})

export class AvoidanceEngine {
  private player = new Player()
  private pool = new BulletPool()
  private camera = new CameraFX()
  private emitters = new EmitterManager()
  private backgrounds = new BackgroundManager()
  private platforms = new PlatformManager()
  readonly actorWorld = new ActorWorld()
  private vfx = new VfxRenderer()
  private sprites: SpriteManager
  private renderer: Renderer
  private context: CanvasRenderingContext2D
  private gml?: GmlBridge
  onGmlStatus: (state: GmlStatus) => void = () => {}
  private gmlMusicDuration = 0
  onGmlSounds: (sounds: SoundEvent[]) => void = () => {}
  private keys = new Set<string>()
  private readonly schedule = new TimelineSchedule()
  private markerIndex = -1
  private frame = 0
  private accumulator = 0
  private lastClock = 0
  private rafId: number | null = null
  private lastReport = 0
  private running = false
  private deadReported = false
  private project: TimelineProject
  private musicAnalysis: MusicAnalysis | null = null
  private loopRange: EngineLoopRange | null = null
  private bossX = 400
  private bossY = 130
  private legacyActorSequence = 0
  private readonly runtimeEmitterOverrides = new Map<string, RuntimeEmitterOverride>()
  private readonly snapshots = new Map<number, EngineSnapshot>()
  private readonly frameListeners = new Set<EngineFrameListener>()
  private readonly actorPlatformSurfaces: PlatformSurface[] = []
  private readonly playerSurfaces: PlatformSurface[] = []
  private tilesetUnsubscribe: (() => void) | null = null
  private bakeHorizonTick = 120 * 50
  private clock: () => number
  invincible = false
  infiniteJump = false
  pauseOnDeath = true
  showHitboxes = false
  onSfx: (sound: JumpSound | 'shoot') => void = () => {}
  onFrame: (frame: number, markerIndex: number, bulletCount: number, dead: boolean) => void = () => {}
  onRenderFrame: (frame: number, timeSec: number) => void = () => {}
  onError: (message: string) => void = message => console.error(message)
  onSnapshotProgress: (progress: number) => void = () => {}

  subscribeFrame(fn: EngineFrameListener) {
    this.frameListeners.add(fn)
    return () => this.frameListeners.delete(fn)
  }

  private notifyFrameListeners() {
    const timeSec = this.getCurrentTimeSec()
    const activeBulletCount = this.getActiveBulletCount()
    for (const listener of this.frameListeners) listener(timeSec, activeBulletCount)
  }

  constructor(canvas: HTMLCanvasElement, project: TimelineProject, clock: () => number) {
    this.project = project
    this.actorWorld.setRuntimeEmitterOverrides(this.runtimeEmitterOverrides)
    this.clock = clock
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('캔버스를 초기화할 수 없습니다.')
    this.sprites = new SpriteManager(project.spriteMasks ?? {}, gmlEnabled(project))
    this.context = ctx
    this.renderer = new Renderer(ctx, this.sprites)
    this.tilesetUnsubscribe = tilesetRegistry.subscribe(() => this.draw())
    this.actorWorld.onCapacityExceeded = (resource, limit) => {
      const label = resource === 'actors' ? '오브젝트' : '발사기'
      this.onError(`동시 ${label} 수가 ${limit.toLocaleString()}개에 도달해 추가 생성을 건너뛰었습니다.`)
    }
    this.pool.onFull = () => this.onError('탄막 풀이 가득 찼습니다 (최대 6,000개). 추가 탄막을 생성할 수 없습니다.')
    if (gmlEnabled(project)) this.loadGml(true)
    else this.seek(0)
    this.loop = this.loop.bind(this)
  }

  private loadGml(reset: boolean) {
    const p = this.project
    if (!gmlEnabled(p)) return
    if (!this.gml) {
      this.clearKeys()
      const bridge = this.gml = new GmlBridge(this.context)
      bridge.onState = state => {
        this.onGmlStatus(state)
        this.onSnapshotProgress(state.progress ?? (state.phase === 'ready' ? 1 : 0))
      }
      bridge.onPresented = (status, sounds) => {
        if (!this.running) this.onGmlStatus(status)
        if (!status.dead) this.deadReported = false
        if (this.running) this.onGmlSounds(sounds)
        if (!this.running || status.dead || status.ended) {
          if (status.dead && this.pauseOnDeath || status.ended) this.frame = status.frame
          this.report()
          this.notifyFrameListeners()
        }
      }
    }
    if (reset) {
      this.frame = 0
      this.accumulator = 0
      this.lastClock = this.clock()
      this.deadReported = false
      this.gml.clearKeys()
    }
    this.markerIndex = p.markers.findLastIndex(m => Math.round(m.timeSec * 50) <= this.frame)
    if (reset || !this.running) this.onGmlSounds([])
    this.gml.setCode({
      project: p.gml, seed: p.seed ?? 0x6d2b79f5, bpm: p.bpm,
      offset: p.beatOffsetSec, musicDuration: this.gmlMusicDuration,
    }, this.frame, this.running && !reset)
    this.notifyFrameListeners()
  }
  setGmlMusicDuration(seconds: number) {
    if (!Number.isFinite(seconds) || seconds < 0 || seconds === this.gmlMusicDuration) return
    this.gmlMusicDuration = seconds
    if (this.gml) this.loadGml(false)
  }
  getGmlStatus() { return this.gml?.state }
  inspectGml(name: string) { this.gml?.inspect(name) }
  rerunGml() { this.loadGml(false) }
  setGmlMouse(x: number, y: number, buttons: number) { this.gml?.setMouse(x, y, buttons) }
  setKey(code: string, down: boolean) {
    if (this.gml) this.gml.setKey(code, down)
    else if (down) this.keys.add(code)
    else this.keys.delete(code)
  }
  clearKeys() { this.keys.clear(); this.gml?.clearKeys() }
  setRunning(running: boolean) {
    if (!running && this.rafId !== null) {
      cancelAnimationFrame(this.rafId)
      this.rafId = null
    }
    this.running = running
    this.lastClock = this.clock()
    this.accumulator = 0
    if (running) {
      this.startLoop()
    } else {
      if (this.gml) this.onGmlStatus(this.gml.state)
      if (!this.gml && this.player.dead && this.player.particles.length) {
        this.startLoop()
      } else {
        this.draw()
        this.report()
      }
      this.notifyFrameListeners()
    }
  }
  setBakeHorizonSec(seconds: number) {
    this.bakeHorizonTick = Math.max(0, Math.round(seconds * 50))
  }
  setLoopRange(range: EngineLoopRange | null) {
    this.loopRange = range && range.endSec > range.startSec ? range : null
  }
  setMusicAnalysis(analysis: MusicAnalysis | null) {
    this.musicAnalysis = analysis
    this.draw()
  }
  shootPlayerBullet() {
    if (this.gml) { this.gml.setKey('KeyZ', true); return true }
    if (!this.player.shoot()) return false
    this.onSfx('shoot')
    this.draw()
    return true
  }

  private loadDefinitions() {
    const { emitterDefs, blueprints, blockLayouts, coordinateLayouts } = this.project
    this.actorWorld.setBlueprints([...legacyEmitterBlueprints(emitterDefs ?? []), ...(blueprints ?? [])])
    this.actorWorld.setBlockLayouts(blockLayouts)
    this.actorWorld.setCoordinateLayouts(coordinateLayouts)
  }

  setProject(project: TimelineProject, reset = false) {
    const previous = this.project
    const changed = (key: keyof TimelineProject) => previous[key] !== project[key] &&
      JSON.stringify(previous[key]) !== JSON.stringify(project[key])
    if (gmlEnabled(project)) {
      this.project = project
      if (reset || !this.gml || changed('gml') || changed('seed') || changed('bpm') || changed('beatOffsetSec')) {
        this.loadGml(reset || !this.gml)
      } else {
        this.markerIndex = project.markers.findLastIndex(m => Math.round(m.timeSec * 50) <= this.frame)
        this.report()
      }
      return
    }
    if (this.gml) {
      this.onGmlSounds([])
      this.gml.dispose()
      this.gml = undefined
      void this.sprites.ready.then(() => { if (this.tilesetUnsubscribe) this.draw() })
      reset = true
    }
    const definitionsChanged = changed('blueprints') || changed('emitterDefs') ||
      changed('blockLayouts') || changed('coordinateLayouts')
    let invalidate = Infinity
    if (reset || definitionsChanged || changed('seed') || changed('bpm') || changed('beatOffsetSec')) {
      invalidate = 0
    } else {
      // Index changes matter for snapshots too, including reordering markers on the same tick.
      for (let i = 0; i < Math.max(previous.markers.length, project.markers.length); i++) {
        const old = previous.markers[i], next = project.markers[i]
        // A label or color change must not reset the live player or simulate the level again.
        if (old === next || old && next && old.id === next.id && old.timeSec === next.timeSec &&
            JSON.stringify(old.events) === JSON.stringify(next.events) &&
            JSON.stringify(old.initState) === JSON.stringify(next.initState)) continue
        invalidate = Math.round(Math.min(old?.timeSec ?? Infinity, next?.timeSec ?? Infinity) * 50)
        break
      }
    }
    this.project = project
    if (reset || changed('spriteMasks')) this.sprites.applyMasks(project.spriteMasks ?? {})
    if (invalidate !== Infinity) {
      this.invalidateFromTick(invalidate)
      if (reset || (invalidate <= this.frame && !this.running)) {
        this.seek(reset ? 0 : this.frame / 50)
        return
      }
      if (definitionsChanged) this.loadDefinitions()
      if (previous.seed !== project.seed) this.actorWorld.setSeed(project.seed ?? 0x6d2b79f5)
      this.schedule.rebuild(project.markers, this.frame + 1)
      this.markerIndex = project.markers.findLastIndex(marker => Math.round(marker.timeSec * 50) <= this.frame)
    }
    this.report()
    this.draw()
  }

  getSpriteManager() { return this.sprites }
  getBackgroundManager() { return this.backgrounds }
  getSpriteMasks() { return this.sprites.getMasks() }
  getCurrentTimeSec() { return this.frame / 50 }
  getCurrentFrame() { return this.frame }
  movePlayerTo(x: number, y: number) {
    if (this.gml) { this.gml.setMouse(x, y, 0, true); return }
    this.player.moveTo(x, y)
    this.draw()
    this.report()
  }
  getActiveBulletCount() {
    if (this.gml) return this.gml.state.count
    let actorBullets = 0
    for (const actor of this.actorWorld.actors.values()) {
      if (actor.alive && !actor.isPlatform && actor.kind !== 'platform' && !actor.legacyMirror) actorBullets++
    }
    return this.pool.count + actorBullets
  }
  isPlayerDead() { return this.gml?.state.dead ?? this.player.dead }
  revivePlayerInPlace(graceTicks = 50) {
    if (this.gml) {
      this.gml.revivePlayer(graceTicks)
      return
    }
    this.player.reviveInPlace(graceTicks)
    this.deadReported = false
    this.accumulator = 0
    this.lastClock = this.clock()
    this.report()
    this.draw()
  }
  getSnapshotProgress() {
    if (this.gml) return this.gml.state.progress ?? Number(this.gml.state.phase === 'ready')
    const bakedThrough = Math.max(0, ...this.snapshots.keys())
    return this.bakeHorizonTick > 0 ? Math.min(1, bakedThrough / this.bakeHorizonTick) : 1
  }

  invalidateFromTick(tick: number) {
    for (const snapshotTick of this.snapshots.keys()) {
      if (snapshotTick >= tick) this.snapshots.delete(snapshotTick)
    }
  }

  seek(time: number) {
    if (!Number.isFinite(time)) return
    const target = Math.max(0, Math.round(time * 50))
    if (this.gml) {
      this.frame = target
      this.markerIndex = this.project.markers.findLastIndex(m => Math.round(m.timeSec * 50) <= target)
      this.onGmlSounds([])
      this.gml.seek(target)
      this.finishSeek()
      return
    }
    const cachedTick = [...this.snapshots.keys()]
      .filter(snapshotTick => snapshotTick <= target)
      .reduce((nearest, snapshotTick) => Math.max(nearest, snapshotTick), -1)
    if (cachedTick >= 0) {
      this.restoreSnapshot(this.snapshots.get(cachedTick)!)
      this.schedule.rebuild(this.project.markers, cachedTick + 1)
      while (this.frame < target) this.tick(true)
      this.finishSeek()
      return
    }
    this.pool.clear()
    this.runtimeEmitterOverrides.clear()
    this.actorWorld.reset()
    this.actorWorld.currentTick = 0
    this.actorWorld.setSeed(this.project.seed ?? 0x6d2b79f5)
    this.actorWorld.player = this.player
    this.loadDefinitions()
    this.legacyActorSequence = 0
    this.player.reset()
    this.platforms.reset()
    this.emitters.reset()
    this.vfx.clear()
    this.backgrounds.reset({ type: 'color', color: '#000000' })
    this.camera.reset()
    this.bossX = 400
    this.bossY = 130
    this.markerIndex = -1
    this.frame = 0
    this.schedule.rebuild(this.project.markers, 0)
    this.dispatchTimeline()
    this.storeSnapshot()
    this.deadReported = false
    while (this.frame < target) this.tick(true)
    this.finishSeek()
  }

  private finishSeek() {
    this.deadReported = false
    this.accumulator = 0
    this.lastClock = this.clock()
    this.report()
    this.draw()
    this.notifyFrameListeners()
  }

  reset() {
    this.seek(0)
  }

  private captureSnapshot(): EngineSnapshot {
    return {
      tick: this.frame,
      markerIndex: this.markerIndex,
      actorWorld: this.actorWorld.createSnapshot(),
      bullets: this.pool.createSnapshot(),
      emitters: this.emitters.createSnapshot(),
      platforms: this.platforms.createSnapshot(),
      player: this.player.createSnapshot(),
      background: this.backgrounds.createSnapshot(),
      camera: this.camera.createSnapshot(),
      vfx: this.vfx.createSnapshot(),
      bossX: this.bossX,
      bossY: this.bossY,
      legacyActorSequence: this.legacyActorSequence,
      runtimeEmitterOverrides: [...this.runtimeEmitterOverrides]
        .map(([key, override]) => [key, cloneEmitterOverride(override)]),
    }
  }

  private storeSnapshot() {
    if (this.frame % 100 !== 0) return
    if (this.snapshots.has(this.frame)) return
    this.snapshots.set(this.frame, this.captureSnapshot())
    while (this.snapshots.size > 30) {
      const oldest = Math.min(...this.snapshots.keys())
      this.snapshots.delete(oldest)
    }
    this.onSnapshotProgress(this.getSnapshotProgress())
  }

  private restoreSnapshot(snapshot: EngineSnapshot) {
    this.frame = snapshot.tick
    this.markerIndex = snapshot.markerIndex
    this.runtimeEmitterOverrides.clear()
    for (const [key, override] of snapshot.runtimeEmitterOverrides ?? []) {
      this.runtimeEmitterOverrides.set(key, cloneEmitterOverride(override))
    }
    this.actorWorld.restoreSnapshot(snapshot.actorWorld)
    this.pool.restoreSnapshot(snapshot.bullets)
    this.emitters.restoreSnapshot(snapshot.emitters)
    this.platforms.restoreSnapshot(snapshot.platforms)
    this.player.restoreSnapshot(snapshot.player)
    this.actorWorld.player = this.player
    this.backgrounds.restoreSnapshot(snapshot.background)
    this.camera.restoreSnapshot(snapshot.camera)
    this.vfx.restoreSnapshot(snapshot.vfx)
    this.bossX = snapshot.bossX
    this.bossY = snapshot.bossY
    this.legacyActorSequence = snapshot.legacyActorSequence
  }

  retry() {
    if (this.gml) { this.seek(this.project.markers[this.markerIndex]?.timeSec ?? 0); return }
    const marker = this.project.markers[this.markerIndex]
    if (!marker) {
      this.seek(0)
      return
    }
    this.player.reset(marker?.initState?.playerX, marker?.initState?.playerY)
    this.deadReported = false
    this.accumulator = 0
    this.lastClock = this.clock()
    this.report()
    this.draw()
  }

  grantPlayerGrace(graceTicks = 25) {
    if (!Number.isFinite(graceTicks)) return
    if (this.gml) { this.gml.protect(Math.round(graceTicks)); return }
    this.player.graceTicks = Math.max(this.player.graceTicks, Math.max(0, Math.round(graceTicks)))
  }

  private applyMarkerInitialState(marker: TimelineMarker) {
    const state = marker.initState ?? {}
    if (state.resetBullets) {
      this.pool.clear()
      this.actorWorld.clearKind('bullet')
    }
    if (state.resetPlayer) this.player.reset(state.playerX, state.playerY)
    if (state.bossX !== undefined) this.bossX = state.bossX
    if (state.bossY !== undefined) this.bossY = state.bossY
    const background = state.background ?? (state.bgColor !== undefined
      ? { type: 'color' as const, color: state.bgColor }
      : undefined)
    if (background) this.backgrounds.setConfig(background)
    this.camera.applyInitialState(state)
  }

  private dispatchTimeline() {
    const markers = this.project.markers
    while (this.markerIndex + 1 < markers.length &&
        Math.round(markers[this.markerIndex + 1].timeSec * 50) <= this.frame) {
      this.applyMarkerInitialState(markers[++this.markerIndex])
    }
    this.schedule.run(this.frame, event => this.emit(event))
  }

  private tick(simulating = false) {
    this.frame++
    this.actorWorld.currentTick = this.frame
    if (!simulating && this.loopRange && this.frame >= Math.round(this.loopRange.endSec * 50)) {
      this.seek(this.loopRange.startSec)
      return
    }
    this.dispatchTimeline()
    this.platforms.update()
    // Round absolute beat positions, never each beat's duration.
    const beatTicks = 3000 / this.project.bpm
    const origin = (this.project.beatOffsetSec ?? 0) * 50
    const beat = Math.round((this.frame - origin) / beatTicks)
    if (beat >= 0 && Math.round(origin + beat * beatTicks) === this.frame) this.actorWorld.notifyBeat()
    const protectedPlayer = this.invincible || simulating || this.player.graceTicks > 0
    this.actorWorld.step50fps(this.player, protectedPlayer)
    const surfaces = this.playerSurfaces
    surfaces.length = 0
    for (const surface of this.platforms.getSurfaces()) surfaces.push(surface)
    this.actorWorld.getPlatformSurfaces(this.actorPlatformSurfaces)
    for (const surface of this.actorPlatformSurfaces) surfaces.push(surface)
    this.player.applyMovingBlockPhysics(surfaces)
    const jumpSound = this.player.update(simulating ? EMPTY_KEYS : this.keys, surfaces, this.infiniteJump)
    if (!simulating && jumpSound) this.onSfx(jumpSound)
    this.emitters.update(this.player, this.pool)
    this.pool.update(this.player, protectedPlayer, this.sprites)
    this.camera.update()
    this.backgrounds.update()
    this.vfx.update()
    // Interactive movement, deaths and aiming must never pollute a later seek.
    if (simulating) this.storeSnapshot()
  }

  private emit(event: TimelineEvent) {
    const p = event.params
    if (event.type === 'spawn') {
      const spawn = event.spawn ?? p.spawn
      if (spawn) this.actorWorld.spawn(spawn)
      return
    }
    if (event.type === 'control') {
      const control: ActorControlEvent | undefined = event.control ?? p.control
      if (control) this.actorWorld.applyControl({
        ...control,
        targetBlueprintId: control.targetBlueprintId ?? p.targetBlueprintId,
        targetTagOrId: control.targetTagOrId ?? p.targetTagOrId,
      })
      return
    }
    if (event.type === 'set_emitter') {
      this.setEmitter(event.params as SetEmitterEventParams)
      return
    }
    if (event.type === 'reset_scene') {
      const optionsSpecified = ['clearBullets', 'resetPlayer', 'resetEffects']
        .some(key => p[key] !== undefined)
      if (!optionsSpecified) {
        this.pool.clear()
        this.runtimeEmitterOverrides.clear()
        this.emitters.reset()
        this.platforms.reset()
        this.actorWorld.reset()
        this.actorWorld.setBlueprints([
          ...legacyEmitterBlueprints(this.project.emitterDefs ?? []),
          ...(this.project.blueprints ?? []),
        ])
        this.player.reset()
        return
      }

      if (p.clearBullets === true) {
        this.pool.clear()
        this.actorWorld.clearKind('bullet')
      }
      if (p.resetPlayer === true) this.player.reset()
      if (p.resetEffects === true) {
        this.camera.reset()
        this.backgrounds.reset({ type: 'color', color: '#000000' })
        this.vfx.clear()
      }
      return
    }
    if (event.type === 'bullet_control') {
      this.pool.controlBullets(p, this.player)
      this.actorWorld.applyLegacyControl(p, adaptLegacyControl(p))
      return
    }
    if (event.type === 'background') {
      const config = typeof p.background === 'object' && p.background !== null ? p.background : p
      this.backgrounds.setConfig(config as BackgroundConfig)
      return
    }
    if (event.type === 'vfx') {
      if (p.effect) {
        this.vfx.setEffect(
          p.effect as VfxEffectType,
          p.active === true,
          number(p.intensity, 0.7, 0, 1),
          Math.round(number(p.durationSec, 0, 0, 60) * 50),
          typeof p.color === 'string' ? p.color : undefined,
        )
      }
      return
    }
    if (event.type === 'platform') {
      this.platforms.apply(p)
      if (p.action === 'clear') {
        this.actorWorld.clearLegacyPlatforms(typeof p.platformId === 'string' ? p.platformId : undefined)
      } else if (p.action === 'spawn') {
        const platformId = typeof p.platformId === 'string' ? p.platformId : `legacy-platform-${++this.legacyActorSequence}`
        const blueprint: EntityBlueprint = {
          id: 'legacy-platform',
          name: 'Legacy platform',
          kind: 'platform',
          visual: {
            width: number(p.width, 120, 1, 800),
            height: number(p.height, 12, 4, 80),
            tint: typeof p.color === 'string' ? p.color : '#69e9d1',
            visible: false,
          },
          modules: [
            ...(p.vx || p.vy ? [{ type: 'Linear' as const, speed: Math.hypot(number(p.vx, 0), number(p.vy, 0)), angle: 360 - Math.atan2(number(p.vy, 0), number(p.vx, 0)) * 180 / Math.PI }] : []),
          ],
        }
        this.actorWorld.registerBlueprint(blueprint)
        this.actorWorld.spawnBlueprint(blueprint, {
          instanceId: `legacy-platform:${platformId}`,
          tag: `legacy-platform:${platformId}`,
          x: number(p.x, 0) + blueprint.visual!.width! / 2,
          y: number(p.y, 0) + blueprint.visual!.height! / 2,
          visible: false,
          legacyMirror: true,
        })
      }
      return
    }
    if (event.type === 'spawn_emitter') {
      this.emitters.spawn(p, this.project.emitterDefs ?? [])
      const legacyParams = {
        ...p,
        instanceId: typeof p.instanceId === 'string'
          ? p.instanceId
          : `legacy:${this.markerIndex}:${this.frame}:${++this.legacyActorSequence}`,
      }
      const adapted = adaptLegacyEmitterSpawn(legacyParams, this.project.emitterDefs ?? [])
      if (adapted) {
        this.actorWorld.registerBlueprint(adapted.blueprint)
        const definition = this.project.emitterDefs?.find(item => item.id === legacyParams.emitterDefId)
        if (definition) {
          const bullet = legacyEmitterBlueprints([definition])[0]
          if (bullet) this.actorWorld.registerBlueprint(bullet)
        } else {
          this.actorWorld.registerBlueprint({
            id: adapted.blueprint.emitter!.spawnBlueprintId ?? `${adapted.blueprint.id}:bullet`,
            name: `${adapted.blueprint.name} bullet`,
            kind: 'bullet',
            visual: { sprite: p.sprite ?? 'cherry', tint: p.tint ?? '#ffffff', visible: false },
            modules: [],
          })
        }
        this.actorWorld.spawnBlueprint(adapted.blueprint, adapted.options)
      }
      return
    }
    if (event.type === 'modify_emitter') {
      this.emitters.modify(p)
      this.actorWorld.modifyLegacyEmitter(p)
      return
    }
    if (event.type === 'destroy_emitter') {
      const removed = this.emitters.destroy(p)
      this.actorWorld.destroyLegacyEmitters(p, p.clearBullets === true)
      if (p.clearBullets) this.pool.clearEmitterBullets(removed.map(instance => instance.instanceId))
      return
    }
    if (event.type === 'bg_change' || event.type === 'bg_effect') {
      const patch: Partial<BackgroundConfig> = {}
      if (typeof p.type === 'string' && ['color', 'gradient', 'image', 'grid'].includes(p.type)) patch.type = p.type
      else if (typeof p.imageId === 'string') patch.type = 'image'
      else if (event.type === 'bg_effect' && typeof p.color === 'string') patch.type = 'color'
      if (typeof p.color === 'string') patch.color = p.color
      if (typeof p.gradientTo === 'string') patch.gradientTo = p.gradientTo
      if (typeof p.imageId === 'string') patch.assetId = p.imageId
      else if (typeof p.assetId === 'string') patch.assetId = p.assetId
      if (typeof p.fit === 'string' && ['stretch', 'tile', 'center'].includes(p.fit)) patch.fit = p.fit
      if (typeof p.tileX === 'boolean') patch.tileX = p.tileX
      if (typeof p.tileY === 'boolean') patch.tileY = p.tileY
      if (typeof p.scrollX === 'number') patch.scrollX = p.scrollX
      if (typeof p.scrollY === 'number') patch.scrollY = p.scrollY
      if (typeof p.alpha === 'number') patch.alpha = p.alpha
      if (event.type === 'bg_effect') {
        if (typeof p.procedural === 'string' && ['none', 'grid', 'starfield', 'pulse_rings'].includes(p.procedural)) {
          patch.procedural = p.procedural as BackgroundConfig['procedural']
        }
        if (typeof p.beatPulse === 'number') patch.beatPulse = number(p.beatPulse, 0, 0, 1)
        if (typeof p.bgZoom === 'number') patch.bgZoom = number(p.bgZoom, 1, 0.1, 10)
        if (typeof p.bgAngle === 'number') patch.bgAngle = number(p.bgAngle, 0, -360, 360)
      }
      this.backgrounds.transition(patch, Math.round(number(p.durationSec, 0, 0, 60) * 50), p.easing === 'linear' ? 'linear' : 'easeInOut')
      return
    }
    if (event.type === 'camera_change' || event.type === 'screen_effect') {
      this.camera.transition({
        ...(p.zoom !== undefined ? { zoom: number(p.zoom, this.camera.zoom, 0.1, 10) } : {}),
        ...(p.angle !== undefined ? { angle: number(p.angle, this.camera.angle) } : {}),
        ...(p.offsetX !== undefined ? { offsetX: number(p.offsetX, this.camera.offsetX) } : {}),
        ...(p.offsetY !== undefined ? { offsetY: number(p.offsetY, this.camera.offsetY) } : {}),
        ...(event.type === 'camera_change' && p.shake !== undefined ? { shake: number(p.shake, this.camera.shake, 0, 100) } : {}),
        ...(p.pulseZoom !== undefined ? { pulseZoom: number(p.pulseZoom, 1, 0.1, 10) } : {}),
      }, Math.round(number(p.durationSec, 0, 0, 60) * 50), p.easing === 'linear' ? 'linear' : 'easeInOut')
      if (event.type === 'screen_effect') {
        if (p.shakeIntensity !== undefined) {
          this.camera.startShake(
            number(p.shakeIntensity, 0, 0, 100),
            number(p.shakeDurationSec, 0.4, 0, 60) * 50,
          )
        }
        if (p.vfx === 'none') this.vfx.clear()
        else if (typeof p.vfx === 'string' &&
            ['invert', 'glitch', 'chromatic', 'spotlight', 'vignette', 'equalizer'].includes(p.vfx)) {
          this.vfx.clear()
          this.vfx.setEffect(p.vfx as VfxEffectType, true, number(p.vfxIntensity, 0.7, 0, 1))
        }
        if (typeof p.flashColor === 'string') {
          const color = /^#[0-9a-f]{6}$/i.test(p.flashColor) ? p.flashColor : '#ffffff'
          this.camera.startFlash(color, number(p.flashDurationSec, 0.35, 0.02, 60) * 50, 1, 0)
        }
      }
      return
    }
    if (event.type === 'vfx_change') {
      if (p.effect) {
        this.vfx.setEffect(
          p.effect as VfxEffectType,
          p.active === true,
          number(p.intensity, 0.7, 0, 1),
          Math.round(number(p.durationSec, 0, 0, 60) * 50),
          typeof p.color === 'string' ? p.color : undefined,
        )
      }
      return
    }
    if (event.type === 'flash') {
      const color = typeof p.color === 'string' && /^#[0-9a-f]{6}$/i.test(p.color) ? p.color : '#ffffff'
      this.camera.startFlash(
        color,
        Math.round(number(p.duration, 0.5, 0.02, 60) * 50),
        number(p.intensity, 0.5, 0, 1),
        number(p.glitch, 0, 0, 100),
      )
    }
  }

  private setEmitter(command: SetEmitterEventParams) {
    const scope = command.applyScope ?? 'both'
    const hasInstanceFilter = Boolean(command.targetInstanceId?.trim() || command.targetTag?.trim())
    if ((scope === 'both' || scope === 'future_only') && !hasInstanceFilter) {
      const blueprint = this.actorWorld.blueprints.get(command.targetBlueprintId)
      if (blueprint) {
        const emitters = getBlueprintEmitters(blueprint)
          .filter(emitter => command.emitterId === 'all' || emitter.id === command.emitterId)
        const patch: RuntimeEmitterOverride = {}
        const overrideFlags = {
          intervalTicks: command.override_intervalTicks,
          count: command.override_count,
          speed: command.override_speed,
          angleOffset: command.override_angleOffset,
          spreadDeg: command.override_spreadDeg,
          spawnBlueprintId: command.override_spawnBlueprintId,
        }
        for (const key of ['enabled', 'intervalTicks', 'count', 'speed', 'angleOffset', 'spreadDeg', 'spawnBlueprintId'] as const) {
          const value = command[key]
          if (value !== undefined && (key === 'enabled' || overrideFlags[key] !== false)) {
            Object.assign(patch, { [key]: value })
          }
        }
        for (const emitter of emitters) {
          const key = `${command.targetBlueprintId}::${emitter.id}`
          this.runtimeEmitterOverrides.set(key, {
            ...this.runtimeEmitterOverrides.get(key),
            ...cloneEmitterOverride(patch),
          })
        }
      }
    }
    if (scope === 'both' || scope === 'existing_only') {
      this.actorWorld.applyEmitterControl(command)
    }
  }

  private startLoop() {
    if (this.rafId !== null) return
    this.scheduleNextFrame()
  }

  private scheduleNextFrame() {
    this.rafId = requestAnimationFrame(this.loop)
  }

  private loop(now: number) {
    this.rafId = null
    if (this.gml) {
      const clock = this.clock()
      if (this.loopRange && clock < this.lastClock) this.seek(clock)
      this.lastClock = clock
      this.frame = Math.max(0, Math.floor(clock * 50 + 1e-6))
      this.markerIndex = this.project.markers.findLastIndex(m => Math.round(m.timeSec * 50) <= this.frame)
      this.gml.advance(this.frame, {
        invincible: this.invincible, infiniteJump: this.infiniteJump, showHitbox: this.showHitboxes,
      }, this.pauseOnDeath)
      this.onRenderFrame(this.frame, this.frame / 50)
      this.notifyFrameListeners()
      if (now - this.lastReport > 50) { this.lastReport = now; this.report() }
      if (this.running && this.rafId === null) this.scheduleNextFrame()
      return
    }
    if (this.running) {
      const clock = this.clock()
      if (this.loopRange && clock < this.lastClock) {
        // The audio clock wraps before the next display frame.
        this.seek(clock)
      }
      this.accumulator += Math.max(0, clock - this.lastClock) * 1000
      this.lastClock = clock
      // Bound work per display frame without discarding elapsed simulation time.
      let steps = 0
      while (this.accumulator >= FIXED_DT - 1e-7 && steps++ < 250) {
        this.tick()
        this.accumulator = Math.max(0, this.accumulator - FIXED_DT)
        if (this.player.dead && this.pauseOnDeath) break
      }
    } else if (this.player.dead && this.player.particles.length) {
      // Keep the death effect visible even when the transport is paused.
      this.player.update(new Set())
    }
    this.draw()
    this.onRenderFrame(this.frame, this.frame / 50)
    this.notifyFrameListeners()
    if (now - this.lastReport > 50 || (this.player.dead && !this.deadReported)) {
      this.lastReport = now; this.report()
    }
    if (this.running || (this.player.dead && this.player.particles.length)) {
      if (this.rafId === null) this.scheduleNextFrame()
    }
  }

  private report() {
    const newlyDead = (this.gml ? this.gml.state.phase === 'ready' && this.gml.state.dead : this.player.dead) && !this.deadReported
    if (newlyDead) this.deadReported = true
    this.onFrame(this.frame, this.markerIndex, this.getActiveBulletCount(), newlyDead)
  }

  private draw() {
    if (this.gml) return
    this.renderer.draw(
      this.frame, this.player, this.pool, this.camera, this.backgrounds, this.platforms, this.vfx,
      this.showHitboxes, this.invincible, this.bossX, this.bossY, this.project.bpm, this.musicAnalysis, this.emitters,
      this.actorWorld, this.project.beatOffsetSec,
    )
  }

  dispose() {
    this.gml?.dispose()
    this.gml = undefined
    if (this.rafId !== null) cancelAnimationFrame(this.rafId)
    this.rafId = null
    this.running = false
    if (this.tilesetUnsubscribe) {
      this.tilesetUnsubscribe()
      this.tilesetUnsubscribe = null
    }
    this.frameListeners.clear()
  }
}
