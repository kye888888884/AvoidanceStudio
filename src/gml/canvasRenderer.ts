import type { GmlShader } from '../types/gml'
import type { Pipeline, Texture } from './drawing'
import { Textures } from './renderer.ts'
import type { PreviewRenderer } from './renderer'

const css = (c: number) => 'rgb(' + (c & 255) + ',' + (c >> 8 & 255) + ',' + (c >> 16 & 255) + ')'

// Devices without WebGL can still edit, play and scrub ordinary GML projects.
// Do not silently substitute the default shader when a project calls shader_set.
export class CanvasRenderer implements PreviewRenderer {
  readonly canvas: OffscreenCanvas
  readonly backend = 'Canvas 2D'
  readonly supportsShaders = false
  private cache: Textures
  private targets = new Map<number, OffscreenCanvas>()
  private tint = new OffscreenCanvas(1, 1)
  private tinted = new Map<string,OffscreenCanvas>()
  private tintPixels = 0
  constructor(canvas: OffscreenCanvas, images: Map<string, ImageBitmap | OffscreenCanvas>) {
    this.canvas = canvas
    this.cache = new Textures(images, () => {})
    this.resetSurfaces()
  }
  prepare(_shaders: GmlShader[]) { this.resetSurfaces() }
  surface(id: number, w: number, h: number) { this.targets.set(id, new OffscreenCanvas(w, h)) }
  copy(dst: number, x: number, y: number, src: number, sx: number, sy: number, w: number, h: number) {
    const ctx = this.targets.get(dst)!.getContext('2d')!
    ctx.save()
    ctx.resetTransform()
    ctx.beginPath()
    ctx.rect(x, y, w, h)
    ctx.clip()
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'copy'
    ctx.drawImage(this.targets.get(src)!, sx, sy, w, h, x, y, w, h)
    ctx.restore()
  }
  release(id: number) { this.targets.delete(id) }
  resetSurfaces() {
    this.targets.clear()
    this.targets.set(-1, this.canvas)
    this.surface(0,800,608)
  }
  dispose() { this.targets.clear(); this.tinted.clear(); this.tintPixels = 0 }
  private colourize(texture: string | number, image: ImageBitmap | OffscreenCanvas, colour: number) {
    // Particle sprites are immutable and frequently reuse the same colour.
    // Render targets are mutable and must never be served from this cache.
    const { width,height } = image, pixels = width * height
    const key = typeof texture === 'string' && !texture.startsWith('text:') && pixels <= 65_536
      ? texture + '/' + colour : undefined
    const cached = key && this.tinted.get(key)
    if (cached) return cached
    const tmp = key ? new OffscreenCanvas(width,height) : this.tint
    if (tmp.width !== width) tmp.width = width
    if (tmp.height !== height) tmp.height = height
    const t = tmp.getContext('2d')!
    t.globalCompositeOperation = 'copy'
    t.drawImage(image, 0, 0)
    t.globalCompositeOperation = 'multiply'
    t.fillStyle = css(colour)
    t.fillRect(0,0,width,height)
    t.globalCompositeOperation = 'destination-in'
    t.drawImage(image, 0, 0)
    if (key) {
      while (this.tinted.size >= 384 || this.tintPixels + pixels > 2_000_000) {
        const [name,old] = this.tinted.entries().next().value!
        this.tintPixels -= old.width * old.height
        this.tinted.delete(name)
      }
      this.tinted.set(key,tmp)
      this.tintPixels += pixels
    }
    return tmp
  }
  flush() {}
  text(text: string, size: number) { return this.cache.text(text, size) }
  measure(text: string, size: number) { return this.cache.measure(text, size) }
  clear(target: number, colour: number, alpha: number) {
    const canvas = this.targets.get(target)!
    const ctx = canvas.getContext('2d')!
    ctx.resetTransform()
    ctx.globalCompositeOperation = 'copy'
    ctx.globalAlpha = alpha
    ctx.fillStyle = css(colour)
    ctx.fillRect(0, 0, canvas.width, canvas.height)
  }
  triangles(texture: Texture, v: number[], p: Pipeline) {
    if (p.shader >= 0) throw new Error('셰이더를 실행하려면 WebGL 2를 지원하는 브라우저와 하드웨어 가속이 필요합니다.')
    const canvas = this.targets.get(p.target)!
    const ctx = canvas.getContext('2d')!
    const [x,y,w,h] = p.view
    const scaleX = canvas.width / w, scaleY = canvas.height / h
    ctx.setTransform(scaleX,0,0,scaleY,-x*scaleX,-y*scaleY)
    ctx.globalCompositeOperation = p.blend === 1 ? 'lighter' : p.blend === 2 ? 'lighten' : p.blend === 3 ? 'difference' : 'source-over'
    ctx.imageSmoothingEnabled = p.smooth
    ctx.globalAlpha = Math.max(0, Math.min(1, v[5]))
    if (v.length === 36 && v[0] === v[18] && v[1] === v[19] && v[12] === v[24] && v[13] === v[25]) {
      ctx.transform(v[6]-v[0],v[7]-v[1],v[30]-v[0],v[31]-v[1],v[0],v[1])
      if (texture === null) {
        ctx.fillStyle = css(v[4])
        ctx.fillRect(0,0,1,1)
      } else {
        let image = typeof texture === 'number' ? this.targets.get(texture) : this.cache.image(texture)
        if (!image) return
        if (v[4] !== 0xffffff) image = this.colourize(texture,image,v[4])
        ctx.drawImage(image, v[2]*image.width, v[3]*image.height, (v[14]-v[2])*image.width, (v[15]-v[3])*image.height, 0,0,1,1)
      }
      return
    }
    for (let i = 0; i < v.length; i += 18) {
      ctx.fillStyle = css(v[i+4])
      ctx.beginPath()
      ctx.moveTo(v[i], v[i+1])
      ctx.lineTo(v[i+6], v[i+7])
      ctx.lineTo(v[i+12], v[i+13])
      ctx.closePath()
      ctx.fill()
    }
  }
}
