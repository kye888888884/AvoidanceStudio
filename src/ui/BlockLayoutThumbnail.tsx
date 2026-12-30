import { useEffect, useRef } from 'react'
import type { BlockLayoutAsset } from '../types/timeline'
import { decodeBlockLayoutSpriteId } from '../types/timeline'
import { tilesetRegistry } from '../engine/TilesetRegistry'

interface Props {
  layout: BlockLayoutAsset
  className?: string
  ariaLabel?: string
}

export function BlockLayoutThumbnail({ layout, className, ariaLabel }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const redraw = () => {
      const node = canvas.current
      if (!node) return
      const ctx = node.getContext('2d')
      if (!ctx) return
      node.width = 800
      node.height = 608
      ctx.clearRect(0, 0, 800, 608)
      ctx.fillStyle = '#111827'
      ctx.fillRect(0, 0, 800, 608)
      ctx.imageSmoothingEnabled = false
      for (const tile of layout.tiles) {
        const raw = decodeBlockLayoutSpriteId(tile.spriteId)
        const tileset = tilesetRegistry.get(raw.tilesetId)
        const image = tileset?.image
        const sourceSize = raw.tileSize
        const destinationX = tile.gx * 32
        const destinationY = tile.gy * 32
        if (image) {
          ctx.drawImage(
            image,
            raw.tileX * sourceSize,
            raw.tileY * sourceSize,
            sourceSize,
            sourceSize,
            destinationX,
            destinationY,
            32,
            32,
          )
        } else {
          ctx.fillStyle = '#526371'
          ctx.fillRect(destinationX, destinationY, 32, 32)
        }
      }
    }
    redraw()
    return tilesetRegistry.subscribe(redraw)
  }, [layout])

  return <canvas
    ref={canvas}
    className={className}
    role="img"
    aria-label={ariaLabel ?? `${layout.name} 미리보기`}
  />
}
