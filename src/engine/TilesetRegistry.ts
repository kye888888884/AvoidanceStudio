export interface TilesetDefinition {
  id: string
  name: string
  src: string
  tileSize: number
}

export interface TilesetEntry extends TilesetDefinition {
  image: HTMLImageElement | null
  cols: number
  rows: number
}

const definitions: TilesetDefinition[] = [
  { id: 'tileBasic', name: 'Basic', src: '/assets/tilesets/tileBasic.png', tileSize: 32 },
  { id: 'tileMetalBasic', name: 'Metal Basic', src: '/assets/tilesets/tileBasic.png', tileSize: 32 },
]

// Request only paths under public. Vite serves these from /assets and
// does not need to import the binary files as JavaScript modules.
const publicPaths = Object.keys(import.meta.glob('/public/assets/tilesets/*.{png,jpg,jpeg,webp}'))
const discoveredTilesets: Record<string, string> = {
  ...Object.fromEntries(publicPaths.map(path => [path,path.slice('/public'.length)])),
  ...import.meta.glob<string>(
    ['/assets/tilesets/*.{png,jpg,jpeg,webp}', '/src/assets/tilesets/*.{png,jpg,jpeg,webp}'],
    { eager: true, query: '?url', import: 'default' },
  ),
}

export class TilesetRegistry {
  private readonly entries = new Map<string, TilesetEntry>()
  private listeners = new Set<() => void>()
  private revision = 0
  private started = false

  constructor() {
    const merged = [...definitions]
    for (const [globPath, bundledUrl] of Object.entries(discoveredTilesets)) {
      const fileName = globPath.split('/').pop() ?? 'tileset'
      const name = fileName.replace(/\.(png|jpg|jpeg|webp)$/i, '')
      const id = `tileset-${name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[-]+|[-]+$/g, '') || 'unnamed'}`
      const src = globPath.includes('/public/') || globPath.startsWith('/assets/')
        ? `/assets/tilesets/${fileName}`
        : bundledUrl
      if (!merged.some(definition => definition.name === name || definition.src === src)) {
        merged.push({ id, name, src, tileSize: 32 })
      }
    }
    for (const definition of merged) {
      const entry: TilesetEntry = { ...definition, image: null, cols: 0, rows: 0 }
      this.entries.set(entry.id, entry)
    }
  }

  private loadTiles() {
    if (this.started || typeof Image === 'undefined') return
    this.started = true
    for (const entry of this.entries.values()) {
      if (entry.image) continue
      const image = new Image()
      image.onload = () => {
        entry.image = image
        entry.cols = Math.floor(image.naturalWidth / entry.tileSize)
        entry.rows = Math.floor(image.naturalHeight / entry.tileSize)
        this.revision++
        this.listeners.forEach(listener => listener())
      }
      image.onerror = () => {
        entry.image = null
        this.revision++
        this.listeners.forEach(listener => listener())
      }
      image.src = entry.src
    }
  }

  list() { this.loadTiles(); return [...this.entries.values()] }
  get(id: string) { this.loadTiles(); return this.entries.get(id) ?? null }
  getRevision() { return this.revision }
  addCustom(id: string, name: string, src: string, image: HTMLImageElement, tileSize = 32) {
    this.entries.set(id, {
      id, name, src, tileSize, image,
      cols: Math.floor(image.naturalWidth / tileSize),
      rows: Math.floor(image.naturalHeight / tileSize),
    })
    this.revision++
    this.listeners.forEach(listener => listener())
  }
  subscribe(listener: () => void) {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  draw(ctx: CanvasRenderingContext2D, block: {
    x: number; y: number; w: number; h: number; tilesetId: string
    tileX: number; tileY: number; tileSize: number; tiledRender?: boolean
  }) {
    const tileset = this.get(block.tilesetId)
    const image = tileset?.image
    if (image && block.tileX < tileset.cols && block.tileY < tileset.rows) {
      ctx.imageSmoothingEnabled = false
      if (block.tiledRender === false) {
        ctx.drawImage(image, block.tileX * block.tileSize, block.tileY * block.tileSize,
          block.tileSize, block.tileSize, block.x, block.y, block.w, block.h)
        return
      }
      ctx.save()
      ctx.beginPath()
      ctx.rect(block.x, block.y, block.w, block.h)
      ctx.clip()
      for (let y = block.y; y < block.y + block.h; y += block.tileSize) {
        for (let x = block.x; x < block.x + block.w; x += block.tileSize) {
          ctx.drawImage(image, block.tileX * block.tileSize, block.tileY * block.tileSize,
            block.tileSize, block.tileSize, x, y,
            Math.min(block.tileSize, block.x + block.w - x),
            Math.min(block.tileSize, block.y + block.h - y))
        }
      }
      ctx.restore()
      return
    }
    ctx.fillStyle = '#526371'
    ctx.fillRect(block.x, block.y, block.w, block.h)
    ctx.strokeStyle = '#a4bbc8'
    ctx.lineWidth = 1
    ctx.strokeRect(block.x + 0.5, block.y + 0.5, Math.max(0, block.w - 1), Math.max(0, block.h - 1))
    ctx.beginPath()
    ctx.moveTo(block.x, block.y)
    ctx.lineTo(block.x + block.w, block.y + block.h)
    ctx.moveTo(block.x + block.w, block.y)
    ctx.lineTo(block.x, block.y + block.h)
    ctx.stroke()
  }
}

export const tilesetRegistry = new TilesetRegistry()
