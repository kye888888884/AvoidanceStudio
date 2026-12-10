import type { PlacedBlock } from '../types/timeline'

export const BLOCK_GRID_CELL_SIZE = 32
export const BLOCK_GRID_COLS = 25
export const BLOCK_GRID_ROWS = 19

const CELL_COUNT = BLOCK_GRID_COLS * BLOCK_GRID_ROWS
const blockGridCache = new WeakMap<PlacedBlock[], BlockSpatialGrid>()
const cellOf = (value: number, limit: number) =>
  Math.max(0, Math.min(limit - 1, Math.floor(value / BLOCK_GRID_CELL_SIZE)))

export class BlockSpatialGrid {
  readonly blocks: PlacedBlock[]
  private readonly cells: number[][]
  private readonly visited: Uint32Array
  private queryStamp = 0

  constructor(blocks: PlacedBlock[]) {
    this.blocks = blocks
    this.cells = Array.from({ length: CELL_COUNT }, () => [])
    this.visited = new Uint32Array(blocks.length)
    blocks.forEach((block, index) => {
      if (block.w <= 0 || block.h <= 0) return
      const left = Math.max(0, Math.floor(block.x / BLOCK_GRID_CELL_SIZE))
      const top = Math.max(0, Math.floor(block.y / BLOCK_GRID_CELL_SIZE))
      const right = Math.min(BLOCK_GRID_COLS - 1, Math.floor((block.x + block.w - 1e-9) / BLOCK_GRID_CELL_SIZE))
      const bottom = Math.min(BLOCK_GRID_ROWS - 1, Math.floor((block.y + block.h - 1e-9) / BLOCK_GRID_CELL_SIZE))
      for (let row = top; row <= bottom; row++) {
        for (let col = left; col <= right; col++) this.cells[row * BLOCK_GRID_COLS + col].push(index)
      }
    })
  }

  forEachCandidate(
    left: number,
    top: number,
    right: number,
    bottom: number,
    visit: (block: PlacedBlock) => void,
  ) {
    if (right < 0 || bottom < 0 || left >= 800 || top >= 608) return
    const minCol = cellOf(left, BLOCK_GRID_COLS)
    const maxCol = cellOf(right, BLOCK_GRID_COLS)
    const minRow = cellOf(top, BLOCK_GRID_ROWS)
    const maxRow = cellOf(bottom, BLOCK_GRID_ROWS)
    const stamp = ++this.queryStamp || (this.queryStamp = 1)
    for (let row = minRow; row <= maxRow; row++) {
      for (let col = minCol; col <= maxCol; col++) {
        for (const index of this.cells[row * BLOCK_GRID_COLS + col]) {
          if (this.visited[index] === stamp) continue
          this.visited[index] = stamp
          visit(this.blocks[index])
        }
      }
    }
  }
}

export function getBlockSpatialGrid(blocks: PlacedBlock[]): BlockSpatialGrid {
  let grid = blockGridCache.get(blocks)
  if (!grid) {
    grid = new BlockSpatialGrid(blocks)
    blockGridCache.set(blocks, grid)
  }
  return grid
}
