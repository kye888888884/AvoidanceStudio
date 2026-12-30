import { memo, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { getBlueprintEmitters, objectCategory } from '../types/blueprint'
import type { BehaviorModule, EmitterConfig, EntityBlueprint } from '../types/blueprint'
import type { TimelineMarker } from '../types/timeline'
import type { TimelineProject } from '../types/timeline'
import type { SpriteManager } from '../engine/SpriteManager'
import type { NumberOrRange } from '../types/randomRange'
import { getBlueprintReferences } from '../utils/blueprintReferences'
import type { BlueprintReference } from '../utils/blueprintReferences'
import { CommitInput } from './components/CommitInputs'
import { BlueprintVisualSection } from './inspector/BlueprintVisualSection'
import { BlueprintPhysicsSection } from './inspector/BlueprintPhysicsSection'
import { BlueprintEmitterSection } from './inspector/BlueprintEmitterSection'
import './BlueprintLibraryPanel.css'

interface BlueprintLibraryPanelProps {
  blueprints: EntityBlueprint[]
  spriteManager: SpriteManager | null
  markers: TimelineMarker[]
  project: TimelineProject
  selectedMarker: TimelineMarker
  selectedId: string | null
  onSelect: (id: string) => void
  onCreate: () => void
  onDuplicate: (blueprint: EntityBlueprint) => void
  onUpdate: (blueprint: EntityBlueprint) => void
  onDelete: (blueprint: EntityBlueprint, force?: boolean) => boolean
  onPlace: (blueprint: EntityBlueprint) => void
  onAddObjects: (blueprints: EntityBlueprint[], selectedId: string) => void
  onOpenEmitterOptions?: (emitter: EmitterConfig, blueprintId: string) => void
}

type StarterObjectId = 'spiral-cherry' | 'ring-cherry' | 'aimed-cherry'
type BlueprintSort = 'latest' | 'name'
const BLUEPRINT_SORT_KEY = 'avoidanceStudio.blueprintSort'

const uuid = () => crypto.randomUUID()
const categoryLabel = (blueprint: EntityBlueprint) => objectCategory(blueprint) === 'block' ? '블럭' : '탄막'
const countSpawns = (id: string, markers: TimelineMarker[]) => markers.reduce((total, marker) =>
  total + marker.events.filter(event => {
    const spawn = event.spawn ?? event.params.spawn
    if (event.type === 'spawn') return spawn?.blueprintId === id
    return event.type === 'spawn_emitter' && id === `legacy-emitter:${event.params.emitterDefId}`
  }).length, 0)

function makeStarterObjects(starter: StarterObjectId): { blueprints: EntityBlueprint[]; selectedId: string } {
  const bulletId = uuid()
  const emitterId = uuid()
  const options = {
    'spiral-cherry': { bulletName: '나선 체리', fillColor: 'rgba(56, 217, 255, 1)', outlineColor: 'rgba(255, 255, 255, 1)', emitterName: '나선 발사 오브젝트', intervalTicks: 1, count: 1, speed: 2 },
    'ring-cherry': { bulletName: '원형 체리', fillColor: 'rgba(255, 64, 94, 1)', outlineColor: 'rgba(0, 0, 0, 1)', emitterName: '12방향 원형 발사 오브젝트', intervalTicks: 60, count: 12, speed: 2 },
    'aimed-cherry': { bulletName: '조준 체리', fillColor: 'rgba(255, 50, 50, 0)', outlineColor: 'rgba(255, 255, 255, 1)', emitterName: '플레이어 조준 3방향 발사 오브젝트', intervalTicks: 30, count: 3, speed: 2.2, spreadDeg: 24 },
  }[starter]
  const bullet: EntityBlueprint = {
    id: bulletId, name: options.bulletName, kind: 'bullet',
    visual: { sprite: 'cherry', fillColor: options.fillColor, outlineColor: options.outlineColor, scale: 1 },
    modules: [{ type: 'Linear', speed: options.speed }],
  }
  const emitter: EntityBlueprint = {
    id: emitterId, name: options.emitterName, kind: 'emitter',
    visual: { fillColor: options.fillColor, outlineColor: options.outlineColor, scale: 1.2 },
    emitters: [{
      id: 'emitter_1', name: '발사기 1', enabled: true,
      spawnBlueprintId: bulletId, mode: 'normal', intervalTicks: options.intervalTicks,
      isCircular: starter === 'ring-cherry',
      aimAtPlayer: starter === 'aimed-cherry',
      angleStepDeg: starter === 'spiral-cherry' ? 12 : 0,
      count: options.count, speed: options.speed,
      ...('spreadDeg' in options && options.spreadDeg !== undefined ? { spreadDeg: options.spreadDeg } : {}),
      bulletTag: options.bulletName,
    }],
    modules: [],
  }
  return { blueprints: [bullet, emitter], selectedId: emitterId }
}

export const ObjectLibraryPanel = memo(function ObjectLibraryPanel({
  blueprints, spriteManager, markers, project, selectedMarker, selectedId, onSelect, onCreate, onDuplicate, onUpdate, onDelete, onPlace, onAddObjects, onOpenEmitterOptions,
}: BlueprintLibraryPanelProps) {
  const [listHeight, setListHeight] = useState(280)
  const panelRef = useRef<HTMLDivElement>(null)
  const resizingList = useRef(false)
  const [deleteCandidate, setDeleteCandidate] = useState<EntityBlueprint | null>(null)
  const [deleteReferences, setDeleteReferences] = useState<BlueprintReference[]>([])
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'bullet' | 'block'>('all')
  const [emitterSelection, setEmitterSelection] = useState<{ blueprintId: string; id: string } | null>(null)
  const [sortBy, setSortBy] = useState<BlueprintSort>(() => {
    try { return localStorage.getItem(BLUEPRINT_SORT_KEY) === 'name' ? 'name' : 'latest' } catch { return 'latest' }
  })
  const selectedBase = blueprints.find(blueprint => blueprint.id === selectedId) ?? blueprints[0]
  const selectedEmitters = selectedBase ? getBlueprintEmitters(selectedBase) : []
  const activeEmitterId = emitterSelection && emitterSelection.blueprintId === selectedBase?.id ? emitterSelection.id : ''
  const setActiveEmitterId = (id: string) => {
    if (selectedBase) setEmitterSelection({ blueprintId: selectedBase.id, id })
  }
  const activeEmitter = selectedEmitters.find(emitter => emitter.id === activeEmitterId) ?? selectedEmitters[0]
  const selected = selectedBase && activeEmitter ? { ...selectedBase, emitter: activeEmitter } : selectedBase
  const filtered = useMemo(() => blueprints
    .filter(blueprint => categoryFilter === 'all' || objectCategory(blueprint) === categoryFilter)
    .map((blueprint, index) => ({ blueprint, index }))
    .sort((a, b) => sortBy === 'name'
      ? (a.blueprint.name || '').localeCompare(b.blueprint.name || '', 'ko', { numeric: true, sensitivity: 'base' }) || a.index - b.index
      : (b.blueprint.updatedAt ?? 0) - (a.blueprint.updatedAt ?? 0) || a.index - b.index)
    .map(item => item.blueprint), [blueprints, sortBy, categoryFilter])
  useEffect(() => { try { localStorage.setItem(BLUEPRINT_SORT_KEY, sortBy) } catch { /* Storage may be unavailable. */ } }, [sortBy])

  const update = (patch: Partial<EntityBlueprint>) => {
    if (!selected || !selectedBase) return
    if (patch.emitter) {
      const emitters = selectedEmitters.map(emitter =>
        emitter.id === activeEmitter?.id ? { ...patch.emitter!, id: emitter.id } : emitter)
      onUpdate({ ...selectedBase, ...patch, emitter: emitters[0], emitters })
    } else onUpdate({ ...selectedBase, ...patch })
  }
  const addEmitter = (source?: EmitterConfig) => {
    if (!selectedBase) return
    const emitters = selectedEmitters.length ? selectedEmitters : []
    const id = uuid()
    const defaultSpawnBlueprintId = source?.spawnBlueprintId || blueprints.find(blueprint => blueprint.id !== selectedBase.id)?.id
    const next: EmitterConfig = source
      ? { ...source, id, name: `${source.name ?? '발사기'} 복사` }
      : {
        id, name: `발사기 ${emitters.length + 1}`, enabled: Boolean(defaultSpawnBlueprintId),
        ...(defaultSpawnBlueprintId ? { spawnBlueprintId: defaultSpawnBlueprintId } : {}),
        mode: 'normal', intervalTicks: 20, count: 8, spreadDeg: 0, speed: 4,
        angleDeg: 0, angleStepDeg: 0, layoutSpeedMode: 'fixed', arrivalTicks: 50,
      }
    const updated = [...emitters, next]
    onUpdate({ ...selectedBase, emitter: updated[0], emitters: updated })
    setActiveEmitterId(id)
  }
  const removeEmitter = (id: string) => {
    if (!selectedBase) return
    const emitters = selectedEmitters.filter(emitter => emitter.id !== id)
    onUpdate({ ...selectedBase, emitter: emitters[0], emitters })
    setActiveEmitterId(emitters[0]?.id ?? '')
  }
  const updateVisual = (key: string, value: string | number | boolean | NumberOrRange | undefined) => {
    if (!selected) return
    const visual = { ...selected.visual }
    if (value === undefined) delete visual[key as keyof typeof visual]
    else Object.assign(visual, { [key]: value })
    if (key === 'fillColor') delete visual.tint
    update({ visual })
  }
  const updatePropertyModule = (type: 'Linear' | 'Gravity', patch: Record<string, unknown>) => {
    if (!selected) return
    const modules = [...selected.modules]
    const index = modules.findIndex(module => module.type === type)
    if (index >= 0) {
      const current = modules[index]
      modules[index] = { ...current, ...patch } as BehaviorModule
    } else {
      modules.push(type === 'Linear'
        ? { type: 'Linear', speed: 2, ...patch } as BehaviorModule
        : { type: 'Gravity', gravity: 0.2, gravityDirection: 270, ...patch } as BehaviorModule)
    }
    update({ modules })
  }
  const addStarterObject = (starter: StarterObjectId) => {
    const objects = makeStarterObjects(starter)
    onAddObjects(objects.blueprints, objects.selectedId)
  }
  const requestDelete = (blueprint: EntityBlueprint) => {
    const references = getBlueprintReferences(project, blueprint.id)
    if (references.length === 0) { onDelete(blueprint); return }
    setDeleteCandidate(blueprint)
    setDeleteReferences(references)
  }

  return <div ref={panelRef} className="blueprint-library-panel" style={{ '--blueprint-list-height': `${listHeight}px` } as CSSProperties}>
    <section className="blueprint-list-section">
      <div className="blueprint-heading"><div><strong>📦 오브젝트</strong><small>{blueprints.length}개 · OBJECT COMPOSITION</small></div></div>
      <div className="blueprint-toolbar">
        <div className="blueprint-toolbar-left">
          <div className="blueprint-kind-filters" role="group" aria-label="오브젝트 종류 필터">
            {([['all', '전체'], ['bullet', '탄막'], ['block', '블럭']] as const).map(([category, label]) =>
              <button key={category} type="button" className={categoryFilter === category ? 'active' : ''} aria-pressed={categoryFilter === category}
                onClick={() => setCategoryFilter(category)}>{label}</button>)}
          </div>
          <div className="blueprint-sort-toggle" role="group" aria-label="오브젝트 정렬">
            <button type="button" className={sortBy === 'latest' ? 'active' : ''} aria-pressed={sortBy === 'latest'} onClick={() => setSortBy('latest')}>최신순</button>
            <button type="button" className={sortBy === 'name' ? 'active' : ''} aria-pressed={sortBy === 'name'} onClick={() => setSortBy('name')}>이름순</button>
          </div>
        </div>
        <div className="blueprint-heading-actions">
          <button type="button" className="blueprint-create-button" onClick={onCreate}>＋ 새 오브젝트</button>
          <details className="starter-examples">
            <summary>✨ 예시 추가 ▾</summary>
            <div className="starter-examples-menu">
              <button type="button" onClick={event => { addStarterObject('spiral-cherry'); event.currentTarget.closest('details')?.removeAttribute('open') }}>🌀 나선 체리 오브젝트</button>
              <button type="button" onClick={event => { addStarterObject('ring-cherry'); event.currentTarget.closest('details')?.removeAttribute('open') }}>⭕ 원형 체리 오브젝트</button>
              <button type="button" onClick={event => { addStarterObject('aimed-cherry'); event.currentTarget.closest('details')?.removeAttribute('open') }}>🎯 조준 체리 오브젝트</button>
            </div>
          </details>
        </div>
      </div>
      <div className="blueprint-list">
        {filtered.map(blueprint => <div className="blueprint-list-item" key={blueprint.id}>
          <button type="button" className={`blueprint-card${selectedId === blueprint.id ? ' active' : ''}`} onClick={() => onSelect(blueprint.id)}>
            <span className="blueprint-card-heading"><i className={`object-category-badge ${objectCategory(blueprint)}`}>{categoryLabel(blueprint)}</i><strong>{blueprint.name}</strong><small>스폰 {countSpawns(blueprint.id, markers)}회</small></span>
            <span className="blueprint-card-summary">{categoryLabel(blueprint)} · 발사: {getBlueprintEmitters(blueprint).some(item => item.enabled !== false)
              ? getBlueprintEmitters(blueprint).filter(item => item.enabled !== false).map(item => blueprints.find(target => target.id === item.spawnBlueprintId)?.name ?? '대상 없음').join(', ')
              : '없음'}{' · '}{blueprint.modules.map(module => module.type).join(' + ') || '모듈 없음'}</span>
          </button>
        </div>)}
        {!filtered.length && <p className="blueprint-empty">이 종류의 오브젝트가 없습니다.</p>}
      </div>
    </section>
    <div className="blueprint-list-splitter" role="separator" aria-orientation="horizontal" aria-label="오브젝트 목록 높이 조절" title="드래그하여 목록/인스펙터 높이 조절"
      onPointerDown={event => { resizingList.current = true; event.currentTarget.setPointerCapture(event.pointerId); event.preventDefault() }}
      onPointerMove={event => { if (!resizingList.current || !panelRef.current) return; const bounds = panelRef.current.getBoundingClientRect(); setListHeight(Math.max(150, Math.min(bounds.height - 230, event.clientY - bounds.top))) }}
      onPointerUp={event => { resizingList.current = false; if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId) }}
      onPointerCancel={() => { resizingList.current = false }} />

    {selected ? <section className="blueprint-editor">
      <div className="blueprint-editor-heading">
        <div><strong><span className={`object-category-badge ${objectCategory(selected)}`}>{categoryLabel(selected)}</span></strong>
          <CommitInput className="blueprint-name-input" aria-label="오브젝트 이름" maxLength={80} value={selected.name} onCommit={value => {
            const name = value.trim() || `오브젝트 ${Math.max(1, blueprints.findIndex(blueprint => blueprint.id === selected.id) + 1)}`
            if (name !== selected.name) update({ name })
          }} /><small>{selected.id}</small></div>
        <div className="blueprint-editor-actions">
          <button type="button" title="오브젝트 복제 (Ctrl+Shift+D)" onClick={() => onDuplicate(selected)}>복제</button>
          <button type="button" className="blueprint-delete" onClick={() => requestDelete(selected)}>삭제</button>
        </div>
      </div>
      <BlueprintVisualSection selected={selected} project={project} spriteManager={spriteManager} update={update} updateVisual={updateVisual} />
      <BlueprintPhysicsSection selected={selected} update={update} updatePropertyModule={updatePropertyModule} />
      <BlueprintEmitterSection selected={selected} selectedBase={selectedBase} selectedEmitters={selectedEmitters} blueprints={blueprints} project={project}
        onUpdate={onUpdate} addEmitter={addEmitter} removeEmitter={removeEmitter} setActiveEmitterId={setActiveEmitterId} onOpenEmitterOptions={onOpenEmitterOptions} />
      <div className="blueprint-editor-actions"><button type="button" onClick={() => onPlace(selected)}>📍 현재 선택 마커에 스폰</button><small>대상 마커: {selectedMarker.name}</small></div>
    </section> : <p className="blueprint-empty">오브젝트를 선택하거나 새로 만들어 주세요.</p>}
    {deleteCandidate && <div className="blueprint-delete-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setDeleteCandidate(null) }}>
      <section className="blueprint-delete-dialog" role="dialog" aria-modal="true" aria-labelledby="blueprint-delete-title">
        <strong id="blueprint-delete-title">"{deleteCandidate.name}" 오브젝트가 참조 중입니다.</strong>
        <p>삭제하면 아래 연결도 함께 제거됩니다.</p>
        <ul>{deleteReferences.map((reference, index) => <li key={`${reference.type}-${reference.label}-${reference.detail}-${index}`}><span>{reference.label}</span><small> · {reference.detail}</small></li>)}</ul>
        <div><button type="button" onClick={() => setDeleteCandidate(null)}>취소</button><button type="button" className="force-delete" onClick={() => { if (onDelete(deleteCandidate, true)) setDeleteCandidate(null) }}>참조 끊고 강제 삭제</button></div>
      </section>
    </div>}
  </div>
})
