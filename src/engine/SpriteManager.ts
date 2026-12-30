import type { SpriteMaskConfig } from '../types/timeline'
import { parseRgba } from '../utils/color'

export type SpriteKey =
  | 'player_idle'
  | 'player_run'
  | 'player_jump'
  | 'player_fall'
  | 'cherry'
  | 'cherry_outline'
  | 'cherry_glow_cyan'
  | 'cherry_red'
  | 'cherry_outline_white'
  | 'sprCherry'
  | 'bullet'
  | 'blood'
  | (string & {})

export interface SpriteDrawOptions {
  scaleX?: number
  scaleY?: number
  rotation?: number
  alpha?: number
  tint?: string
  fillColor?: string
  outlineColor?: string
}

export interface PreparedCompositeSprite {
  frames: HTMLCanvasElement[]
  originX: number
  originY: number
  width: number
  height: number
}

interface SpriteSheet {
  image: HTMLImageElement
  frames: number
  frameWidth: number
  frameHeight: number
}

interface SpriteFrameSize {
  width: number
  height: number
}

const STORAGE_KEY = 'avoidance-studio.sprite-masks.v1'

type SpriteAssetKey = Exclude<SpriteKey, 'cherry_glow_cyan' | 'cherry_red' | 'cherry_outline_white' | 'sprCherry'>
const spriteFiles: Record<SpriteAssetKey, string> = {
  player_idle: 'sprPlayerIdle_strip4.png',
  player_run: 'sprPlayerRun_strip4.png',
  player_jump: 'sprPlayerJump_strip2.png',
  player_fall: 'sprPlayerFall_strip2.png',
  cherry: 'sprCherry_strip2.png',
  cherry_outline: 'sprCherryOulined_strip2.png',
  bullet: 'sprBullet_strip2.png',
  blood: 'sprBlood_strip3.png',
}

const spriteAliases: Partial<Record<SpriteKey, SpriteAssetKey>> = {
  cherry_glow_cyan: 'cherry',
  cherry_red: 'cherry',
  cherry_outline_white: 'cherry',
  sprCherry: 'cherry',
  Cherry: 'cherry',
  CherryOutlined: 'cherry_outline',
}

// Request only paths under public. Vite serves these from /assets and
// does not need to import the binary files as JavaScript modules.
const publicPaths = Object.keys(import.meta.glob('/public/assets/sprites/*.{png,jpg,jpeg,webp}'))
const discoveredSpriteFiles: Record<string, string> = {
  ...Object.fromEntries(publicPaths.map(path => [path,path.slice('/public'.length)])),
  ...import.meta.glob<string>(
    ['/assets/sprites/*.{png,jpg,jpeg,webp}', '/src/assets/sprites/*.{png,jpg,jpeg,webp}'],
    { eager: true, query: '?url', import: 'default' },
  ),
}

export function parseSpriteAssetName(fileName: string): { key: string; label: string; frameCount: number } {
  const base = fileName.replace(/\.(png|jpe?g|webp)$/i, '')
  const stripMatch = /_strip(\d+)$/i.exec(base)
  const frameCount = stripMatch ? Number(stripMatch[1]) : 1
  let label = base
    .replace(/_strip\d+$/i, '')
    .replace(/^spr/i, '')
  if (/^CherryOulined$/i.test(label) || /^CherryOutlined$/i.test(label)) {
    label = 'CherryOutlined'
  }
  return { key: label, label, frameCount }
}

function resolveSpriteKey(key: SpriteKey): SpriteAssetKey {
  if (key === 'sprCherry' || key === 'Cherry' || key.startsWith('cherry_glow_') ||
      key.startsWith('cherry_red') || key.startsWith('cherry_outline_')) return 'cherry'
  return spriteAliases[key] ?? key as SpriteAssetKey
}

