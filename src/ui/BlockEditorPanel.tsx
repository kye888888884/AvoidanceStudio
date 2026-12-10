import { useEffect, useState } from 'react'
import type { ChangeEvent } from 'react'
import type { BlockSegment, PlacedBlock } from '../types/timeline'
import { tilesetRegistry } from '../engine/TilesetRegistry'

interface Props {
  segments: BlockSegment[]
  selectedId: string
  timeSec: number
  onSelect: (id: string) => void
  onUpdateSegment: (segment: BlockSegment) => void
  onSplit: () => void
  onNewEmpty: () => void
  onCopyPrevious: () => void
  onClear: () => void
  onDelete: () => void
  onFillDefaultArena: () => void
  snap: number | null
  onSnapChange: (snap: number | null) => void
  width: number
  height: number
  onSizeChange: (width: number, height: number) => void
  showGrid: boolean
  onShowGridChange: (show: boolean) => void
  tilesetId: string
  onTilesetChange: (id: string) => void
  tileX: number
  tileY: number
  onTileChange: (x: number, y: number) => void
}

export function BlockEditorPanel(props: Props) {
  const [revision, setRevision] = useState(0)
  const [name, setName] = useState('')
  const segment = props.segments.find(item => item.id === props.selectedId) ?? props.segments[0]
  useEffect(() => tilesetRegistry.subscribe(() => setRevision(value => value + 1)), [])
  useEffect(() => { if (segment) setName(segment.name) }, [segment?.id, segment?.name])
  if (!segment) return <div className="block-editor"><p>블럭 구간이 없습니다.</p></div>
  const tileset = tilesetRegistry.get(props.tilesetId) ?? tilesetRegistry.list()[0]
  void revision
  const addTileset = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    const id = `custom-${Date.now()}`
    const image = new Image()
    const src = URL.createObjectURL(file)
    image.onload = () => {
      tilesetRegistry.addCustom(id, file.name.replace(/\.png$/i, ''), src, image)
      setRevision(value => value + 1)
      props.onTilesetChange(id)
    }
    image.src = src
    event.target.value = ''
  }
  return <div className="block-editor">
    <h3>🧱 블럭 배치</h3>
    <label>활성 구간
      <select value={segment.id} onChange={event => props.onSelect(event.target.value)}>
        {props.segments.map(item => <option key={item.id} value={item.id}>{item.name} · {item.blocks.length}개</option>)}
      </select>
    </label>
    <label>구간 이름
      <input value={name} onChange={event => setName(event.target.value)}
        onBlur={() => props.onUpdateSegment({ ...segment, name: name.trim() || '새 구간' })} />
    </label>
    <div className="block-editor-time">{segment.startSec.toFixed(2)}s — {segment.endSec.toFixed(2)}s · {segment.blocks.length}개 배치</div>
    <div className="block-editor-actions">
      <button onClick={props.onSplit}>현재 위치에서 구간 분할</button>
      <button onClick={props.onNewEmpty}>＋ 새 빈 구간</button>
      <button onClick={props.onCopyPrevious}>직전 구간 배치 복사</button>
      <button onClick={props.onClear}>현재 구간 비우기</button>
      <button onClick={props.onFillDefaultArena}>기본 테두리 채우기</button>
      <button onClick={props.onDelete} disabled={props.segments.length < 2}>구간 삭제</button>
    </div>
    <label>타일셋
      <select value={props.tilesetId} onChange={event => props.onTilesetChange(event.target.value)}>
        {tilesetRegistry.list().map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    </label>
    <label className="tileset-upload">＋ 타일셋 PNG 추가<input type="file" accept="image/png" onChange={addTileset} /></label>
    <div className="tileset-grid" style={{
      gridTemplateColumns: `repeat(${Math.max(1, tileset?.cols ?? 1)}, 64px)`,
    }}>
      {Array.from({ length: Math.max(1, (tileset?.cols ?? 0) * (tileset?.rows ?? 0)) }, (_, index) => {
        const x = tileset?.cols ? index % tileset.cols : 0
        const y = tileset?.cols ? Math.floor(index / tileset.cols) : 0
        return <button key={index} className={x === props.tileX && y === props.tileY ? 'selected' : ''}
          title={`타일 ${x}, ${y}`} style={tileset?.image ? {
            backgroundPosition: `-${x * 64}px -${y * 64}px`, backgroundImage: `url("${tileset.src}")`,
            backgroundSize: `${tileset.cols * 64}px ${tileset.rows * 64}px`,
          } : undefined} onClick={() => props.onTileChange(x, y)} />
      })}
    </div>
    <div className="block-snap-buttons">{[
      { label: '32×32', value: 32 }, { label: '16×16', value: 16 },
      { label: '8×8', value: 8 }, { label: '자유 배치', value: null },
    ].map(item => <button key={item.label} className={props.snap === item.value ? 'active' : ''}
      onClick={() => props.onSnapChange(item.value)}>{item.label}</button>)}</div>
    <div className="block-size-fields">
      <label>W <input type="number" min={1} max={800} value={props.width}
        onChange={event => props.onSizeChange(Math.max(1, Number(event.target.value)), props.height)} /></label>
      <span>×</span>
      <label>H <input type="number" min={1} max={608} value={props.height}
        onChange={event => props.onSizeChange(props.width, Math.max(1, Number(event.target.value)))} /></label>
      <label className="grid-toggle"><input type="checkbox" checked={props.showGrid}
        onChange={event => props.onShowGridChange(event.target.checked)} /> 격자선 표시</label>
    </div>
    <p className="block-editor-hint">🖌️ 좌클릭: 배치 · 우클릭: 지우개 · Shift+드래그: 사각형 채우기</p>
  </div>
}

export type { PlacedBlock }
