import { memo, useEffect, useEffectEvent, useRef, useState } from 'react'
import type { BackgroundAsset } from '../engine/BackgroundManager'
import type { ActorControlEvent, ActorSpawnEvent, EntityBlueprint } from '../types/blueprint'
import { getBlueprintEmitters } from '../types/blueprint'
import { DEFAULT_MARKER_COLOR } from '../types/timeline'
import type { BlockLayoutAsset, EmitterDefinition, EmitterPattern, EventType, PatternMacroType, TimelineEvent, TimelineMarker } from '../types/timeline'
import type { NumberOrRange } from '../types/randomRange'
import { CommitNumberInput, CommitTextInput, RandomizableNumberInput } from './components/CommitInputs'
import { BlockLayoutThumbnail } from './BlockLayoutThumbnail'
import './MarkerEditor.css'

interface MarkerEditorProps {
  marker: TimelineMarker
  markers: TimelineMarker[]
  assets: BackgroundAsset[]
  blueprints: EntityBlueprint[]
  blockLayouts?: BlockLayoutAsset[]
  emitterDefs: EmitterDefinition[]
  onNameChange: (name: string) => void
  onEventsChange: (events: TimelineEvent[]) => void
  onTestEvent: (delayTicks: number) => void
  onOpenBlueprint: (id: string) => void
}

interface EventCardMetric {
  id: string
  top: number
  height: number
}

interface EventDragState {
  pointerId: number
  startY: number
  currentY: number
  fromIndex: number
  toIndex: number
  eventId: string
  started: boolean
  metrics: EventCardMetric[]
  gap: number
  scrollTopAtStart: number
  scrollElement: HTMLElement | null
  captureTarget: HTMLElement
}

const color = (value: string | undefined) => /^#[0-9a-f]{6}$/i.test(value ?? '') ? value! : '#000000'
const eventTypes: EventType[] = ['spawn', 'control', 'set_emitter', 'bg_effect', 'screen_effect', 'reset_scene']
const eventLabels: Partial<Record<EventType, string>> = {
  spawn: '오브젝트 생성',
  control: '오브젝트 제어 (수정/제거)',
  set_emitter: '발사기 제어',
  bg_effect: '배경 효과',
  screen_effect: '화면 효과',
  reset_scene: '씬 초기화',
}
const legacyEventLabels: Partial<Record<EventType, string>> = {
  ring: '원형 탄막',
  polygon: '다각형 탄막',
  spiral: '나선 탄막',
  aimed: '조준 탄막',
  laser: '레이저',
  camera: '카메라 연출',
  background: '배경 전환',
  spawn_emitter: '오브젝트 생성',
  modify_emitter: '오브젝트 수정',
  destroy_emitter: '오브젝트 제거',
  bullet_control: '탄막 제어',
  bg_change: '배경 전환',
  camera_change: '카메라 연출',
  vfx_change: '화면 필터',
  flash: '화면 플래시',
  platform: '발판 설정',
  vfx: '화면 효과',
  pattern_macro: '패턴 매크로',
}
const bulletTypes = new Set<EventType>(['ring', 'polygon', 'spiral', 'aimed'])
const bulletSprites = [
  'cherry', 'bullet', 'orb', 'needle', 'star', 'block',
] as const
const emitterSpecKeys = [
  'pattern', 'intervalTicks', 'count', 'speed', 'angle', 'spinSpeed', 'spreadDeg', 'sprite', 'tint',
  'scale', 'accel', 'curve', 'radialSpeed', 'angularSpeed', 'bounceCount', 'visible', 'emitterColor',
  'behaviorSteps', 'direction', 'hspeed', 'vspeed', 'gravity', 'gravityDirection', 'friction',
  'spawnKind', 'childEmitterDefId', 'childDurationTicks', 'bulletClass',
] as const
const patternMacros: PatternMacroType[] = [
  'vortex_contract_expand', 'jump_wave_wall', 'time_stop_bloom', 'cage_escape', 'rhythm_meteor_rain',
]
const macroNumberFields: Record<PatternMacroType, Array<[string, string, number, number, number]>> = {
  vortex_contract_expand: [
    ['count', '탄 수', 1, 1000, 1], ['outerRadius', '외곽 반경', 0, 1000, 1],
    ['minRadius', '최소 반경', 0, 1000, 1], ['radialSpeed', '수축 속도', -100, 100, 0.1],
    ['angularSpeed', '회전 속도 deg/tick', -180, 180, 0.1], ['contractTicks', '수축 틱', 1, 30000, 1],
  ],
  jump_wave_wall: [
    ['rows', '벽 행 수', 1, 100, 1], ['count', '행당 탄 수', 1, 1000, 1],
    ['minY', '최소 Y', 0, 608, 1], ['maxY', '최대 Y', 0, 608, 1],
    ['speed', '이동 속도', 0, 100, 0.1], ['waveAmp', '파동 진폭', -200, 200, 1],
    ['waveFreq', '파동 주파수', 0, 10, 0.01],
  ],
  time_stop_bloom: [
    ['x', '중심 X', 0, 800, 1], ['y', '중심 Y', 0, 608, 1], ['radius', '도형 반경', 0, 1000, 1],
    ['count', '탄 수', 1, 1000, 1], ['bloomTicks', '개화 대기 틱', 1, 30000, 1], ['speed', '개화 속도', 0, 100, 0.1],
  ],
  cage_escape: [
    ['x', '중심 X', 0, 800, 1], ['y', '중심 Y', 0, 608, 1], ['radius', '포위 반경', 0, 1000, 1],
    ['count', '탄 수', 1, 1000, 1], ['safeAngleDeg', '안전 틈 각도', -360, 360, 1],
    ['safeGapDeg', '안전 틈 폭', 0, 360, 1], ['angularSpeed', '회전 속도', -180, 180, 0.1],
  ],
  rhythm_meteor_rain: [
    ['meteorLanes', '빗줄기 수', 1, 100, 1], ['intervalTicks', '박자 간격 (틱)', 1, 30000, 1],
    ['durationTicks', '지속 시간 (틱)', 1, 300000, 1], ['speed', '초기 속도', 0, 100, 0.1],
    ['accel', '가속', -10, 10, 0.01],
  ],
}

interface SpawnSuggestion {
  value: string
  detail: string
}