function isSpriteKey(key: string): key is SpriteKey {
  return Object.prototype.hasOwnProperty.call(spriteFiles, key) ||
    Object.prototype.hasOwnProperty.call(spriteAliases, key) ||
    /^cherry_(?:glow|outline)_[-a-z0-9_]+$/i.test(key) || key === 'sprCherry'
}

function isMaskConfig(value: unknown): value is SpriteMaskConfig {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const mask = value as Record<string, unknown>
  return ['originX', 'originY', 'bboxLeft', 'bboxRight', 'bboxTop', 'bboxBottom']
    .every(key => typeof mask[key] === 'number' && Number.isFinite(mask[key])) &&
    ['rectangle', 'ellipse', 'diamond'].includes(String(mask.shape)) &&
    (mask.bboxLeft as number) <= (mask.bboxRight as number) &&
    (mask.bboxTop as number) <= (mask.bboxBottom as number)
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    let retried = false
    image.onerror = () => {
      if (retried) return reject(new Error(`스프라이트를 불러올 수 없습니다: ${url}`))
      retried = true
      setTimeout(() => { image.src = url }, 350)
    }
    image.src = url
  })
}

export function setSpriteTransform(
  ctx: CanvasRenderingContext2D,
  base: DOMMatrixReadOnly,
  x: number,
  y: number,
  rotation: number,
  scaleX: number,
  scaleY: number,
) {
  ctx.setTransform(base)
  ctx.translate(x, y)
  ctx.rotate(rotation)
  ctx.scale(scaleX, scaleY)
}

export class SpriteManager {
  private readonly sprites = new Map<SpriteKey, SpriteSheet>()
  private readonly defaultMasks = new Map<SpriteKey, SpriteMaskConfig>()
  private readonly masks = new Map<SpriteKey, SpriteMaskConfig>()
  private readonly tintedFrames = new Map<string, HTMLCanvasElement>()
  private readonly compositeFrames = new Map<string, HTMLCanvasElement>()
  private readonly compositeMaterials = new Map<string, PreparedCompositeSprite>()
  private readonly parsedColors = new Map<string, ReturnType<typeof parseRgba>>()
  private loading?: Promise<void>
  get ready(): Promise<void> {
    return this.loading ??= typeof Image === 'undefined' ? Promise.resolve() : this.preload()
  }

  private readonly standalone: boolean

  constructor(projectMasks?: Record<string, SpriteMaskConfig>, deferred = false) {
    this.standalone = projectMasks === undefined
    if (projectMasks) this.applyMasks(projectMasks)
    else this.loadStoredMasks()
    if (!deferred) void this.ready
  }

  private parseColor(value: string) {
    if (this.parsedColors.has(value)) return this.parsedColors.get(value) ?? null
    const parsed = parseRgba(value)
    this.parsedColors.set(value, parsed)
    if (this.parsedColors.size > 256) {
      const oldest = this.parsedColors.keys().next().value
      if (oldest) this.parsedColors.delete(oldest)
    }
    return parsed
  }

  private loadStoredMasks() {
    try {
      const saved = globalThis.localStorage?.getItem(STORAGE_KEY)
      if (!saved) return
      const parsed: unknown = JSON.parse(saved)
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return
      for (const [key, config] of Object.entries(parsed)) {
        if (isSpriteKey(key) && isMaskConfig(config)) this.masks.set(resolveSpriteKey(key), { ...config })
      }
    } catch (error) {
      console.warn('[SpriteManager] 저장된 마스크 설정을 불러오지 못했습니다.', error)
    }
  }

