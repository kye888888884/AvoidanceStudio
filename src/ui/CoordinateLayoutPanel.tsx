import type { CoordinateLayoutAsset } from '../types/blueprint'
import { CommitTextInput } from './components/CommitInputs'
import './CoordinateLayout.css'

interface Props {
  layouts: CoordinateLayoutAsset[]
  selectedId: string
  onSelectLayout: (id: string) => void
  onUpdateLayout: (layout: CoordinateLayoutAsset) => void
  onNewLayout: () => void
  onDuplicateLayout: (id: string) => void
  onDeleteLayout: (id: string) => void
}

export function CoordinateLayoutPanel({
  layouts, selectedId, onSelectLayout, onUpdateLayout, onNewLayout, onDuplicateLayout, onDeleteLayout,
}: Props) {
  return <div className="coordinate-layout-panel">
    <div className="coordinate-layout-library-header">
      <strong>좌표 배치 에셋</strong>
      <button type="button" onClick={onNewLayout}>＋ 새 좌표 배치</button>
    </div>
    <div className="coordinate-layout-list">
      {layouts.map(layout => <div key={layout.id}
        className={`coordinate-layout-card ${selectedId === layout.id ? 'selected' : ''}`}>
        <button type="button" className="coordinate-layout-preview"
          onClick={() => onSelectLayout(layout.id)} aria-label={`${layout.name} 편집 창 열기`}>
          <svg viewBox="-400 -304 800 608" aria-label={`${layout.name} 미리보기`}>
            <rect x="-400" y="-304" width="800" height="608" rx="4" fill="#111827" />
            <line x1="-400" y1="0" x2="400" y2="0" stroke="#587789" strokeWidth="1" />
            <line x1="0" y1="-304" x2="0" y2="304" stroke="#587789" strokeWidth="1" />
            {layout.points.map(point => <circle key={point.id} cx={point.dx} cy={point.dy}
              r="5" fill="#74d7c1" stroke="#d0fff4" strokeWidth="2" />)}
          </svg>
        </button>
        <CommitTextInput value={layout.name} aria-label="좌표 배치 이름"
          onCommit={name => onUpdateLayout({ ...layout, name: name.trim() || '새 좌표 배치' })} />
        <div className="coordinate-layout-card-meta">
          <span>{layout.points.length}개</span>
          <span>{layout.gridX}×{layout.gridY}</span>
        </div>
        <div className="coordinate-layout-card-actions">
          <button type="button" onClick={() => onSelectLayout(layout.id)}>편집</button>
          <button type="button" onClick={() => onDuplicateLayout(layout.id)}>복제</button>
          <button type="button" className="danger" onClick={() => onDeleteLayout(layout.id)}>삭제</button>
        </div>
      </div>)}
      {!layouts.length && <p className="coordinate-layout-empty">저장된 좌표 배치가 없습니다.</p>}
    </div>
  </div>
}
