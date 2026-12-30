import type { GmlShader } from '../types/gml'
import type { Pipeline, RenderSink, Texture } from './drawing'
import type { GmlPack } from './resources'
import { GmlFault } from './values.ts'
import { createBuiltinTextureCanvas } from './particleTextures.ts'
import { shaderPath } from './paths.ts'
import { SHADER } from './geometry.ts'
import { injectFragmentPreamble, injectVertexPreamble } from './shaderPreamble.ts'
import { newShader } from './defaults.ts'

const defaultVertex = newShader('').vertex
const defaultFragment = `varying vec2 v_vTexcoord;
varying vec4 v_vColour;
void main() { gl_FragColor = v_vColour * texture2D(gm_BaseTexture, v_vTexcoord); }`
type Picture = OffscreenCanvas | ImageBitmap
export interface PreviewRenderer extends RenderSink {
  readonly backend: string
  canvas: OffscreenCanvas
  resetSurfaces(): void
  dispose(): void
}
export async function loadImages(pack: GmlPack) {
  const images = new Map<string, Picture>()
  await Promise.all(pack.assets.sprites.flatMap(s => s.frames).map(async path => {
    const blob = new Blob([pack.files[path].slice()], { type: 'image/png' })
    const img = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
    images.set(path, img)
  }))
  return images
}

export class Textures {
  private images: Map<string, Picture>
  private measureCtx = new OffscreenCanvas(1, 1).getContext('2d')!
  private textCache = new Map<string, OffscreenCanvas>()
  private textPixels = 0
  private onEvict: (key: string) => void
  constructor(images: Map<string, Picture>, onEvict: (key: string) => void) {
    this.images = images
    this.onEvict = onEvict
  }
  image(path: string): Picture | undefined {
    if (path.startsWith('particle:')) return createBuiltinTextureCanvas(Number(path.slice(9)))
    return this.images.get(path) ?? this.textCache.get(path)
  }
  private font(size: number) { return 'bold ' + size + 'px Arial, "Malgun Gothic", sans-serif' }
  measure(text: string, size: number) {
    this.measureCtx.font = this.font(size)
    let width = 0
    for (const line of text.slice(0, 8192).split('\n')) width = Math.max(width, this.measureCtx.measureText(line).width)
    return Math.ceil(width)
  }
  text(value: string, size: number) {
    const texture = 'text:' + size + ':' + value
    const prev = this.textCache.get(texture)
    if (prev) return { texture, width: prev.width, height: prev.height }
    const lines = value.split('\n'), h = Math.ceil(size * 1.2)
    const width = Math.min(4096, Math.max(1, this.measure(value, size) + 2))
    const height = Math.min(2048, h * lines.length)
    const canvas = new OffscreenCanvas(width, height)
    const ctx = canvas.getContext('2d')!
    ctx.font = this.font(size)
    ctx.fillStyle = '#fff'
    ctx.textBaseline = 'middle'
    for (let n = 0; n * h < height; n++) ctx.fillText(lines[n], 1, (n + 0.5) * h)
    while (this.textCache.size && (this.textCache.size > 120 || this.textPixels + width * height > 4_000_000)) {
      const [key, image] = this.textCache.entries().next().value!
      this.onEvict(key)
      this.textCache.delete(key)
      this.textPixels -= image.width * image.height
    }
    this.textCache.set(texture, canvas)
    this.textPixels += width * height
    return { texture, width, height }
  }
}
type GL = WebGL2RenderingContext
interface ShaderProgram {
  program: WebGLProgram
  matrix: WebGLUniformLocation | null
  attributes: number[]
  uniforms: Map<string, { location: WebGLUniformLocation; type: number; size: number }>
}
interface Framebuffer {
  texture: WebGLTexture
  fbo: WebGLFramebuffer
  width: number
  height: number
}