  private async preload() {
    const entries = new Map<SpriteKey, string>()
    for (const [key, file] of Object.entries(spriteFiles) as [SpriteKey, string][]) {
      entries.set(key, `/assets/sprites/${file}`)
    }
    for (const [globPath, bundledUrl] of Object.entries(discoveredSpriteFiles)) {
      const fileName = globPath.split('/').pop() ?? 'sprite.png'
      const parsed = parseSpriteAssetName(fileName)
      const key = parsed.label as SpriteKey
      const publicUrl = globPath.includes('/public/') || globPath.startsWith('/assets/')
        ? `/assets/sprites/${fileName}`
        : bundledUrl
      // Multiple exports can share a label but advertise conflicting strip sizes.
      // Preserve the first sheet instead of replacing it with the last glob hit.
      if (!entries.has(key)) entries.set(key, publicUrl)
    }
    const assetEntries = [...entries.entries()] as [SpriteKey, string][]
    const images = new Map<string, Promise<HTMLImageElement>>()
    const results = await Promise.allSettled(assetEntries.map(async ([key, url]) => {
      const fileName = url.split('/').pop() ?? `${key}.png`
      const parsed = parseSpriteAssetName(fileName)
      const match = /_strip(\d+)(?:\s+copy\s+\d+)?\.(png|jpe?g|webp)$/i.exec(fileName)
      const pending = images.get(url) ?? loadImage(url)
      images.set(url, pending)
      const image = await pending
      const body = this.sprites.get('cherry')
      const stripFrames = match ? Number(match[1]) : parsed.frameCount
      const frames = stripFrames > 1
        ? stripFrames
        : (key === 'cherry_outline' && body && image.naturalHeight === body.frameHeight
          ? image.naturalWidth / body.frameWidth
          : 1)
      if (!Number.isInteger(frames) || frames < 1) {
        throw new Error(`스프라이트 프레임 수를 확인할 수 없습니다: ${fileName}`)
      }
      if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth % frames !== 0) {
        throw new Error(`스프라이트 시트 크기가 올바르지 않습니다: ${fileName}`)
      }
      const sprite: SpriteSheet = {
        image,
        frames,
        frameWidth: image.naturalWidth / frames,
        frameHeight: image.naturalHeight,
      }
      this.sprites.set(key, sprite)
      if (key === 'Cherry') this.sprites.set('cherry', sprite)
      if (key === 'CherryOutlined') this.sprites.set('cherry_outline', sprite)
      if (key !== 'cherry_outline') {
        const bounds = this.scanAlphaBounds(sprite)
        const player = key.startsWith('player_')
        const defaults: SpriteMaskConfig = {
          originX: sprite.frameWidth / 2,
          originY: player ? sprite.frameHeight : sprite.frameHeight / 2,
          shape: player ? 'rectangle' : key.startsWith('cherry') || key === 'bullet' ? 'ellipse' : 'rectangle',
          ...bounds,
        }
        this.defaultMasks.set(key, defaults)
        if (!this.masks.has(key)) this.masks.set(key, defaults)
      }
    }))

