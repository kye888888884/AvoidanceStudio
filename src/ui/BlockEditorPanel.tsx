import { useEffect, useState } from 'react'
import type { ChangeEvent } from 'react'
import type { BlockLayoutAsset, PlacedBlock } from '../types/timeline'
import { tilesetRegistry } from '../engine/TilesetRegistry'
import { BlockLayoutThumbnail } from './BlockLayoutThumbnail'

interface Props {
  layouts?: BlockLayoutAsset[]
  onSelectLayout?: (id: string) => void
  onUpdateLayout?: (layout: BlockLayoutAsset) => void
  onNewLayout?: () => void
  onDuplicateLayout?: (id: string) => void
  onDeleteLayout?: (id: string) => void
  selectedId: string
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
  useEffect(() => tilesetRegistry.subscribe(() => setRevision(value => value + 1)), [])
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
    <div className="block-layout-library-header block-panel-section shrink-0">
      <span>저장된 블럭 배치</span>
      <button type="button" onClick={props.onNewLayout}>＋ 새 배치</button>
    </div>
    <div className="block-layout-library block-panel-section shrink-0">
      {(props.layouts ?? []).map(layout => <div key={layout.id}
        className={`block-layout-card ${props.selectedId === layout.id ? 'selected' : ''}`}>
        <button type="button" className="block-layout-preview" onClick={() => props.onSelectLayout?.(layout.id)}
          aria-label={`${layout.name} 선택`}>
          <BlockLayoutThumbnail layout={layout} ariaLabel={`${layout.name} 썸네일`} />
        </button>
        <input value={layout.name}
          onChange={event => props.onUpdateLayout?.({ ...layout, name: event.target.value })}
          aria-label="배치 이름" />
        <div className="block-layout-card-actions">
          <button type="button" onClick={() => props.onDuplicateLayout?.(layout.id)}>복제</button>
          <button type="button" onClick={() => props.onDeleteLayout?.(layout.id)}>삭제</button>
        </div>
      </div>)}
    </div>
    <label className="block-panel-section shrink-0">타일셋
      <select value={props.tilesetId} onChange={event => props.onTilesetChange(event.target.value)}>
        {tilesetRegistry.list().map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    </label>
    <label className="tileset-upload block-panel-section shrink-0">＋ 타일셋 PNG 추가<input type="file" accept="image/png" onChange={addTileset} /></label>
    <div className="tileset-grid block-panel-section shrink-0" style={{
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
    <div className="block-snap-buttons block-panel-section shrink-0">{[
      { label: '32×32', value: 32 }, { label: '16×16', value: 16 },
      { label: '8×8', value: 8 }, { label: '자유 배치', value: null },
    ].map(item => <button key={item.label} className={props.snap === item.value ? 'active' : ''}
      onClick={() => props.onSnapChange(item.value)}>{item.label}</button>)}</div>
    <div className="block-size-fields block-panel-section shrink-0">
      <label>W <input type="number" min={1} max={800} value={props.width}
        onChange={event => props.onSizeChange(Math.max(1, Number(event.target.value)), props.height)} /></label>
      <span>×</span>
      <label>H <input type="number" min={1} max={608} value={props.height}
        onChange={event => props.onSizeChange(props.width, Math.max(1, Number(event.target.value)))} /></label>
      <label className="grid-toggle"><input type="checkbox" checked={props.showGrid}
        onChange={event => props.onShowGridChange(event.target.checked)} /> 격자선 표시</label>
    </div>
    <p className="block-editor-hint block-panel-section shrink-0">🖌️ 좌클릭: 배치 · 우클릭: 지우개 · Shift+드래그: 사각형 채우기</p>
  </div>
}

export type { PlacedBlock }