function compile(gl: GL, shader: GmlShader): ShaderProgram {
  const program = gl.createProgram()!
  const units: WebGLShader[] = []
  try {
    for (const stage of ['vertex', 'fragment'] as const) {
      const source = shader[stage]
      const fragment = stage === 'fragment'
      const file = { path: shaderPath(shader.name, stage), text: source }
      const clean = source.replace(/^\s*#version\s+.*$/m, '')
      const converted = fragment ? injectFragmentPreamble(clean) : injectVertexPreamble(clean)
      const preamble = fragment
        ? '#define varying in\nout mediump vec4 _studioColor;\n#define gl_FragColor _studioColor\n'
        : '#define attribute in\n#define varying out\n'
      const code = '#version 300 es\n#define texture2D texture\n#define textureCube texture\n' + preamble + converted.source
      const unit = gl.createShader(fragment ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER)!
      units.push(unit)
      gl.shaderSource(unit, code)
      gl.compileShader(unit)
      if (!gl.getShaderParameter(unit, gl.COMPILE_STATUS)) {
        const msg = gl.getShaderInfoLog(unit) || 'GLSL 컴파일 실패'
        const match = /ERROR:\s*\d+:(\d+):\s*(.+)/.exec(msg)
        const line = Math.max(1, Number(match?.[1] ?? 1) - converted.injectedLines - 3 - (fragment ? 3 : 2))
        const offset = source.split('\n').slice(0, line - 1).reduce((sum, l) => sum + l.length + 1, 0)
        throw new GmlFault(file, offset, (match?.[2] ?? msg).slice(0, 600))
      }
      gl.attachShader(program, unit)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new GmlFault({ path: shaderPath(shader.name, 'fragment'), text: shader.fragment }, 0,
        gl.getProgramInfoLog(program)?.slice(0, 600) || '셰이더 연결 실패')
    }
    const uniforms: ShaderProgram['uniforms'] = new Map()
    for (let n = 0; n < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); n++) {
      const u = gl.getActiveUniform(program, n)!
      const location = gl.getUniformLocation(program, u.name)
      if (location) uniforms.set(u.name.replace(/\[0\]$/, ''), { location, type: u.type, size: u.size })
    }
    return {
      program, matrix: gl.getUniformLocation(program, 'gm_Matrices[0]'), uniforms,
      attributes: ['in_Position', 'in_TextureCoord', 'in_Colour', 'in_Normal'].map(name => gl.getAttribLocation(program, name)),
    }
  } catch (err) {
    gl.deleteProgram(program)
    throw err
  } finally { for (const unit of units) gl.deleteShader(unit) }
}

const identity = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]
const matrices = new Float32Array(16*5)
function matrixData(view: number[], screen: boolean) {
  const [x,y,w,h] = view
  const sign = screen ? -1 : 1
  const camera = [1,0,0,0, 0,1,0,0, 0,0,1,0, -x,-y,0,1]
  const projection = [2/w,0,0,0, 0,sign*2/h,0,0, 0,0,1,0, -1,-sign,0,1]
  matrices.set(camera, 0)
  matrices.set(projection, 16)
  matrices.set(identity, 32)
  matrices.set(camera, 48)
  matrices.set(projection, 64)
  matrices[76] -= x * 2/w
  matrices[77] -= sign * y * 2/h
  return matrices
}
function uniformWidth(gl: GL, type: number) {
  switch (type) {
    case gl.FLOAT_VEC2: case gl.BOOL_VEC2: case gl.INT_VEC2: return 2
    case gl.FLOAT_VEC3: case gl.BOOL_VEC3: case gl.INT_VEC3: return 3
    case gl.FLOAT_VEC4: case gl.BOOL_VEC4: case gl.INT_VEC4: case gl.FLOAT_MAT2: return 4
    case gl.FLOAT_MAT3: return 9
    case gl.FLOAT_MAT4: return 16
    default: return 1
  }
}

function setUniform(gl: GL, loc: WebGLUniformLocation, type: number, data: number[]) {
  switch (type) {
    case gl.FLOAT: gl.uniform1fv(loc, data); break
    case gl.FLOAT_VEC2: gl.uniform2fv(loc, data); break
    case gl.FLOAT_VEC3: gl.uniform3fv(loc, data); break
    case gl.FLOAT_VEC4: gl.uniform4fv(loc, data); break
    case gl.BOOL: case gl.INT: gl.uniform1iv(loc, data); break
    case gl.BOOL_VEC2: case gl.INT_VEC2: gl.uniform2iv(loc, data); break
    case gl.BOOL_VEC3: case gl.INT_VEC3: gl.uniform3iv(loc, data); break
    case gl.BOOL_VEC4: case gl.INT_VEC4: gl.uniform4iv(loc, data); break
    case gl.FLOAT_MAT2: gl.uniformMatrix2fv(loc, false, data); break
    case gl.FLOAT_MAT3: gl.uniformMatrix3fv(loc, false, data); break
    case gl.FLOAT_MAT4: gl.uniformMatrix4fv(loc, false, data); break
  }
}
export class WebRenderer implements PreviewRenderer {
  readonly backend = 'WebGL 2'
  readonly canvas: OffscreenCanvas
  private gl: GL
  private cache: Textures
  private textures = new Map<Texture, WebGLTexture>()
  private surfaces = new Map<number, Framebuffer>()
  private programs = new Map<number, ShaderProgram>()
  private previous: GmlShader[] = []
  private defaultProgram: ShaderProgram
  private buffer: WebGLBuffer
  private data = new Float32Array(4096 * 6 * 8)
  private used = 0
  private queued?: Pipeline
  private texture: Texture = null
  private supportedSamplers: number

