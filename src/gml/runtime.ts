import { eventPath, scriptPath, placementPath, roomPath, roomInstancePath } from './paths.ts'
import { SeededRng } from '../engine/SeededRng.ts'
import type { GmlObject, GmlProject } from '../types/gml'
import { constants, coreBuiltins } from './builtins.ts'
import type { Registry } from './builtins'
import { ALL, int, NOONE, num, str, Struct, truth } from './values.ts'
import type { Method, Source, Value } from './values'
import { GmlVM, ParseCache } from './vm.ts'
import type { VmHost } from './vm'
import { VirtualData } from './virtualData.ts'
import { eventTypes, resolveProject } from './resources.ts'
import type { GmlAssets, GmRoom, RoomInstance } from './resources'
import { advance, bounds, FONT, INSTANCE, Instance, OBJECT, overlap, PARTICLE, ROOM, setField, SHADER, SOUND, SPRITE } from './geometry.ts'
import { activeSounds, advanceVoices, audioBuiltins } from './audio.ts'
import type { Voice } from './audio'
export type { SoundEvent } from './audio'
import { worldBuiltins } from './worldBuiltins.ts'
import { DrawSystem } from './drawing.ts'
import type { RenderSink } from './drawing'
import { Particles } from './particles.ts'

export interface GmlInput {
  keys?: number[]
  pressed?: number[]
  released?: number[]
  mouse?: { x: number; y: number; buttons: number }
  mousePressed?: number
  mouseReleased?: number
  invincible?: boolean
  showHitbox?: boolean
  infiniteJump?: boolean
  teleport?: boolean
  revive?: boolean
}
export interface PreviewOptions {
  seed?: number
  bpm?: number
  offset?: number
  musicDuration?: number
  cache?: ParseCache
  renderer?: RenderSink
}
interface Handler { object: number; key: string; source: Source }
interface ClassInfo {
  resource: GmlObject
  subclasses: Set<number>
  ancestry: number[]
  events: Map<string, Handler>
  collisions: Map<number, Handler>
  input: [string, number, Handler][]
}
interface EventContext { instance: Instance; handler: Handler; other?: Instance; previous?: EventContext }
export interface Layer { name: string; id: number; depth: number; visible: boolean }
export class WorldState {
  frame = 0
  currentRoom = ROOM
  nextRoom?: number
  ended = false
  lastPlayer?: { x: number; y: number; object: number; layer: number }
  viewX = 0
  viewY = 0
  viewWidth = 800
  viewHeight = 608
  viewTarget = NOONE
  layers: Layer[] = []
  serial = INSTANCE
  instances = new Map<number, Instance>()
  caption = ''
  fullscreen = false
  volume = 1
  nextTimer = -100_000
  timers = new Map<number,{ callback: Method; owner: Struct; due: number; period: number; loop: boolean }>()
  audioSerial = 1
  voices = new Map<number, Voice>()
  keys = new Set<number>()
  pressed = new Set<number>()
  released = new Set<number>()
  mouseX = 400
  mouseY = 304
  mouse = 0
  mousePressed = 0
  mouseReleased = 0
  logs: string[] = []
  data = new VirtualData()
}
const alive = (i: Instance) => i.active && !i.destroyed

export class GmlRuntime implements VmHost {
  project: GmlProject
  readonly assets: GmlAssets
  readonly rng: SeededRng
  readonly vm: GmlVM
  readonly seed: number
  readonly bpm: number
  readonly offset: number
  readonly classes = new Map<number, ClassInfo>()
  // Fast event lookup by object id. Inheritance and hot edits share the same
  // handler object, so this stays valid across instance changes and seeks.
  private handlers = new Map<string, Handler[]>()
  private boundaryTypes = new Set<number>()
  readonly ids = new Map<string, number>()
  readonly assetNames = new Map<number, string>()
  readonly draw: DrawSystem
  readonly particles: Particles
  readonly musicDuration: number
  get sounds() { return activeSounds(this) }
  private functions: Registry = Object.create(null)
  private event?: EventContext
  private byClass = new Map<number, Instance[]>()
  private inTransition = false
  private roomChanges = 0
  state = new WorldState()

