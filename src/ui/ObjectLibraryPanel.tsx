import { memo, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, InputHTMLAttributes } from 'react'
import { getBlueprintEmitters, normalizeBlueprintVisual, objectCategory } from '../types/blueprint'
import type { BehaviorModule, EmitterConfig, EntityBlueprint } from '../types/blueprint'
import type { TimelineEvent, TimelineMarker } from '../types/timeline'
import type { TimelineProject } from '../types/timeline'
import { getBlueprintReferences } from '../utils/blueprintReferences'
import type { BlueprintReference } from '../utils/blueprintReferences'
import type { SpriteManager } from '../engine/SpriteManager'
import type { NumberOrRange } from '../types/randomRange'
import { getPreviewNumber } from '../types/randomRange'
import { RgbaColorControl } from './RgbaColorControl'
import { SpritePicker } from './SpritePicker'
import { CommitNumberInput, CommitTextInput, RandomizableNumberInput } from './components/CommitInputs'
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
}

type StarterObjectId = 'spiral-cherry' | 'ring-cherry' | 'aimed-cherry'
type ModuleType = BehaviorModule['type']
type BlueprintSort = 'latest' | 'name'
const BLUEPRINT_SORT_KEY = 'avoidanceStudio.blueprintSort'

type CommitInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onBlur' | 'onKeyDown'> & {
  value: string
  onCommit: (value: string) => void
}

function CommitInput({ value, onCommit, type = 'text', ...props }: CommitInputProps) {
  const [draft, setDraft] = useState(value)
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => setDraft(value), [value])
  const commit = () => {
    if (type === 'number' &&
        ((draft !== '' && !Number.isFinite(Number(draft))) || !inputRef.current?.checkValidity())) {
      inputRef.current?.reportValidity()
      setDraft(value)
      return
    }
    if (draft !== value) {
      onCommit(draft)
      setDraft(value)
    }
  }
  return <input
    {...props}
    ref={inputRef}
    type={type}
    value={draft}
    onChange={event => setDraft(event.target.value)}
    onBlur={commit}
    onKeyDown={event => {
      if (event.key === 'Enter') event.currentTarget.blur()
      else if (event.key === 'Escape') setDraft(value)
    }}
  />
}

const moduleTypes: ModuleType[] = ['Linear', 'Gravity', 'Orbit', 'Wave', 'Bounce', 'Path', 'Split', 'Scale', 'Timeline']
const patterns = ['ring', 'polygon', 'spiral', 'aimed', 'stream'] as const
const uuid = () => crypto.randomUUID()
const defaultSpawnArea = {
  enabled: false,
  shape: 'rect' as const,
  minX: -100,
  maxX: 100,
  minY: -100,
  maxY: 100,
  radius: 100,
  randomMode: 'per_burst' as const,
}
const categoryLabel = (blueprint: EntityBlueprint) => objectCategory(blueprint) === 'block' ? '블럭' : '탄막'
const spawnOf = (event: TimelineEvent) => event.spawn ?? event.params.spawn
const isModuleNumberRequired = (module: BehaviorModule, key: string) => module.type === 'Linear' ? key === 'speed'
  : module.type === 'Gravity' ? key === 'gravity'
    : module.type === 'Orbit' ? key === 'radius' || key === 'angularSpeed'
      : module.type === 'Wave' ? key === 'amplitude' || key === 'frequency'
        : module.type === 'Bounce' ? key === 'maxBounces'
          : module.type === 'Split' ? key === 'count'
            : false
const countSpawns = (id: string, markers: TimelineMarker[]) => markers.reduce((total, marker) =>
  total + marker.events.filter(event => {
    const spawn = spawnOf(event)
    if (event.type === 'spawn') return spawn?.blueprintId === id
    return event.type === 'spawn_emitter' && id === `legacy-emitter:${event.params.emitterDefId}`
  }).length, 0)

function makeStarterObjects(starter: StarterObjectId): { blueprints: EntityBlueprint[]; selectedId: string } {
  const bulletId = uuid()
  const emitterId = uuid()
  const options = {
    'spiral-cherry': {
      bulletName: '나선 체리',
      fillColor: 'rgba(56, 217, 255, 1)',
      outlineColor: 'rgba(255, 255, 255, 1)',
      emitterName: '나선 발사 오브젝트',
      pattern: 'spiral' as const,
      intervalTicks: 1,
      count: 1,
      speed: 2,
      spinSpeed: 8,
    },
    'ring-cherry': {
      bulletName: '원형 체리',
      fillColor: 'rgba(255, 64, 94, 1)',
      outlineColor: 'rgba(0, 0, 0, 1)',
      emitterName: '12방향 원형 발사 오브젝트',
      pattern: 'ring' as const,
      intervalTicks: 60,
      count: 12,
      speed: 2,
    },
    'aimed-cherry': {
      bulletName: '조준 체리',
      fillColor: 'rgba(255, 50, 50, 0)',
      outlineColor: 'rgba(255, 255, 255, 1)',
      emitterName: '플레이어 조준 3방향 발사 오브젝트',
      pattern: 'aimed' as const,
      intervalTicks: 30,
      count: 3,
      speed: 2.2,
      spreadDeg: 24,
    },
  }[starter]
  const bullet: EntityBlueprint = {
    id: bulletId,
    name: options.bulletName,
    kind: 'bullet',
    visual: {
      sprite: 'cherry',
      fillColor: options.fillColor,
      outlineColor: options.outlineColor,
      scale: 1,
    },
    modules: [{ type: 'Linear', speed: options.speed }],
  }
  const emitter: EntityBlueprint = {
    id: emitterId,
    name: options.emitterName,
    kind: 'emitter',
    visual: { fillColor: options.fillColor, outlineColor: options.outlineColor, scale: 1.2 },
    emitter: {
      spawnBlueprintId: bulletId,
      pattern: options.pattern,
      intervalTicks: options.intervalTicks,
      count: options.count,
      speed: options.speed,
      ...(options.spinSpeed !== undefined ? { spinSpeed: options.spinSpeed } : {}),
      ...(options.spreadDeg !== undefined ? { spreadDeg: options.spreadDeg } : {}),
      bulletTag: options.bulletName,
    },
    modules: [],
  }
  return { blueprints: [bullet, emitter], selectedId: emitterId }
}

