import type { GmlRuntime } from './runtime'
import type { SpriteAsset } from './resources'
import type { Registry } from './builtins'
import type { GmlShader } from '../types/gml'
import { asInstance } from './worldBuiltins.ts'
import { frameOf, Instance, SHADER, SPRITE } from './geometry.ts'
import { type Struct, clamp, DEG, int, num, str, truth } from './values.ts'
import type { Value } from './values'

// A texture is an immutable sprite frame path, a surface id, or null for white.
// Vertex layout is x,y,u,v,packed BGR,alpha. Positions are in room space.
export type Texture = string | number | null
export interface Pipeline {
  target: number
  blend: number
  smooth: boolean
  shader: number
  version: number
  uniforms: Map<number, Map<string, number[]>>
  samplers: Map<number, Map<string, Texture>>
  view: number[]
}
export interface RenderSink {
  readonly supportsShaders?: boolean
  prepare(shaders: GmlShader[]): void
  surface(id: number, w: number, h: number): void
  copy(dst: number, x: number, y: number, src: number, sx: number, sy: number, w: number, h: number): void
  release(id: number): void
  clear(target: number, colour: number, alpha: number): void
  triangles(texture: Texture, vertices: number[], state: Pipeline): void
  measure(text: string, size: number): number
  text(text: string, size: number): { texture: Texture; width: number; height: number }
  flush(): void
}
interface Size { w: number; h: number }
export class DrawState {
  pipeline: Pipeline = { target: 0, blend: 0, smooth: false, shader: -1, version: 0,
    uniforms: new Map(), samplers: new Map(), view: [0, 0, 800, 608] }
  colour = 0xffffff
  alpha = 1
  font = -1
  halign = 0
  valign = 0
  precision = 32
  appDraw = true
  surfaces = new Map<number, Size>([[0, { w: 800, h: 608 }]])
  stack: { target: number; view: number[] }[] = []
  dynamic = new Map<number, { surface: number; info: SpriteAsset }>()
  serial = 1
  handles: { shader: number; name: string }[] = []
  textures = new Map<number, Texture>()
  textureIds = new Map<Texture, number>()
  nextTexture = 1
  primitive: { mode: number; texture: Texture; vertices: number[] } | null = null
}
const unitView = [0, 0, 800, 608]
const white = 0xffffff
export class DrawSystem {
  private rt: GmlRuntime
  private sink?: RenderSink
  private present = false
  state = new DrawState()
  constructor(rt: GmlRuntime, sink?: RenderSink) {
    this.rt = rt
    this.sink = sink
    sink?.prepare(rt.assets.shaders)
  }
  get pipeline() { return this.state.pipeline }
  get active() { return !!this.sink && (this.present || this.pipeline.target > 0) }
  get snapshotSafe() {
    const app = this.size(0)
    return this.state.surfaces.size === 1 && this.state.stack.length === 0 && app.w === 800 && app.h === 608
  }
  begin(present: boolean) {
    this.present = present
    const s = this.rt.state, p = this.pipeline
    p.view = [s.viewX, s.viewY, s.viewWidth, s.viewHeight]
    p.target = 0
    if (this.active) this.sink!.clear(0, this.rt.room.colour, 1)
  }
  gui() {
    const p = this.pipeline
    p.target = -1
    p.view = unitView
    if (!this.active) return
    this.sink!.clear(-1, 0, 1)
    if (this.state.appDraw) {
      const { shader, blend } = p
      p.shader = -1
      p.blend = 0
      this.quad(0, 0, 0, 800, 608, 0, 0, 0, white, 1)
      p.shader = shader
      p.blend = blend
    }
  }
  end() {
    if (this.state.stack.length) throw new Error('surface_set_target 후 surface_reset_target()을 호출하세요.')
    this.sink?.flush()
    this.pipeline.target = 0
  }
  private send(texture: Texture, vertices: number[]) {
    if (!this.active) return
    if (texture !== null && texture === this.pipeline.target) throw new Error('그리는 중인 서피스를 동시에 읽을 수 없습니다.')
    this.rt.vm.spend(vertices.length / 6)
    this.sink!.triangles(texture, vertices, this.pipeline)
  }
  quad(texture: Texture, x: number, y: number, w: number, h: number, ox: number, oy: number, rot: number,
    col: number, alpha: number, u0 = 0, v0 = 0, u1 = 1, v1 = 1, c2 = col, c3 = col, c4 = col) {
    if (!this.active || alpha <= 0 || !w || !h) return
    const cs = Math.cos(rot * DEG), sn = Math.sin(rot * DEG)
    const x1 = x - ox * cs - oy * sn, y1 = y + ox * sn - oy * cs
    const x2 = x1 + w * cs, y2 = y1 - w * sn
    const x3 = x2 + h * sn, y3 = y2 + h * cs
    const x4 = x1 + h * sn, y4 = y1 + h * cs
    this.send(texture, [
      x1,y1,u0,v0,col,alpha, x2,y2,u1,v0,c2,alpha, x3,y3,u1,v1,c3,alpha,
      x1,y1,u0,v0,col,alpha, x3,y3,u1,v1,c3,alpha, x4,y4,u0,v1,c4,alpha,
    ])
  }
  spriteInfo(id: number) { return this.rt.assets.sprites[id - SPRITE] ?? this.state.dynamic.get(id)?.info }
  private source(id: number, sub: number) {
    const sprite = this.rt.assets.sprites[id - SPRITE]
    if (sprite) return { texture: sprite.frames[frameOf(sub, sprite.frames.length)] as Texture,
      w: sprite.width, h: sprite.height, ox: sprite.ox, oy: sprite.oy }
    const d = this.state.dynamic.get(id)
    if (d) return { texture: d.surface as Texture, ...this.size(d.surface), ox: d.info.ox, oy: d.info.oy }
  }
  sprite(id: number, sub: number, x: number, y: number, sx = 1, sy = 1, rot = 0, col = white, alpha = 1) {
    if (!this.active || id < 0) return
    const tex = this.source(id, sub)
    if (tex) this.quad(tex.texture, x, y, tex.w * sx, tex.h * sy, tex.ox * sx, tex.oy * sy, rot, col, alpha)
  }
  self(i: Instance) {
    const f = i.fields
    this.sprite(f.sprite_index, f.image_index, f.x, f.y, f.image_xscale, f.image_yscale, f.image_angle, f.image_blend, f.image_alpha)
  }
  tiles(depth: number) {
    if (!this.active) return
    const src = this.source(this.rt.id('sprAllTiles'), 0)
    if (!src) return
    for (const tile of this.rt.room.tiles) {
      if (tile.depth !== depth) continue
      const x = tile.tile * 32 % src.w, y = Math.floor(tile.tile * 32 / src.w) * 32
      this.quad(src.texture, tile.x, tile.y, 32, 32, 0, 0, 0, white, 1, x / src.w, y / src.h, (x + 32) / src.w, (y + 32) / src.h)
    }
  }
  private size(id: number) {
    const size = this.state.surfaces.get(id)
    if (!size) throw new Error(`서피스 ${id}이(가) 존재하지 않습니다.`)
    return size
  }
  private allocateSurface(id: number, w: number, h: number) {
    const s = this.state
    let pixels = w * h
    for (const [key, item] of s.surfaces) if (key !== id) pixels += item.w * item.h
    if (!(w > 0 && w <= 4096 && h > 0 && h <= 4096) || pixels > 20_000_000 || (!s.surfaces.has(id) && s.surfaces.size >= 64)) {
      throw new Error('서피스 크기 또는 개수 한도를 초과했습니다.')
    }
    this.rt.vm.spend(1 + Math.ceil(w * h / 128))
    this.sink?.surface(id, w, h)
    s.surfaces.set(id, { w, h })
  }
  private createSurface(w: number, h: number) {
    const id = this.state.serial++
    this.allocateSurface(id, w, h)
    return id
  }
  private resize(id: number, w: number, h: number) {
    this.size(id)
    const s = this.state
    if (id !== 0 && this.pipeline.target === id || s.stack.some(t => t.target === id)) {
      throw new Error('사용 중인 서피스의 크기는 변경할 수 없습니다.')
    }
    this.allocateSurface(id, w, h)
    return undefined
  }
  // Coordinates in both buffers are local pixels. Clip each edge once before
  // calling either backend, so transparent texels replace the destination too.
  private copy(dst: number, x: number, y: number, src: number, sx = 0, sy = 0, width?: number, height?: number) {
    const from = this.size(src), to = this.size(dst)
    if (dst === src) throw new Error('복사할 원본과 대상 서피스를 다르게 지정하세요.')
    const left = Math.max(0, -x, -sx), top = Math.max(0, -y, -sy)
    const w = Math.min(width ?? from.w, from.w - sx, to.w - x) - left
    const h = Math.min(height ?? from.h, from.h - sy, to.h - y) - top
    if (w > 0 && h > 0) {
      this.rt.vm.spend(1 + Math.ceil(w * h / 128))
      this.sink?.copy(dst, x + left, y + top, src, sx + left, sy + top, w, h)
    }
    return undefined
  }
  private setTarget(id: number) {
    const size = this.size(id), s = this.state, p = this.pipeline
    if (s.stack.length >= 16) throw new Error('서피스 타깃 중첩 한도를 초과했습니다.')
    s.stack.push({ target: p.target, view: p.view })
    p.target = id
    p.view = [0, 0, size.w, size.h]
    return 1
  }
  private resetTarget() {
    const prev = this.state.stack.pop()
    if (!prev) return 0
    Object.assign(this.pipeline, prev)
    return 1
  }
  private release(id: number) {
    if (id === 0 || this.pipeline.target === id || this.state.stack.some(t => t.target === id)) throw new Error('활성 서피스를 해제할 수 없습니다.')
    this.sink?.release(id)
    const s = this.state
    s.surfaces.delete(id)
    const handle = s.textureIds.get(id)
    if (handle !== undefined) {
      s.textures.delete(handle)
      s.textureIds.delete(id)
      for (const samplers of s.pipeline.samplers.values()) {
        for (const [name, texture] of samplers) if (texture === id) samplers.delete(name)
      }
    }
    return undefined
  }

