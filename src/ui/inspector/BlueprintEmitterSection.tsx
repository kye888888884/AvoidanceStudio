import type { EntityBlueprint, EmitterConfig } from '../../types/blueprint'
import type { TimelineProject } from '../../types/timeline'
import { objectCategory } from '../../types/blueprint'
import { CommitNumberInput, CommitTextInput } from '../components/CommitInputs'
import { SpawnZoneEditor } from './SpawnZoneEditor'

interface BlueprintEmitterSectionProps {
  selected: EntityBlueprint
  selectedBase: EntityBlueprint
  selectedEmitters: EmitterConfig[]
  blueprints: EntityBlueprint[]
  project: TimelineProject
  onUpdate: (blueprint: EntityBlueprint) => void
  addEmitter: (source?: EmitterConfig) => void
  removeEmitter: (id: string) => void
  setActiveEmitterId: (id: string) => void
  onOpenEmitterOptions?: (emitter: EmitterConfig, blueprintId: string) => void
}

export function BlueprintEmitterSection({ selected, selectedBase, selectedEmitters, blueprints, project, onUpdate, addEmitter, removeEmitter, setActiveEmitterId, onOpenEmitterOptions }: BlueprintEmitterSectionProps) {
  return (
      <>
      {objectCategory(selected) === 'bullet' && <details className="blueprint-section-dropdown" open>
        <summary>③ 발사기</summary>
        <button type="button" className="emitter-add-button" onClick={() => addEmitter()}>+ 발사기 추가</button>
        <div className="emitter-card-list">
          {selectedEmitters.map((emitter, index) => {
            const update = (patch: Partial<EntityBlueprint>) => {
              if (!selectedBase) return
              if (patch.emitter) {
                const emitters = selectedEmitters.map(item => item.id === emitter.id ? { ...patch.emitter!, id: item.id } : item)
                onUpdate({ ...selectedBase, ...patch, emitter: emitters[0], emitters })
              } else onUpdate({ ...selectedBase, ...patch })
            }
            return <details className="emitter-entry" key={emitter.id} open>
              <summary>{emitter.name ?? `발사기 ${index + 1}`}</summary>
              <div className="emitter-card">
            <label className="blueprint-checkbox"><span className="blueprint-checkbox-control">
              <input type="checkbox" checked={emitter.enabled !== false}
                onChange={event => {
                  const emitters = selectedEmitters.map(item => item.id === emitter.id ? { ...item, enabled: event.target.checked } : item)
                  if (selectedBase) onUpdate({ ...selectedBase, emitter: emitters[0], emitters })
                }} />
              <span>ON</span>
            </span></label>
            <CommitTextInput value={emitter.name ?? `발사기 ${index + 1}`} onCommit={value => {
              const emitters = selectedEmitters.map(item => item.id === emitter.id ? { ...item, name: value } : item)
              if (selectedBase) onUpdate({ ...selectedBase, emitter: emitters[0], emitters })
            }} aria-label="발사기 이름" />
            <span className="emitter-card-summary-badge">
              대상: {blueprints.find(blueprint => blueprint.id === (emitter.spawnBlueprintId ?? emitter.bulletBlueprintId))?.name ?? '미선택'}
            </span>
            <span className="emitter-card-summary-badge">
              {(emitter.mode ?? 'normal') === 'layout'
                ? `좌표 배치 · ${(project.coordinateLayouts ?? []).find(layout => layout.id === emitter.coordinateLayoutId)?.name ?? '미선택'}`
                : `일반 발사 · ${typeof emitter.count === 'number' ? emitter.count : '랜덤'}발`}
            </span>
            <button type="button" className="emitter-card-toggle" onClick={() => {
              setActiveEmitterId(emitter.id)
              onOpenEmitterOptions?.(emitter, selectedBase!.id)
            }}>
              창 열기
            </button>
            <button type="button" className="emitter-card-action" onClick={() => addEmitter(emitter)}>복제</button>
            <button type="button" className="emitter-card-action emitter-card-delete" onClick={() => removeEmitter(emitter.id)}>삭제</button>
              </div>
              <div className="emitter-core-controls">
                <label>발사 횟수
                  <CommitNumberInput min={0} max={100000} step={1} required
                    value={Math.max(0, Math.round(emitter.emitCount ?? 0))}
                    onCommit={value => update({ emitter: {
                      ...emitter,
                      emitCount: Math.max(0, Math.round(value)),
                    } })} />
                  <small>0 = 무제한</small>
                </label>
                <label className="blueprint-checkbox"><span className="blueprint-checkbox-control"><input type="checkbox"
                  checked={emitter.emitOnDespawn === true}
                  onChange={event => update({ emitter: { ...emitter, emitOnDespawn: event.target.checked } })} /><span>소멸 시 발사</span></span></label>
              </div>
              <SpawnZoneEditor
                emitter={emitter}
                onUpdate={patch => update(patch)}
              />
            </details>
          })}
        </div>
      </details>}
      </>
  )
}