const fieldsByType: Record<ModuleType, Array<{ key: string; label: string; step?: number; min?: number; max?: number }>> = {
  Linear: [
    { key: 'speed', label: 'speed', min: 0, max: 100, step: 0.1 },
    { key: 'angle', label: 'angle°', min: -10000, max: 10000, step: 1 },
    { key: 'accel', label: 'accel', min: -10, max: 10, step: 0.01 },
    { key: 'curve', label: 'curve°', min: -180, max: 180, step: 0.1 },
    { key: 'friction', label: 'friction', min: 0, max: 10, step: 0.01 },
    { key: 'spinSpeed', label: 'spin°/tick', min: -180, max: 180, step: 0.1 },
  ],
  Gravity: [
    { key: 'hspeed', label: 'hspeed', min: -100, max: 100, step: 0.1 },
    { key: 'vspeed', label: 'vspeed', min: -100, max: 100, step: 0.1 },
    { key: 'gravity', label: 'gravity', min: -10, max: 10, step: 0.01 },
    { key: 'gravityDirection', label: 'gravityDirection°', min: -10000, max: 10000, step: 1 },
  ],
  Orbit: [
    { key: 'radius', label: 'radius', min: 0, max: 1000, step: 1 },
    { key: 'angularSpeed', label: 'angularSpeed°/tick', min: -180, max: 180, step: 0.1 },
    { key: 'radialSpeed', label: 'radialSpeed', min: -100, max: 100, step: 0.1 },
    { key: 'startAngleDeg', label: 'startAngle°', min: -360, max: 360, step: 1 },
    { key: 'anchorX', label: 'anchorX', min: -10000, max: 10000, step: 1 },
    { key: 'anchorY', label: 'anchorY', min: -10000, max: 10000, step: 1 },
  ],
  Wave: [
    { key: 'amplitude', label: 'amplitude', min: -200, max: 200, step: 1 },
    { key: 'frequency', label: 'frequency', min: 0, max: 10, step: 0.01 },
  ],
  Bounce: [{ key: 'maxBounces', label: 'maxBounces', min: 0, max: 100, step: 1 }],
  Path: [],
  Split: [
    { key: 'atTick', label: 'atTick', min: 0, max: 300000, step: 1 },
    { key: 'count', label: 'count', min: 1, max: 128, step: 1 },
    { key: 'spreadDeg', label: 'spread°', min: 0, max: 360, step: 1 },
    { key: 'speed', label: 'speed', min: 0, max: 100, step: 0.1 },
  ],
  Scale: [
    { key: 'scaleSpeed', label: 'scaleSpeed/tick', min: -1, max: 1, step: 0.01 },
    { key: 'minScale', label: 'minScale', min: 0.1, max: 8, step: 0.1 },
    { key: 'maxScale', label: 'maxScale', min: 0.1, max: 8, step: 0.1 },
    { key: 'wiggleAmp', label: 'wiggleAmp', min: 0, max: 1, step: 0.05 },
    { key: 'wiggleFreq', label: 'wiggleFreq (Hz)', min: 0, max: 20, step: 0.1 },
  ],
  Timeline: [],
}