    results.forEach((result, index) => {
      if (result.status === 'rejected') {
        console.warn(`[SpriteManager] ${assetEntries[index]?.[1] ?? 'sprite'} 로드 실패`, result.reason)
      }
    })
  }

  private scanAlphaBounds(sprite: SpriteSheet): Pick<SpriteMaskConfig, 'bboxLeft' | 'bboxRight' | 'bboxTop' | 'bboxBottom'> {
    const full = {
      bboxLeft: 0,
      bboxRight: sprite.frameWidth,
      bboxTop: 0,
      bboxBottom: sprite.frameHeight,
    }
    if (typeof document === 'undefined') return full

    const canvas = document.createElement('canvas')
    canvas.width = sprite.image.naturalWidth
    canvas.height = sprite.frameHeight
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) return full
    try {
      context.drawImage(sprite.image, 0, 0)
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data
      let left = sprite.frameWidth, right = -1, top = sprite.frameHeight, bottom = -1
      for (let y = 0; y < sprite.frameHeight; y++) {
        for (let x = 0; x < sprite.image.naturalWidth; x++) {
          if (pixels[(y * sprite.image.naturalWidth + x) * 4 + 3] === 0) continue
          const frameX = x % sprite.frameWidth
          left = Math.min(left, frameX)
          right = Math.max(right, frameX)
          top = Math.min(top, y)
          bottom = Math.max(bottom, y)
        }
      }
      return right < left
        ? full
        : { bboxLeft: left, bboxRight: right + 1, bboxTop: top, bboxBottom: bottom + 1 }
    } catch (error) {
      console.warn('[SpriteManager] 알파 경계를 스캔하지 못했습니다.', error)
      return full
    }
  }

  private persistMasks() {
    if (!this.standalone) return
    try {
      globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(this.getMasks()))
    } catch (error) {
      console.warn('[SpriteManager] 마스크 설정을 저장하지 못했습니다.', error)
    }
  }

  getAvailableSprites(): Array<{ key: string; label: string }> {
    const removed = new Set(['orb', 'needle', 'star', 'block', 'bullet'])
    const options: Array<{ key: string; label: string }> = []
    for (const key of this.sprites.keys()) {
      if (removed.has(key)) continue
      if (key === 'none' || key === 'blood') continue
      if (key.startsWith('player_')) continue
      const parsed = key === 'cherry' ? { key: 'cherry', label: 'Cherry' }
        : key === 'cherry_outline' ? { key: 'CherryOutlined', label: 'CherryOutlined' }
          : { key, label: parseSpriteAssetName(`${key}.png`).label }
      if (!options.some(option => option.key === parsed.key)) options.push(parsed)
    }
    if (!options.some(option => option.key === 'cherry')) {
      options.unshift({ key: 'cherry', label: 'Cherry' })
    }
    options.push({ key: 'none', label: '없음(투명)' })
    return options
  }

  getFirstSpriteKey(): string {
    return this.getAvailableSprites().find(option => option.key !== 'none')?.key ?? 'cherry'
  }

  getFrameCount(key: SpriteKey): number | undefined {
    return this.sprites.get(resolveSpriteKey(key))?.frames
  }

  hasSprite(key: string): key is SpriteKey {
    return this.sprites.has(resolveSpriteKey(key))
  }

  getFrameSize(key: SpriteKey): SpriteFrameSize | undefined {
    const sprite = this.sprites.get(resolveSpriteKey(key))
    return sprite ? { width: sprite.frameWidth, height: sprite.frameHeight } : undefined
  }

  getMask(key: SpriteKey): SpriteMaskConfig | undefined {
    const mask = this.masks.get(resolveSpriteKey(key))
    return mask ? { ...mask } : undefined
  }

  getMasks(): Record<string, SpriteMaskConfig> {
    return Object.fromEntries([...this.masks]
      // Discovered sheet labels (e.g. PlayerIdle) are render-only aliases.
      // Export only editable, canonical mask keys accepted by the project schema.
      .filter(([key]) => Object.hasOwn(spriteFiles, key) && key !== 'cherry_outline')
      .map(([key, config]) => [key, { ...config }]))
  }

  setMask(key: SpriteKey, config: SpriteMaskConfig) {
    if (!isMaskConfig(config)) throw new Error(`"${key}" 스프라이트 마스크 설정이 올바르지 않습니다.`)
    this.masks.set(resolveSpriteKey(key), { ...config })
    if (resolveSpriteKey(key) === 'cherry') this.compositeMaterials.clear()
    this.persistMasks()
  }

  applyMasks(configs: Record<string, SpriteMaskConfig>) {
    this.compositeMaterials.clear()
    this.masks.clear()
    for (const [key, defaults] of this.defaultMasks) this.masks.set(key, defaults)
    for (const [key, config] of Object.entries(configs)) {
      if (isSpriteKey(key) && isMaskConfig(config)) this.masks.set(resolveSpriteKey(key as SpriteKey), { ...config })
    }
    this.persistMasks()
  }

  autoFitMask(key: SpriteKey): SpriteMaskConfig | undefined {
    const resolved = resolveSpriteKey(key)
    const sprite = this.sprites.get(resolved)
    const current = this.masks.get(resolved)
    if (!sprite || !current) return current ? { ...current } : undefined
    const next = { ...current, ...this.scanAlphaBounds(sprite) }
    this.setMask(resolved, next)
    return { ...next }
  }

  drawSprite(
    ctx: CanvasRenderingContext2D,
    key: SpriteKey,
    x: number,
    y: number,
    frameIndex: number,
    options: SpriteDrawOptions = {},
  ): boolean {
    const resolved = resolveSpriteKey(key)
    const sprite = this.sprites.get(resolved)
    const mask = this.masks.get(resolved === 'cherry_outline' ? 'cherry' : resolved)
    if (!sprite || !mask) return false

    const frame = Number.isFinite(frameIndex)
      ? ((Math.floor(frameIndex) % sprite.frames) + sprite.frames) % sprite.frames
      : 0
    const previousAlpha = ctx.globalAlpha
    const previousSmoothing = ctx.imageSmoothingEnabled
    const scaleX = options.scaleX ?? 1
    const scaleY = options.scaleY ?? 1
    const rotation = options.rotation ?? 0
    ctx.imageSmoothingEnabled = false
    ctx.translate(x, y)
    ctx.rotate(rotation)
    ctx.scale(scaleX, scaleY)
    const outerAlpha = Math.max(0, Math.min(1, options.alpha ?? 1))
    if (resolved === 'cherry') {
      const legacyOutline = key.startsWith('cherry_outline_')
      const aliasFill = key === 'cherry_red' ? 'rgba(255, 64, 94, 1)'
        : key.startsWith('cherry_glow_') ? 'rgba(56, 217, 255, 1)' : undefined
      const tint = options.tint && options.tint.toLowerCase() !== '#ffffff' ? options.tint : undefined
      const fill = this.parseColor(options.fillColor ?? (legacyOutline ? 'rgba(255, 50, 50, 0)'
        : tint ?? aliasFill ?? 'rgba(239, 68, 68, 1)'))
      const outline = this.parseColor(options.outlineColor ?? (legacyOutline ? tint ?? 'rgba(255, 255, 255, 1)' : 'rgba(0, 0, 0, 1)'))
      const outlineSheet = this.sprites.get('cherry_outline')
      const composite = fill && outline
        ? this.getCompositeSpriteFrame(key, frame, options.fillColor ?? (legacyOutline ? 'rgba(255, 50, 50, 0)' : tint ?? aliasFill ?? 'rgba(239, 68, 68, 1)'), options.outlineColor ?? (legacyOutline ? tint ?? 'rgba(255, 255, 255, 1)' : 'rgba(0, 0, 0, 1)'))
        : null
      if (composite && outlineSheet && fill && outline && (fill.a > 0 || outline.a > 0)) {
        ctx.globalAlpha *= outerAlpha
        ctx.drawImage(composite, -mask.originX, -mask.originY, sprite.frameWidth, sprite.frameHeight)
      } else {
        if (fill && fill.a > 0) this.drawLayer(ctx, 'cherry', sprite, frame, -mask.originX, -mask.originY,
          sprite.frameWidth, sprite.frameHeight, fill, outerAlpha)
        if (outlineSheet && outline && outline.a > 0) {
          const outlineFrame = frame % outlineSheet.frames
          this.drawLayer(ctx, 'cherry_outline', outlineSheet, outlineFrame, -mask.originX, -mask.originY,
            outlineSheet.frameWidth, outlineSheet.frameHeight, outline, outerAlpha)
        }
      }
    } else {
      const color = this.parseColor(options.fillColor ?? options.tint ?? '#ffffff')
      if (color && color.a > 0) this.drawLayer(ctx, resolved, sprite, frame, -mask.originX, -mask.originY,
        sprite.frameWidth, sprite.frameHeight, color, outerAlpha)
    }
    ctx.scale(scaleX ? 1 / scaleX : 1, scaleY ? 1 / scaleY : 1)
    ctx.rotate(-rotation)
    ctx.translate(-x, -y)
    ctx.globalAlpha = previousAlpha
    ctx.imageSmoothingEnabled = previousSmoothing
    return true
  }

  prepareCompositeSprite(spriteId: SpriteKey, options: SpriteDrawOptions = {}): PreparedCompositeSprite | null {
    if (resolveSpriteKey(spriteId) !== 'cherry') return null
    const legacyOutline = spriteId.startsWith('cherry_outline_')
    const aliasFill = spriteId === 'cherry_red' ? 'rgba(255, 64, 94, 1)'
      : spriteId.startsWith('cherry_glow_') ? 'rgba(56, 217, 255, 1)' : undefined
    const tint = options.tint && options.tint.toLowerCase() !== '#ffffff' ? options.tint : undefined
    const fillColor = options.fillColor ?? (legacyOutline ? 'rgba(255, 50, 50, 0)' : tint ?? aliasFill ?? 'rgba(239, 68, 68, 1)')
    const outlineColor = options.outlineColor ?? (legacyOutline ? tint ?? 'rgba(255, 255, 255, 1)' : 'rgba(0, 0, 0, 1)')
    const cacheKey = `${spriteId}:${fillColor}:${outlineColor}`
    const cached = this.compositeMaterials.get(cacheKey)
    if (cached) return cached
    const body = this.sprites.get('cherry')
    const mask = this.masks.get('cherry')
    const outlineSheet = this.sprites.get('cherry_outline')
    if (!body || !mask || !outlineSheet) return null
    const fill = this.parseColor(fillColor)
    const outline = this.parseColor(outlineColor)
    if (!fill || !outline || (fill.a <= 0 && outline.a <= 0)) return null
    const frames: HTMLCanvasElement[] = []
    for (let frame = 0; frame < body.frames; frame++) {
      const composite = this.getCompositeSpriteFrame(spriteId, frame, fillColor, outlineColor)
      if (!composite) return null
      frames.push(composite)
    }
    const material = {
      frames,
      originX: mask.originX,
      originY: mask.originY,
      width: body.frameWidth,
      height: body.frameHeight,
    }
    this.compositeMaterials.set(cacheKey, material)
    if (this.compositeMaterials.size > 256) {
      const oldest = this.compositeMaterials.keys().next().value
      if (oldest) this.compositeMaterials.delete(oldest)
    }
    return material
  }

  drawPreparedComposite(
    ctx: CanvasRenderingContext2D,
    material: PreparedCompositeSprite,
    x: number,
    y: number,
    frameIndex: number,
    options: SpriteDrawOptions = {},
    baseTransform: DOMMatrixReadOnly = ctx.getTransform(),
  ) {
    const frames = material.frames
    const frame = Number.isFinite(frameIndex)
      ? ((Math.floor(frameIndex) % frames.length) + frames.length) % frames.length
      : 0
    const image = frames[frame]
    const rotation = options.rotation ?? 0
    const scaleX = options.scaleX ?? 1
    const scaleY = options.scaleY ?? 1
    const previousAlpha = ctx.globalAlpha
    const previousSmoothing = ctx.imageSmoothingEnabled
    const nextAlpha = previousAlpha * Math.max(0, Math.min(1, options.alpha ?? 1))
    if (ctx.globalAlpha !== nextAlpha) ctx.globalAlpha = nextAlpha
    if (previousSmoothing) ctx.imageSmoothingEnabled = false
    // Live actors retain prepared cherry frames across mask edits.
    const origin = this.masks.get('cherry') ?? material
    const drawX = -origin.originX
    const drawY = -origin.originY
    if (Math.abs(rotation) < 1e-4 && scaleX === 1 && scaleY === 1) {
      // Caller guarantees ctx is at baseTransform, so world-space position is enough.
      ctx.drawImage(image, x + drawX, y + drawY, material.width, material.height)
    } else {
      // Composes baseTransform * translate(x, y) * rotate * scale in one absolute setTransform.
      const cos = Math.cos(rotation)
      const sin = Math.sin(rotation)
      const la = cos * scaleX
      const lb = sin * scaleX
      const lc = -sin * scaleY
      const ld = cos * scaleY
      ctx.setTransform(
        baseTransform.a * la + baseTransform.c * lb,
        baseTransform.b * la + baseTransform.d * lb,
        baseTransform.a * lc + baseTransform.c * ld,
        baseTransform.b * lc + baseTransform.d * ld,
        baseTransform.a * x + baseTransform.c * y + baseTransform.e,
        baseTransform.b * x + baseTransform.d * y + baseTransform.f,
      )
      ctx.drawImage(image, drawX, drawY, material.width, material.height)
      ctx.setTransform(baseTransform)
    }
    if (ctx.globalAlpha !== previousAlpha) ctx.globalAlpha = previousAlpha
    if (previousSmoothing) ctx.imageSmoothingEnabled = true
    return true
  }

  getCompositeSpriteFrame(
    spriteId: SpriteKey,
    frameIndex: number,
    fillColor: string,
    outlineColor: string,
  ): HTMLCanvasElement | null {
    const body = this.sprites.get(resolveSpriteKey(spriteId))
    const outlineSheet = this.sprites.get('cherry_outline')
    if (!body || !outlineSheet || typeof document === 'undefined') return null
    const frame = Number.isFinite(frameIndex) ? ((Math.floor(frameIndex) % body.frames) + body.frames) % body.frames : 0
    const fill = this.parseColor(fillColor)
    const outline = this.parseColor(outlineColor)
    if (!fill || !outline) return null
    const colorKey = (color: typeof fill) => `${color.r},${color.g},${color.b},${color.a}`
    const cacheKey = `${resolveSpriteKey(spriteId)}:${frame}:${colorKey(fill)}:${colorKey(outline)}`
    const cached = this.compositeFrames.get(cacheKey)
    if (cached) {
      this.compositeFrames.delete(cacheKey)
      this.compositeFrames.set(cacheKey, cached)
      return cached
    }
    const canvas = document.createElement('canvas')
    canvas.width = body.frameWidth
    canvas.height = body.frameHeight
    const context = canvas.getContext('2d')
    if (!context) return null
    const drawTint = (key: SpriteKey, index: number, color: typeof fill, width: number, height: number) => {
      if (color.a <= 0) return
      const tinted = this.getBlendedSpriteFrame(key, index, color.r, color.g, color.b)
      if (!tinted) return
      context.globalAlpha = color.a
      context.drawImage(tinted, 0, 0, width, height)
    }
    drawTint('cherry', frame, fill, body.frameWidth, body.frameHeight)
    drawTint('cherry_outline', frame % outlineSheet.frames, outline, body.frameWidth, body.frameHeight)
    context.globalAlpha = 1
    this.compositeFrames.set(cacheKey, canvas)
    if (this.compositeFrames.size > 512) {
      const oldest = this.compositeFrames.keys().next().value
      if (oldest) this.compositeFrames.delete(oldest)
    }
    return canvas
  }

  getBlendedSpriteFrame(spriteKey: SpriteKey, frameIndex: number, r: number, g: number, b: number): HTMLCanvasElement | null {
    const key = resolveSpriteKey(spriteKey)
    const sprite = this.sprites.get(key)
    if (!sprite || typeof document === 'undefined') return null
    const frame = Number.isFinite(frameIndex) ? ((Math.floor(frameIndex) % sprite.frames) + sprite.frames) % sprite.frames : 0
    const red = Math.max(0, Math.min(255, Math.round(r)))
    const green = Math.max(0, Math.min(255, Math.round(g)))
    const blue = Math.max(0, Math.min(255, Math.round(b)))
    const cacheKey = `${key}:${frame}:${red}:${green}:${blue}`
    const cached = this.tintedFrames.get(cacheKey)
    if (cached) {
      this.tintedFrames.delete(cacheKey)
      this.tintedFrames.set(cacheKey, cached)
      return cached
    }
    const canvas = document.createElement('canvas')
    canvas.width = sprite.frameWidth
    canvas.height = sprite.frameHeight
    const context = canvas.getContext('2d')
    if (!context) return null
    const sourceX = frame * sprite.frameWidth
    context.drawImage(sprite.image, sourceX, 0, sprite.frameWidth, sprite.frameHeight, 0, 0, sprite.frameWidth, sprite.frameHeight)
    context.globalCompositeOperation = 'multiply'
    context.fillStyle = `rgb(${red}, ${green}, ${blue})`
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.globalCompositeOperation = 'destination-in'
    context.drawImage(sprite.image, sourceX, 0, sprite.frameWidth, sprite.frameHeight, 0, 0, sprite.frameWidth, sprite.frameHeight)
    context.globalCompositeOperation = 'source-over'
    this.tintedFrames.set(cacheKey, canvas)
    if (this.tintedFrames.size > 384) {
      const oldest = this.tintedFrames.keys().next().value
      if (oldest) this.tintedFrames.delete(oldest)
    }
    return canvas
  }

  private drawLayer(
    ctx: CanvasRenderingContext2D,
    key: SpriteKey,
    sprite: SpriteSheet,
    frame: number,
    dx: number,
    dy: number,
    width: number,
    height: number,
    color: { r: number; g: number; b: number; a: number },
    alpha: number,
  ) {
    const blended = this.getBlendedSpriteFrame(key, frame, color.r, color.g, color.b)
    const previousAlpha = ctx.globalAlpha
    ctx.globalAlpha *= color.a * alpha
    if (blended) {
      ctx.drawImage(blended, dx, dy, width, height)
    } else {
      ctx.drawImage(sprite.image, frame * sprite.frameWidth, 0, sprite.frameWidth, sprite.frameHeight,
        dx, dy, width, height)
    }
    ctx.globalAlpha = previousAlpha
  }

  drawMask(
    ctx: CanvasRenderingContext2D,
    key: SpriteKey,
    x: number,
    y: number,
    options: SpriteDrawOptions & { color?: string } = {},
  ): boolean {
    const mask = this.masks.get(resolveSpriteKey(key))
    if (!mask) return false
    const left = mask.bboxLeft - mask.originX
    const right = mask.bboxRight - mask.originX
    const top = mask.bboxTop - mask.originY
    const bottom = mask.bboxBottom - mask.originY
    const color = options.color ?? 'rgba(255,223,134,.9)'

    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(options.rotation ?? 0)
    ctx.scale(options.scaleX ?? 1, options.scaleY ?? 1)
    ctx.beginPath()
    if (mask.shape === 'ellipse') {
      ctx.ellipse((left + right) / 2, (top + bottom) / 2, Math.max(0, (right - left) / 2), Math.max(0, (bottom - top) / 2), 0, 0, Math.PI * 2)
    } else if (mask.shape === 'diamond') {
      ctx.moveTo((left + right) / 2, top)
      ctx.lineTo(right, (top + bottom) / 2)
      ctx.lineTo((left + right) / 2, bottom)
      ctx.lineTo(left, (top + bottom) / 2)
      ctx.closePath()
    } else {
      ctx.rect(left, top, right - left, bottom - top)
    }
    ctx.fillStyle = 'rgba(255,77,80,.18)'
    ctx.strokeStyle = color
    ctx.lineWidth = 1
    ctx.fill()
    ctx.stroke()
    ctx.restore()
    return true
  }
}
