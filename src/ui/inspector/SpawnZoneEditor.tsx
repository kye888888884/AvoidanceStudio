import type { EntityBlueprint, EmitterConfig, SpawnZoneConfig } from '../../types/blueprint'
import { CommitNumberInput } from '../components/CommitInputs'

interface SpawnZoneEditorProps {
  emitter: EmitterConfig
  onUpdate: (patch: Partial<EntityBlueprint>) => void
}

export function SpawnZoneEditor({ emitter, onUpdate }: SpawnZoneEditorProps) {
  const uuid = () => crypto.randomUUID()
  const spawnZones = emitter.spawnZones ?? []
  const totalSpawnWeight = spawnZones.reduce((sum, zone) => sum + Math.max(0, zone.weight), 0)
  const updateSpawnZones = (zones: SpawnZoneConfig[]) => onUpdate({
    emitter: {
      ...emitter,
      spawnZoneMode: emitter.spawnZoneMode ?? 'one',
      spawnZones: zones,
    },
  })

  return <details className="spawn-zone-container" open>
    <summary>생성 영역 ({spawnZones.length})</summary>
    <div className={`spawn-zone-toolbar ${emitter.spawnZonesEnabled !== true ? 'opacity-45 pointer-events-none' : ''}`}>
      <label className="blueprint-checkbox"><span className="blueprint-checkbox-control">
        <input type="checkbox" checked={emitter.spawnZonesEnabled === true}
          onChange={event => onUpdate({ emitter: { ...emitter, spawnZonesEnabled: event.target.checked } })} />
        <span>사용</span>
      </span></label>
      <div className="speed-pulse-mode" role="group" aria-label="생성 영역 선택 방식">
        <button type="button"
          className={(emitter.spawnZoneMode ?? 'one') === 'one' ? 'active' : ''}
          onClick={() => onUpdate({ emitter: { ...emitter, spawnZoneMode: 'one' } })}>하나만</button>
        <button type="button"
          className={emitter.spawnZoneMode === 'all' ? 'active' : ''}
          onClick={() => onUpdate({ emitter: { ...emitter, spawnZoneMode: 'all' } })}>모두</button>
      </div>
      <button type="button" className="emitter-add-button" onClick={() => updateSpawnZones([
        ...spawnZones,
        {
          id: uuid(), shape: 'rect', weight: 1,
          angleOffsetDeg: 0,
          xMin: -100, xMax: 100, yMin: -100, yMax: 100,
          cx: 0, cy: 0, radius: 80,
        },
      ])}>+ 영역 추가</button>
    </div>
    <div className={`spawn-zone-list ${emitter.spawnZonesEnabled !== true ? 'opacity-45 pointer-events-none' : ''}`}>
      {spawnZones.map((zone, zoneIndex) => {
        const updateZone = (patch: Partial<SpawnZoneConfig>) =>
          updateSpawnZones(spawnZones.map(item => item.id === zone.id ? { ...item, ...patch } : item))
        const percentage = totalSpawnWeight > 0
          ? Math.max(0, zone.weight) / totalSpawnWeight * 100
          : 0
        return <div className="spawn-zone-card" key={zone.id}>
          <div className="spawn-zone-card-header">
            <div className="speed-pulse-mode" role="group" aria-label={`생성 영역 ${zoneIndex + 1} 형태`}>
              <button type="button" className={zone.shape === 'rect' ? 'active' : ''}
                onClick={() => updateZone({ shape: 'rect' })}>직사각형</button>
              <button type="button" className={zone.shape === 'circle' ? 'active' : ''}
                onClick={() => updateZone({ shape: 'circle' })}>원형</button>
            </div>
            <button type="button" className="spawn-zone-delete"
              onClick={() => updateSpawnZones(spawnZones.filter(item => item.id !== zone.id))}>✕</button>
          </div>
          {zone.shape === 'rect'
            ? <div className="blueprint-number-grid">
                <label>x시작<CommitNumberInput min={-10000} max={10000} step={1} required
                  value={zone.xMin} onCommit={value => updateZone({ xMin: value })} /></label>
                <label>x끝<CommitNumberInput min={-10000} max={10000} step={1} required
                  value={zone.xMax} onCommit={value => updateZone({ xMax: value })} /></label>
                <label>y시작<CommitNumberInput min={-10000} max={10000} step={1} required
                  value={zone.yMin} onCommit={value => updateZone({ yMin: value })} /></label>
                <label>y끝<CommitNumberInput min={-10000} max={10000} step={1} required
                  value={zone.yMax} onCommit={value => updateZone({ yMax: value })} /></label>
              </div>
            : <div className="blueprint-number-grid">
                <label>x중심<CommitNumberInput min={-10000} max={10000} step={1} required
                  value={zone.cx} onCommit={value => updateZone({ cx: value })} /></label>
                <label>y중심<CommitNumberInput min={-10000} max={10000} step={1} required
                  value={zone.cy} onCommit={value => updateZone({ cy: value })} /></label>
                <label>반경<CommitNumberInput min={0} max={10000} step={0.1} required
                  value={zone.radius} onCommit={value => updateZone({ radius: Math.max(0, value) })} /></label>
              </div>}
          <label>각도 추가 (°)
            <CommitNumberInput min={-36000} max={36000} step={1} required
              value={zone.angleOffsetDeg ?? 0}
              onCommit={value => updateZone({ angleOffsetDeg: value })} />
          </label>
          <label className={`spawn-zone-weight ${(emitter.spawnZoneMode === 'all') ? 'opacity-40 pointer-events-none' : ''}`}>
            확률(weight)
            <CommitNumberInput min={0} max={1000000} step={0.1} required
              disabled={emitter.spawnZoneMode === 'all'}
              value={zone.weight} onCommit={value => updateZone({ weight: Math.max(0, value) })} />
            {(emitter.spawnZoneMode ?? 'one') === 'one' &&
              <small>{percentage.toFixed(1)}%</small>}
          </label>
        </div>
      })}
      {!spawnZones.length && <p className="spawn-zone-empty">등록된 생성 영역이 없습니다.</p>}
    </div>
  </details>
}
