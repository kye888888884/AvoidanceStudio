import type { BackgroundConfig, TransitionEasing } from '../types/timeline'

export interface BackgroundAsset {
  id: string
  gmName: string
  filename: string
  width: number
  height: number
  createdAt: string
}

const defaultBackground: BackgroundConfig = { type: 'color', color: '#000000' }

async function readJson<T>(response: Response): Promise<T> {
  let body: unknown
  try { body = await response.json() }
  catch { throw new Error(`배경 에셋 API 응답이 올바르지 않습니다 (${response.status}).`) }
  if (!response.ok) {
    const message = typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string'
      ? body.error
      : `배경 에셋 요청에 실패했습니다 (${response.status}).`
    throw new Error(message)
  }
  return body as T
}

export class BackgroundManager {
  private assets: BackgroundAsset[] = []
  private images = new Map<string, HTMLImageElement>()
  private listeners = new Set<(assets: BackgroundAsset[]) => void>()
  private user = ''
  private requestToken = 0
  private config: BackgroundConfig = { ...defaultBackground }
  private offsetX = 0
  private offsetY = 0
  private tween: {
    from: BackgroundConfig
    to: BackgroundConfig
    duration: number
    age: number
    easing: TransitionEasing
  } | null = null

  get currentConfig() { return this.config }
  get scrollOffset() { return { x: this.offsetX, y: this.offsetY } }
  getAssets() { return [...this.assets] }
  createSnapshot() {
    return {
      config: { ...this.config },
      offsetX: this.offsetX,
      offsetY: this.offsetY,
      tween: this.tween ? { ...this.tween, from: { ...this.tween.from }, to: { ...this.tween.to } } : null,
    }
  }
  restoreSnapshot(snapshot: ReturnType<BackgroundManager['createSnapshot']>) {
    this.config = { ...snapshot.config }
    this.offsetX = snapshot.offsetX
    this.offsetY = snapshot.offsetY
    this.tween = snapshot.tween
      ? { ...snapshot.tween, from: { ...snapshot.tween.from }, to: { ...snapshot.tween.to } }
      : null
  }

