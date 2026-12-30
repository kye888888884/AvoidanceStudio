import { useCallback, useEffect, useRef } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import type { BlockLayoutAsset, PlacedBlock } from '../types/timeline'
import { decodeBlockLayoutSpriteId } from '../types/timeline'
import { tilesetRegistry } from '../engine/TilesetRegistry'

interface Props {
  enabled: boolean
  snap: number | null
  width: number
  height: number
  tilesetId: string
  tileX: number
  tileY: number
  showGrid: boolean
  layout?: BlockLayoutAsset
  onPaint: (x: number, y: number, erase: boolean) => void
  onFill: (x1: number, y1: number, x2: number, y2: number) => void
}

export function BlockCanvasOverlay({
  enabled, snap, width, height, tilesetId, tileX, tileY, showGrid, layout, onPaint, onFill,
}: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const pointer = useRef<{ x: number; y: number; erase: boolean; shift: boolean; startX: number; startY: number; pointerId: number } | null>(null)
  const lastCell = useRef('')
  const position = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect()
    const x = (event.clientX - bounds.left) * 800 / bounds.width
    const y = (event.clientY - bounds.top) * 608 / bounds.height
    const unit = snap ?? 1
    return { x: Math.max(0, Math.min(800 - width, Math.floor(x / unit) * unit)), y: Math.max(0, Math.min(608 - height, Math.floor(y / unit) * unit)) }
  }
  const redraw = useCallback((x?: number, y?: number, startX?: number, startY?: number) => {
    const node = canvas.current
    const ctx = node?.getContext('2d')
    if (!node || !ctx) return
    node.width = 800
    node.height = 608
    ctx.clearRect(0, 0, 800, 608)
    if (showGrid) {
      ctx.strokeStyle = 'rgba(190,220,235,.16)'
      ctx.lineWidth = 1
      const step = snap ?? 32
      for (let gx = 0; gx <= 800; gx += step) { ctx.beginPath(); ctx.moveTo(gx + .5, 0); ctx.lineTo(gx + .5, 608); ctx.stroke() }
      for (let gy = 0; gy <= 608; gy += step) { ctx.beginPath(); ctx.moveTo(0, gy + .5); ctx.lineTo(800, gy + .5); ctx.stroke() }
    }
    if (layout) {
      ctx.imageSmoothingEnabled = false
      for (const tile of layout.tiles) {
        const decoded = decodeBlockLayoutSpriteId(tile.spriteId)
        const block: PlacedBlock = {
          id: 'layout-preview', x: tile.gx * 32, y: tile.gy * 32,
          w: decoded.width, h: decoded.height, width: decoded.width, height: decoded.height,
          tilesetId: decoded.tilesetId, tileX: decoded.tileX, tileY: decoded.tileY,
          tileSize: decoded.tileSize, tiledRender: decoded.tiledRender, zIndex: decoded.zIndex,
        }
        tilesetRegistry.draw(ctx, block)
      }
    }
    if (x === undefined || y === undefined) return
    const active = pointer.current
    if (active?.shift && startX !== undefined && startY !== undefined) {
      ctx.fillStyle = 'rgba(117,230,202,.22)'
      ctx.strokeStyle = '#83e9d1'
      ctx.fillRect(Math.min(startX, x), Math.min(startY, y),
        Math.abs(x - startX) + width, Math.abs(y - startY) + height)
      ctx.strokeRect(Math.min(startX, x) + .5, Math.min(startY, y) + .5,
        Math.abs(x - startX) + width - 1, Math.abs(y - startY) + height - 1)
      return
    }
    if (!active?.erase) {
      const ghost: PlacedBlock = {
        id: 'preview', x, y, w: width, h: height, tilesetId, tileX, tileY, tileSize: 32,
      }
      ctx.globalAlpha = .55
      tilesetRegistry.draw(ctx, ghost)
      ctx.globalAlpha = 1
    }
    ctx.strokeStyle = active?.erase ? '#ff7790' : '#a6f1dc'
    ctx.strokeRect(x + .5, y + .5, Math.max(0, width - 1), Math.max(0, height - 1))
  }, [layout, showGrid, snap, width, height, tilesetId, tileX, tileY])
  useEffect(() => {
    const refresh = () => {
      const active = pointer.current
      redraw(active?.x, active?.y, active?.startX, active?.startY)
    }
    refresh()
    return tilesetRegistry.subscribe(refresh)
  }, [redraw])
  const move = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const pos = position(event)
    const active = pointer.current
    if (active && active.pointerId === event.pointerId) {
      active.x = pos.x
      active.y = pos.y
      if (!active.shift) {
        const key = `${active.erase}:${pos.x}:${pos.y}`
        if (key !== lastCell.current) {
          lastCell.current = key
          onPaint(pos.x, pos.y, active.erase)
        }
      }
      redraw(pos.x, pos.y, active.startX, active.startY)
    } else {
      redraw(pos.x, pos.y)
    }
  }
  const begin = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!enabled || event.button > 2) return
    event.preventDefault()
    const pos = position(event)
    const gesture = {
      ...pos, startX: pos.x, startY: pos.y, erase: event.button === 2,
      shift: event.shiftKey && event.button === 0, pointerId: event.pointerId,
    }
    pointer.current = gesture
    lastCell.current = ''
    event.currentTarget.setPointerCapture(event.pointerId)
    if (!gesture.shift) {
      onPaint(pos.x, pos.y, gesture.erase)
      lastCell.current = `${gesture.erase}:${pos.x}:${pos.y}`
    }
    redraw(pos.x, pos.y, pos.x, pos.y)
  }
  const end = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const active = pointer.current
    if (!active || active.pointerId !== event.pointerId) return
    const pos = position(event)
    if (active.shift) onFill(active.startX, active.startY, pos.x, pos.y)
    pointer.current = null
    lastCell.current = ''
    redraw()
  }
  return <canvas ref={canvas} className={`block-canvas-overlay ${enabled ? 'active' : ''}`}
    aria-label="블럭 배치 캔버스 오버레이"
    style={{ display: enabled ? 'block' : 'none' }}
    onPointerDown={begin} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
    onContextMenu={event => event.preventDefault()} />
}
