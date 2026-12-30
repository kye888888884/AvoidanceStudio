import type { BlockLayoutAsset, BlockLayoutTile } from '../types/timeline'

export type BlockLayoutSegmentKind = 'corner' | 'h_bar' | 'v_bar'

export interface BlockLayoutSegment {
  kind: BlockLayoutSegmentKind
  x: number
  y: number
  gx: number
  gy: number
  width: number
  height: number
  zIndex: number
  spriteId: string
  sourceTile?: BlockLayoutTile
  tileStrip: BlockLayoutTile[]
}

export function decomposeBlockLayout(layout: BlockLayoutAsset): BlockLayoutSegment[] {
  const tileMap = new Map<string, BlockLayoutTile>()
  for (const tile of layout.tiles) tileMap.set(`${tile.gx},${tile.gy}`, tile)
  const has = (gx: number, gy: number) => tileMap.has(`${gx},${gy}`)
  const remaining = new Map(tileMap)
  const segments: BlockLayoutSegment[] = []

  for (const [key, tile] of tileMap) {
    const hasHoriz = has(tile.gx - 1, tile.gy) || has(tile.gx + 1, tile.gy)
    const hasVert = has(tile.gx, tile.gy - 1) || has(tile.gx, tile.gy + 1)
    if (hasHoriz && hasVert || !hasHoriz && !hasVert) {
      remaining.delete(key)
      segments.push({
        kind: 'corner',
        x: tile.gx * 32,
        y: tile.gy * 32,
        gx: tile.gx,
        gy: tile.gy,
        width: 32,
        height: 32,
        zIndex: 10,
        spriteId: tile.spriteId ?? '',
        sourceTile: tile,
        tileStrip: [tile],
      })
    }
  }

  const horizontal = [...remaining.values()].sort((a, b) => a.gy - b.gy || a.gx - b.gx)
  let index = 0
  while (index < horizontal.length) {
    const gy = horizontal[index].gy
    const row: BlockLayoutTile[] = []
    while (index < horizontal.length && horizontal[index].gy === gy) {
      const tile = horizontal[index]
      if (row.length > 0 && tile.gx !== row[row.length - 1].gx + 1) break
      row.push(tile)
      index++
    }
    if (row.length >= 2) {
      for (const tile of row) remaining.delete(`${tile.gx},${tile.gy}`)
      segments.push({
        kind: 'h_bar',
        x: row[0].gx * 32,
        y: gy * 32,
        gx: row[0].gx,
        gy,
        width: row.length * 32,
        height: 32,
        zIndex: 0,
        spriteId: row[0].spriteId ?? '',
        sourceTile: row[0],
        tileStrip: row,
      })
    }
  }

  const vertical = [...remaining.values()].sort((a, b) => a.gx - b.gx || a.gy - b.gy)
  index = 0
  while (index < vertical.length) {
    const gx = vertical[index].gx
    const column: BlockLayoutTile[] = []
    while (index < vertical.length && vertical[index].gx === gx) {
      const tile = vertical[index]
      if (column.length > 0 && tile.gy !== column[column.length - 1].gy + 1) break
      column.push(tile)
      index++
    }
    if (column.length > 0) {
      for (const tile of column) remaining.delete(`${tile.gx},${tile.gy}`)
      segments.push({
        kind: 'v_bar',
        x: gx * 32,
        y: column[0].gy * 32,
        gx,
        gy: column[0].gy,
        width: 32,
        height: column.length * 32,
        zIndex: 0,
        spriteId: column[0].spriteId ?? '',
        sourceTile: column[0],
        tileStrip: column,
      })
    }
  }

  return segments
}