  private line(x1: number, y1: number, x2: number, y2: number, w: number, c1: number, c2: number, alpha = this.state.alpha) {
    const dx = x2 - x1, dy = y2 - y1
    this.quad(null, x1, y1, Math.hypot(dx, dy), w, 0, w / 2, -Math.atan2(dy, dx) / DEG, c1, alpha, 0, 0, 1, 1, c2, c2, c1)
  }
  private ellipse(x: number, y: number, w: number, h: number, outline: boolean, inner: number, outer: number) {
    if (!this.active) return
    const vertices: number[] = [], a = this.state.alpha, n = this.state.precision
    let prevX = x + w, prevY = y
    for (let i = 1; i <= n; i++) {
      const angle = i * 2 * Math.PI / n
      const px = x + w * Math.cos(angle), py = y + h * Math.sin(angle)
      if (outline) this.line(prevX, prevY, px, py, 1, outer, outer)
      else vertices.push(x,y,0.5,0.5,inner,a, prevX,prevY,0,0,outer,a, px,py,1,1,outer,a)
      prevX = px
      prevY = py
    }
    if (!outline) this.send(null, vertices)
  }
  private fontSize() {
    return Number(this.rt.assetNames.get(this.state.font)?.match(/\d+$/)?.[0] ?? 12) * 4 / 3
  }
  private measure(text: string) {
    const size = this.fontSize()
    return this.sink?.measure(text, size) ?? text.length * size * 0.6
  }
  private text(a: Value[], transformed = false) {
    if (!this.active || !this.sink) return undefined
    const t = str(a[2])
    if (!t) return undefined
    const tex = this.sink.text(t.slice(0, 8192), this.fontSize())
    const w = tex.width * (transformed ? num(a[3]) : 1), h = tex.height * (transformed ? num(a[4]) : 1)
    this.quad(tex.texture, num(a[0]), num(a[1]), w, h, w * this.state.halign / 2, h * this.state.valign / 2,
      transformed ? num(a[5]) : 0, this.state.colour, this.state.alpha)
    return undefined
  }
  private handle(a: Value[]) {
    const shader = int(a[0]), name = str(a[1])
    const list = this.state.handles
    const item = this.rt.assets.shaders[shader - SHADER]
    if (!item || !(item.vertex + '\n' + item.fragment).includes(name)) return -1
    const index = list.findIndex(h => h.shader === shader && h.name === name)
    if (index >= 0) return index
    if (list.length >= 2048) throw new Error('셰이더 uniform 한도를 넘었습니다.')
    return list.push({ shader, name }) - 1
  }
  private uniform(a: Value[]) {
    const p = this.pipeline, h = this.state.handles[int(a[0])]
    if (!h) return undefined
    const data = Array.isArray(a[1]) ? a[1] : a.slice(1)
    if (data.length > 4096) throw new Error('uniform 배열이 너무 깁니다.')
    this.sink?.flush()
    if (!p.uniforms.has(h.shader)) p.uniforms.set(h.shader, new Map())
    p.uniforms.get(h.shader)!.set(h.name, data.map(num))
    p.version++
    return undefined
  }
  private textureHandle(texture: Texture) {
    if (texture === null) return -1
    const s = this.state, existing = s.textureIds.get(texture)
    if (existing !== undefined) return existing
    if (s.textures.size >= 4096) throw new Error('텍스처 한도를 넘었습니다.')
    const id = s.nextTexture++
    s.textures.set(id, texture)
    s.textureIds.set(texture, id)
    return id
  }
  private texture(handle: Value) {
    const texture = this.state.textures.get(int(handle))
    if (texture == null) throw new Error('존재하지 않거나 해제된 텍스처입니다.')
    return texture
  }
  private textureSize(handle: Value) {
    const texture = this.texture(handle)
    if (typeof texture === 'number') return this.size(texture)
    const sprite = this.rt.assets.sprites.find(sp => sp.frames.includes(texture))
    if (!sprite) throw new Error('스프라이트 텍스처를 찾을 수 없습니다.')
    return { w: sprite.width, h: sprite.height }
  }
  private finishPrimitive() {
    const p = this.state.primitive
    if (!p) throw new Error('draw_primitive_begin이 필요합니다.')
    this.state.primitive = null
    const v = p.vertices
    const vertex = (i: number) => v.slice(i * 6, i * 6 + 6)
    const n = Math.floor(v.length / 6)
    if (p.mode === 1) {
      for (let i = 0; i < n; i++) {
        const [x,y,,,c,a] = vertex(i)
        this.quad(null, x, y, 1, 1, 0, 0, 0, c, a)
      }
    } else if (p.mode === 2 || p.mode === 3) {
      for (let i = 1; i < n; i += p.mode === 2 ? 2 : 1) {
        const [x,y,,,c,a] = vertex(i - 1), [x2,y2,,,c2] = vertex(i)
        this.line(x, y, x2, y2, 1, c, c2, a)
      }
    } else {
      const result: number[] = []
      for (let i = 2; i < n; i += p.mode === 4 ? 3 : 1) {
        result.push(...vertex(p.mode === 6 ? 0 : i - 2), ...vertex(i - 1), ...vertex(i))
      }
      this.send(p.texture, result)
    }
    return undefined
  }
  builtins(): Registry {
    const s = this.state, p = s.pipeline
    const apply = (fn: (a: Value[]) => void) => (a: Value[]) => { fn(a); return undefined }
    const src = (i: Value, self: Struct) => num(i) < 0 ? num(self.fields.image_index ?? 0) : num(i)
    const rectangle = (a: Value[], gradient = false) => {
      const x = num(a[0]), y = num(a[1]), x2 = num(a[2]), y2 = num(a[3])
      const [a1, a2, a3, a4] = gradient ? a.slice(4, 8).map(int) : [s.colour, s.colour, s.colour, s.colour]
      if (truth(a[gradient ? 8 : 4])) {
        this.line(x,y,x2,y,1,a1,a2)
        this.line(x2,y,x2,y2,1,a2,a3)
        this.line(x2,y2,x,y2,1,a3,a4)
        this.line(x,y2,x,y,1,a4,a1)
      } else this.quad(null,x,y,x2-x,y2-y,0,0,0,a1,s.alpha,0,0,1,1,a2,a3,a4)
    }
    const part = (surface: boolean, ext: boolean) => (a: Value[], self: Struct) => {
      const id = int(a[0]), start = surface ? 1 : 2
      const tex = surface ? { ...this.size(id), texture: id } : this.source(id, src(a[1], self))
      if (!tex) return undefined
      const [l, t, w, h, x, y] = a.slice(start, start + 6).map(num)
      this.quad(tex.texture, x, y, w * (ext ? num(a[start + 6]) : 1), h * (ext ? num(a[start + 7]) : 1),
        0, 0, 0, ext ? int(a[start + 8]) : white, ext ? num(a[start + 9]) : s.alpha, l / tex.w, t / tex.h, (l + w) / tex.w, (t + h) / tex.h)
      return undefined
    }
    const vertex = (tex: boolean, col: boolean) => apply(a => {
      const i = tex ? 4 : 2
      const v = s.primitive?.vertices
      if (!v || v.length > 393216) throw new Error('프리미티브 시작 또는 정점 개수를 확인하세요.')
      v.push(num(a[0]), num(a[1]), tex ? num(a[2]) : 0, tex ? num(a[3]) : 0, col ? int(a[i]) : s.colour, col ? num(a[i + 1]) : s.alpha)
    })
    const api: Registry = {
      draw_set_colour: apply(a => { s.colour = int(a[0]) }),
      draw_set_alpha: apply(a => { s.alpha = clamp(num(a[0]), 0, 1) }),
      draw_get_colour: () => s.colour,
      draw_get_alpha: () => s.alpha,
      draw_clear: apply(a => { if (this.active) this.sink!.clear(p.target, int(a[0]), 1) }),
      draw_clear_alpha: apply(a => { if (this.active) this.sink!.clear(p.target, int(a[0]), num(a[1])) }),
      draw_self: (_, self) => { this.self(asInstance(self)); return undefined },
      draw_sprite: (a, self) => {
        this.sprite(int(a[0]), src(a[1], self), num(a[2]), num(a[3]), 1, 1, 0, white, s.alpha)
        return undefined
      },
      draw_sprite_ext: (a, self) => {
        this.sprite(int(a[0]), src(a[1], self), num(a[2]), num(a[3]), num(a[4]), num(a[5]), num(a[6]), int(a[7]), num(a[8]))
        return undefined
      },
      draw_sprite_stretched: (a, self) => {
        const tex = this.source(int(a[0]), src(a[1], self))
        if (tex) this.quad(tex.texture, num(a[2]), num(a[3]), num(a[4]), num(a[5]), 0, 0, 0, white, s.alpha)
        return undefined
      },
      draw_sprite_part: part(false, false),
      draw_sprite_part_ext: part(false, true),
      draw_set_font: apply(a => { s.font = int(a[0]) }),
      draw_set_valign: apply(a => { s.valign = int(a[0]) }),
      draw_set_halign: apply(a => { s.halign = int(a[0]) }),
      draw_get_font: () => s.font, draw_get_valign: () => s.valign, draw_get_halign: () => s.halign,
      draw_text: a => this.text(a),
      draw_text_transformed: a => this.text(a, true),
      string_width: a => this.measure(str(a[0])),
      string_height: a => Math.ceil(this.fontSize() * 1.2) * str(a[0]).split('\n').length,
      draw_point: apply(a => this.quad(null, num(a[0]), num(a[1]), 1, 1, 0, 0, 0, s.colour, s.alpha)),
      draw_line: apply(a => this.line(num(a[0]), num(a[1]), num(a[2]), num(a[3]), 1, s.colour, s.colour)),
      draw_line_width: apply(a => this.line(num(a[0]), num(a[1]), num(a[2]), num(a[3]), num(a[4]), s.colour, s.colour)),
      draw_line_colour: apply(a => this.line(num(a[0]), num(a[1]), num(a[2]), num(a[3]), 1, int(a[4]), int(a[5]))),
      draw_line_width_colour: apply(a => this.line(num(a[0]), num(a[1]), num(a[2]), num(a[3]), num(a[4]), int(a[5]), int(a[6]))),
      draw_rectangle: apply(a => rectangle(a)),
      draw_rectangle_colour: apply(a => rectangle(a, true)),
      draw_set_circle_precision: apply(a => { s.precision = clamp(int(a[0]), 4, 256) }),
      draw_circle: apply(a => this.ellipse(num(a[0]), num(a[1]), num(a[2]), num(a[2]), truth(a[3]), s.colour, s.colour)),
      draw_circle_colour: apply(a => this.ellipse(num(a[0]), num(a[1]), num(a[2]), num(a[2]), truth(a[5]), int(a[3]), int(a[4]))),
      draw_ellipse: apply(a => {
        const [x,y,x2,y2] = a.slice(0,4).map(num)
        this.ellipse((x+x2)/2,(y+y2)/2,(x2-x)/2,(y2-y)/2,truth(a[4]),s.colour,s.colour)
      }),
      draw_triangle: apply(a => {
        const [x,y,u,v,l,t] = a.slice(0,6).map(num), c = s.colour, k = s.alpha
        if (truth(a[6])) {
          this.line(x,y,u,v,1,c,c)
          this.line(u,v,l,t,1,c,c)
          this.line(l,t,x,y,1,c,c)
        } else this.send(null, [x,y,0,0,c,k, u,v,0,0,c,k, l,t,0,0,c,k])
      }),
      draw_primitive_begin: apply(a => { s.primitive = { mode: int(a[0]), texture: null, vertices: [] } }),
      draw_primitive_begin_texture: apply(a => { s.primitive = { mode: int(a[0]), texture: this.texture(a[1]), vertices: [] } }),
      draw_primitive_end: () => this.finishPrimitive(),
      draw_vertex: vertex(false, false), draw_vertex_colour: vertex(false, true),
      draw_vertex_texture: vertex(true, false), draw_vertex_texture_colour: vertex(true, true),
      gpu_set_texfilter: apply(a => { p.smooth = truth(a[0]) }),
      gpu_get_texfilter: () => Number(p.smooth),
      gpu_set_blendmode: apply(a => { p.blend = int(a[0]) }),
      gpu_get_blendmode: () => p.blend,
      gpu_set_blendmode_ext: apply(a => { p.blend = 1000 + int(a[0]) * 32 + int(a[1]) }),
      application_surface_draw_enable: apply(a => { s.appDraw = truth(a[0]) }),
      application_surface_is_enabled: () => 1,
      surface_create: a => this.createSurface(int(a[0]), int(a[1])),
      surface_exists: a => Number(s.surfaces.has(int(a[0]))),
      surface_free: a => this.release(int(a[0])),
      surface_resize: a => this.resize(int(a[0]), int(a[1]), int(a[2])),
      surface_copy: a => this.copy(int(a[0]), int(a[1]), int(a[2]), int(a[3])),
      surface_copy_part: a => this.copy(int(a[0]), int(a[1]), int(a[2]), int(a[3]), int(a[4]), int(a[5]), int(a[6]), int(a[7])),
      surface_get_width: a => this.size(int(a[0])).w,
      surface_get_height: a => this.size(int(a[0])).h,
      surface_get_texture: a => s.surfaces.has(int(a[0])) ? this.textureHandle(int(a[0])) : -1,
      // Studio uploads untrimmed frames as individual textures, with full UVs.
      texture_get_width: a => { this.texture(a[0]); return 1 },
      texture_get_height: a => { this.texture(a[0]); return 1 },
      texture_get_uvs: a => { this.texture(a[0]); return [0, 0, 1, 1] },
      texture_get_texel_width: a => 1 / this.textureSize(a[0]).w,
      texture_get_texel_height: a => 1 / this.textureSize(a[0]).h,
      sprite_get_uvs: a => this.source(int(a[0]), num(a[1])) ? [0, 0, 1, 1, 0, 0, 1, 1] : [],
      surface_set_target: a => this.setTarget(int(a[0])),
      surface_reset_target: () => this.resetTarget(),
      surface_get_target: () => p.target,
      draw_surface: apply(a => {
        const id = int(a[0]), size = this.size(id)
        this.quad(id,num(a[1]),num(a[2]),size.w,size.h,0,0,0,white,s.alpha)
      }),
      draw_surface_ext: apply(a => {
        const id = int(a[0]), size = this.size(id)
        this.quad(id,num(a[1]),num(a[2]),size.w*num(a[3]),size.h*num(a[4]),0,0,num(a[5]),int(a[6]),num(a[7]))
      }),
      draw_surface_stretched: apply(a => this.quad(int(a[0]),num(a[1]),num(a[2]),num(a[3]),num(a[4]),0,0,0,white,s.alpha)),
      draw_surface_part: part(true, false), draw_surface_part_ext: part(true, true),
      sprite_get_texture: a => this.textureHandle(this.source(int(a[0]), num(a[1]))?.texture ?? null),
      sprite_create_from_surface: a => {
        const source = int(a[0])
        const x = int(a[1]), y = int(a[2]), width = int(a[3]), height = int(a[4])
        const surface = this.createSurface(width, height)
        this.copy(surface, 0, 0, source, x, y, width, height)
        const id = 500_000_000 + surface
        s.dynamic.set(id, { surface, info: {
          name: 'sprite_' + id, width, height, ox: num(a[7]), oy: num(a[8]),
          left: 0, right: width - 1, top: 0, bottom: height - 1,
          frames: ['surface:' + surface], speed: 1, kind: 1, tolerance: 0,
        } })
        return id
      },
      sprite_delete: apply(a => {
        const id = int(a[0]), d = s.dynamic.get(id)
        if (!d) return
        this.release(d.surface)
        s.dynamic.delete(id)
        for (const i of this.rt.state.instances.values()) {
          if (i.fields.sprite_index === id || i.fields.mask_index === id) i.box = undefined
        }
      }),
      shaders_are_supported: () => Number(this.sink?.supportsShaders !== false),
      shader_is_compiled: a => Number(this.sink?.supportsShaders !== false && !!this.rt.assets.shaders[int(a[0]) - SHADER]),
      shader_set: apply(a => {
        const id = int(a[0])
        if (!this.rt.assets.shaders[id - SHADER]) throw new Error('셰이더가 없습니다.')
        if (this.sink?.supportsShaders === false) throw new Error('셰이더를 실행하려면 WebGL 2와 하드웨어 가속이 필요합니다.')
        p.shader = id
      }),
      shader_reset: apply(() => { p.shader = -1 }),
      shader_current: () => p.shader,
      shader_get_uniform: a => this.handle(a),
      shader_get_sampler_index: a => this.handle(a),
      shader_set_uniform_f: a => this.uniform(a), shader_set_uniform_i: a => this.uniform(a),
      shader_set_uniform_f_array: a => this.uniform(a), shader_set_uniform_i_array: a => this.uniform(a),
      shader_set_uniform_matrix: a => this.uniform(a),
      texture_set_stage: apply(a => {
        const handle = s.handles[int(a[0])]
        if (!handle) return
        this.sink?.flush()
        if (!p.samplers.has(handle.shader)) p.samplers.set(handle.shader, new Map())
        p.samplers.get(handle.shader)!.set(handle.name, this.texture(a[1]))
        p.version++
      }),
    }
    for (const key of Object.keys(api)) if (key.includes('colour')) api[key.replace('colour', 'color')] = api[key]
    return api
  }
}