  subscribeAssets(listener: (assets: BackgroundAsset[]) => void) {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private notifyAssets() {
    const assets = this.getAssets()
    for (const listener of this.listeners) listener(assets)
  }

  async loadAssets(username: string) {
    this.user = username
    const token = ++this.requestToken
    this.assets = []
    this.images.clear()
    this.notifyAssets()
    if (!username) return
    const response = await fetch(`/api/storage/backgrounds?user=${encodeURIComponent(username)}`)
    const result = await readJson<{ assets: BackgroundAsset[] }>(response)
    if (token !== this.requestToken) return
    this.assets = result.assets
    this.notifyAssets()
  }

  async uploadAsset(file: File) {
    if (!this.user) throw new Error('먼저 작업자 이름을 선택해 주세요.')
    const query = new URLSearchParams({ user: this.user, name: file.name })
    const response = await fetch(`/api/storage/backgrounds?${query}`, {
      method: 'POST',
      headers: { 'Content-Type': file.type || 'application/octet-stream' },
      body: file,
    })
    const result = await readJson<{ asset: BackgroundAsset }>(response)
    this.assets = [...this.assets.filter(asset => asset.id !== result.asset.id), result.asset]
    this.images.delete(result.asset.id)
    this.getImage(result.asset.id)
    this.notifyAssets()
    return result.asset
  }

  async deleteAsset(id: string) {
    if (!this.user) throw new Error('먼저 작업자 이름을 선택해 주세요.')
    const response = await fetch(`/api/storage/backgrounds/${encodeURIComponent(id)}?user=${encodeURIComponent(this.user)}`, {
      method: 'DELETE',
    })
    await readJson<{ deleted: string }>(response)
    this.assets = this.assets.filter(asset => asset.id !== id)
    this.images.delete(id)
    this.notifyAssets()
  }

  getAssetUrl(id: string) {
    const asset = this.assets.find(item => item.id === id || item.gmName === id)
    if (asset && this.user) {
      return `/api/storage/backgrounds/${encodeURIComponent(asset.id)}/file?user=${encodeURIComponent(this.user)}`
    }
    return ''
  }

  getImage(id: string): HTMLImageElement | null {
    const asset = this.assets.find(item => item.id === id || item.gmName === id)
    const key = asset ? asset.id : `public:${id}`
    let image = this.images.get(key)
    if (!image) {
      if (typeof Image === 'undefined') return null
      image = new Image()
      this.images.set(key, image)
      if (asset && this.user) {
        image.src = this.getAssetUrl(asset.id)
      } else {
        const extensions = ['png', 'jpg', 'jpeg', 'webp']
        let next = 0
        const tryNext = () => {
          if (next < extensions.length) image!.src = `/assets/backgrounds/${encodeURIComponent(id)}.${extensions[next++]}`
        }
        image.onerror = tryNext
        tryNext()
      }
    }
    return image.complete && image.naturalWidth > 0 ? image : null
  }

  reset(config: BackgroundConfig) {
    this.config = { ...config }
    this.offsetX = 0
    this.offsetY = 0
    this.tween = null
  }

  setConfig(config: BackgroundConfig) {
    this.config = { ...config }
    this.tween = null
  }

  transition(patch: Partial<BackgroundConfig>, durationTicks: number, easing: TransitionEasing = 'easeInOut') {
    const from = { ...this.config }
    const to = { ...from, ...patch }
    if (durationTicks <= 0) {
      this.setConfig(to)
      return
    }
    this.tween = { from, to, duration: Math.max(1, durationTicks), age: 0, easing }
    this.config = {
      ...from,
      type: to.type,
      assetId: to.assetId,
      fit: to.fit,
      tileX: to.tileX,
      tileY: to.tileY,
      procedural: to.procedural,
    }
  }

  update() {
    if (this.tween) {
      const tween = this.tween
      const raw = Math.min(1, ++tween.age / tween.duration)
      const amount = tween.easing === 'linear' ? raw : raw * raw * (3 - 2 * raw)
      const fromGradient = tween.from.gradientTo ?? tween.from.color
      const toGradient = tween.to.gradientTo ?? tween.to.color
      this.config = {
        ...this.config,
        color: this.mixColor(tween.from.color, tween.to.color, amount),
        gradientTo: this.mixColor(fromGradient, toGradient, amount),
        scrollX: this.mixNumber(tween.from.scrollX ?? 0, tween.to.scrollX ?? 0, amount),
        scrollY: this.mixNumber(tween.from.scrollY ?? 0, tween.to.scrollY ?? 0, amount),
        alpha: this.mixNumber(tween.from.alpha ?? 1, tween.to.alpha ?? 1, amount),
        beatPulse: this.mixNumber(tween.from.beatPulse ?? 0, tween.to.beatPulse ?? 0, amount),
        bgZoom: this.mixNumber(tween.from.bgZoom ?? 1, tween.to.bgZoom ?? 1, amount),
        bgAngle: this.mixNumber(tween.from.bgAngle ?? 0, tween.to.bgAngle ?? 0, amount),
      }
      if (raw >= 1) {
        this.config = { ...tween.to }
        this.tween = null
      }
    }
    this.offsetX += this.config.scrollX ?? 0
    this.offsetY += this.config.scrollY ?? 0
  }

  private mixNumber(from: number, to: number, amount: number) {
    return from + (to - from) * amount
  }

  private mixColor(from: string, to: string, amount: number) {
    const parse = (value: string) => {
      const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value)
      return match ? match.slice(1).map(channel => parseInt(channel, 16)) : [0, 0, 0]
    }
    const fromRgb = parse(from), toRgb = parse(to)
    const channels = fromRgb.map((channel, index) => Math.round(this.mixNumber(channel, toRgb[index], amount)))
    return `#${channels.map(channel => channel.toString(16).padStart(2, '0')).join('')}`
  }
}
