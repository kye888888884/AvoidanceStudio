import { useState } from 'react'
import type { EmitterDefinition, EmitterPattern, TimelineMarker } from '../types/timeline'
import './EmitterLibraryPanel.css'

interface EmitterLibraryPanelProps {
  definitions: EmitterDefinition[]
  markers: TimelineMarker[]
  selectedMarker: TimelineMarker
  selectedId: string | null
  onSelect: (id: string) => void
  onCreate: () => void
  onUpdate: (definition: EmitterDefinition) => void
  onPlace: (definition: EmitterDefinition) => void
  onDuplicate: (definition: EmitterDefinition) => void
  onDelete: (definition: EmitterDefinition) => void
}

const patterns: EmitterPattern[] = ['ring', 'polygon', 'spiral', 'aimed', 'stream']
const sprites = [
  'cherry', 'bullet', 'orb', 'needle', 'star', 'block',
] as const
const numericFields: Array<{
  key: 'intervalTicks' | 'count' | 'speed' | 'angle' | 'direction' | 'hspeed' | 'vspeed' |
    'gravity' | 'gravityDirection' | 'friction' | 'spinSpeed' | 'spreadDeg' | 'scale' |
    'accel' | 'curve' | 'radialSpeed' | 'angularSpeed' | 'bounceCount' | 'childDurationTicks'
  label: string
  min: number
  max: number
  step: number
  required?: boolean
}> = [
  { key: 'intervalTicks', label: '발사 주기 (틱)', min: 1, max: 30000, step: 1, required: true },
  { key: 'count', label: '탄 수', min: 1, max: 1000, step: 1, required: true },
  { key: 'speed', label: '탄속', min: 0, max: 100, step: 0.1, required: true },
  { key: 'angle', label: '기본 각도', min: -10000, max: 10000, step: 1 },
  { key: 'direction', label: '이동 방향 (GM deg)', min: -10000, max: 10000, step: 1 },
  { key: 'hspeed', label: 'hspeed', min: -100, max: 100, step: 0.1 },
  { key: 'vspeed', label: 'vspeed', min: -100, max: 100, step: 0.1 },
  { key: 'gravity', label: 'gravity', min: -10, max: 10, step: 0.01 },
  { key: 'gravityDirection', label: 'gravityDirection (270° 아래)', min: -10000, max: 10000, step: 1 },
  { key: 'friction', label: 'friction', min: 0, max: 10, step: 0.01 },
  { key: 'spinSpeed', label: '자전 (deg/tick)', min: -180, max: 180, step: 0.1 },
  { key: 'spreadDeg', label: '퍼짐 각도', min: 0, max: 360, step: 1 },
  { key: 'scale', label: '탄 크기', min: 0.1, max: 10, step: 0.1 },
  { key: 'accel', label: '탄 가속', min: -10, max: 10, step: 0.01 },
  { key: 'curve', label: '탄 회전', min: -180, max: 180, step: 0.1 },
  { key: 'radialSpeed', label: '극좌표 반경 속도', min: -100, max: 100, step: 0.1 },
  { key: 'angularSpeed', label: '극좌표 회전 속도', min: -180, max: 180, step: 0.1 },
  { key: 'bounceCount', label: '벽 반사 횟수', min: 0, max: 100, step: 1 },
  { key: 'childDurationTicks', label: '자식 생성기 수명 (틱)', min: 1, max: 300000, step: 1 },
]