  constructor(canvas: OffscreenCanvas, gl: GL, images: Map<string, Picture>) {
    this.canvas = canvas
    this.gl = gl
    this.cache = new Textures(images, key => {
      this.flush()
      gl.deleteTexture(this.textures.get(key)!)
      this.textures.delete(key)
    })
    this.supportedSamplers = gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS)
    this.defaultProgram = compile(gl, { name: 'Default', vertex: defaultVertex, fragment: defaultFragment })
    this.buffer = gl.createBuffer()!
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW)
    gl.enable(gl.BLEND)
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    this.resetSurfaces()
  }
  text(value: string, size: number) { return this.cache.text(value, size) }
  measure(value: string, size: number) { return this.cache.measure(value, size) }
  prepare(shaders: GmlShader[]) {
    this.flush()
    const next = new Map<number, ShaderProgram>()
    const created: ShaderProgram[] = []
    try {
      shaders.forEach((shader, i) => {
        const prev = this.previous[i], id = i + SHADER
        if (prev?.vertex === shader.vertex && prev?.fragment === shader.fragment) next.set(id, this.programs.get(id)!)
        else {
          const compiled = compile(this.gl, shader)
          created.push(compiled)
          next.set(id, compiled)
        }
      })
    } catch (err) {
      for (const p of created) this.gl.deleteProgram(p.program)
      throw err
    }
    for (const [id, p] of this.programs) if (next.get(id) !== p) this.gl.deleteProgram(p.program)
    this.programs = next
    this.previous = shaders
    this.resetSurfaces()
  }
  private allocate() {
    const gl = this.gl
    const texture = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    return texture
  }
  private bindTexture(texture: Texture, smooth: boolean, index: number) {
    const gl = this.gl
    gl.activeTexture(gl.TEXTURE0 + index)
    let tex = this.textures.get(texture)
    if (!tex) {
      if (typeof texture === 'number') throw new Error(`존재하지 않는 텍스처입니다. ${texture}`)
      tex = this.allocate()
      const img = texture && this.cache.image(texture)
      if (img) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img)
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255,255,255,255]))
      this.textures.set(texture, tex)
    }
    gl.bindTexture(gl.TEXTURE_2D, tex)
    const filter = smooth ? gl.LINEAR : gl.NEAREST
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter)
  }
  surface(id: number, width: number, height: number) {
    this.flush()
    const gl = this.gl
    if (this.surfaces.has(id)) this.release(id)
    const texture = this.allocate()
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    const fbo = gl.createFramebuffer()!
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteFramebuffer(fbo)
      gl.deleteTexture(texture)
      throw new Error('WebGL 서피스를 생성할 수 없습니다.')
    }
    this.surfaces.set(id, { texture, fbo, width, height })
    this.textures.set(id, texture)
    this.clear(id, 0, 0)
  }
  copy(dst: number, x: number, y: number, src: number, sx: number, sy: number, w: number, h: number) {
    this.flush()
    const gl = this.gl
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.surfaces.get(src)!.fbo)
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.surfaces.get(dst)!.fbo)
    gl.blitFramebuffer(sx, sy, sx + w, sy + h, x, y, x + w, y + h, gl.COLOR_BUFFER_BIT, gl.NEAREST)
  }
  release(id: number) {
    this.flush()
    const s = this.surfaces.get(id)
    if (!s) return
    this.gl.deleteTexture(s.texture)
    this.gl.deleteFramebuffer(s.fbo)
    this.textures.delete(id)
    this.surfaces.delete(id)
  }
  resetSurfaces() {
    // Reusing a linked shader must not retain values from a later frame
    // after an edit, restart, or seek to a point before its first assignment.
    this.flush()
    const gl = this.gl
    for (const p of this.programs.values()) {
      gl.useProgram(p.program)
      for (const [name,{ location,type,size }] of p.uniforms) {
        if (name === 'gm_Matrices' || name === 'gm_BaseTexture') continue
        if (type === gl.SAMPLER_2D) gl.uniform1iv(location,new Int32Array(size))
        else setUniform(gl,location,type,new Array(uniformWidth(gl,type) * size).fill(0))
      }
    }
    for (const id of this.surfaces.keys()) this.release(id)
    this.surface(0, 800, 608)
  }
  private bindTarget(id: number) {
    const gl = this.gl, s = this.surfaces.get(id)
    gl.bindFramebuffer(gl.FRAMEBUFFER, s?.fbo ?? null)
    gl.viewport(0, 0, s?.width ?? 800, s?.height ?? 608)
  }
  clear(target: number, colour: number, alpha: number) {
    this.flush()
    this.bindTarget(target)
    const gl = this.gl
    gl.clearColor((colour&255)/255, (colour>>8&255)/255, (colour>>16&255)/255, alpha)
    gl.clear(gl.COLOR_BUFFER_BIT)
  }
  private blend(mode: number) {
    const gl = this.gl
    gl.blendEquationSeparate(mode === 3 ? gl.FUNC_REVERSE_SUBTRACT : mode === 2 ? gl.MAX : gl.FUNC_ADD, gl.FUNC_ADD)
    if (mode >= 1000) {
      const factors = [gl.ZERO, gl.ZERO, gl.ONE, gl.SRC_COLOR, gl.ONE_MINUS_SRC_COLOR, gl.SRC_ALPHA,
        gl.ONE_MINUS_SRC_ALPHA, gl.DST_ALPHA, gl.ONE_MINUS_DST_ALPHA, gl.DST_COLOR, gl.ONE_MINUS_DST_COLOR, gl.SRC_ALPHA_SATURATE]
      gl.blendFunc(factors[(mode-1000)>>5] ?? gl.SRC_ALPHA, factors[(mode-1000)%32] ?? gl.ONE_MINUS_SRC_ALPHA)
    } else {
      gl.blendFuncSeparate(gl.SRC_ALPHA, mode ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    }
  }
  triangles(texture: Texture, vertices: number[], state: Pipeline) {
    if (vertices.length % 18 !== 0) throw new Error('삼각형 정점 수가 올바르지 않습니다.')
    const q = this.queued
    if (q && (texture !== this.texture || q.target !== state.target || q.shader !== state.shader ||
        q.smooth !== state.smooth || q.blend !== state.blend || q.version !== state.version || q.view !== state.view)) this.flush()
    for (let i = 0; i < vertices.length; i += 6) {
      if (this.used >= this.data.length) this.flush()
      if (!this.used) {
        this.texture = texture
        this.queued = { ...state }
      }
      const c = vertices[i+4], data = this.data
      data[this.used++] = vertices[i]
      data[this.used++] = vertices[i+1]
      data[this.used++] = vertices[i+2]
      data[this.used++] = vertices[i+3]
      data[this.used++] = (c & 255) / 255
      data[this.used++] = (c >> 8 & 255) / 255
      data[this.used++] = (c >> 16 & 255) / 255
      data[this.used++] = vertices[i+5]
    }
  }
  flush() {
    if (!this.queued || !this.used) return
    const gl = this.gl, p = this.queued
    const program = this.programs.get(p.shader) ?? this.defaultProgram
    const count = this.used
    this.used = 0
    this.queued = undefined
    this.bindTarget(p.target)
    this.blend(p.blend)
    gl.useProgram(program.program)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data, 0, count)
    const attributes = program.attributes
    for (let i = 0; i < 3; i++) {
      if (attributes[i] < 0) continue
      gl.enableVertexAttribArray(attributes[i])
      gl.vertexAttribPointer(attributes[i], i === 2 ? 4 : 2, gl.FLOAT, false, 32, i*8)
    }
    if (attributes[3] >= 0) {
      gl.disableVertexAttribArray(attributes[3])
      gl.vertexAttrib3f(attributes[3], 0, 0, 1)
    }
    this.bindTexture(this.texture, p.smooth, 0)
    if (program.matrix) {
      const size = program.uniforms.get('gm_Matrices')?.size ?? 5
      gl.uniformMatrix4fv(program.matrix, false, matrixData(p.view, p.target < 0), 0, 16 * Math.min(size,5))
    }
    const uniforms = p.uniforms.get(p.shader), samplers = p.samplers.get(p.shader)
    let unit = 1
    for (const [name, { location, type, size }] of program.uniforms) {
      if (name === 'gm_BaseTexture') gl.uniform1i(location, 0)
      else if (type === gl.SAMPLER_2D && samplers?.has(name)) {
        if (unit >= this.supportedSamplers) throw new Error('GPU 텍스처 유닛 한도를 넘었습니다.')
        const tex = samplers.get(name)!
        if (tex === p.target) throw new Error('셰이더 입력과 그리기 대상이 같은 서피스입니다.')
        this.bindTexture(tex, p.smooth, unit)
        gl.uniform1i(location, unit++)
      } else if (uniforms?.has(name)) {
        const data = uniforms.get(name)!, width = uniformWidth(gl,type)
        if (data.length % width || !data.length || data.length > size * width) {
          throw new Error(`셰이더 uniform ${name}의 원소 수를 확인하세요. ${width}개씩 최대 ${size}세트입니다.`)
        }
        setUniform(gl, location, type, data)
      }
    }
    gl.drawArrays(gl.TRIANGLES, 0, count/8)
    for (const attr of attributes) if (attr >= 0) gl.disableVertexAttribArray(attr)
  }
  dispose() {
    this.used = 0
    for (const id of this.surfaces.keys()) this.release(id)
    for (const t of this.textures.values()) this.gl.deleteTexture(t)
    for (const p of this.programs.values()) this.gl.deleteProgram(p.program)
    this.gl.deleteProgram(this.defaultProgram.program)
    this.gl.deleteBuffer(this.buffer)
  }
}