export const ObjectLibraryPanel = memo(function ObjectLibraryPanel({
  blueprints, spriteManager, markers, project, selectedMarker, selectedId, onSelect, onCreate, onDuplicate, onUpdate, onDelete, onPlace, onAddObjects,
}: BlueprintLibraryPanelProps) {
  const [newModule, setNewModule] = useState<ModuleType>('Linear')
  const [listHeight, setListHeight] = useState(280)
  const panelRef = useRef<HTMLDivElement>(null)
  const resizingList = useRef(false)
  const [editError, setEditError] = useState('')
  const [deleteCandidate, setDeleteCandidate] = useState<EntityBlueprint | null>(null)
  const [deleteReferences, setDeleteReferences] = useState<BlueprintReference[]>([])
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'bullet' | 'block'>('all')
  const [activeEmitterId, setActiveEmitterId] = useState('')
  const [expandedEmitterId, setExpandedEmitterId] = useState('')
  const [sortBy, setSortBy] = useState<BlueprintSort>(() => {
    try {
      return localStorage.getItem(BLUEPRINT_SORT_KEY) === 'name' ? 'name' : 'latest'
    } catch {
      return 'latest'
    }
  })
  const selectedBase = blueprints.find(blueprint => blueprint.id === selectedId) ?? blueprints[0]
  const selectedEmitters = selectedBase ? getBlueprintEmitters(selectedBase) : []
  const activeEmitter = selectedEmitters.find(emitter => emitter.id === activeEmitterId) ?? selectedEmitters[0]
  const selected = selectedBase && activeEmitter ? { ...selectedBase, emitter: activeEmitter } : selectedBase
  const selectedVisual = normalizeBlueprintVisual(selected?.visual)
  const filtered = useMemo(() => blueprints
    .filter(blueprint => categoryFilter === 'all' || objectCategory(blueprint) === categoryFilter)
    .map((blueprint, index) => ({ blueprint, index }))
    .sort((a, b) => {
      if (sortBy === 'name') {
        return (a.blueprint.name || '').localeCompare(b.blueprint.name || '', 'ko', {
          numeric: true,
          sensitivity: 'base',
        }) || a.index - b.index
      }
      return (b.blueprint.updatedAt ?? 0) - (a.blueprint.updatedAt ?? 0) || a.index - b.index
    })
    .map(item => item.blueprint), [blueprints, sortBy, categoryFilter])
  useEffect(() => {
    try {
      localStorage.setItem(BLUEPRINT_SORT_KEY, sortBy)
    } catch {
      // Sorting remains available when storage is unavailable.
    }
  }, [sortBy])
  useEffect(() => {
    const firstId = selectedBase ? getBlueprintEmitters(selectedBase)[0]?.id ?? '' : ''
    setActiveEmitterId(firstId)
    setExpandedEmitterId(firstId)
  }, [selectedBase?.id])
  const update = (patch: Partial<EntityBlueprint>) => {
    if (!selected || !selectedBase) return
    if (patch.emitter) {
      const emitters = selectedEmitters.map(emitter =>
        emitter.id === activeEmitter?.id ? { ...patch.emitter!, id: emitter.id } : emitter)
      onUpdate({ ...selectedBase, ...patch, emitter: emitters[0], emitters })
    } else {
      onUpdate({ ...selectedBase, ...patch })
    }
  }
  const updateEmitterCustomOffsets = (patch: Partial<NonNullable<EmitterConfig['customOffsets']>>) => {
    if (!selected?.emitter) return
    update({
      emitter: {
        ...selected.emitter,
        customOffsets: { ...selected.emitter.customOffsets, ...patch },
      },
    })
  }
  const fillCustomOffsetPreset = (preset: 'pentagon' | 'star' | 'ring') => {
    const pointCount = preset === 'pentagon' ? 5 : preset === 'star' ? 10 : 12
    const points = Array.from({ length: pointCount }, (_, index) => {
      const angle = -Math.PI / 2 + index * Math.PI * 2 / pointCount
      const radius = preset === 'star' && index % 2 === 1 ? 36 : 80
      return {
        dx: Math.round(Math.cos(angle) * radius),
        dy: Math.round(Math.sin(angle) * radius),
      }
    })
    updateEmitterCustomOffsets({ enabled: true, points })
  }
  const addEmitter = (source?: EmitterConfig) => {
    if (!selectedBase) return
    const emitters = selectedEmitters.length ? selectedEmitters : []
    const id = uuid()
    const next: EmitterConfig = source
      ? { ...source, id, name: `${source.name ?? '발사기'} 복사` }
      : { id, name: `발사기 ${emitters.length + 1}`, enabled: true, spawnBlueprintId: '', pattern: 'ring', intervalTicks: 20, count: 8, speed: 2 }
    const updated = [...emitters, next]
    onUpdate({ ...selectedBase, emitter: updated[0], emitters: updated })
    setActiveEmitterId(id)
    setExpandedEmitterId(id)
  }
  const removeEmitter = (id: string) => {
    if (!selectedBase) return
    const emitters = selectedEmitters.filter(emitter => emitter.id !== id)
    onUpdate({ ...selectedBase, emitter: emitters[0], emitters })
    setActiveEmitterId(emitters[0]?.id ?? '')
    setExpandedEmitterId(emitters[0]?.id ?? '')
  }
  const updateVisual = (key: string, value: string | number | boolean | NumberOrRange | undefined) => {
    if (!selected) return
    const visual = { ...selected.visual }
    if (value === undefined) delete visual[key as keyof typeof visual]
    else Object.assign(visual, { [key]: value })
    if (key === 'fillColor') delete visual.tint
    update({ visual })
  }
  const updateModule = (index: number, patch: Record<string, unknown>) => {
    if (!selected) return
    const modules = [...selected.modules]
    const current = modules[index]
    const next = { ...current, ...patch } as BehaviorModule
    const savedByType = { ...current.savedByType, [current.type]: { ...next, savedByType: undefined } }
    modules[index] = { ...next, savedByType }
    update({ modules })
  }
  const moduleDefaults = (type: ModuleType): BehaviorModule => {
    const splitTarget = blueprints.find(blueprint => blueprint.kind === 'bullet' && blueprint.id !== selected?.id)
    const defaults: Record<ModuleType, BehaviorModule> = {
      Linear: { type: 'Linear', speed: 2 },
      Gravity: { type: 'Gravity', gravity: 0.2, gravityDirection: 270 },
      Orbit: { type: 'Orbit', radius: 80, angularSpeed: 1 },
      Wave: { type: 'Wave', amplitude: 24, frequency: 0.08 },
      Bounce: { type: 'Bounce', maxBounces: 3 },
      Path: { type: 'Path', loop: false, points: [{ x: 400, y: 160, durationTicks: 50 }] },
      Split: {
        type: 'Split', trigger: 'tick', atTick: 60,
        spawnBlueprintId: splitTarget?.id ?? '', count: 5, spreadDeg: 360,
      },
      Scale: { type: 'Scale', scaleSpeed: 0.01, wiggleAmp: 0.1, wiggleFreq: 2 },
      Timeline: { type: 'Timeline', steps: [{ atTick: 50, patch: { tint: '#facc15' } }] },
    }
    return structuredClone(defaults[type])
  }
  const changeModuleType = (index: number, type: ModuleType) => {
    if (!selected) return
    const modules = [...selected.modules]
    const current = modules[index]
    const savedByType = {
      ...current.savedByType,
      [current.type]: { ...current, savedByType: undefined },
    }
    const saved = savedByType[type]
    modules[index] = saved
      ? { ...structuredClone(saved), savedByType } as BehaviorModule
      : { ...moduleDefaults(type), enabled: current.enabled, savedByType }
    update({ modules })
  }
  const updateModuleNumber = (index: number, key: string, value: string) => {
    const module = selected?.modules[index]
    if (!module) return
    if (value === '') {
      if (!isModuleNumberRequired(module, key)) {
        updateModule(index, Object.fromEntries(Object.entries(module).filter(([field]) => field !== key)))
      }
      return
    }
    const number = Number(value)
    if (Number.isFinite(number)) updateModule(index, { [key]: number })
  }
  const addModule = () => {
    if (!selected) return
    update({ modules: [...selected.modules, moduleDefaults(newModule)] })
  }
  const addStarterObject = (starter: StarterObjectId) => {
    const objects = makeStarterObjects(starter)
    onAddObjects(objects.blueprints, objects.selectedId)
  }
  const requestDelete = (blueprint: EntityBlueprint) => {
    const references = getBlueprintReferences(project, blueprint.id)
    if (references.length === 0) {
      onDelete(blueprint)
      return
    }
    setDeleteCandidate(blueprint)
    setDeleteReferences(references)
  }

  return <div ref={panelRef} className="blueprint-library-panel"
    style={{ '--blueprint-list-height': `${listHeight}px` } as CSSProperties}>
    <section className="blueprint-list-section">
      <div className="blueprint-heading">
        <div><strong>📦 오브젝트</strong><small>{blueprints.length}개 · OBJECT COMPOSITION</small></div>
      </div>
      <div className="blueprint-toolbar">
        <div className="blueprint-toolbar-left">
          <div className="blueprint-kind-filters" role="group" aria-label="오브젝트 종류 필터">
            {([
              ['all', '전체'],
              ['bullet', '탄막'],
              ['block', '블럭'],
            ] as const).map(([category, label]) => <button key={category} type="button"
              className={categoryFilter === category ? 'active' : ''}
              aria-pressed={categoryFilter === category}
              onClick={() => setCategoryFilter(category)}>{label}</button>)}
          </div>
          <div className="blueprint-sort-toggle" role="group" aria-label="오브젝트 정렬">
            <button type="button" className={sortBy === 'latest' ? 'active' : ''}
              aria-pressed={sortBy === 'latest'} onClick={() => setSortBy('latest')}>최신순</button>
            <button type="button" className={sortBy === 'name' ? 'active' : ''}
              aria-pressed={sortBy === 'name'} onClick={() => setSortBy('name')}>이름순</button>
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
          <button type="button"
            className={`blueprint-card${selectedId === blueprint.id ? ' active' : ''}`}
            onClick={() => onSelect(blueprint.id)}>
            <span className="blueprint-card-heading">
              <i className={`object-category-badge ${objectCategory(blueprint)}`}>{categoryLabel(blueprint)}</i><strong>{blueprint.name}</strong>
              <small>스폰 {countSpawns(blueprint.id, markers)}회</small>
            </span>
            <span className="blueprint-card-summary">
              {categoryLabel(blueprint)} · 발사: {getBlueprintEmitters(blueprint).some(item => item.enabled !== false)
                ? getBlueprintEmitters(blueprint).filter(item => item.enabled !== false)
                  .map(item => blueprints.find(target => target.id === item.spawnBlueprintId)?.name ?? '대상 없음').join(', ')
                : '없음'}
              {' · '}{blueprint.modules.map(module => module.type).join(' + ') || '모듈 없음'}
            </span>
          </button>
          <button type="button" className="blueprint-row-duplicate" aria-label={`${blueprint.name} 복제`}
            title="오브젝트 복제 (Ctrl+Shift+D)" onClick={() => onDuplicate(blueprint)}>복제</button>
        </div>)}
        {!filtered.length && <p className="blueprint-empty">이 종류의 오브젝트가 없습니다.</p>}
      </div>
    </section>
    <div className="blueprint-list-splitter" role="separator" aria-orientation="horizontal"
      aria-label="오브젝트 목록 높이 조절" title="드래그하여 목록/인스펙터 높이 조절"
      onPointerDown={event => {
        resizingList.current = true
        event.currentTarget.setPointerCapture(event.pointerId)
        event.preventDefault()
      }}
      onPointerMove={event => {
        if (!resizingList.current || !panelRef.current) return
        const bounds = panelRef.current.getBoundingClientRect()
        setListHeight(Math.max(150, Math.min(bounds.height - 230, event.clientY - bounds.top)))
      }}
      onPointerUp={event => {
        resizingList.current = false
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
      }}
      onPointerCancel={() => { resizingList.current = false }} />

    {selected ? <section className="blueprint-editor">
      <div className="blueprint-editor-heading">
        <div><strong><span className={`object-category-badge ${objectCategory(selected)}`}>{categoryLabel(selected)}</span></strong>
          <CommitInput className="blueprint-name-input" aria-label="오브젝트 이름" maxLength={80} value={selected.name} onCommit={value => {
            const name = value.trim() || `오브젝트 ${Math.max(1, blueprints.findIndex(blueprint => blueprint.id === selected.id) + 1)}`
            if (name !== selected.name) update({ name })
          }} />
          <small>{selected.id}</small></div>
        <div className="blueprint-editor-actions">
          <button type="button" title="오브젝트 복제 (Ctrl+Shift+D)" onClick={() => onDuplicate(selected)}>복제</button>
          <button type="button" className="blueprint-delete" onClick={() => requestDelete(selected)}>삭제</button>
        </div>
      </div>

      <fieldset>
        <legend>① 기본 및 외형 · visual</legend>
        <div className="object-category-toggle" role="group" aria-label="오브젝트 종류">
          <button type="button" className={objectCategory(selected) === 'bullet' ? 'active' : ''}
            aria-pressed={objectCategory(selected) === 'bullet'}
            onClick={() => update({ kind: 'bullet', collidable: true, isPlatform: false })}>탄막</button>
          <button type="button" className={objectCategory(selected) === 'block' ? 'active' : ''}
            aria-pressed={objectCategory(selected) === 'block'}
            onClick={() => update({ kind: 'platform', collidable: false, isPlatform: true })}>블럭</button>
        </div>
        <SpritePicker value={selectedVisual.sprite ?? 'cherry'} manager={spriteManager}
          fillColor={selectedVisual.fillColor ?? 'rgba(239, 68, 68, 1)'}
          outlineColor={selectedVisual.outlineColor ?? 'rgba(0, 0, 0, 1)'}
          rotationDeg={selectedVisual.followDirection ? selectedVisual.imageAngleOffset ?? 0 : getPreviewNumber(selectedVisual.imageAngle, 0)}
          onChange={sprite => updateVisual('sprite', sprite)} />
        <div className="rgba-color-controls">
          <RgbaColorControl label="채우기" value={selectedVisual.fillColor ?? 'rgba(239, 68, 68, 1)'}
            onChange={value => updateVisual('fillColor', value)} />
          <RgbaColorControl label="외곽선" value={selectedVisual.outlineColor ?? 'rgba(0, 0, 0, 1)'}
            onChange={value => updateVisual('outlineColor', value)} />
        </div>
        <div className="blueprint-number-grid">
          {([
            ['scale', '초기 크기', 0.1, 6, 0.1], ['scaleSpeed', '크기 변화/틱', -1, 1, 0.01],
            ['minScale', '최소 크기', 0.1, 8, 0.1], ['maxScale', '최대 크기', 0.1, 8, 0.1],
            ...(objectCategory(selected) === 'block' ? [
              ['width', '블럭 너비', 1, 800, 1] as const,
              ['height', '블럭 높이', 1, 608, 1] as const,
            ] : []),
          ] as const).map(([key, label, min, max, step]) => key === 'scale'
            ? <RandomizableNumberInput key={key} label={label}
              value={selected.visual?.scale} defaultValue={1} min={min} max={max} step={step}
              onCommit={value => updateVisual(key, value)} />
            : <label key={key}>{label}
              <CommitInput type="number" required min={min} max={max} step={step}
                value={String(selected.visual?.[key] ?? (key === 'minScale' ? 0.1 : key === 'maxScale' ? 8 : key === 'width' || key === 'height' ? 12 : 0))}
                onCommit={value => updateVisual(key, Number(value))} />
            </label>)}
        </div>
        <fieldset className="image-angle-controls">
          <legend>이미지 각도 · image_angle</legend>
          <label className="blueprint-checkbox"><input type="checkbox"
            checked={selectedVisual.followDirection ?? false}
            onChange={event => updateVisual('followDirection', event.target.checked)} />
            이동 방향 따라가기</label>
          {selectedVisual.followDirection
            ? <div className="blueprint-number-grid">
              <label>방향 각도 차이 (°)<CommitInput type="number" required value={String(selectedVisual.imageAngleOffset ?? 0)}
                onCommit={value => updateVisual('imageAngleOffset', Number(value))} /></label>
              <div className="image-angle-presets">{[-90, 0, 90, 180].map(angle =>
                <button type="button" key={angle} onClick={() => updateVisual('imageAngleOffset', angle)}>
                  {angle > 0 ? `+${angle}` : angle}°
                </button>)}</div>
            </div>
            : <div className="blueprint-number-grid">
              <RandomizableNumberInput label="초기 각도" unit="°" value={selectedVisual.imageAngle}
                defaultValue={0} step={1} onCommit={value => updateVisual('imageAngle', value)} />
              <RandomizableNumberInput label="자전 속도" unit="°/틱" value={selectedVisual.imageAngleSpeed}
                defaultValue={0} step={0.1} onCommit={value => updateVisual('imageAngleSpeed', value)} />
            </div>}
        </fieldset>
        <label className="blueprint-checkbox"><input type="checkbox"
          checked={selected.visual?.wiggleEnabled ?? (selected.visual?.wiggleAmp ?? 0) > 0}
          onChange={event => updateVisual('wiggleEnabled', event.target.checked)} /> Wiggle (크기 맥동)</label>
        <div className="blueprint-number-grid">
          <label>Wiggle 진폭<CommitInput type="number" required min="0" max="1" step="0.05" value={String(selected.visual?.wiggleAmp ?? 0)}
            onCommit={value => updateVisual('wiggleAmp', Number(value))} /></label>
          <label>Wiggle 속도 (Hz)<CommitInput type="number" required min="0" max="20" step="0.1" value={String(selected.visual?.wiggleFreq ?? 0)}
            onCommit={value => updateVisual('wiggleFreq', Number(value))} /></label>
        </div>
        <label className="blueprint-checkbox"><input type="checkbox" checked={selected.visual?.wiggleSquash ?? false}
          onChange={event => updateVisual('wiggleSquash', event.target.checked)} /> 젤리 탄성 (Squash & Stretch)</label>
        <label className="blueprint-checkbox"><input type="checkbox" checked={selected.visual?.visible ?? true}
          onChange={event => updateVisual('visible', event.target.checked)} /> 표시</label>
      </fieldset>

      <fieldset>
        <legend>이동/물리 · 오브젝트 자체 회전</legend>
        <div className="blueprint-number-grid">
          <RandomizableNumberInput label="자체 회전 속도 (°/틱)"
            value={selected.spinSpeed} defaultValue={0} min={-180} max={180} step={0.1}
            onCommit={value => update({ spinSpeed: value })} />
          <label className="blueprint-checkbox"><input type="checkbox"
            checked={selected.spinRandomSign ?? false}
            onChange={event => update({ spinRandomSign: event.target.checked })} />
            ± 방향 랜덤</label>
        </div>
      </fieldset>

      <fieldset>
        <legend>② 발사 설정 · 다중 발사기</legend>
        <button type="button" onClick={() => addEmitter()}>+ 발사기 추가</button>
        <div className="emitter-card-list">
          {selectedEmitters.map((emitter, index) => <div className="emitter-card" key={emitter.id}>
            <label className="blueprint-checkbox"><input type="checkbox" checked={emitter.enabled !== false}
              onChange={event => {
                const emitters = selectedEmitters.map(item => item.id === emitter.id ? { ...item, enabled: event.target.checked } : item)
                if (selectedBase) onUpdate({ ...selectedBase, emitter: emitters[0], emitters })
              }} /> ON</label>
            <CommitTextInput value={emitter.name ?? `발사기 ${index + 1}`} onCommit={value => {
              const emitters = selectedEmitters.map(item => item.id === emitter.id ? { ...item, name: value } : item)
              if (selectedBase) onUpdate({ ...selectedBase, emitter: emitters[0], emitters })
            }} aria-label="발사기 이름" />
            <button type="button" onClick={() => {
              setActiveEmitterId(emitter.id)
              setExpandedEmitterId(expandedEmitterId === emitter.id ? '' : emitter.id)
            }} aria-expanded={expandedEmitterId === emitter.id}>
              {expandedEmitterId === emitter.id ? '접기' : '펼치기'}
            </button>
            <button type="button" onClick={() => addEmitter(emitter)}>복제</button>
            <button type="button" onClick={() => removeEmitter(emitter.id)}>삭제</button>
          </div>)}
        </div>
        {activeEmitter && expandedEmitterId === activeEmitter.id && <>
        <label>발사할 오브젝트
          <select value={selected.emitter?.enabled === false ? '' : selected.emitter?.spawnBlueprintId ?? ''}
            onChange={event => {
              const targetId = event.target.value
              const savedEmitter = selected.emitter ?? {
                pattern: 'ring' as const, intervalTicks: 20, count: 8, speed: 2,
              }
              update({ emitter: {
                ...savedEmitter,
                enabled: Boolean(targetId),
                spawnBlueprintId: targetId,
              } })
            }}>
            <option value="">없음</option>
            {blueprints.map(blueprint => <option key={blueprint.id} value={blueprint.id}>
              [{categoryLabel(blueprint)}] {blueprint.name}
            </option>)}
          </select>
        </label>
        <label className="blueprint-checkbox"><input type="checkbox"
          checked={selected.emitter?.spawnRelativeToPlayerPos ?? false}
          onChange={event => update({ emitter: {
            ...(selected.emitter ?? { enabled: false, spawnBlueprintId: '', pattern: 'ring' as const, intervalTicks: 20, count: 8, speed: 2 }),
            spawnRelativeToPlayerPos: event.target.checked,
          } })} /> 플레이어 위치 기준</label>
        <label className="blueprint-checkbox"><input type="checkbox"
          checked={selected.emitter?.angleRelativeToPlayer ?? false}
          onChange={event => update({ emitter: {
            ...(selected.emitter ?? { enabled: false, spawnBlueprintId: '', pattern: 'ring' as const, intervalTicks: 20, count: 8, speed: 2 }),
            angleRelativeToPlayer: event.target.checked,
          } })} /> 플레이어 방향 기준</label>
          <label className="blueprint-checkbox"><input type="checkbox"
            checked={selected.emitter?.attachToParent ?? false}
            onChange={event => update({ emitter: {
              ...(selected.emitter ?? {
                enabled: false, spawnBlueprintId: '', pattern: 'ring' as const, intervalTicks: 20, count: 8, speed: 2,
              }),
              attachToParent: event.target.checked,
              ...(event.target.checked && selected.emitter?.emitOnceOnSpawn === undefined
                ? { emitOnceOnSpawn: true } : {}),
            } })} /> 부모에 부착 (강체 회전)</label>
          <label className="blueprint-checkbox"><input type="checkbox"
            checked={selected.emitter?.emitOnceOnSpawn ?? false}
            onChange={event => update({ emitter: {
              ...(selected.emitter ?? {
                enabled: false, spawnBlueprintId: '', pattern: 'ring' as const, intervalTicks: 20, count: 8, speed: 2,
              }),
              emitOnceOnSpawn: event.target.checked,
            } })} /> 생성 시 1회만 배치</label>
          <label className="blueprint-checkbox"><input type="checkbox"
            checked={selected.emitter?.armLayout?.enabled ?? false}
            onChange={event => update({ emitter: {
              ...(selected.emitter ?? {
                enabled: false, spawnBlueprintId: '', pattern: 'ring' as const, intervalTicks: 20, count: 8, speed: 2,
              }),
              armLayout: {
                enabled: event.target.checked,
                armCount: selected.emitter?.armLayout?.armCount ?? 4,
                bulletsPerArm: selected.emitter?.armLayout?.bulletsPerArm ?? 4,
                spacing: selected.emitter?.armLayout?.spacing ?? 24,
                startRadius: selected.emitter?.armLayout?.startRadius ?? 24,
              },
            } })} /> N개 날개 배열 (십자/풍차)</label>
          {selected.emitter?.armLayout?.enabled && <div className="blueprint-number-grid">
            <label>날개 수<CommitNumberInput min={1} max={360} step={1} required
              value={selected.emitter.armLayout.armCount}
              onCommit={value => update({ emitter: { ...selected.emitter!,
                armLayout: { ...selected.emitter!.armLayout!, armCount: Math.max(1, Math.floor(value)) } } })} /></label>
            <label>날개당 개수<CommitNumberInput min={1} max={1000} step={1} required
              value={selected.emitter.armLayout.bulletsPerArm}
              onCommit={value => update({ emitter: { ...selected.emitter!,
                armLayout: { ...selected.emitter!.armLayout!, bulletsPerArm: Math.max(1, Math.floor(value)) } } })} /></label>
            <label>간격 (px)<CommitNumberInput min={0} max={10000} step={1} required
              value={selected.emitter.armLayout.spacing}
              onCommit={value => update({ emitter: { ...selected.emitter!,
                armLayout: { ...selected.emitter!.armLayout!, spacing: Math.max(0, value) } } })} /></label>
            <label>시작 거리 (px)<CommitNumberInput min={0} max={10000} step={1} required
              value={selected.emitter.armLayout.startRadius}
              onCommit={value => update({ emitter: { ...selected.emitter!,
                armLayout: { ...selected.emitter!.armLayout!, startRadius: Math.max(0, value) } } })} /></label>
          </div>}
          <label className="blueprint-checkbox"><input type="checkbox"
            checked={selected.emitter?.customOffsets?.enabled ?? false}
            onChange={event => updateEmitterCustomOffsets({ enabled: event.target.checked })} />
            커스텀 좌표/도형 배치 (customOffsets)</label>
          {selected.emitter?.customOffsets?.enabled && <div className="custom-offset-editor">
            <div className="custom-offset-presets">
              <button type="button" onClick={() => fillCustomOffsetPreset('pentagon')}>오각형</button>
              <button type="button" onClick={() => fillCustomOffsetPreset('star')}>별</button>
              <button type="button" onClick={() => fillCustomOffsetPreset('ring')}>원형 링</button>
            </div>
            <div className="blueprint-number-grid">
              <RandomizableNumberInput label="전체 크기 배율" value={selected.emitter.customOffsets.scale}
                defaultValue={1} min={0} max={1000} step={0.1}
                onCommit={value => updateEmitterCustomOffsets({ scale: value })} />
              <label className="blueprint-checkbox"><input type="checkbox"
                checked={selected.emitter.customOffsets.rotateWithParent !== false}
                onChange={event => updateEmitterCustomOffsets({ rotateWithParent: event.target.checked })} />
                부모 회전에 맞춰 회전</label>
            </div>
            {(selected.emitter.customOffsets.points ?? []).map((point, index) => {
              const points = selected.emitter!.customOffsets!.points ?? []
              const updatePoint = (patch: Partial<typeof point>) => {
                const nextPoints = [...points]
                nextPoints[index] = { ...point, ...patch }
                updateEmitterCustomOffsets({ points: nextPoints })
              }
              return <div className="custom-offset-point" key={index}>
                <small>{index + 1}</small>
                <label>dx<CommitNumberInput min={-10000} max={10000} step={1} required
                  value={point.dx} onCommit={value => updatePoint({ dx: value })} /></label>
                <label>dy<CommitNumberInput min={-10000} max={10000} step={1} required
                  value={point.dy} onCommit={value => updatePoint({ dy: value })} /></label>
                <label>각도 °<CommitInput type="number" step="1"
                  value={point.angleDeg === undefined ? '' : String(point.angleDeg)}
                  onCommit={value => {
                    if (value === '') {
                      const { angleDeg: _angleDeg, ...withoutAngle } = point
                      const nextPoints = [...points]
                      nextPoints[index] = withoutAngle
                      updateEmitterCustomOffsets({ points: nextPoints })
                    } else updatePoint({ angleDeg: Number(value) })
                  }} /></label>
                <button type="button" aria-label={`${index + 1}번 좌표 삭제`}
                  onClick={() => updateEmitterCustomOffsets({ points: points.filter((_, pointIndex) => pointIndex !== index) })}>×</button>
              </div>
            })}
            <button type="button" onClick={() => updateEmitterCustomOffsets({
              points: [...(selected.emitter!.customOffsets!.points ?? []), { dx: 0, dy: 0 }],
            })}>＋ 좌표 추가</button>
          </div>}
        <label className="blueprint-checkbox"><input type="checkbox"
          checked={selected.emitter?.spawnArea?.enabled ?? false}
          onChange={event => update({ emitter: {
            ...(selected.emitter ?? {
              enabled: false, spawnBlueprintId: '', pattern: 'ring' as const,
              intervalTicks: 20, count: 8, speed: 2,
            }),
            spawnArea: { ...(selected.emitter?.spawnArea ?? defaultSpawnArea), enabled: event.target.checked },
          } })} /> 생성 영역 (상대 위치)</label>
        {selected.emitter?.spawnArea?.enabled && <fieldset className="spawn-area-controls">
          <legend>상대 생성 영역</legend>
          <div className="speed-pulse-mode" role="group" aria-label="생성 영역 적용 방식">
            <button type="button" title="한 번에 발사되는 탄막들이 같은 랜덤 위치에서 동시 생성"
              className={selected.emitter.spawnArea.randomMode === 'per_burst' ? 'active' : ''}
              onClick={() => update({ emitter: { ...selected.emitter!, spawnArea: { ...selected.emitter!.spawnArea!, randomMode: 'per_burst' } } })}>버스트 고정</button>
            <button type="button" title="발사되는 탄막마다 각자 다른 랜덤 위치에서 생성"
              className={selected.emitter.spawnArea.randomMode === 'per_bullet' ? 'active' : ''}
              onClick={() => update({ emitter: { ...selected.emitter!, spawnArea: { ...selected.emitter!.spawnArea!, randomMode: 'per_bullet' } } })}>개별 랜덤</button>
          </div>
          <div className="speed-pulse-mode" role="group" aria-label="생성 영역 모양">
            {(['rect', 'circle'] as const).map(shape => <button key={shape} type="button"
              className={selected.emitter!.spawnArea!.shape === shape ? 'active' : ''}
              onClick={() => update({ emitter: { ...selected.emitter!, spawnArea: { ...selected.emitter!.spawnArea!, shape } } })}>
              {shape === 'rect' ? '사각형' : '원형'}
            </button>)}
          </div>
          {selected.emitter.spawnArea.shape === 'rect' ? <>
            <div className="blueprint-number-grid">
              <label>상대 X 최소
                <CommitNumberInput value={selected.emitter.spawnArea.minX} step={1}
                  onCommit={value => {
                    const area = selected.emitter!.spawnArea!
                    update({ emitter: { ...selected.emitter!, spawnArea: { ...area, minX: Math.min(value, area.maxX), maxX: Math.max(value, area.maxX) } } })
                  }} />
              </label>
              <label>상대 X 최대
                <CommitNumberInput value={selected.emitter.spawnArea.maxX} step={1}
                  onCommit={value => {
                    const area = selected.emitter!.spawnArea!
                    update({ emitter: { ...selected.emitter!, spawnArea: { ...area, minX: Math.min(area.minX, value), maxX: Math.max(area.minX, value) } } })
                  }} />
              </label>
              <label>상대 Y 최소
                <CommitNumberInput value={selected.emitter.spawnArea.minY} step={1}
                  onCommit={value => {
                    const area = selected.emitter!.spawnArea!
                    update({ emitter: { ...selected.emitter!, spawnArea: { ...area, minY: Math.min(value, area.maxY), maxY: Math.max(value, area.maxY) } } })
                  }} />
              </label>
              <label>상대 Y 최대
                <CommitNumberInput value={selected.emitter.spawnArea.maxY} step={1}
                  onCommit={value => {
                    const area = selected.emitter!.spawnArea!
                    update({ emitter: { ...selected.emitter!, spawnArea: { ...area, minY: Math.min(area.minY, value), maxY: Math.max(area.minY, value) } } })
                  }} />
              </label>
            </div>
          </> : <label>반지름 (px)
            <CommitNumberInput min={0} max={10000} step={1} required
              value={selected.emitter.spawnArea.radius}
              onCommit={radius => update({ emitter: { ...selected.emitter!, spawnArea: { ...selected.emitter!.spawnArea!, radius: Math.max(0, radius) } } })} />
          </label>}
        </fieldset>}
        {selected.emitter?.enabled !== false && selected.emitter?.spawnBlueprintId && <>
        <label>패턴<select value={selected.emitter.pattern} onChange={event =>
          update({ emitter: { ...selected.emitter!, pattern: event.target.value as typeof patterns[number] } })}>
          {patterns.map(pattern => <option key={pattern}>{pattern}</option>)}
        </select></label>
        <div className="blueprint-number-grid">
          {([
            ['intervalTicks', '주기 (틱)', 1, 30000, 1],
            ['count', '탄 수', 1, 1000, 1],
            ['speed', '초기 속도', 0, 100, 0.1],
            ['angle', '발사 각도 (°)', -10000, 10000, 1],
            ['spreadDeg', '퍼짐각', 0, 360, 1],
            ['spinSpeed', '자전°/틱', -180, 180, 0.1],
          ] as const).map(([key, label, min, max, step]) => key === 'speed' || key === 'intervalTicks' || key === 'angle'
            ? <RandomizableNumberInput key={key} label={label}
              value={selected.emitter?.[key]} defaultValue={key === 'intervalTicks' ? 10 : key === 'speed' ? 2 : 0}
              min={min} max={max} step={step} integer={key === 'intervalTicks'}
              onCommit={value => update({ emitter: { ...selected.emitter!, [key]: value } })} />
            : <label key={key} title={key === 'spreadDeg'
              ? '여러 발 발사 시 균등한 부채꼴 간격(°) — 무작위 각도는 각도 필드의 랜덤 체크를 사용하세요'
              : undefined}>{label}
              <CommitInput type="number" required min={min} max={max} step={step}
                value={String(selected.emitter?.[key] ?? (key === 'count' ? 1 : 0))}
                onCommit={value => update({ emitter: { ...selected.emitter!, [key]: Number(value) } })} />
            </label>)}
        </div>
        </>}
        </>}
      </fieldset>

      {objectCategory(selected) === 'bullet' && <fieldset className="speed-pulse-controls">
        <legend>주기적 속도 펄스 · Speed Pulse</legend>
        <label className="blueprint-checkbox"><input type="checkbox"
          checked={selected.speedPulse?.enabled ?? false}
          onChange={event => update({ speedPulse: {
            enabled: event.target.checked,
            intervalTicks: selected.speedPulse?.intervalTicks ?? 25,
            mode: selected.speedPulse?.mode ?? 'set',
            speed: selected.speedPulse?.speed ?? 8,
          } })} /> 주기적 속도 펄스</label>
        {selected.speedPulse?.enabled && <>
          <label>주기 (틱) <small>{(selected.speedPulse.intervalTicks / 50).toFixed(2)}초</small>
            <CommitNumberInput min={1} max={30000} step={1} required
              value={selected.speedPulse.intervalTicks}
              onCommit={value => update({ speedPulse: { ...selected.speedPulse!, intervalTicks: Math.max(1, Math.round(value)) } })} />
          </label>
          <div className="speed-pulse-mode" role="group" aria-label="속도 펄스 방식">
            <button type="button" className={selected.speedPulse.mode === 'set' ? 'active' : ''}
              onClick={() => update({ speedPulse: { ...selected.speedPulse!, mode: 'set' } })}>설정 (Set)</button>
            <button type="button" className={selected.speedPulse.mode === 'add' ? 'active' : ''}
              onClick={() => update({ speedPulse: { ...selected.speedPulse!, mode: 'add' } })}>가산 (Add)</button>
          </div>
          <RandomizableNumberInput label="속도" value={selected.speedPulse.speed} defaultValue={8}
            min={0} max={100} step={0.1}
            onCommit={speed => update({ speedPulse: { ...selected.speedPulse!, speed } })} />
        </>}
      </fieldset>}

      {objectCategory(selected) === 'bullet' && <fieldset className="bounce-controls">
        <legend>블럭 충돌 · Bounce</legend>
        <label className="blueprint-checkbox"><input type="checkbox"
          checked={selected.bounce?.enabled ?? false}
          onChange={event => update({ bounce: {
            enabled: event.target.checked,
            maxBounces: selected.bounce?.maxBounces ?? 0,
            onExhaust: selected.bounce?.onExhaust ?? 'destroy',
          } })} /> 블럭에 튕김</label>
        {selected.bounce?.enabled && <>
          <RandomizableNumberInput label="최대 튕김 횟수" unit="0 = 무제한"
            value={selected.bounce.maxBounces} defaultValue={0} min={0} max={100000} integer
            onCommit={value => update({ bounce: { ...selected.bounce!, maxBounces: value } })} />
          <div className="bounce-delay-row" title="생성 직후 지정된 틱 동안은 블럭을 통과한 뒤 튕김 적용">
            <RandomizableNumberInput label="틱 후부터 튕김" unit="틱"
              value={selected.bounceDelayTicks} defaultValue={0} min={0} max={300000} integer
              onCommit={value => update({ bounceDelayTicks: value })} />
            <small>{typeof selected.bounceDelayTicks === 'object'
              ? `${selected.bounceDelayTicks.min}–${selected.bounceDelayTicks.max}틱 = ${(selected.bounceDelayTicks.min / 50).toFixed(2)}–${(selected.bounceDelayTicks.max / 50).toFixed(2)}초`
              : `${getPreviewNumber(selected.bounceDelayTicks, 0)}틱 = ${(getPreviewNumber(selected.bounceDelayTicks, 0) / 50).toFixed(2)}초`}</small>
          </div>
          <label>횟수 소진 후
            <select value={selected.bounce.onExhaust ?? 'destroy'} onChange={event =>
              update({ bounce: {
                ...selected.bounce!,
                onExhaust: event.target.value as 'pass_through' | 'destroy',
              } })}>
              <option value="destroy">소멸</option>
              <option value="pass_through">통과</option>
            </select>
          </label>
          <small>최대 횟수에 도달한 뒤 다시 블럭에 닿을 때 적용됩니다.</small>
        </>}
      </fieldset>}

      <RandomizableNumberInput label="수명" unit="틱 (0=무제한)" value={selected.maxTicks}
        defaultValue={0} min={0} max={300000} integer
        onCommit={value => onUpdate({ ...selected, maxTicks: value })} />
      {objectCategory(selected) === 'bullet' && <label className="blueprint-checkbox"
        title="카메라 줌아웃 등 화면 밖 먼 곳에서 생성·대기하는 패턴용">
        <input type="checkbox" checked={selected.keepAliveOffscreen ?? false}
          onChange={event => onUpdate({ ...selected, keepAliveOffscreen: event.target.checked })} />
        화면 밖 자동 제거 안 함
      </label>}

      <fieldset>
        <legend>③ 행동 모듈 · modules ({selected.modules.length})</legend>
        <div className="blueprint-modules">
          {selected.modules.map((module, index) => <article className="blueprint-module-card" key={`${module.type}-${index}`}>
            <header><strong>{module.type}</strong><div>
              <label className="blueprint-checkbox" title="끄면 설정은 유지되고 엔진에서 실행되지 않습니다.">
                <input type="checkbox" checked={module.enabled !== false}
                  onChange={event => updateModule(index, { enabled: event.target.checked })} /> 사용
              </label>
              <select aria-label="행동 모듈 타입" value={module.type} onChange={event =>
                changeModuleType(index, event.target.value as ModuleType)}>
                {moduleTypes.map(type => <option key={type} value={type}>{type}</option>)}
              </select>
              <button type="button" aria-label="모듈 위로 이동" disabled={index === 0} onClick={() => {
                const modules = [...selected.modules]
                ;[modules[index - 1], modules[index]] = [modules[index], modules[index - 1]]
                update({ modules })
              }}>↑</button>
              <button type="button" aria-label="모듈 아래로 이동" disabled={index === selected.modules.length - 1} onClick={() => {
                const modules = [...selected.modules]
                ;[modules[index + 1], modules[index]] = [modules[index], modules[index + 1]]
                update({ modules })
              }}>↓</button>
              <button type="button" aria-label="모듈 삭제" onClick={() =>
                update({ modules: selected.modules.filter((_, moduleIndex) => moduleIndex !== index) })}>×</button>
            </div></header>
            {fieldsByType[module.type].length > 0 && <div className="blueprint-number-grid">
              {fieldsByType[module.type].map(field => module.type === 'Linear' &&
                  (field.key === 'speed' || field.key === 'angle')
                ? <RandomizableNumberInput key={field.key} label={field.label}
                  value={module[field.key]} defaultValue={field.key === 'speed' ? 2 : 0}
                  min={field.min} max={field.max} step={field.step ?? 1}
                  onCommit={value => updateModule(index, { [field.key]: value })} />
                : <label key={field.key}>{field.label}
                  <CommitInput type="number" min={field.min} max={field.max} step={field.step ?? 1}
                  required={isModuleNumberRequired(module, field.key)}
                    value={String((module as unknown as Record<string, number | NumberOrRange | undefined>)[field.key] ?? '')}
                  onCommit={value => updateModuleNumber(index, field.key, value)} />
                </label>)}
            </div>}
            {module.type === 'Gravity' && <label>gravityDirection 기본값 270° (아래)</label>}
            {module.type === 'Scale' && <label className="blueprint-checkbox"><input type="checkbox"
              checked={module.wiggleSquash ?? false}
              onChange={event => updateModule(index, { wiggleSquash: event.target.checked })} /> 젤리 탄성</label>}
            {module.type === 'Orbit' && <small>부모가 있으면 부모 좌표, 없으면 anchorX/Y 또는 화면 중앙을 기준으로 합니다.</small>}
            {module.type === 'Bounce' && <label>반사할 화면 가장자리
              <CommitInput value={(module.edges ?? ['left', 'right', 'top', 'bottom']).join(', ')}
                onCommit={value => updateModule(index, {
                  edges: value.split(',').map(edge => edge.trim()).filter(edge =>
                    ['left', 'right', 'top', 'bottom'].includes(edge)),
                })} />
            </label>}
            {module.type === 'Path' && <>
              <label className="blueprint-checkbox"><input type="checkbox" checked={module.loop ?? false}
                onChange={event => updateModule(index, { loop: event.target.checked })} /> 반복</label>
              <label>경로 점 (JSON)
                <textarea key={`${selected.id}-${index}-path`} defaultValue={JSON.stringify(module.points, null, 2)}
                  onBlur={event => {
                    try {
                      const points: unknown = JSON.parse(event.target.value)
                      if (!Array.isArray(points)) throw new Error('points는 배열이어야 합니다.')
                      updateModule(index, { points })
                      setEditError('')
                    } catch (error) { setEditError(error instanceof Error ? error.message : String(error)) }
                  }} />
              </label>
            </>}
            {module.type === 'Split' && <>
              <label>trigger<select value={module.trigger} onChange={event =>
                updateModule(index, { trigger: event.target.value })}>
                {['tick', 'beat', 'manual'].map(trigger => <option key={trigger}>{trigger}</option>)}
              </select></label>
              <label>분열 대상
                <select value={module.spawnBlueprintId} onChange={event =>
                  updateModule(index, { spawnBlueprintId: event.target.value })}>
                  {blueprints.map(blueprint => <option key={blueprint.id} value={blueprint.id}>
                    {blueprint.name}
                  </option>)}
                </select>
              </label>
            </>}
            {module.type === 'Timeline' && <label>단계 (JSON)
              <textarea key={`${selected.id}-${index}-timeline`} defaultValue={JSON.stringify(module.steps, null, 2)}
                onBlur={event => {
                  try {
                    const steps: unknown = JSON.parse(event.target.value)
                    if (!Array.isArray(steps)) throw new Error('steps는 배열이어야 합니다.')
                    updateModule(index, { steps })
                    setEditError('')
                  } catch (error) { setEditError(error instanceof Error ? error.message : String(error)) }
                }} />
            </label>}
          </article>)}
        </div>
        <div className="blueprint-add-row">
          <select aria-label="추가할 행동 모듈" value={newModule} onChange={event => setNewModule(event.target.value as ModuleType)}>
            {moduleTypes.map(type => <option key={type}>{type}</option>)}
          </select>
          <button type="button" disabled={newModule === 'Split' && !blueprints.some(blueprint =>
            blueprint.id !== selected.id)} onClick={addModule}>＋ 행동 모듈 추가</button>
        </div>
        {editError && <p className="blueprint-error" role="alert">{editError}</p>}
      </fieldset>

      <div className="blueprint-editor-actions">
        <button type="button" onClick={() => onPlace(selected)}>📍 현재 선택 마커에 스폰</button>
        <small>대상 마커: {selectedMarker.name}</small>
      </div>
    </section> : <p className="blueprint-empty">오브젝트를 선택하거나 새로 만들어 주세요.</p>}
    {deleteCandidate && <div className="blueprint-delete-backdrop" role="presentation" onMouseDown={event => {
      if (event.target === event.currentTarget) setDeleteCandidate(null)
    }}>
      <section className="blueprint-delete-dialog" role="dialog" aria-modal="true" aria-labelledby="blueprint-delete-title">
        <strong id="blueprint-delete-title">"{deleteCandidate.name}" 오브젝트가 참조 중입니다.</strong>
        <p>삭제하면 아래 연결도 함께 제거됩니다.</p>
        <ul>{deleteReferences.map((reference, index) => <li key={`${reference.type}-${reference.label}-${reference.detail}-${index}`}>
          <span>{reference.label}</span><small> · {reference.detail}</small>
        </li>)}</ul>
        <div>
          <button type="button" onClick={() => setDeleteCandidate(null)}>취소</button>
          <button type="button" className="force-delete" onClick={() => {
            if (onDelete(deleteCandidate, true)) setDeleteCandidate(null)
          }}>참조 끊고 강제 삭제</button>
        </div>
      </section>
    </div>}
  </div>
})