export function EmitterLibraryPanel({
  definitions, markers, selectedMarker, selectedId, onSelect, onCreate, onUpdate, onPlace, onDuplicate, onDelete,
}: EmitterLibraryPanelProps) {
  const selected = definitions.find(definition => definition.id === selectedId)
  const updateNumber = (key: typeof numericFields[number]['key'], value: string) => {
    if (!selected) return
    if (value.trim() === '') {
      if (!numericFields.find(field => field.key === key)?.required) onUpdate({ ...selected, [key]: undefined })
      return
    }
    const number = Number(value)
    if (Number.isFinite(number)) onUpdate({ ...selected, [key]: number })
  }
  const countUses = (id: string) => markers.reduce((total, marker) =>
    total + marker.events.filter(event => event.type === 'spawn_emitter' && event.params.emitterDefId === id).length, 0)

  return <div className="emitter-library-panel">
    <section className="emitter-library-list">
      <div className="emitter-library-heading">
        <div><strong>생성기 프리셋</strong><small>{definitions.length}개 등록됨</small></div>
        <button type="button" onClick={onCreate}>＋ 새 생성기</button>
      </div>
      {definitions.length ? <div className="emitter-definition-list">
        {definitions.map(definition => <button
          type="button"
          key={definition.id}
          className={`emitter-definition-card${selectedId === definition.id ? ' active' : ''}`}
          onClick={() => onSelect(definition.id)}
        >
          <span className="emitter-definition-title">
            <i style={{ backgroundColor: definition.tint ?? '#ffffff' }} />
            <strong>{definition.name}</strong>
            <small>사용 {countUses(definition.id)}회</small>
          </span>
          <span className="emitter-definition-summary" style={definition.badgeColor ? { color: definition.badgeColor } : undefined}>
            {definition.pattern} · {definition.count}발 · {definition.intervalTicks}tick
          </span>
        </button>)}
      </div> : <p className="emitter-library-empty">등록된 생성기가 없습니다. 새 생성기를 만들어 여러 마커에서 재사용하세요.</p>}
    </section>

    {selected ? <section className="emitter-definition-editor">
      <div className="emitter-editor-heading">
        <div><strong>{selected.name}</strong><small>{selected.id}</small></div>
        <span className="emitter-editor-color" style={{ backgroundColor: selected.badgeColor ?? selected.tint ?? '#ffffff' }} />
      </div>
      <label>이름
        <input type="text" maxLength={80} value={selected.name}
          onChange={event => onUpdate({ ...selected, name: event.target.value })} />
      </label>
      <label>패턴 타입
        <select value={selected.pattern} onChange={event => onUpdate({ ...selected, pattern: event.target.value as EmitterPattern })}>
          {patterns.map(pattern => <option key={pattern}>{pattern}</option>)}
        </select>
      </label>
      <label>발사 대상
        <select value={selected.spawnKind ?? 'bullet'} onChange={event => {
          const spawnKind = event.target.value as NonNullable<EmitterDefinition['spawnKind']>
          const children = definitions.filter(definition => definition.id !== selected.id)
          onUpdate({
            ...selected,
            spawnKind,
            ...(spawnKind === 'emitter'
              ? { childEmitterDefId: selected.childEmitterDefId ?? children[0]?.id }
              : { childEmitterDefId: undefined, childDurationTicks: undefined }),
          })
        }}>
          <option value="bullet">탄막 발사</option>
          <option value="emitter">자식 생성기 발사</option>
        </select>
      </label>
      {selected.spawnKind === 'emitter' && <label>자식 생성기
        <select value={selected.childEmitterDefId ?? ''} onChange={event =>
          onUpdate({ ...selected, childEmitterDefId: event.target.value || undefined })}>
          <option value="">자식 생성기를 선택하세요</option>
          {definitions.filter(definition => definition.id !== selected.id).map(definition =>
            <option key={definition.id} value={definition.id}>{definition.name}</option>)}
        </select>
      </label>}
      <label>탄막 분류
        <input type="text" maxLength={64} value={selected.bulletClass ?? ''}
          onChange={event => onUpdate({ ...selected, bulletClass: event.target.value || undefined })} />
      </label>
      <div className="emitter-definition-numbers">
        {numericFields.map(field => <label key={field.key}>{field.label}
          <input type="number" min={field.min} max={field.max} step={field.step}
            value={selected[field.key] ?? (field.required ? 1 : field.key === 'gravityDirection' ? 270 : '')}
            onChange={event => updateNumber(field.key, event.target.value)} />
        </label>)}
      </div>
      <label>탄종
        <select value={selected.sprite ?? 'cherry'} onChange={event => onUpdate({ ...selected, sprite: event.target.value as typeof sprites[number] })}>
          {sprites.map(sprite => <option key={sprite}>{sprite}</option>)}
        </select>
      </label>
      <div className="emitter-definition-colors">
        <label>탄 틴트<input type="color" value={selected.tint ?? '#ffffff'}
          onChange={event => onUpdate({ ...selected, tint: event.target.value })} /></label>
        <label>생성기 색상<input type="color" value={selected.emitterColor ?? '#38bdf8'}
          onChange={event => onUpdate({ ...selected, emitterColor: event.target.value })} /></label>
        <label>배지 색상<input type="color" value={selected.badgeColor ?? '#a7e8d6'}
          onChange={event => onUpdate({ ...selected, badgeColor: event.target.value })} /></label>
      </div>
      <label className="emitter-definition-visible">
        <input type="checkbox" checked={selected.visible ?? true}
          onChange={event => onUpdate({ ...selected, visible: event.target.checked })} />
        생성기 표시
      </label>
      <BehaviorSteps key={JSON.stringify([selected.id, selected.behaviorSteps])} selected={selected} onUpdate={onUpdate} />
      <small>물리 속성은 50fps 틱마다 적용됩니다. 생성기 발사는 아래 배치 버튼으로 프리뷰에서 테스트할 수 있습니다.</small>
      <div className="emitter-library-actions">
        <button type="button" className="emitter-place-action" onClick={() => onPlace(selected)}>
          📍 현재 선택 마커에 배치
        </button>
        <button type="button" onClick={() => onDuplicate(selected)}>📋 복제</button>
        <button type="button" className="emitter-delete-action" onClick={() => onDelete(selected)}>🗑️ 삭제</button>
      </div>
      <small className="emitter-place-target">대상 마커: {selectedMarker.name}</small>
    </section> : <div className="emitter-library-empty emitter-no-selection">생성기를 선택하거나 새로 만들어 주세요.</div>}
  </div>
}

function BehaviorSteps({ selected, onUpdate }: { selected: EmitterDefinition; onUpdate: EmitterLibraryPanelProps['onUpdate'] }) {
  const [behaviorStepsText, setBehaviorStepsText] = useState(() => JSON.stringify(selected.behaviorSteps ?? [], null, 2))
  const [behaviorStepsError, setBehaviorStepsError] = useState('')
  const applyBehaviorSteps = () => {
    try {
      const parsed: unknown = JSON.parse(behaviorStepsText)
      if (!Array.isArray(parsed)) throw new Error('behaviorSteps는 배열이어야 합니다.')
      onUpdate({ ...selected, behaviorSteps: parsed })
      setBehaviorStepsError('')
    } catch (reason) {
      setBehaviorStepsError(reason instanceof Error ? reason.message : String(reason))
    }
  }
  return <>
    <label>behaviorSteps (JSON)
      <textarea spellCheck={false} value={behaviorStepsText}
        onChange={event => setBehaviorStepsText(event.target.value)} />
    </label>
    {behaviorStepsError && <p className="emitter-editor-error" role="alert">{behaviorStepsError}</p>}
    <button className="emitter-apply-behavior" type="button" onClick={applyBehaviorSteps}>behaviorSteps 적용</button>
  </>
}