function SearchCombobox({ label, value, suggestions, onChange }: {
  label: string
  value: string
  suggestions: SpawnSuggestion[]
  onChange: (value: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const filtered = suggestions.filter(item => item.value.toLowerCase().includes(value.toLowerCase()))
  return <label className="search-combobox">
    {label}
    <input type="text" maxLength={100} value={value}
      onFocus={() => setOpen(true)}
      onBlur={() => window.setTimeout(() => setOpen(false), 120)}
      onChange={event => { onChange(event.target.value); setActiveIndex(0); setOpen(true) }}
      onKeyDown={event => {
        if (!open || !filtered.length) return
        if (event.key === 'ArrowDown') { event.preventDefault(); setActiveIndex(index => (index + 1) % filtered.length) }
        else if (event.key === 'ArrowUp') { event.preventDefault(); setActiveIndex(index => (index - 1 + filtered.length) % filtered.length) }
        else if (event.key === 'Enter') { event.preventDefault(); onChange(filtered[activeIndex].value); setOpen(false) }
        else if (event.key === 'Escape') setOpen(false)
      }} />
    {open && filtered.length > 0 && <span className="search-combobox-options" role="listbox">
      {filtered.map((item, index) => <button type="button" role="option" aria-selected={index === activeIndex}
        key={item.value} onMouseDown={event => event.preventDefault()}
        onClick={() => { onChange(item.value); setOpen(false) }}>
        <strong>{item.value}</strong><small>{item.detail}</small>
      </button>)}
    </span>}
  </label>
}

interface SelectedMarkerListProps {
  markers: TimelineMarker[]
  blueprints: EntityBlueprint[]
  onSelectSingleMarker: (markerId: string) => void
}

const markerTime = (seconds: number) => {
  const totalMs = Math.max(0, Math.floor(seconds * 1000))
  const minutes = Math.floor(totalMs / 60000)
  const secondsPart = Math.floor(totalMs / 1000) % 60
  const milliseconds = totalMs % 1000
  return `${String(minutes).padStart(2, '0')}:${String(secondsPart).padStart(2, '0')}.${String(milliseconds).padStart(3, '0')}`
}

function eventSummary(event: TimelineEvent, blueprints: EntityBlueprint[]) {
  if (event.type === 'spawn') {
    const spawn = event.spawn ?? event.params.spawn
    const name = blueprints.find(blueprint => blueprint.id === spawn?.blueprintId)?.name
    return `🎯 ${name ?? '오브젝트'} 생성`
  }
  if (event.type === 'control') {
    const control = event.control ?? event.params.control
    const targetName = blueprints.find(item => item.id === control?.targetBlueprintId)?.name
    const query = control?.targetTagOrId ?? control?.targetTag ?? control?.targetId ?? control?.target
    const targetLabel = targetName
      ? `[${targetName}] ${query?.trim() ? `#${query.trim()}` : '전체'}`
      : query?.trim() ? `전체 · #${query.trim()}` : '전체'
    return `⚙️ ${targetLabel} ${control?.action ?? '제어'}`
  }
  if (event.type === 'set_emitter') {
    const blueprint = blueprints.find(item => item.id === event.params.targetBlueprintId)
    const emitter = blueprint && getBlueprintEmitters(blueprint)
      .find(item => item.id === event.params.emitterId)
    return `🔫 ${blueprint?.name ?? '오브젝트'} · ${emitter?.name ?? '전체 발사기'}`
  }
  if (event.type === 'bg_effect' || event.type === 'bg_change') {
    return `🌌 배경(${event.params.procedural ?? event.params.type ?? '전환'})`
  }
  if (['screen_effect', 'camera_change', 'vfx_change', 'flash', 'vfx'].includes(event.type)) {
    const effect = event.params.vfx ?? event.params.effect ?? (event.params.zoom ? 'zoom' : '연출')
    return `🎬 화면(${effect})`
  }
  if (event.type === 'spawn_emitter') return '[구버전] 🎯 오브젝트 생성'
  return legacyEventLabels[event.type] ? `[구버전] ${legacyEventLabels[event.type]}` : eventLabels[event.type] ?? event.type
}

export function SelectedMarkerList({ markers, blueprints, onSelectSingleMarker }: SelectedMarkerListProps) {
  const orderedMarkers = [...markers].sort((a, b) => a.timeSec - b.timeSec)
  return <section className="selected-markers">
    <strong className="selected-markers-heading">SELECTED MARKERS ({orderedMarkers.length}개)</strong>
    <div className="selected-markers-list">
      {orderedMarkers.map(marker => <button type="button" className="selected-marker-card" key={marker.id}
        onClick={() => onSelectSingleMarker(marker.id)}>
        <span className="selected-marker-main">
          <i style={{ backgroundColor: marker.color ?? DEFAULT_MARKER_COLOR }} />
          <time>{markerTime(marker.timeSec)}</time>
          <strong title={marker.name}>{marker.name}</strong>
        </span>
        <span className="selected-marker-summaries">
          {marker.events.length
            ? marker.events.slice(0, 2).map((event, index) => <small key={`${event.type}-${index}`}>{eventSummary(event, blueprints)}</small>)
            : <small>이벤트 없음</small>}
          {marker.events.length > 2 && <small>+{marker.events.length - 2}</small>}
        </span>
      </button>)}
    </div>
  </section>
}

export const MarkerEditor = memo(function MarkerEditor({
  marker, markers, assets, blueprints, blockLayouts = [], emitterDefs, onNameChange, onEventsChange, onTestEvent, onOpenBlueprint,
}: MarkerEditorProps) {
  const [draggingEventId, setDraggingEventId] = useState<string | null>(null)
  const isDragging = draggingEventId !== null
  // Older events need stable UI keys, not an automatic project edit (and
  // another undo entry) whenever the user selects a marker.
  const eventKeys = marker.events.map((event, index) =>
    event.id ? `${marker.id}:id:${event.id}` : `${marker.id}:index:${index}`)
  const dragStateRef = useRef<EventDragState | null>(null)
  const cardElementsRef = useRef(new Map<string, HTMLElement>())
  const listRef = useRef<HTMLElement | null>(null)
  const animationFrameRef = useRef<number | null>(null)
  const suppressClickRef = useRef(false)

  const applyDragTransforms = (state: EventDragState) => {
    const scrollDelta = (state.scrollElement?.scrollTop ?? 0) - state.scrollTopAtStart
    const draggedMetric = state.metrics[state.fromIndex]
    const centerY = draggedMetric.top + state.currentY - state.startY + scrollDelta + draggedMetric.height / 2
    const remaining = state.metrics.filter((_, index) => index !== state.fromIndex)
    state.toIndex = remaining.filter(metric => centerY > metric.top + metric.height / 2).length
    const movement = draggedMetric.height + state.gap

    state.metrics.forEach((metric, index) => {
      const element = cardElementsRef.current.get(metric.id)
      if (!element) return
      if (index === state.fromIndex) {
        element.style.transition = 'none'
        element.style.transform = `translate3d(0, ${state.currentY - state.startY}px, 0) scale(1.01)`
        element.style.zIndex = '30'
        element.style.boxShadow = '0 12px 28px #0009'
        element.style.borderColor = '#5eead4'
        return
      }
      let offset = 0
      if (state.toIndex > state.fromIndex && index > state.fromIndex && index <= state.toIndex) offset = -movement
      if (state.toIndex < state.fromIndex && index >= state.toIndex && index < state.fromIndex) offset = movement
      element.style.transform = offset ? `translate3d(0, ${offset}px, 0)` : ''
    })
  }

  const finishDrag = (commit: boolean) => {
    const state = dragStateRef.current
    if (!state) return
    if (animationFrameRef.current !== null) cancelAnimationFrame(animationFrameRef.current)
    animationFrameRef.current = null
    if (state.captureTarget.hasPointerCapture(state.pointerId)) {
      state.captureTarget.releasePointerCapture(state.pointerId)
    }
    state.metrics.forEach(metric => {
      const element = cardElementsRef.current.get(metric.id)
      if (!element) return
      element.style.transform = ''
      element.style.transition = ''
      element.style.zIndex = ''
      element.style.boxShadow = ''
      element.style.borderColor = ''
    })
    dragStateRef.current = null
    setDraggingEventId(null)
    if (state.started) {
      suppressClickRef.current = true
      window.setTimeout(() => { suppressClickRef.current = false }, 0)
    }
    if (commit && state.started && state.fromIndex !== state.toIndex &&
        state.metrics.length === eventKeys.length && state.metrics.every((metric, index) => metric.id === eventKeys[index])) {
      const reordered = [...marker.events]
      const [moved] = reordered.splice(state.fromIndex, 1)
      reordered.splice(state.toIndex, 0, moved)
      onEventsChange(reordered.map(item => item.id ? item : { ...item, id: crypto.randomUUID() }))
    }
  }

  const cancelDrag = useEffectEvent(() => finishDrag(false))

  const beginPointerDrag = (event: React.PointerEvent<HTMLElement>, index: number, eventId: string) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest('button,input,select,textarea,label,a,[contenteditable="true"]')) return
    const container = listRef.current
    if (!container) return
    let scrollElement: HTMLElement | null = container.parentElement
    while (scrollElement) {
      const overflow = getComputedStyle(scrollElement).overflowY
      if (/(auto|scroll)/.test(overflow) && scrollElement.scrollHeight > scrollElement.clientHeight) break
      scrollElement = scrollElement.parentElement
    }
    const cards = eventKeys.map(key => cardElementsRef.current.get(key))
    if (cards.some(card => !card)) return
    const scrollTop = scrollElement?.scrollTop ?? 0
    const scrollTopInViewport = scrollElement?.getBoundingClientRect().top ?? 0
    const metrics = eventKeys.map((id, cardIndex) => {
      const bounds = cards[cardIndex]!.getBoundingClientRect()
      return { id, top: bounds.top - scrollTopInViewport + scrollTop, height: bounds.height }
    })
    const gap = Number.parseFloat(getComputedStyle(container).rowGap || getComputedStyle(container).gap) || 0
    dragStateRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      currentY: event.clientY,
      fromIndex: index,
      toIndex: index,
      eventId,
      started: false,
      metrics,
      gap,
      scrollTopAtStart: scrollTop,
      scrollElement,
      captureTarget: event.currentTarget,
    }
  }

  const movePointerDrag = (event: React.PointerEvent<HTMLElement>) => {
    const state = dragStateRef.current
    if (!state || state.pointerId !== event.pointerId) return
    state.currentY = event.clientY
    if (!state.started) {
      if (Math.abs(state.currentY - state.startY) < 5) return
      state.started = true
      state.captureTarget.setPointerCapture(state.pointerId)
      document.getSelection()?.removeAllRanges()
      setDraggingEventId(state.eventId)
      suppressClickRef.current = true
    }
    event.preventDefault()
    applyDragTransforms(state)
    if (state.scrollElement && animationFrameRef.current === null) {
      const autoScroll = () => {
        const current = dragStateRef.current
        if (!current?.started || !current.scrollElement) { animationFrameRef.current = null; return }
        const bounds = current.scrollElement.getBoundingClientRect()
        const edge = 42
        const y = current.currentY
        const delta = y < bounds.top + edge ? -Math.ceil((bounds.top + edge - y) / 5)
          : y > bounds.bottom - edge ? Math.ceil((y - (bounds.bottom - edge)) / 5) : 0
        if (delta) {
          current.scrollElement.scrollTop += delta
          applyDragTransforms(current)
          animationFrameRef.current = requestAnimationFrame(autoScroll)
        } else {
          animationFrameRef.current = null
        }
      }
      animationFrameRef.current = requestAnimationFrame(autoScroll)
    }
  }

  useEffect(() => {
    if (!isDragging) return
    const onDragKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      cancelDrag()
    }
    window.addEventListener('keydown', onDragKeyDown)
    return () => {
      if (animationFrameRef.current !== null) cancelAnimationFrame(animationFrameRef.current)
      window.removeEventListener('keydown', onDragKeyDown)
    }
  }, [isDragging])

  const updateEvent = (index: number, patch: Partial<TimelineEvent>) => {
    onEventsChange(marker.events.map((event, eventIndex) => {
      if (eventIndex !== index) return event
      // Match engine precedence for imported events. Store edits under params
      // without a stale top-level spawn/control shadowing the new values.
      const { spawn, control, ...base } = event
      const params: TimelineEvent['params'] = { ...event.params, ...(spawn && { spawn }), ...(control && { control }) }
      const next = { ...base, params, ...patch }
      const savedByType = { ...(event.params.__savedByType ?? {}) }
      const cleanCurrent = { ...params }
      delete cleanCurrent.__savedByType
      savedByType[event.type] = cleanCurrent
      const cleanNext = { ...next.params }
      delete cleanNext.__savedByType
      savedByType[next.type] = cleanNext
      return { ...next, params: { ...next.params, __savedByType: savedByType } }
    }))
  }
  const updateParam = (index: number, key: string, value: string | number | boolean | NumberOrRange | undefined) => {
    const event = marker.events[index]
    const params = { ...event.params }
    if (value === undefined || value === '') delete params[key]
    else params[key] = value
    updateEvent(index, { params })
  }
  const spawnParams = (event: TimelineEvent): ActorSpawnEvent => event.spawn ?? event.params.spawn ?? {
    blueprintId: blueprints[0]?.id ?? '',
    x: 400,
    y: 150,
  }
  const controlParams = (event: TimelineEvent): ActorControlEvent => event.control ?? event.params.control ?? {
    targetTag: '',
    action: 'destroy',
  }
  const updateSpawn = (index: number, key: keyof ActorSpawnEvent, value: string | number | boolean | NumberOrRange | undefined) => {
    const event = marker.events[index]
    const spawn = { ...spawnParams(event) }
    if ((value === undefined || value === '') && key !== 'blueprintId' && key !== 'x' && key !== 'y') {
      delete (spawn as Partial<ActorSpawnEvent>)[key]
    } else if (value !== undefined) {
      Object.assign(spawn, { [key]: value })
    }
    updateEvent(index, { params: { ...event.params, spawn } })
  }
  const updateControl = (index: number, key: keyof ActorControlEvent,
    value: string | number | boolean | NumberOrRange |
      { enabled: boolean; value: number; relative?: boolean } | undefined) => {
    const event = marker.events[index]
    const control = { ...controlParams(event) }
    if (value === undefined || value === '') delete control[key]
    else if (value !== undefined) Object.assign(control, { [key]: value })
    updateEvent(index, { params: { ...event.params, control } })
  }
  const setEmitterSource = (index: number, emitterDefId: string) => {
    const event = marker.events[index]
    const savedEmitterConfigs: Record<string, Record<string, unknown>> = {
      ...(event.params.__savedEmitterConfigs ?? {}),
    }
    const currentSource = typeof event.params.emitterDefId === 'string'
      ? event.params.emitterDefId
      : '__inline'
    savedEmitterConfigs[currentSource] = Object.fromEntries(
      emitterSpecKeys.filter(key => event.params[key] !== undefined)
        .map(key => [key, event.params[key]]),
    )
    if (emitterDefId) {
      const definition = emitterDefs.find(item => item.id === emitterDefId)
      if (!definition) return
      const params = { ...event.params }
      const previousAngle = params.angle
      for (const key of emitterSpecKeys) delete params[key]
      Object.assign(params, savedEmitterConfigs[emitterDefId] ?? {})
      params.emitterDefId = emitterDefId
      params.__savedEmitterConfigs = savedEmitterConfigs
      params.angleOffset = typeof previousAngle === 'number'
        ? previousAngle - (definition.angle ?? 0)
        : params.angleOffset ?? 0
      updateEvent(index, { params })
      return
    }

    const definition = emitterDefs.find(item => item.id === event.params.emitterDefId)
    const params = { ...event.params }
    const angleOffset = params.angleOffset
    delete params.emitterDefId
    delete params.angleOffset
    if (savedEmitterConfigs.__inline && Object.keys(savedEmitterConfigs.__inline).length > 0) {
      Object.assign(params, savedEmitterConfigs.__inline)
    } else if (definition) {
      const spec: Record<string, unknown> = {}
      for (const key of emitterSpecKeys) {
        const value = definition[key]
        if (value !== undefined) spec[key] = value
      }
      params.pattern = spec.pattern as EmitterPattern
      params.intervalTicks = spec.intervalTicks as number
      params.count = spec.count as number
      params.speed = spec.speed as number
      Object.assign(params, spec)
      params.angle = (typeof params.angle === 'number' ? params.angle : 0) +
        (typeof angleOffset === 'number' ? angleOffset : 0)
    }
    params.__savedEmitterConfigs = savedEmitterConfigs
    updateEvent(index, { params })
  }
  const addEvent = (type: EventType = 'spawn') => {
    let params: TimelineEvent['params'] = {}
    if (type === 'spawn') {
      params = { spawn: { blueprintId: blueprints[0]?.id ?? '', x: 400, y: 150 } }
    } else if (type === 'control') {
      params = { control: { targetTag: '', action: 'destroy' } }
    } else if (type === 'set_emitter') {
      params = {
        targetBlueprintId: blueprints[0]?.id ?? '', emitterId: 'all', applyScope: 'both',
      }
    } else if (type === 'flash') {
      params = { color: '#ffffff', duration: 0.5, intensity: 0.5 }
    } else if (type === 'spawn_emitter') {
      params = {
        instanceId: `emitter-${Date.now()}`, x: 400, y: 120, intervalTicks: 25,
        pattern: 'ring', count: 16, speed: 2, visible: true,
      }
    } else if (type === 'modify_emitter') params = { paused: false }
    else if (type === 'destroy_emitter') params = { clearBullets: false }
    else if (type === 'vfx' || type === 'vfx_change') params = { effect: 'invert', active: true }
    else if (type === 'platform') params = { action: 'spawn', x: 300, y: 400, width: 120, height: 12 }
    else if (type === 'bullet_control') params = { action: 'despawn' }
    else if (type === 'bg_change') params = { type: 'color', color: '#000000', durationSec: 1 }
    else if (type === 'bg_effect') params = { color: '#000000', procedural: 'none', beatPulse: 0.5, durationSec: 1 }
    else if (type === 'camera_change') params = { durationSec: 1 }
    else if (type === 'screen_effect') {
      params = { zoom: 1, durationSec: 0.5, shakeIntensity: 0, shakeDurationSec: 0.4, vfx: 'none', vfxIntensity: 0.7 }
    } else if (type === 'reset_scene') {
      params = { clearBullets: true, resetPlayer: true, resetEffects: true }
    } else if (type === 'pattern_macro') {
      params = {
        macro: 'vortex_contract_expand', count: 48, outerRadius: 460, minRadius: 120,
        radialSpeed: -2.5, angularSpeed: 1.5, contractTicks: 136, tint: '#38bdf8',
      }
    }
    onEventsChange([...marker.events, { id: crypto.randomUUID(), delayTicks: 0, type, params }])
  }
  const spawnSuggestions = (field: 'instanceId' | 'tag') => {
    const suggestions = new Map<string, string>()
    for (const item of markers) for (const timelineEvent of item.events) {
      if (timelineEvent.type !== 'spawn') continue
      const spawn = timelineEvent.spawn ?? timelineEvent.params.spawn
      if (!spawn) continue
      const value = spawn[field]?.trim()
      if (!value) continue
      const objectName = blueprints.find(blueprint => blueprint.id === spawn.blueprintId)?.name ?? '오브젝트'
      const detail = `${item.name} · ${markerTime(item.timeSec)} · ${objectName}`
      suggestions.set(value, suggestions.has(value) ? `${suggestions.get(value)} / ${detail}` : detail)
    }
    return [...suggestions].map(([value, detail]) => ({ value, detail }))
  }

  return <>
    <div className="marker-name-editor">
      <label>마커 이름
        <CommitTextInput className="marker-name-input" aria-label="마커 이름" maxLength={80} value={marker.name} onCommit={onNameChange} />
      </label>
    </div>
    <section ref={listRef} className={`event-class-settings${isDragging ? ' event-list-dragging' : ''}`}>
      <div className="event-list-heading">
        <strong>타임라인 이벤트</strong>
        <button type="button" className="add-event-button" onClick={() => addEvent()}>
          ＋ 이벤트 추가
        </button>
      </div>
      {marker.events.map((event, index) => <details
        ref={element => {
          if (element) cardElementsRef.current.set(eventKeys[index], element)
          else cardElementsRef.current.delete(eventKeys[index])
        }}
        className={`event-control-card${draggingEventId === eventKeys[index] ? ' event-control-card-dragging' : ''}`}
        key={eventKeys[index]}
      >
        <summary className={`event-control-summary${isDragging ? ' event-control-summary-dragging' : ''}`}
          onPointerDown={pointer => beginPointerDrag(pointer, index, eventKeys[index])}
          onPointerMove={movePointerDrag}
          onPointerUp={() => finishDrag(true)}
          onPointerCancel={() => finishDrag(false)}
          onClick={click => {
            if (!suppressClickRef.current) return
            click.preventDefault()
            click.stopPropagation()
            suppressClickRef.current = false
          }}>
          <span className="event-drag-handle" aria-label="이벤트 순서 변경" title="드래그하여 순서 변경"
            aria-hidden="true">⋮⋮</span>
          <strong>{eventLabels[event.type] ?? legacyEventLabels[event.type] ?? event.type}</strong>
          <small>{event.delayTicks}틱 · {eventSummary(event, blueprints)}</small>
        </summary>
        <button type="button" className="event-delete-button" aria-label="이벤트 삭제"
          onClick={() => onEventsChange(marker.events.filter((_, eventIndex) => eventIndex !== index))}>×</button>
        <label>마커 시작 후 (틱)
          <CommitNumberInput min={0} max={300000} step={1} value={event.delayTicks ?? 0}
            onCommit={value => updateEvent(index, { delayTicks: Math.max(0, Math.round(value)) })} />
          <small>50틱 = 1초</small>
        </label>
        <label>이벤트 타입
          <select value={event.type} onChange={change => {
            const type = change.target.value as EventType
            const savedByType = event.params.__savedByType ?? {}
            const restored = savedByType[type]
            if (restored && typeof restored === 'object') {
              updateEvent(index, { type, params: { ...restored, __savedByType: savedByType } })
              return
            }
              const defaults = type === 'spawn' ? {
                spawn: event.params.spawn ?? { blueprintId: blueprints[0]?.id ?? '', x: 400, y: 150 },
              }
              : type === 'set_emitter' ? {
                targetBlueprintId: event.params.targetBlueprintId ?? blueprints[0]?.id ?? '',
                emitterId: event.params.emitterId ?? 'all',
                applyScope: event.params.applyScope ?? 'both',
              }
                : type === 'control' ? {
                  control: event.params.control ?? { targetTag: '', action: 'destroy' },
                }
                  : type === 'reset_scene' ? {
                    clearBullets: event.params.clearBullets ?? true,
                    resetPlayer: event.params.resetPlayer ?? true,
                    resetEffects: event.params.resetEffects ?? true,
                  }
                    : type === 'flash' ? {
                      color: event.params.color ?? '#ffffff',
                      duration: event.params.duration ?? 0.5,
                      intensity: event.params.intensity ?? 0.5,
                    }
                    : type === 'bullet_control' ? { action: event.params.action ?? 'despawn' }
                : type === 'platform' ? { action: event.params.action ?? 'spawn' }
                  : type === 'vfx' ? { effect: event.params.effect ?? 'invert', active: event.params.active ?? true }
                    : type === 'spawn_emitter' ? {
                      instanceId: event.params.instanceId ?? `emitter-${Date.now()}`, x: event.params.x ?? 400,
                      y: event.params.y ?? 120, intervalTicks: event.params.intervalTicks ?? 25,
                      pattern: event.params.pattern ?? 'ring', count: event.params.count ?? 16, speed: event.params.speed ?? 2,
                    }
                      : type === 'modify_emitter' ? { paused: event.params.paused ?? false }
                        : type === 'destroy_emitter' ? { clearBullets: event.params.clearBullets ?? false }
                          : type === 'bg_effect' ? {
                            type: event.params.type ?? 'color', color: event.params.color ?? '#000000',
                            procedural: event.params.procedural ?? 'none',
                            beatPulse: event.params.beatPulse ?? 0.5, durationSec: event.params.durationSec ?? 1,
                          }
                            : type === 'screen_effect' ? {
                              zoom: event.params.zoom ?? 1, durationSec: event.params.durationSec ?? 0.5,
                              vfx: event.params.vfx ?? 'none', vfxIntensity: event.params.vfxIntensity ?? 0.7,
                            }
                          : type === 'bg_change' ? { durationSec: event.params.durationSec ?? 1, color: event.params.color ?? '#000000' }
                            : type === 'camera_change' ? { durationSec: event.params.durationSec ?? 1 }
                              : type === 'vfx_change' ? { effect: event.params.effect ?? 'invert', active: event.params.active ?? true }
                                : type === 'pattern_macro' ? {
                                  macro: event.params.macro ?? 'vortex_contract_expand',
                                  count: event.params.count ?? 48,
                                }
                    : {}
              updateEvent(index, { type, params: { ...event.params, ...defaults } })
          }}>
            {eventTypes.map(type => <option key={type} value={type}>{eventLabels[type]}</option>)}
            {legacyEventLabels[event.type] && <option value={event.type}>[구버전] {legacyEventLabels[event.type]}</option>}
          </select>
        </label>
        {event.type === 'spawn' && (() => {
          const spawn = spawnParams(event)
          return <>
            <label>오브젝트
              <span className="object-select-row">
                <select value={spawn.blueprintId} onChange={change => updateSpawn(index, 'blueprintId', change.target.value)}>
                  {blueprints.map(blueprint => <option key={blueprint.id} value={blueprint.id}>
                    {blueprint.name} ({blueprint.kind})
                  </option>)}
                </select>
                <button type="button" className="object-edit-icon" title="오브젝트 편집으로 이동"
                  aria-label="오브젝트 편집으로 이동"
                  disabled={!blueprints.some(item => item.id === spawn.blueprintId)}
                  onClick={() => onOpenBlueprint(spawn.blueprintId)}>📦</button>
              </span>
            </label>
            <label>instanceId<input type="text" maxLength={100} value={spawn.instanceId ?? ''}
              onChange={change => updateSpawn(index, 'instanceId', change.target.value || undefined)} /></label>
            <label>tag<input type="text" maxLength={100} value={spawn.tag ?? ''}
              onChange={change => updateSpawn(index, 'tag', change.target.value || undefined)} /></label>
            <div className="event-option-chips">
              <label className="event-checkbox"><input type="checkbox" checked={spawn.relativeToPlayerPos ?? false}
                onChange={change => updateSpawn(index, 'relativeToPlayerPos', change.target.checked)} /> 플레이어 위치 기준</label>
              <label className="event-checkbox"><input type="checkbox" checked={spawn.relativeToPlayerAngle ?? false}
                onChange={change => updateSpawn(index, 'relativeToPlayerAngle', change.target.checked)} /> 플레이어 방향 기준</label>
            </div>
            <div className="control-number-fields">
              <RandomizableNumberInput label={spawn.relativeToPlayerPos ? '상대 X (플레이어 +)' : 'X'}
                value={spawn.x} defaultValue={spawn.relativeToPlayerPos ? 0 : 400} min={-10000} max={10000}
                onCommit={value => updateSpawn(index, 'x', value)} />
              <RandomizableNumberInput label={spawn.relativeToPlayerPos ? '상대 Y (플레이어 +)' : 'Y'}
                value={spawn.y} defaultValue={spawn.relativeToPlayerPos ? 0 : 120} min={-10000} max={10000}
                onCommit={value => updateSpawn(index, 'y', value)} />
            </div>
            <label>parentId (선택)<input type="text" value={spawn.parentId ?? ''}
              onChange={change => updateSpawn(index, 'parentId', change.target.value || undefined)} /></label>
          </>
        })()}
        {event.type === 'control' && (() => {
          const control = controlParams(event)
          const query = control.targetTagOrId ?? control.targetTag ?? control.targetId ?? control.target ?? ''
          return <>
            <label>대상 오브젝트<select value={control.targetBlueprintId ?? ''}
              onChange={change => updateControl(index, 'targetBlueprintId', change.target.value)}>
              <option value="">전체 (태그/ID로만 지정)</option>
              {blueprints.map(blueprint => <option key={blueprint.id} value={blueprint.id}>{blueprint.name}</option>)}
            </select></label>
            <label>태그 또는 ID<CommitTextInput maxLength={100} value={query}
              placeholder={control.targetBlueprintId ? '비워두면 해당 오브젝트 전체' : '태그 또는 ID 입력'}
              onCommit={value => updateControl(index, 'targetTag', value)} /></label>
            {!control.targetBlueprintId && !query.trim() &&
              <small>대상 오브젝트 또는 태그/ID를 지정하세요</small>}
            <label>action<select value={control.action} onChange={change => {
              const action = change.target.value as ActorControlEvent['action']
              const nextControl = { ...control, action }
              if (action === 'transform_blueprint' && !nextControl.newBlueprintId) {
                nextControl.newBlueprintId = blueprints[0]?.id ?? ''
              }
              if (action === 'morph_block_layout') {
                nextControl.targetLayoutId = nextControl.targetLayoutId || blockLayouts[0]?.id || ''
                nextControl.durationTicks = nextControl.durationTicks ?? 50
                nextControl.easing = nextControl.easing ?? 'easeInOutQuad'
              }
              updateEvent(index, { params: { ...event.params, control: nextControl } })
            }}>
              {['destroy', 'freeze', 'resume', 'split', 'aim_player', 'accelerate'].map(action =>
                <option key={action}>{action}</option>)}
              <option value="transform_blueprint">오브젝트 변경</option>
              <option value="tween_transform">트윈 변형</option>
              <option value="morph_block_layout">블럭 배치 변형</option>
            </select></label>
            {['aim_player', 'accelerate'].includes(control.action) && <label>value (선택)
              <input type="number" value={control.value ?? ''}
                onChange={change => updateControl(index, 'value', change.target.value === '' ? undefined : Number(change.target.value))} />
            </label>}
            {control.action === 'transform_blueprint' && <div className="event-transform-options">
              <label>변경할 오브젝트<select value={control.newBlueprintId ?? blueprints[0]?.id ?? ''}
                onChange={change => updateControl(index, 'newBlueprintId', change.target.value)}>
                {blueprints.map(blueprint => <option key={blueprint.id} value={blueprint.id}>{blueprint.name}</option>)}
              </select></label>
              <label>방향 설정<select value={control.directionMode ?? 'new_blueprint'}
                onChange={change => updateControl(index, 'directionMode', change.target.value as ActorControlEvent['directionMode'])}>
                <option value="new_blueprint">새 오브젝트 기본값</option>
                <option value="keep">기존 방향 유지</option>
                <option value="toward_player">플레이어 향하기</option>
                <option value="away_from_player">플레이어로부터 멀어지기</option>
              </select></label>
              <div className="event-option-chips">
                <label className="event-checkbox"><input type="checkbox" checked={control.detachFromParent ?? true}
                  onChange={change => updateControl(index, 'detachFromParent', change.target.checked)} /> 부모 부착 해제</label>
                <label className="event-checkbox"><input type="checkbox" checked={control.resetAge ?? true}
                  onChange={change => updateControl(index, 'resetAge', change.target.checked)} /> 수명·경과 틱 초기화</label>
              </div>
              <div className="event-transform-speed">
                <label className="event-checkbox"><input type="checkbox" checked={control.speedOverride !== undefined}
                  onChange={change => updateControl(index, 'speedOverride',
                    change.target.checked ? control.speedOverride ?? 2 : undefined)} /> 속도 덮어쓰기</label>
                {control.speedOverride !== undefined && <RandomizableNumberInput label="" value={control.speedOverride}
                  defaultValue={2} min={0} max={100} step={0.1}
                  onCommit={value => updateControl(index, 'speedOverride', value)} />}
              </div>
            </div>}
            {control.action === 'tween_transform' && <div className="event-transform-options">
              <label>지속 틱<input type="number" min="1" max="300000" step="1"
                value={control.durationTicks ?? 50}
                onChange={change => updateControl(index, 'durationTicks', Math.max(1, Math.floor(Number(change.target.value))))} /></label>
              <label className="event-checkbox"><input type="checkbox" checked={control.carryPlayer ?? false}
                onChange={change => updateControl(index, 'carryPlayer', change.target.checked)} /> 탑승 시 플레이어 함께 이동 (Carry)</label>
              <label>이징<select value={control.easing ?? 'easeInOutQuad'}
                onChange={change => updateControl(index, 'easing', change.target.value as ActorControlEvent['easing'])}>
                <option value="linear">linear</option>
                <option value="easeInOutQuad">easeInOutQuad</option>
                <option value="easeOutCubic">easeOutCubic</option>
                <option value="easeInOutSine">easeInOutSine</option>
              </select></label>
              {([
                ['targetX', 'X'],
                ['targetY', 'Y'],
                ['targetWidth', '가로(W)'],
                ['targetHeight', '세로(H)'],
              ] as const).map(([key, label]) => {
                const target = control[key]
                return <div className="event-tween-target" key={key}>
                  <label className="event-checkbox"><input type="checkbox" checked={target?.enabled ?? false}
                    onChange={change => updateControl(index, key, {
                      enabled: change.target.checked,
                      value: target?.value ?? 0,
                      relative: target?.relative ?? false,
                    })} /> {label}</label>
                  {target?.enabled && <>
                    <CommitTextInput value={String(target.value)} onCommit={value => {
                      const parsed = Number(value)
                      if (Number.isFinite(parsed)) updateControl(index, key, { ...target, value: parsed })
                    }} />
                    <label className="event-checkbox"><input type="checkbox" checked={target.relative ?? false}
                      onChange={change => updateControl(index, key, { ...target, relative: change.target.checked })} /> 상대(±)</label>
                  </>}
                </div>
              })}
            </div>}
            {control.action === 'morph_block_layout' && <div className="event-transform-options">
              {blockLayouts.length === 0 && <small>저장된 블럭 배치가 없습니다</small>}
              <label className="event-checkbox"><input type="checkbox" checked={control.carryPlayer ?? false}
                onChange={change => updateControl(index, 'carryPlayer', change.target.checked)} /> 탑승 시 플레이어 함께 이동 (Carry)</label>
              <label>목표 블럭 배치<select
                value={control.targetLayoutId ?? blockLayouts[0]?.id ?? ''}
                disabled={blockLayouts.length === 0}
                onChange={change => updateControl(index, 'targetLayoutId', change.target.value)}>
                {blockLayouts.map(layout => <option key={layout.id} value={layout.id}>{layout.name}</option>)}
              </select></label>
              {blockLayouts.find(layout => layout.id === (control.targetLayoutId ?? blockLayouts[0]?.id)) &&
                <BlockLayoutThumbnail
                  layout={blockLayouts.find(layout => layout.id === (control.targetLayoutId ?? blockLayouts[0]?.id))!}
                  ariaLabel="목표 배치 미리보기" />}
              <label>지속 틱<input type="number" min="1" max="300000" step="1"
                value={control.durationTicks ?? 50}
                onChange={change => updateControl(index, 'durationTicks', Math.max(1, Math.floor(Number(change.target.value))))} /></label>
              <label>스프라이트 전환 틱<input type="number" min="0" max="300000" step="1"
                value={control.spriteFadeTicks ?? 25}
                onChange={change => updateControl(index, 'spriteFadeTicks', Math.max(0, Math.floor(Number(change.target.value))))} /></label>
              <label>이징<select value={control.easing ?? 'easeInOutQuad'}
                onChange={change => updateControl(index, 'easing', change.target.value as ActorControlEvent['easing'])}>
                <option value="linear">linear</option>
                <option value="easeInOutQuad">easeInOutQuad</option>
                <option value="easeOutCubic">easeOutCubic</option>
                <option value="easeInOutSine">easeInOutSine</option>
              </select></label>
            </div>}
          </>
        })()}
        {event.type === 'reset_scene' && <div className="reset-scene-options">
          <label><input type="checkbox" checked={event.params.clearBullets ?? true}
            onChange={change => updateParam(index, 'clearBullets', change.target.checked)} /> 탄막 초기화</label>
          <label><input type="checkbox" checked={event.params.resetPlayer ?? true}
            onChange={change => updateParam(index, 'resetPlayer', change.target.checked)} /> 플레이어 위치 초기화</label>
          <label><input type="checkbox" checked={event.params.resetEffects ?? true}
            onChange={change => updateParam(index, 'resetEffects', change.target.checked)} /> 화면·배경 효과 초기화</label>
        </div>}
        {event.type === 'flash' && <>
          <label>색상<input type="color" value={color(event.params.color ?? '#ffffff')}
            onChange={change => updateParam(index, 'color', change.target.value)} /></label>
          <div className="control-number-fields">
            <label>지속 시간 (초)<input type="number" min="0" max="60" step="0.05"
              value={event.params.duration ?? 0.5}
              onChange={change => updateParam(index, 'duration', Number(change.target.value))} /></label>
            <label>강도<input type="number" min="0" max="1" step="0.05"
              value={event.params.intensity ?? 0.5}
              onChange={change => updateParam(index, 'intensity', Number(change.target.value))} /></label>
          </div>
        </>}
        {event.type === 'bg_effect' && <>
          <label>배경 소스
            <select value={event.params.imageId || event.params.type === 'image' ? 'image' : 'color'} onChange={change => {
              const params = { ...event.params }
              if (change.target.value === 'image') {
                params.type = 'image'
                params.color = '#ffffff'
                if (!params.imageId && assets[0]) params.imageId = assets[0].id
              } else {
                params.type = 'color'
              }
              updateEvent(index, { params })
            }}>
              <option value="color">배경색</option><option value="image" disabled={!assets.length}>배경 이미지</option>
            </select>
          </label>
          {event.params.imageId
            ? <label>배경 이미지
              <select value={event.params.imageId} onChange={change => updateParam(index, 'imageId', change.target.value)}>
                {assets.map(asset => <option key={asset.id} value={asset.id}>{asset.gmName}</option>)}
              </select>
            </label>
            : <label>배경색<input type="color" value={color(event.params.color ?? '#000000')}
              onChange={change => updateParam(index, 'color', change.target.value)} /></label>}
          <label>프로시저럴 패턴
            <select value={event.params.procedural ?? 'none'} onChange={change => updateParam(index, 'procedural', change.target.value)}>
              <option value="none">없음</option><option value="grid">네온 그리드</option>
              <option value="starfield">우주 별빛</option><option value="pulse_rings">비트 동심원 파동</option>
            </select>
          </label>
          <div className="advanced-physics-grid">
            {([
              ['scrollX', '스크롤 X (px/tick)', -100, 100, 0.1],
              ['scrollY', '스크롤 Y (px/tick)', -100, 100, 0.1],
              ['beatPulse', '비트 펄스 강도', 0, 1, 0.05],
              ['durationSec', '트윈 시간 (초)', 0, 60, 0.05],
            ] as const).map(([key, label, min, max, step]) => <label key={key}>{label}
              <input type="number" min={min} max={max} step={step} value={event.params[key] ?? (key === 'beatPulse' ? 0.5 : key === 'durationSec' ? 1 : 0)}
                onChange={change => updateParam(index, key, Number(change.target.value))} />
            </label>)}
          </div>
        </>}
        {event.type === 'screen_effect' && <>
          <div className="advanced-physics-grid">
            {([
              ['zoom', '카메라 줌', 0.1, 10, 0.05], ['angle', '카메라 회전°', -360, 360, 0.5],
              ['offsetX', '카메라 X 오프셋', -800, 800, 1], ['offsetY', '카메라 Y 오프셋', -608, 608, 1],
              ['durationSec', '카메라 트윈 (초)', 0, 60, 0.05],
              ['shakeIntensity', '흔들림 강도 (px)', 0, 100, 0.5],
              ['shakeDurationSec', '흔들림 지속 (초)', 0, 60, 0.05],
            ] as const).map(([key, label, min, max, step]) => <label key={key}>{label}
              <input type="number" min={min} max={max} step={step} value={event.params[key] ?? ''}
                onChange={change => updateParam(index, key, change.target.value === '' ? undefined : Number(change.target.value))} />
            </label>)}
          </div>
          <label>화면 후처리 필터
            <select value={event.params.vfx ?? 'none'} onChange={change => updateParam(index, 'vfx', change.target.value)}>
              {['none', 'invert', 'glitch', 'chromatic', 'spotlight', 'vignette', 'equalizer'].map(effect =>
                <option key={effect} value={effect}>{effect}</option>)}
            </select>
          </label>
          <label>필터 강도 (0~1)
            <input type="number" min="0" max="1" step="0.05" value={event.params.vfxIntensity ?? 0.7}
              onChange={change => updateParam(index, 'vfxIntensity', Number(change.target.value))} />
          </label>
          <div className="advanced-bullet-fields">
            <label>플래시 색상<input type="color" value={color(event.params.flashColor ?? '#ffffff')}
              onChange={change => updateParam(index, 'flashColor', change.target.value)} /></label>
            <label>플래시 지속 (초)
              <input type="number" min="0.02" max="60" step="0.05" value={event.params.flashDurationSec ?? 0.35}
                onChange={change => updateParam(index, 'flashDurationSec', Number(change.target.value))} />
            </label>
          </div>
        </>}
        {bulletTypes.has(event.type) && <label>탄막 클래스 (bulletClass)
          <input type="text" maxLength={64} placeholder="default" value={event.params.bulletClass ?? ''}
            onChange={change => updateParam(index, 'bulletClass', change.target.value || undefined)} />
        </label>}
        {bulletTypes.has(event.type) && <>
          <label>탄종
            <select value={event.params.sprite ?? (event.type === 'aimed' ? 'bullet' : 'cherry')}
              onChange={change => updateParam(index, 'sprite', change.target.value)}>
              {bulletSprites.map(sprite => <option key={sprite} value={sprite}>{sprite}</option>)}
            </select>
          </label>
          <div className="advanced-bullet-fields">
            <label>틴트<input type="color" value={color(event.params.tint ?? '#ffffff')}
              onChange={change => updateParam(index, 'tint', change.target.value)} /></label>
            <label>크기 (scale)<input type="number" min="0.1" max="10" step="0.1" value={event.params.scale ?? 1}
              onChange={change => updateParam(index, 'scale', Number(change.target.value))} /></label>
          </div>
          <details className="advanced-physics-fields">
            <summary>고급 물리 · 분열</summary>
            <div className="advanced-physics-grid">
              {([
                ['accel', '가속', -10, 10, 0.1], ['curve', '곡선 deg/tick', -180, 180, 0.1],
                ['waveAmp', '파동 진폭', -200, 200, 1], ['waveFreq', '파동 주파수', 0, 10, 0.01],
                ['bounceCount', '벽 반사 횟수', 0, 100, 1], ['orbitCenterX', '공전 중심 X', 0, 800, 1],
                ['orbitCenterY', '공전 중심 Y', 0, 608, 1], ['orbitRadius', '공전 반경', 0, 1000, 1],
                ['orbitAngularSpeed', '공전 속도 deg/tick', -180, 180, 0.1],
                ['splitAfterTicks', '분열 대기 틱', 1, 30000, 1], ['splitCount', '자탄 개수', 2, 128, 1],
                ['splitSpeed', '자탄 속도', 0, 100, 0.1],
              ] as const).map(([key, label, min, max, step]) => <label key={key}>{label}
                <input type="number" min={min} max={max} step={step} value={event.params[key] ?? ''}
                  onChange={change => updateParam(index, key, change.target.value === '' ? undefined : Number(change.target.value))} />
              </label>)}
              <label>분열 탄종
                <select value={event.params.splitSprite ?? event.params.sprite ?? 'cherry'}
                  onChange={change => updateParam(index, 'splitSprite', change.target.value)}>
                  {bulletSprites.map(sprite => <option key={sprite} value={sprite}>{sprite}</option>)}
                </select>
              </label>
            </div>
          </details>
        </>}
        {event.type === 'pattern_macro' && <>
          <label>안무 프리셋
            <select value={event.params.macro ?? 'vortex_contract_expand'}
              onChange={change => updateParam(index, 'macro', change.target.value)}>
              {patternMacros.map(macro => <option key={macro} value={macro}>{macro}</option>)}
            </select>
          </label>
          {event.params.macro === 'time_stop_bloom' && <>
            <label>도형<select value={event.params.shape ?? 'circle'}
              onChange={change => updateParam(index, 'shape', change.target.value)}>
              {['circle', 'star', 'heart'].map(shape => <option key={shape}>{shape}</option>)}
            </select></label>
            <label>개화 동작<select value={event.params.bloomAction ?? 'split'}
              onChange={change => updateParam(index, 'bloomAction', change.target.value)}>
              <option value="aim">플레이어 조준</option>
              <option value="split">방사형 분열</option>
              <option value="radial">방사형 발사</option>
            </select></label>
          </>}
          <div className="advanced-physics-grid">
            {macroNumberFields[event.params.macro ?? 'vortex_contract_expand'].map(([key, label, min, max, step]) =>
              <label key={key}>{label}
                <input type="number" min={min} max={max} step={step} value={event.params[key] ?? ''}
                  onChange={change => updateParam(index, key, change.target.value === '' ? undefined : Number(change.target.value))} />
              </label>)}
          </div>
          <label>탄막 클래스<input type="text" maxLength={64} value={event.params.bulletClass ?? ''}
            onChange={change => updateParam(index, 'bulletClass', change.target.value || undefined)} /></label>
          <div className="advanced-bullet-fields">
            <label>탄종<select value={event.params.sprite ?? 'cherry'} onChange={change => updateParam(index, 'sprite', change.target.value)}>
              {bulletSprites.map(sprite => <option key={sprite}>{sprite}</option>)}
            </select></label>
            <label>틴트<input type="color" value={color(event.params.tint ?? '#38bdf8')}
              onChange={change => updateParam(index, 'tint', change.target.value)} /></label>
            <label>팽창 틴트<input type="color" value={color(event.params.expandTint ?? '#f43f5e')}
              onChange={change => updateParam(index, 'expandTint', change.target.value)} /></label>
          </div>
          <button type="button" className="macro-test-button" onClick={() => onTestEvent(event.delayTicks ?? 0)}>
            ▶ 이 안무 위치에서 테스트
          </button>
        </>}
        {event.type === 'bullet_control' && <>
          <label>대상 클래스 (비우거나 * = 전체)
            <input type="text" maxLength={64} value={event.params.targetClass ?? '*'}
              onChange={change => updateParam(index, 'targetClass', change.target.value || undefined)} />
          </label>
          <label>동작
            <select value={event.params.action ?? 'despawn'} onChange={change => updateParam(index, 'action', change.target.value)}>
              <option value="despawn">탄막 제거</option>
              <option value="aim_player">플레이어 조준</option>
              <option value="accelerate">속도/가속 변경</option>
              <option value="freeze">정지 (freeze)</option>
              <option value="resume">재개 (resume)</option>
              <option value="split_now">즉시 분열</option>
            </select>
          </label>
          {event.params.action === 'aim_player' && <label>속도 (선택)
            <input type="number" min="0" max="100" step="0.1" value={event.params.speed ?? ''}
              onChange={change => updateParam(index, 'speed', change.target.value === '' ? undefined : Number(change.target.value))} />
          </label>}
          {event.params.action === 'accelerate' && <div className="control-number-fields">
            {(['speed', 'accel', 'curve'] as const).map(key => <label key={key}>{key}
              <input type="number" min={key === 'speed' ? 0 : key === 'accel' ? -10 : -180}
                max={key === 'speed' ? 100 : key === 'accel' ? 10 : 180} step="0.1" value={event.params[key] ?? ''}
                onChange={change => updateParam(index, key, change.target.value === '' ? undefined : Number(change.target.value))} />
            </label>)}
          </div>}
        </>}
        {event.type === 'vfx' && <>
          <label>화면 효과
            <select value={event.params.effect ?? 'invert'} onChange={change => updateParam(index, 'effect', change.target.value)}>
              {['invert', 'glitch', 'chromatic', 'spotlight', 'vignette', 'equalizer'].map(effect => <option key={effect}>{effect}</option>)}
            </select>
          </label>
          <label className="event-checkbox"><input type="checkbox" checked={event.params.active ?? true}
            onChange={change => updateParam(index, 'active', change.target.checked)} /> 효과 활성화</label>
          <div className="control-number-fields">
            <label>강도
              <input type="number" min="0" max="1" step="0.05" value={event.params.intensity ?? 0.7}
                onChange={change => updateParam(index, 'intensity', Number(change.target.value))} />
            </label>
            <label>지속 시간 (초, 비우면 유지)
              <input type="number" min="0.02" max="60" step="0.05" value={event.params.durationSec ?? ''}
                onChange={change => updateParam(index, 'durationSec', change.target.value === '' ? undefined : Number(change.target.value))} />
            </label>
          </div>
          <label>효과 색상 (선택)
            <input type="color" value={color(event.params.color ?? '#ffffff')}
              onChange={change => updateParam(index, 'color', change.target.value)} />
          </label>
        </>}
        {event.type === 'platform' && <>
          <label>발판 동작
            <select value={event.params.action ?? 'spawn'} onChange={change => updateParam(index, 'action', change.target.value)}>
              <option value="spawn">생성</option><option value="clear">제거</option>
            </select>
          </label>
          <label>발판 ID
            <input type="text" maxLength={64} value={event.params.platformId ?? ''}
              placeholder="생략 시 자동 ID · clear는 생략 시 전체 제거"
              onChange={change => updateParam(index, 'platformId', change.target.value || undefined)} />
          </label>
          {event.params.action !== 'clear' && <>
            <div className="advanced-physics-grid">
              {([
                ['x', 'X', 0, 800, 1], ['y', 'Y', 0, 608, 1], ['width', '너비', 12, 800, 1],
                ['height', '높이', 4, 80, 1], ['vx', '이동 속도 X', -20, 20, 0.1],
                ['vy', '이동 속도 Y', -20, 20, 0.1], ['patrolDistX', '왕복 거리 X', 0, 800, 1],
                ['patrolDistY', '왕복 거리 Y', 0, 608, 1], ['blinkPeriodTicks', '점멸 주기 (틱)', 0, 30000, 1],
              ] as const).map(([key, label, min, max, step]) => <label key={key}>{label}
                <input type="number" min={min} max={max} step={step} value={event.params[key] ?? (key === 'width' ? 120 : key === 'height' ? 12 : 0)}
                  onChange={change => updateParam(index, key, change.target.value === '' ? undefined : Number(change.target.value))} />
              </label>)}
            </div>
            <label>발판 색상<input type="color" value={color(event.params.color ?? '#69e9d1')}
              onChange={change => updateParam(index, 'color', change.target.value)} /></label>
          </>}
        </>}
        {event.type === 'set_emitter' && <>
          <label>대상 오브젝트
            <select value={event.params.targetBlueprintId ?? ''}
              onChange={change => {
                const targetBlueprintId = change.target.value
                updateEvent(index, {
                  params: { ...event.params, targetBlueprintId, emitterId: 'all' },
                })
              }}>
              {blueprints.map(blueprint => <option key={blueprint.id} value={blueprint.id}>{blueprint.name}</option>)}
            </select>
          </label>
          <label>대상 발사기
            <select value={event.params.emitterId ?? 'all'}
              onChange={change => updateParam(index, 'emitterId', change.target.value)}>
              <option value="all">전체 발사기</option>
              {getBlueprintEmitters(blueprints.find(item => item.id === event.params.targetBlueprintId) ?? {
                id: '', name: '', modules: [],
              }).map(emitter => <option key={emitter.id} value={emitter.id}>{emitter.name ?? emitter.id}</option>)}
            </select>
          </label>
          <label>인스턴스 ID 필터
            <input value={event.params.targetInstanceId ?? ''} maxLength={64}
              onChange={change => updateParam(index, 'targetInstanceId', change.target.value || undefined)} />
          </label>
          <label>태그 필터
            <input value={event.params.targetTag ?? ''} maxLength={64}
              onChange={change => updateParam(index, 'targetTag', change.target.value || undefined)} />
          </label>
          <label>적용 범위
            <select value={event.params.applyScope ?? 'both'}
              onChange={change => updateParam(index, 'applyScope', change.target.value)}>
              <option value="both">현재 + 이후 생성</option>
              <option value="existing_only">현재 활성 인스턴스만</option>
              <option value="future_only">이후 생성분만</option>
            </select>
          </label>
          <label>활성 상태
            <select value={event.params.enabled === undefined ? '' : String(event.params.enabled)}
              onChange={change => updateParam(index, 'enabled', change.target.value === '' ? undefined : change.target.value === 'true')}>
              <option value="">변경 안 함</option><option value="true">켜기 (ON)</option><option value="false">끄기 (OFF)</option>
            </select>
          </label>
          <details className="set-emitter-overrides">
            <summary>세부 옵션 덮어쓰기</summary>
            <div className="advanced-physics-grid">
              {([
                ['intervalTicks', '발사 주기', 1, 30000, 1],
                ['count', '탄 수', 1, 1000, 1],
                ['speed', '속도', 0, 100, 0.1],
                ['angleOffset', '각도 오프셋', -360, 360, 1],
                ['spreadDeg', '부채꼴 각도', 0, 360, 1],
              ] as const).map(([key, label, min, max, step]) => <div key={key} className="event-checkbox">
                <label className="set-emitter-override-toggle"><input type="checkbox" checked={event.params[`override_${key}`] ?? false}
                  onChange={change => updateParam(index, `override_${key}`, change.target.checked)} /> {label}</label>
                <fieldset disabled={!event.params[`override_${key}`]}>
                  <RandomizableNumberInput label="" value={event.params[key]}
                    defaultValue={key === 'intervalTicks' ? 10 : key === 'count' ? 1 : 0}
                    min={min} max={max} step={step} integer={key === 'intervalTicks' || key === 'count'}
                    onCommit={value => updateParam(index, key, value)} />
                </fieldset>
              </div>)}
            </div>
            <label className="event-checkbox set-emitter-spawn-override"><input type="checkbox" checked={event.params.override_spawnBlueprintId ?? false}
              onChange={change => updateParam(index, 'override_spawnBlueprintId', change.target.checked)} /> 발사 대상 탄막</label>
            <select disabled={!event.params.override_spawnBlueprintId} value={event.params.spawnBlueprintId ?? ''}
              onChange={change => updateParam(index, 'spawnBlueprintId', change.target.value || undefined)}>
              <option value="">선택...</option>
              {blueprints.map(blueprint => <option key={blueprint.id} value={blueprint.id}>{blueprint.name}</option>)}
            </select>
          </details>
        </>}
        {event.type === 'spawn_emitter' && <>
          <label>오브젝트 발사 설정
            <span className="object-select-row">
              <select aria-label="오브젝트 발사 설정" value={event.params.emitterDefId ?? ''}
                onChange={change => setEmitterSource(index, change.target.value)}>
                <option value="">직접 커스텀 설정</option>
                {emitterDefs.map(definition => <option key={definition.id} value={definition.id}>
                  {definition.name} · {definition.pattern}
                </option>)}
              </select>
              <button type="button" className="object-edit-icon" title="오브젝트 편집으로 이동"
                aria-label="오브젝트 편집으로 이동" disabled={!event.params.emitterDefId}
                onClick={() => event.params.emitterDefId && onOpenBlueprint(`legacy-emitter:${event.params.emitterDefId}`)}>📦</button>
            </span>
          </label>
          <label>인스턴스 ID
            <input type="text" maxLength={64} value={event.params.instanceId ?? ''}
              onChange={change => updateParam(index, 'instanceId', change.target.value)} />
          </label>
          <label>대상 오브젝트 태그
            <input type="text" maxLength={64} value={event.params.emitterClass ?? ''}
              onChange={change => updateParam(index, 'emitterClass', change.target.value || undefined)} />
          </label>
          {event.params.emitterDefId ? <div className="advanced-physics-grid">
            {([
              ['x', '스폰 X', -800, 1600, 1], ['y', '스폰 Y', -608, 1216, 1],
              ['durationTicks', '지속 틱', 1, 300000, 1], ['angleOffset', '각도 오프셋', -10000, 10000, 1],
            ] as const).map(([key, label, min, max, step]) => <label key={key}>{label}
              <input type="number" min={min} max={max} step={step} value={event.params[key] ?? ''}
                onChange={change => updateParam(index, key, change.target.value === '' ? undefined : Number(change.target.value))} />
            </label>)}
          </div> : <>
          <div className="advanced-physics-grid">
            {([
              ['x', 'X', -800, 1600, 1], ['y', 'Y', -608, 1216, 1], ['vx', '속도 X', -100, 100, 0.1],
              ['vy', '속도 Y', -100, 100, 0.1], ['intervalTicks', '발사 간격 (틱)', 1, 30000, 1],
              ['count', '탄 수', 1, 1000, 1], ['speed', '탄속', 0, 100, 0.1], ['angle', '방향', -360, 360, 1],
              ['spinSpeed', '회전 속도', -180, 180, 0.1], ['spreadDeg', '확산 각도', 0, 360, 1],
              ['durationTicks', '수명 (틱, 비우면 무제한)', 1, 300000, 1],
              ['orbitCenterX', '공전 중심 X', 0, 800, 1], ['orbitCenterY', '공전 중심 Y', 0, 608, 1],
              ['orbitRadius', '공전 반경', 0, 1000, 1], ['orbitSpeed', '공전 속도', -180, 180, 0.1],
              ['accel', '탄 가속', -10, 10, 0.1], ['curve', '탄 회전', -180, 180, 0.1],
              ['bounceCount', '벽 반사 횟수', 0, 100, 1],
            ] as const).map(([key, label, min, max, step]) => <label key={key}>{label}
              <input type="number" min={min} max={max} step={step} value={event.params[key] ?? ''}
                onChange={change => updateParam(index, key, change.target.value === '' ? undefined : Number(change.target.value))} />
            </label>)}
          </div>
          <label>패턴
            <select value={event.params.pattern ?? 'ring'} onChange={change => updateParam(index, 'pattern', change.target.value)}>
              {['ring', 'polygon', 'spiral', 'aimed', 'stream'].map(pattern => <option key={pattern}>{pattern}</option>)}
            </select>
          </label>
          <label>탄막 클래스<input type="text" maxLength={64} value={event.params.bulletClass ?? ''}
            onChange={change => updateParam(index, 'bulletClass', change.target.value || undefined)} /></label>
          <div className="advanced-bullet-fields">
            <label>탄종<select value={event.params.sprite ?? 'cherry'} onChange={change => updateParam(index, 'sprite', change.target.value)}>
              {bulletSprites.map(sprite => <option key={sprite}>{sprite}</option>)}
            </select></label>
            <label>틴트<input type="color" value={color(event.params.tint ?? '#ffffff')}
              onChange={change => updateParam(index, 'tint', change.target.value)} /></label>
            <label>오브젝트 색상<input type="color" value={color(event.params.emitterColor ?? '#38bdf8')}
              onChange={change => updateParam(index, 'emitterColor', change.target.value)} /></label>
            <label>탄 크기<input type="number" min="0.1" max="10" step="0.1" value={event.params.scale ?? 1}
              onChange={change => updateParam(index, 'scale', Number(change.target.value))} /></label>
          </div>
          <label className="event-checkbox"><input type="checkbox" checked={event.params.visible ?? true}
            onChange={change => updateParam(index, 'visible', change.target.checked)} /> 오브젝트 표시</label>
          </>}
        </>}
        {event.type === 'modify_emitter' && <>
          <SearchCombobox label="대상 인스턴스 ID (비우면 전체)" value={event.params.targetId ?? ''}
            suggestions={spawnSuggestions('instanceId')}
            onChange={value => updateParam(index, 'targetId', value || undefined)} />
          <SearchCombobox label="대상 오브젝트 태그" value={event.params.targetClass ?? ''}
            suggestions={spawnSuggestions('tag')}
            onChange={value => updateParam(index, 'targetClass', value || undefined)} />
          <div className="advanced-physics-grid">
            {([
              ['intervalTicks', '발사 간격 (틱)', 1, 30000, 1], ['speed', '탄속', 0, 100, 0.1],
              ['spinSpeed', '회전 속도', -180, 180, 0.1], ['vx', '속도 X', -100, 100, 0.1], ['vy', '속도 Y', -100, 100, 0.1],
            ] as const).map(([key, label, min, max, step]) => <label key={key}>{label}
              <input type="number" min={min} max={max} step={step} value={event.params[key] ?? ''}
                onChange={change => updateParam(index, key, change.target.value === '' ? undefined : Number(change.target.value))} />
            </label>)}
          </div>
          <label className="event-checkbox"><input type="checkbox" checked={event.params.paused ?? false}
            onChange={change => updateParam(index, 'paused', change.target.checked)} /> 오브젝트 일시정지</label>
        </>}
        {event.type === 'destroy_emitter' && <>
          <SearchCombobox label="대상 인스턴스 ID (비우면 전체 대상)" value={event.params.targetId ?? ''}
            suggestions={spawnSuggestions('instanceId')}
            onChange={value => updateParam(index, 'targetId', value || undefined)} />
          <SearchCombobox label="대상 오브젝트 태그" value={event.params.targetClass ?? ''}
            suggestions={spawnSuggestions('tag')}
            onChange={value => updateParam(index, 'targetClass', value || undefined)} />
          <label className="event-checkbox"><input type="checkbox" checked={event.params.clearBullets ?? false}
            onChange={change => updateParam(index, 'clearBullets', change.target.checked)} /> 하위 오브젝트도 함께 제거</label>
        </>}
        {event.type === 'bg_change' && <>
          <label>배경 타입
            <select value={event.params.type ?? 'color'} onChange={change => updateParam(index, 'type', change.target.value)}>
              {['color', 'gradient', 'image', 'grid'].map(type => <option key={type}>{type}</option>)}
            </select>
          </label>
          <div className="advanced-physics-grid">
            {([
              ['durationSec', '전환 시간 (초)', 0, 60, 0.05], ['scrollX', '스크롤 X', -1000, 1000, 0.05],
              ['scrollY', '스크롤 Y', -1000, 1000, 0.05], ['alpha', '불투명도', 0, 1, 0.05],
            ] as const).map(([key, label, min, max, step]) => <label key={key}>{label}
              <input type="number" min={min} max={max} step={step} value={event.params[key] ?? ''}
                onChange={change => updateParam(index, key, change.target.value === '' ? undefined : Number(change.target.value))} />
            </label>)}
          </div>
          <div className="advanced-bullet-fields">
            <label>배경색<input type="color" value={color(event.params.color ?? '#000000')}
              onChange={change => updateParam(index, 'color', change.target.value)} /></label>
            {event.params.type === 'gradient' && <label>그라데이션 끝<input type="color" value={color(event.params.gradientTo ?? '#000000')}
              onChange={change => updateParam(index, 'gradientTo', change.target.value)} /></label>}
            {event.params.type === 'image' && <label>에셋
              <select value={event.params.assetId ?? ''} onChange={change => updateParam(index, 'assetId', change.target.value || undefined)}>
                <option value="">에셋 선택</option>{assets.map(asset => <option key={asset.id} value={asset.id}>{asset.gmName}</option>)}
              </select>
            </label>}
          </div>
        </>}
        {event.type === 'camera_change' && <>
          <div className="advanced-physics-grid">
            {([
              ['durationSec', '전환 시간 (초)', 0, 60, 0.05], ['zoom', '줌', 0.1, 10, 0.05],
              ['angle', '각도', -360, 360, 0.5], ['offsetX', '오프셋 X', -800, 800, 1],
              ['offsetY', '오프셋 Y', -608, 608, 1], ['pulseZoom', '펄스 줌', 0.1, 10, 0.05],
              ['shake', '흔들림', 0, 100, 0.5],
            ] as const).map(([key, label, min, max, step]) => <label key={key}>{label}
              <input type="number" min={min} max={max} step={step} value={event.params[key] ?? ''}
                onChange={change => updateParam(index, key, change.target.value === '' ? undefined : Number(change.target.value))} />
            </label>)}
          </div>
        </>}
        {event.type === 'vfx_change' && <>
          <label>효과
            <select value={event.params.effect ?? 'invert'} onChange={change => updateParam(index, 'effect', change.target.value)}>
              {['invert', 'glitch', 'chromatic', 'spotlight', 'vignette', 'equalizer'].map(effect => <option key={effect}>{effect}</option>)}
            </select>
          </label>
          <label className="event-checkbox"><input type="checkbox" checked={event.params.active ?? true}
            onChange={change => updateParam(index, 'active', change.target.checked)} /> 효과 활성화</label>
          <div className="control-number-fields">
            <label>강도<input type="number" min="0" max="1" step="0.05" value={event.params.intensity ?? 0.7}
              onChange={change => updateParam(index, 'intensity', Number(change.target.value))} /></label>
            <label>지속 시간 (초, 비우면 유지)<input type="number" min="0" max="60" step="0.05" value={event.params.durationSec ?? ''}
              onChange={change => updateParam(index, 'durationSec', change.target.value === '' ? undefined : Number(change.target.value))} /></label>
          </div>
          <label>효과 색상<input type="color" value={color(event.params.color ?? '#ffffff')}
            onChange={change => updateParam(index, 'color', change.target.value)} /></label>
        </>}
      </details>)}
    </section>
  </>
})
