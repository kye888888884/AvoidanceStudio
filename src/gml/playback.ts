import { Checkpoints } from './checkpoints.ts'
import { GmlRuntime } from './runtime.ts'
import { ParseCache } from './vm.ts'
import { ALL, str } from './values.ts'
import type { GmlInput } from './runtime'
import type { GmlAssets } from './resources'
import type { PreviewRenderer } from './renderer'
import type { GmlStatus, PreviewCode, PreviewRequest } from './messages'

const internal = new Set(['id', 'object_index', 'xprevious', 'yprevious', 'xstart', 'ystart', 'gravity_direction',
  'image_blend','image_xscale','image_yscale','image_speed','image_alpha','sprite_index','mask_index',
  'solid','persistent','visible','layer','depth','friction','alarm'])
const motion = new Set(['x','y','speed','direction','hspeed','vspeed','gravity','image_index','image_angle'])
const cleanInput: GmlInput = { invincible: true, infiniteJump: false, showHitbox: false }
export class Playback {
  rt!: GmlRuntime
  private assets: GmlAssets
  private renderer?: PreviewRenderer
  private code?: PreviewCode
  private revision?: number
  readonly checkpoints = new Checkpoints()
  readonly cache = new ParseCache()
  private grace = 0
  private clean = true
  private failed = false
  private replaying = false
  private watch?: string
  private input: GmlInput = {}
  private stop = false
  private target = 0
  get sounds() { return this.rt.sounds }

  constructor(assets: GmlAssets, renderer?: PreviewRenderer) {
    this.assets = assets
    this.renderer = renderer
  }
  get done() { return this.stop || this.rt.state.ended || this.rt.frame >= this.target }
  get progress() { return this.target > 0 ? Math.min(1, this.rt.frame / this.target) : 1 }
  private boot(code: PreviewCode) {
    const { project, seed, bpm, offset } = code
    const next = new GmlRuntime(this.assets, project, { seed, bpm, offset, musicDuration: code.musicDuration, cache: this.cache, renderer: this.renderer })
    this.rt = next
    this.clean = true
    this.grace = 0
    this.failed = false
  }
  start(req: PreviewRequest) {
    this.watch = req.watch
    this.stop = false
    this.target = Math.max(0, Math.min(18_000_000, Math.floor(req.frame)))
    this.input = req.input
    let reset = false
    // A scrub may supersede the first request before the worker replies.
    // The bridge resends code for cold workers. A live worker can already
    // have simulated many frames of that revision, so keep its checkpoints.
    const alreadyLoaded = req.seek && req.revision !== undefined && req.revision === this.revision &&
      this.code && !this.failed
    if (req.load && !alreadyLoaded) {
      const code = req.load
      const hot = req.hot && !this.failed && this.code?.seed === code.seed && this.code.bpm === code.bpm && this.code.offset === code.offset &&
        this.code.musicDuration === code.musicDuration &&
        this.rt && !this.replaying && this.target >= this.rt.frame && this.rt.patchEvents(code.project)
      this.checkpoints.clear()
      if (!hot) { this.boot(code); reset = true }
      else this.clean = false
      this.code = code
      this.revision = req.revision
    }
    if (!this.code || !this.rt || this.failed) throw new Error('GML 미리보기를 다시 불러오세요.')
    this.replaying = !!req.seek || reset || this.target < this.rt.frame
    if (this.replaying && !reset) {
      const canAdvance = this.clean && this.target > this.rt.frame
      if (this.checkpoints.restoreBefore(this.rt, this.target, canAdvance ? this.rt.frame : -1)) {
        this.renderer?.resetSurfaces()
      } else if (!canAdvance) this.boot(this.code)
      this.clean = true
      this.grace = 0
    }
    this.grace = Math.max(req.grace, this.grace)
    if (this.done) this.replaying = false
    if (this.rt.frame === 0 && this.clean) this.checkpoints.store(this.rt)
  }
  advance(req: PreviewRequest) {
    const rt = this.rt
    const replay = this.replaying
    let input: GmlInput
    if (replay) input = cleanInput
    else {
      input = this.grace > 0 ? { ...this.input, invincible: true } : this.input
      if (this.grace > 0) this.grace--
      if (input.pressed?.length || input.released?.length || input.mousePressed || input.mouseReleased || input.teleport || input.revive) {
        this.input = { ...input, invincible: this.input.invincible, pressed: [], released: [],
          mousePressed: 0, mouseReleased: 0, teleport: false, revive: false }
      }
      if (!input.invincible || input.keys?.length || input.pressed?.length || input.released?.length ||
          input.mouse || input.infiniteJump || input.showHitbox || input.teleport || input.revive) this.clean = false
    }
    const before = rt.global.deaths
    // There is just one transferable bitmap per request. When the audio
    // clock advances by multiple ticks, run every Draw event and update
    // off-screen surfaces but composite only the last or terminal screen.
    const present = rt.frame + 1 === this.target
    try {
      rt.tick(input, present)
    } catch (error) {
      this.failed = true
      throw error
    }
    if (!replay) {
      if (req.stopOnDeath && rt.global.deaths !== before && !rt.player) this.stop = true
    }
    // Store at :xx.98 so seeking to an even second only needs one final
    // rendered tick. Also cache the approach to arbitrary scrub positions.
    if (this.clean && (rt.frame % 100 === 99 || replay && rt.frame + 1 === this.target)) this.checkpoints.store(rt)
    if (this.done) this.replaying = false
  }
  status(): GmlStatus {
    const rt = this.rt
    const self = this.watch === 'global' ? rt.vm.state.global : rt.of(this.watch || 'objPattern')[0]
    const fields: [string, string][] = []
    if (self) {
      const keys = Object.keys(self.fields)
      keys.sort((a,b) => Number(motion.has(a)) - Number(motion.has(b)))
      for (const key of keys) {
        if (internal.has(key)) continue
        fields.push([key.slice(0,96), str(self.fields[key]).slice(0,128)])
        if (fields.length >= 64) break
      }
    }
    const player = rt.player?.fields
    return {
      phase: 'ready', backend: this.renderer?.backend, frame: rt.frame, room: rt.room.name,
      count: rt.hazards, instances: rt.targets(ALL).length, particles: rt.particles.count,
      player: player && { x: player.x, y: player.y }, ended: rt.state.ended,
      dead: !!rt.of('objGameOver').length && !player, subject: this.watch || 'objPattern',
      fields, logs: rt.state.logs.slice(-30),
    }
  }
}