  constructor(base: GmlAssets, project: GmlProject, options: PreviewOptions = {}) {
    this.project = project
    this.assets = resolveProject(base, project)
    this.seed = options.seed ?? 42
    this.bpm = options.bpm ?? 140
    this.offset = options.offset ?? 0
    this.musicDuration = options.musicDuration ?? 0
    this.rng = new SeededRng(this.seed)
    this.vm = new GmlVM(this, options.cache)
    this.draw = new DrawSystem(this, options.renderer)
    this.particles = new Particles(this)
    this.link()
    this.installBuiltins()
    this.boot()
  }
  get frame() { return this.state.frame }
  get global() { return this.vm.global }
  get room(): GmRoom { return this.assets.rooms[this.state.currentRoom - ROOM] }
  get player(): Instance | undefined { return this.of('objPlayer')[0] }
  get hazards() { return this.of('objPlayerKiller').length }
  get context() { return this.event }
  id(name?: string) { return name ? this.ids.get(name) ?? -1 : -1 }
  of(name: string) { return this.targets(this.id(name)) }
  box(i: Instance, x?: number, y?: number) { return bounds(i, this.assets.sprites, x, y, this.draw.state.dynamic) }
  layer(v: Value) { return this.state.layers.find(l => l.name === v || l.id === v) }
  addLayer(depth: number, name?: string) {
    const layers = this.state.layers
    if (layers.length >= 1024) throw new Error('레이어 한도를 넘었습니다.')
    const id = layers.reduce((n, l) => Math.max(n, l.id + 1), 1)
    const layer = { name: name || '_depth_' + depth + '_' + id, depth, id, visible: true }
    layers.push(layer)
    return layer
  }
  atDepth(depth: number) {
    return this.state.layers.find(l => l.depth === depth && l.name.startsWith('_depth_')) ?? this.addLayer(depth)
  }
  private link() {
    const a = this.assets
    Object.assign(this.vm.names, constants, {
      fps: 50, fps_real: 50, room_speed: 50, delta_time: 20000, room_first: ROOM, room_last: ROOM + a.rooms.length - 1,
      view_camera: [0], view_wport: [800], view_hport: [608], view_xport: [0], view_yport: [0],
      view_visible: [1], view_enabled: 1, view_current: 0,
    })
    const link = (list: (string | { name: string })[], offset: number) => {
      list.forEach((item, index) => {
        const name = typeof item === 'string' ? item : item.name
        this.ids.set(name, offset + index)
        this.assetNames.set(offset + index, name)
        this.vm.names[name] = offset + index
      })
    }
    link(a.objects, OBJECT)
    link(a.sprites, SPRITE)
    link(a.rooms, ROOM)
    link(a.sounds, SOUND)
    link(a.shaders, SHADER)
    link(a.particles, PARTICLE)
    link(a.fonts, FONT)
    for (const s of a.scripts) this.vm.register(scriptPath(s.name), s.code, true)
    for (const o of a.objects) {
      const id = this.id(o.name)
      const events = new Map<string, Handler>()
      for (const [key, text] of Object.entries(o.events)) {
        events.set(key, { object: id, key, source: this.vm.register(eventPath(o.name, key), text) })
      }
      this.classes.set(id, { resource: o, ancestry: [], subclasses: new Set(), events, collisions: new Map(), input: [] })
    }
    for (const [id, cls] of this.classes) {
      for (let parent = id; parent >= OBJECT;) {
        const info = this.classes.get(parent)!
        cls.ancestry.push(parent)
        info.subclasses.add(id)
        for (const [key, handler] of info.events) if (!cls.events.has(key)) cls.events.set(key, handler)
        parent = this.id(info.resource.parent)
      }
      for (const [key, handler] of cls.events) {
        let table = this.handlers.get(key)
        if (!table) this.handlers.set(key, table = [])
        table[id] = handler
        if (key === 'Other_0' || key === 'Other_1') this.boundaryTypes.add(id)
        if (key.startsWith('Collision_')) cls.collisions.set(this.id(key.slice(10)), handler)
        if (/^(Keyboard|KeyPress|KeyRelease)_/.test(key)) {
          const [type, n] = key.split('_')
          cls.input.push([type, Number(n), handler])
        }
      }
    }
    for (const room of a.rooms) {
      if (room.code) this.vm.register(roomPath(room.name), room.code)
      for (const i of room.instances) if (i.code) this.vm.register(roomInstancePath(room.name, i.name), i.code)
    }
    this.project.instances.forEach((i, index) => { if (i.code) this.vm.register(placementPath(index, i), i.code) })
  }
  symbols() { return { functions: Object.keys(this.functions), names: Object.keys(this.vm.names) } }
  installBuiltins() {
    this.functions = Object.assign(Object.create(null),
      coreBuiltins(this.vm, this.rng, this.seed), this.state.data.builtins(this.vm),
      worldBuiltins(this), audioBuiltins(this), this.draw.builtins(), this.particles.builtins())
    this.byClass.clear()
  }
  // A playing preview can replace ordinary event bodies without rewinding
  // player input, alarms or particles. Structural changes require a fresh boot.
  patchEvents(project: GmlProject) {
    const shape = (p: GmlProject) => JSON.stringify({
      ...p, objects: p.objects.map(o => ({ ...o, events: Object.keys(o.events) })),
    })
    if (shape(this.project) !== shape(project)) return false
    const next = resolveProject(this.assets, project)
    const edits: { handler: Handler; text: string }[] = []
    for (const item of next.objects) {
      const info = this.classes.get(this.id(item.name))
      if (!info) return false
      for (const [key, text] of Object.entries(item.events)) {
        const handler = info.events.get(key)
        if (!handler || handler.object !== this.id(item.name)) return false
        if (handler.source.text === text) continue
        if (!/^(Step|Draw|Alarm|Keyboard|KeyPress|KeyRelease|Collision)_/.test(key) ||
            /#macro|\benum\b|\bstatic\b/.test(text + '\n' + handler.source.text)) return false
        edits.push({ handler, text })
      }
    }
    const ready = edits.map(e => this.vm.register(e.handler.source.path, e.text))
    edits.forEach((e, n) => { e.handler.source = ready[n] })
    this.project = project
    return true
  }
  private boot() {
    const selected = this.id(this.project.room)
    this.state.currentRoom = selected
    this.vm.initialize(new Struct())
    const initializeWorld = selected !== ROOM && this.id('objWorld') >= 0 &&
      this.vm.names.scrInitGlobals && this.vm.names.scrLoadConfig &&
      !this.project.instances.some(i => i.room === this.project.room && i.object === 'objWorld')
    if (initializeWorld) {
      // Use the real engine initializer without going through file selection.
      // Running rInit instead keeps the original Game Start and menu flow.
      this.setupLayers()
      const world = this.create(this.id('objWorld'), 0, 0, this.layer('World') ?? this.addLayer(0, 'World'))
      this.vm.call('scrInitGlobals', world)
      this.vm.call('scrLoadConfig', world)
      if (!['rTitle', 'rMenu', 'rOptions', 'rDifficultySelect'].includes(this.project.room)) {
        Object.assign(this.global, { gameStarted: 1, difficulty: 1, autosave: 1, startRoom: selected })
      }
    }
    this.enter(selected, true, !!initializeWorld)
    this.transition()
    this.render(true)
  }
  private setupLayers() {
    this.state.layers = this.room.layers.map((l, index) => ({ ...l, id: index + 1 }))
  }
  private enter(room: number, initial: boolean, initializedWorld = false) {
    const s = this.state
    if (!this.assets.rooms[room - ROOM]) throw new Error(`룸을 찾을 수 없습니다. ${room}`)
    if (!initial) {
      this.emit('Other_5')
      for (const i of Array.from(s.instances.values())) {
        if (!i.fields.persistent) this.destroy(i, false)
      }
      this.purge()
      this.particles.roomEnd()
    }
    s.currentRoom = room
    s.lastPlayer = undefined
    s.viewX = s.viewY = 0
    s.viewTarget = NOONE
    this.setupLayers()
    for (const i of s.instances.values()) {
      i.active = true
      const l = this.layer(i.fields.layer) ?? this.atDepth(i.fields.depth)
      i.fields.layer = l.id
      i.fields.depth = l.depth
    }
    this.byClass.clear()
    const r = this.room
    const native = this.assets.native ? new Map(r.instances.map(i => [i.name,i])) : undefined
    for (const data of native ? [] : r.instances) {
      if (data.ignore) continue
      const layer = this.layer(data.layer)
      if (!layer) continue
      const obj = this.create(this.id(data.objectId.name), data.x, data.y, layer, undefined, data)
      if (!obj.destroyed && data.code) this.vm.execute(this.vm.sources.get(roomInstancePath(r.name, data.name))!, obj)
    }
    this.project.instances.forEach((item, index) => {
      if (item.room !== r.name) return
      const original = item.nativeId ? native?.get(item.nativeId) : undefined
      const obj = this.create(this.id(item.object), item.x, item.y, this.layer(item.layer)!, undefined, original)
      if (!obj.destroyed && item.code) this.vm.execute(this.vm.sources.get(placementPath(index, item))!, obj)
    })
    if (initial || room === ROOM) {
      for (const i of this.targets(ALL)) {
        if (!initializedWorld || i.fields.object_index !== this.id('objWorld')) this.dispatch(i, 'Other_2')
      }
    }
    if (r.code) this.vm.execute(this.vm.sources.get(roomPath(r.name))!, new Struct())
    // The export appends scrPlayMusic to objWorld's Room Start. Keep the
    // same handle visible to later Room Start events when a BGM is attached.
    const music = this.musicDuration > 0 && r.name === this.project.room
    for (const i of this.targets(ALL)) {
      if (!alive(i)) continue
      this.dispatch(i, 'Other_4')
      if (music && alive(i) && this.vm.names.scrPlayMusic && i.fields.object_index === this.id('objWorld')) {
        this.vm.call('scrPlayMusic', i, [this.id('musGuyRock'), 0])
      }
    }
    this.purge()
  }
  goto(id: number) { this.state.nextRoom = id }
  private transition() {
    if (this.inTransition) return
    this.inTransition = true
    this.roomChanges = 0
    try {
      while (this.state.nextRoom !== undefined) {
        if (++this.roomChanges > 12) throw new Error('룸 전환이 순환합니다. Room Start 코드를 확인하세요.')
        const room = this.state.nextRoom
        this.state.nextRoom = undefined
        this.enter(room, false)
      }
    } finally { this.inTransition = false }
  }

  targets(value: Value): readonly Instance[] {
    if (Array.isArray(value)) {
      this.vm.spend(value.length)
      const unique = new Set<Instance>()
      for (const entry of value) {
        if (typeof entry !== 'number') throw new Error('오브젝트 또는 인스턴스 ID 배열이 필요합니다.')
        for (const i of this.targets(entry)) { this.vm.spend(); unique.add(i) }
      }
      return Array.from(unique)
    }
    if (typeof value !== 'number') return []
    if (value >= INSTANCE) {
      const i = this.state.instances.get(value)
      return i && alive(i) ? [i] : []
    }
    const cached = this.byClass.get(value)
    if (cached) return cached
    const cls = this.classes.get(value)
    if (!cls && value !== ALL) return []
    const result: Instance[] = []
    for (const i of this.state.instances.values()) if (alive(i) && (!cls || cls.subclasses.has(i.fields.object_index))) result.push(i)
    this.byClass.set(value, result)
    return result
  }
  invalidate() { this.byClass.clear() }
  create(object: number, x: number, y: number, layer: Layer, init?: Struct, data?: RoomInstance): Instance {
    const s = this.state
    if (s.instances.size >= 6000) throw new Error('동시 인스턴스가 6,000개를 넘었습니다. 룸 밖의 탄을 정리하세요.')
    if (!layer) throw new Error('인스턴스 레이어가 없습니다.')
    const resource = this.classes.get(object)?.resource
    if (!resource) throw new Error(`오브젝트를 찾을 수 없습니다. ${object}`)
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('생성할 위치가 올바르지 않습니다.')
    const i = new Instance(s.serial++, object, x, y, layer.id, layer.depth)
    const f = i.fields
    f.mask_index = this.id(resource.mask)
    f.sprite_index = this.id(resource.sprite)
    f.visible = Number(resource.visible !== false)
    f.solid = Number(!!resource.solid)
    f.persistent = Number(!!resource.persistent)
    if (data) {
      f.image_xscale = data.scaleX
      f.image_yscale = data.scaleY
      f.image_angle = data.rotation
      f.image_index = data.imageIndex
      f.image_speed = data.imageSpeed
      f.image_blend = data.colour & 0xffffff
      f.image_alpha = (data.colour >>> 24) / 255
    }
    if (init) for (const [key, value] of Object.entries(init.fields)) this.writeField(i, key, value)
    s.instances.set(i.id, i)
    this.invalidate()
    this.dispatch(i, 'Create_0')
    return i
  }
  destroy(i: Instance, event = true) {
    if (i.destroyed || i.destroying) return
    i.destroying = true
    const { object_index: object, x, y, layer } = i.fields
    if (this.classes.get(object)?.ancestry.includes(this.id('objPlayer'))) this.state.lastPlayer = { x, y, object, layer }
    if (event) this.dispatch(i, 'Destroy_0')
    this.dispatch(i, 'CleanUp_0')
    i.destroyed = true
    this.invalidate()
  }
  private purge() {
    for (const [id, obj] of this.state.instances) if (obj.destroyed) this.state.instances.delete(id)
  }
  private invoke(instance: Instance, handler: Handler, other?: Instance) {
    const previous = this.event
    this.event = { instance, handler, previous, other }
    try { return this.vm.execute(handler.source, instance, other) } finally { this.event = previous }
  }
  dispatch(i: Instance, key: string, other?: Instance, object = i.fields.object_index) {
    const handler = this.handlers.get(key)?.[object]
    if (!handler || i.destroyed) return false
    this.invoke(i, handler, other)
    return true
  }
  inherited() {
    const ctx = this.event
    if (!ctx) return
    const parent = this.classes.get(ctx.handler.object)?.resource.parent
    if (parent) this.dispatch(ctx.instance, ctx.handler.key, ctx.other, this.id(parent))
  }
  private emit(key: string, items?: readonly Instance[]) {
    const table = this.handlers.get(key)
    if (!table) return
    for (const i of items ?? this.targets(ALL)) {
      const handler = table[i.fields.object_index]
      if (handler && alive(i)) this.invoke(i,handler)
    }
  }
  readField(i: Struct, name: string): Value {
    const s = this.state
    switch (name) {
      case 'room': return s.currentRoom
      case 'room_width': return this.room.width
      case 'room_height': return this.room.height
      case 'mouse_x': return s.mouseX + s.viewX
      case 'mouse_y': return s.mouseY + s.viewY
      case 'mouse_button': return s.mouse & 1 ? 1 : s.mouse & 2 ? 2 : s.mouse & 4 ? 3 : 0
      case 'current_time': return s.frame * 20
      case 'instance_count': return this.targets(ALL).length
      case 'instance_id': return this.targets(ALL).map(instance => instance.id)
      case 'keyboard_key': return Array.from(s.keys).at(-1) ?? 0
      case 'keyboard_lastkey': return Array.from(s.pressed).at(-1) ?? 0
      case 'event_type': return eventTypes.indexOf(this.event?.handler.key.split('_')[0] ?? '')
      case 'event_number': return Number(this.event?.handler.key.split('_')[1] ?? 0)
      case 'event_object': return this.event?.handler.object ?? -1
      case 'studio_frame': return s.frame
      case 'studio_time': return s.frame / 50
      case 'studio_bpm': return this.bpm
      case 'studio_beat': return (s.frame / 50 - this.offset) * this.bpm / 60
    }
    if (!(i instanceof Instance)) return undefined
    const f = i.fields, sprite = this.draw.spriteInfo(f.sprite_index)
    switch (name) {
      case 'image_number': return sprite?.frames.length ?? 0
      case 'sprite_width': return (sprite?.width ?? 0) * Math.abs(f.image_xscale)
      case 'sprite_height': return (sprite?.height ?? 0) * Math.abs(f.image_yscale)
      case 'sprite_xoffset': return (sprite?.ox ?? 0) * f.image_xscale
      case 'sprite_yoffset': return (sprite?.oy ?? 0) * f.image_yscale
      case 'bbox_left': return this.box(i).left
      case 'bbox_top': return this.box(i).top
      case 'bbox_right': return this.box(i).right - 1
      case 'bbox_bottom': return this.box(i).bottom - 1
      default: return f[name]
    }
  }
  writeField(i: Struct, name: string, value: Value) {
    if (!(i instanceof Instance)) { i.fields[name] = value; return }
    if (name === 'layer') {
      const layer = this.layer(value)
      if (!layer) throw new Error(`현재 룸에 없는 레이어입니다. ${str(value)}`)
      i.fields.depth = layer.depth
      i.fields.layer = layer.id
      return
    }
    if (name === 'depth') i.fields.layer = this.atDepth(num(value)).id
    if (name === 'room') { this.goto(int(value)); return }
    setField(i, name, value)
  }
  callBuiltin(name: string, args: Value[], self: Struct, other?: Struct) {
    const fn = this.functions[name]
    if (!fn) throw new Error(`미리보기에서 지원하지 않거나 정의되지 않은 함수입니다. ${name}()`)
    return fn(args, self, other)
  }
  accessor(target: Value, kind: 'list' | 'map' | 'grid') { return this.state.data.access(target, kind) }
  log(text: string) {
    this.state.logs.push(`[${this.frame}] ${text.slice(0, 512)}`)
    if (this.state.logs.length > 60) this.state.logs.shift()
  }
  key(set: Set<number>, code: number) {
    return code === 0 ? !set.size : code === 1 ? !!set.size : set.has(code)
  }
  clearKeys() {
    this.state.keys.clear()
    this.state.pressed.clear()
    this.state.released.clear()
    this.state.mouse = this.state.mousePressed = this.state.mouseReleased = 0
  }
  // Studio's T command keeps the current simulation, including custom
  // Step counters, bullets, surfaces and the exact point of death.
  private revive() {
    const s = this.state, last = s.lastPlayer
    if (!last || this.player || !this.of('objGameOver').length) return
    const layer = this.layer(last.layer) ?? this.layer('Player') ?? this.layer('World')
    if (!layer) throw new Error('플레이어를 복원할 레이어가 없습니다.')
    for (const over of this.of('objGameOver')) this.destroy(over)
    this.purge()
    s.lastPlayer = undefined
    for (const id of [this.global.gameOverMusic, this.global.deathSound]) {
      if (typeof id === 'number') s.voices.delete(id)
    }
    const music = this.global.currentMusic
    if (typeof music === 'number') {
      const voice = s.voices.get(music)
      if (voice) {
        voice.paused = false
        if (this.global.musicFading && typeof this.global.currentGain === 'number') {
          voice.fade = undefined
          voice.gain = this.global.currentGain
        }
      }
    }
    if (this.global.musicFading) {
      this.global.musicFading = 0
      for (const world of this.of('objWorld')) world.fields.alarm[0] = -1
    }
    this.create(last.object,last.x,last.y,layer)
  }
  private setInput(input: GmlInput) {
    const s = this.state
    const keys = new Set(input.keys)
    s.pressed = new Set(input.pressed)
    s.released = new Set(input.released)
    for (const key of keys) if (!s.keys.has(key)) s.pressed.add(key)
    for (const key of s.keys) if (!keys.has(key)) s.released.add(key)
    s.keys = keys
    const buttons = input.mouse?.buttons ?? 0
    s.mousePressed = (buttons & ~s.mouse) | (input.mousePressed ?? 0)
    s.mouseReleased = (s.mouse & ~buttons) | (input.mouseReleased ?? 0)
    s.mouse = buttons
    if (input.mouse) {
      s.mouseX = input.mouse.x
      s.mouseY = input.mouse.y
    }
    if (input.invincible !== undefined) this.global.debugNoDeath = Number(input.invincible)
    if (input.showHitbox !== undefined) this.global.debugShowHitbox = Number(input.showHitbox)
    if (input.infiniteJump !== undefined) this.global.debugInfJump = Number(input.infiniteJump)
    if (input.revive) this.revive()
    if (input.teleport && this.player) {
      const p = this.player
      p.fields.x = s.mouseX + s.viewX
      p.fields.y = s.mouseY + s.viewY
      p.box = undefined
    }
  }

  private runTimers() {
    const { timers, frame } = this.state
    if (!timers.size) return
    // Callbacks may add and cancel other callbacks; new ones begin next tick.
    for (const [id,timer] of Array.from(timers)) {
      if (timer.owner instanceof Instance && timer.owner.destroyed) { timers.delete(id); continue }
      if (timer.due > frame + 1e-9 || !timers.has(id)) continue
      if (timer.loop) timer.due += timer.period
      else timers.delete(id)
      this.vm.invoke(timer.callback,timer.owner,[])
    }
  }
  private handleCollisions() {
    for (const i of this.targets(ALL)) {
      if (!alive(i)) continue
      const events = this.classes.get(i.fields.object_index)!.collisions
      if (!events.size) continue
      for (const [type, handler] of events) {
        const candidates = this.targets(type)
        this.vm.spend(candidates.length)
        for (const other of candidates) {
          if (i === other || !alive(i) || !alive(other)) continue
          if (events.size > 1 && this.classes.get(other.fields.object_index)!.ancestry.find(id => events.has(id)) !== type) continue
          if (!overlap(this.box(i), this.box(other), this.vm)) continue
          const f = i.fields
          if (other.fields.solid) {
            f.x = f.xprevious
            f.y = f.yprevious
            i.box = undefined
          }
          this.invoke(i, handler, other)
        }
      }
    }
  }
  private updateAnimation(i: Instance) {
    const f = i.fields, sprite = this.draw.spriteInfo(f.sprite_index)
    if (!sprite?.frames.length || !f.image_speed) return
    const prev = f.image_index
    const next = prev + f.image_speed * sprite.speed
    const wrap = next >= sprite.frames.length || next < 0
    f.image_index = wrap ? (next % sprite.frames.length + sprite.frames.length) % sprite.frames.length : next
    if (Math.floor(prev) !== Math.floor(f.image_index)) i.box = undefined
    if (wrap) this.dispatch(i, 'Other_7')
  }
  private boundary(i: Instance) {
    if (!this.boundaryTypes.has(i.fields.object_index)) return
    const b = this.box(i), r = this.room
    if (b.right <= 0 || b.bottom <= 0 || b.left >= r.width || b.top >= r.height) this.dispatch(i, 'Other_0')
    else if (b.left < 0 || b.top < 0 || b.right > r.width || b.bottom > r.height) this.dispatch(i, 'Other_1')
  }
  tick(input: GmlInput = {}, present = true) {
    const s = this.state
    if (s.ended) return
    this.vm.resetBudget()
    const deaths = this.global.deaths
    s.frame++
    if (s.voices.size) advanceVoices(this)
    this.setInput(input)
    for (const i of this.targets(ALL)) {
      i.fields.xprevious = i.fields.x
      i.fields.yprevious = i.fields.y
    }
    this.emit('Step_1')
    this.runTimers()
    for (const i of this.targets(ALL)) {
      if (!alive(i)) continue
      const alarm = i.fields.alarm
      for (let n = 0; n < 12; n++) {
        const time = alarm[n]
        if (typeof time === 'number' && time >= 0) {
          alarm[n] = time - 1
          if (time === 1) this.dispatch(i, 'Alarm_' + n)
        }
      }
      for (const [type, key, handler] of this.classes.get(i.fields.object_index)!.input) {
        const set = type === 'Keyboard' ? s.keys : type === 'KeyPress' ? s.pressed : s.released
        if (this.key(set, key) && alive(i)) this.invoke(i, handler)
      }
    }
    this.emit('Step_0')
    for (const i of this.targets(ALL)) {
      if (!alive(i)) continue
      advance(i)
      this.boundary(i)
    }
    this.handleCollisions()
    this.emit('Step_2')
    for (const i of this.targets(ALL)) if (alive(i)) this.updateAnimation(i)
    this.particles.update()
    this.purge()
    this.transition()
    const target = this.targets(s.viewTarget)[0]
    if (target) {
      s.viewX = Math.max(0, Math.min(this.room.width - s.viewWidth, target.fields.x - s.viewWidth / 2))
      s.viewY = Math.max(0, Math.min(this.room.height - s.viewHeight, target.fields.y - s.viewHeight / 2))
    }
    this.render(present || s.ended || deaths !== this.global.deaths && !this.player)
  }

  // Draw programs can change GML variables. During a seek only skip raster work,
  // never skip executing the user's Draw events or updating a persistent surface.
  private render(present: boolean) {
    this.draw.begin(present)
    const items = this.targets(ALL).filter(i => truth(i.fields.visible) && this.layer(i.fields.layer)?.visible !== false)
      .sort((a, b) => b.fields.depth - a.fields.depth)
    const pass = (name: string) => this.emit(name,items)
    pass('Draw_76')
    pass('Draw_72')
    const extra = this.particles.drawingOrder()
    for (const depth of this.room.tileDepths) extra.push({ depth, draw: () => this.draw.tiles(depth) })
    extra.sort((a, b) => b.depth - a.depth)
    let next = 0
    const draw = this.handlers.get('Draw_0')
    for (const i of items) {
      while (next < extra.length && extra[next].depth >= i.fields.depth) extra[next++].draw()
      if (!alive(i)) continue
      const handler = draw?.[i.fields.object_index]
      if (handler) this.invoke(i,handler)
      else if (this.draw.active) this.draw.self(i)
    }
    while (next < extra.length) extra[next++].draw()
    pass('Draw_73')
    this.draw.gui()
    pass('Draw_77')
    pass('Draw_74')
    pass('Draw_64')
    pass('Draw_75')
    this.draw.end()
  }
}
