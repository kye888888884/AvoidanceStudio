import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import { AudioTimeline } from './audio/AudioTimeline'
import type { AudioLoopRange } from './audio/AudioTimeline'
import type { AudioLoadStatus } from './audio/AudioTimeline'
import type { MusicAnalysis } from './audio/MusicAnalyzer'
import { SfxManager } from './audio/SfxManager'
import { mergeBlueprintPatch, normalizeUpsertMarkerArgs } from './ai/avoidanceTools'
import { timelineDuration } from './engine/TimelineSchedule'
import { AvoidanceEngine } from './engine/AvoidanceEngine'
import { deriveEmitterTimelineSpans } from './engine/EmitterManager'
import { integrateLegacyBlueprints } from './engine/core/BlueprintAdapter'
import type { BackgroundAsset, BackgroundManager } from './engine/BackgroundManager'
import type { SpriteManager } from './engine/SpriteManager'
import { tilesetRegistry } from './engine/TilesetRegistry'
import { createGmlProject, defaultGml, type GmlTemplate } from './gml/defaults'
import { gmlEnabled, type GmlProject } from './types/gml'
import { emptyStatus } from './gml/messages'
import { Archive, CodeXml, Download, FolderOpen, Keyboard, Redo2, Save, StepBack, StepForward, Undo2, Upload, UserRound } from 'lucide-react'
import { createBlueprintCopy, getBlueprintEmitters, normalizeBlueprintEmitters, normalizeBlueprintVisual } from './types/blueprint'
import type { CoordinateLayoutAsset, EmitterConfig, EntityBlueprint } from './types/blueprint'
import { DEFAULT_MARKER_COLOR, encodeBlockLayoutSpriteId, MARKER_COLOR_PALETTE, sortMarkersByTime, validateProject } from './types/timeline'
import { migrateLegacyProject, normalizeProjectBackgrounds } from './types/timeline'
import type { BlockLayoutAsset, SpriteMaskConfig, TimelineMarker, TimelineProject, TimelineRange } from './types/timeline'
import { ObjectLibraryPanel } from './ui/ObjectLibraryPanel'
import { MarkerEditor, SelectedMarkerList } from './ui/MarkerEditor'
import { UserProjectModal } from './ui/UserProjectModal'
import { CommitNumberInput } from './ui/components/CommitInputs'
import { ProjectAutosave, type SaveStatus } from './storage/ProjectAutosave'
import { readPreference, writePreference } from './storage/preferences'
import { ProjectStorage } from './storage/ProjectStorage'
import type { StoredProject } from './storage/ProjectStorage'
import { WaveformTrack } from './ui/WaveformTrack'
import { BlockEditorPanel } from './ui/BlockEditorPanel'
import { BlockCanvasOverlay } from './ui/BlockCanvasOverlay'
import { CoordinateLayoutPanel } from './ui/CoordinateLayoutPanel'
import { ToastStack } from './ui/components/ToastStack'
import type { ToastItem, ToastType } from './ui/components/ToastStack'
import { formatTime as timecode } from './utils/time'
import { getBlueprintReferences } from './utils/blueprintReferences'
import './App.css'

const GmlStudio = lazy(() => import('./gml/ui/GmlStudio'))
const AiDirectorPanel = lazy(() => import('./ui/AiDirectorPanel').then(module => ({ default: module.AiDirectorPanel })))
const SpriteEditorModal = lazy(() => import('./ui/SpriteEditorModal').then(module => ({ default: module.SpriteEditorModal })))
const BackgroundAssetModal = lazy(() => import('./ui/BackgroundAssetModal').then(module => ({ default: module.BackgroundAssetModal })))
const CoordinateLayoutWindow = lazy(() => import('./ui/CoordinateLayoutWindow').then(module => ({ default: module.CoordinateLayoutWindow })))
const EmitterOptionsWindow = lazy(() => import('./ui/EmitterOptionsWindow').then(module => ({ default: module.EmitterOptionsWindow })))

const json = (value: unknown) => JSON.stringify(value, null, 2)
const storedPanelWidth = (key: string, fallback: number) => {
  const value = Number(readPreference(key))
  return Number.isFinite(value) && value >= 180 && value <= 520 ? value : fallback
}
const storedTimelineHeight = () => {
  const value = Number(readPreference('avoidance-timeline-height'))
  return Number.isFinite(value) && value >= 180 && value <= 500 ? value : 225
}
const storedBoolean = (key: string, fallback = false) => {
  const value = readPreference(key)
  return value === null ? fallback : value === 'true'
}
const storedVolume = (key: string, fallback: number) => {
  const value = Number(readPreference(key) ?? fallback)
  return Number.isFinite(value) && value >= 0 && value <= 1 ? value : fallback
}

function App({ local }: { local?: import('./local/contract').LocalEditor } = {}) {
  const [project, setProject] = useState<TimelineProject>(() => local?.initial ?? createGmlProject())
  const [gmlStatus, setGmlStatus] = useState(emptyStatus)
  const [gameInput, setGameInput] = useState(false)
  const gml = gmlEnabled(project) ? project.gml : undefined
  const codeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const editGroup = useRef({ path: '', time: 0 })
  const [selectedId, setSelectedId] = useState('m01')
  const [multiSelectedIds, setMultiSelectedIds] = useState<string[] | null>(null)
  const [revealMarkerId, setRevealMarkerId] = useState<string | null>(null)
  const [revealMarkerRequest, setRevealMarkerRequest] = useState(0)
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const [copiedMarkerCount, setCopiedMarkerCount] = useState(0)
  const pushToast = useCallback((message: string, type: ToastType = 'info') => {
    const toast = { id: crypto.randomUUID(), message, type }
    setToasts(current => [...current, toast].slice(-5))
  }, [])
  const dismissToast = useCallback((id: string) => {
    setToasts(current => current.filter(toast => toast.id !== id))
  }, [])
  const copyToastMessage = useCallback(async (message: string) => {
    try {
      await navigator.clipboard.writeText(message)
      pushToast('메시지가 복사되었습니다.', 'success')
    } catch {
      pushToast('메시지 복사에 실패했습니다.', 'error')
    }
  }, [pushToast])
  const setNotice = useCallback((message: string) => {
    const type: ToastType = /실패|수 없습니다|못했습니다|오류/.test(message) ? 'error'
      : /주의|건너뛰|경계/.test(message) ? 'warning'
        : /완료|저장했습니다|불러왔습니다|추가했습니다|복사됨|복제됨|붙여넣기 완료/.test(message) ? 'success' : 'info'
    pushToast(message, type)
  }, [pushToast])
  const [playing, setPlaying] = useState(false)
  const [username, setUsername] = useState(() => local ? null : ProjectStorage.getUsername())
  const [activeProjectId, setActiveProjectId] = useState(() => local ? null : ProjectStorage.getActiveProjectId())
  const [storageReady, setStorageReady] = useState(false)
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle')
  const [projectVersion, setProjectVersion] = useState(0)
  const [projectModalMode, setProjectModalMode] = useState<'user' | 'projects' | null>(() =>
    local || ProjectStorage.getUsername() ? null : 'user')
  const [storedProjects, setStoredProjects] = useState<StoredProject[]>([])
  const [frame, setFrame] = useState(0)
  const snapshotBar = useRef<HTMLDivElement>(null)
  const [bulletCount, setBulletCount] = useState(0)
  const [playerDead, setPlayerDead] = useState(false)
  const [invincible, setInvincible] = useState(() => storedBoolean('avoidance-invincible'))
  const [infiniteJump, setInfiniteJump] = useState(() => storedBoolean('avoidance-infinite-jump'))
  const [pauseOnDeath, setPauseOnDeath] = useState(() => readPreference('avoidance-pause-on-death') !== 'false')
  const [hitboxes, setHitboxes] = useState(() => storedBoolean('avoidance-hitboxes'))
  const [rate, setRate] = useState(1)
  const [bgmVolume, setBgmVolume] = useState(() => storedVolume('avoidance-bgm-volume', 0.5))
  const [sfxVolume, setSfxVolume] = useState(() => storedVolume('avoidance-sfx-volume', 0.5))
  const [sfxMuted, setSfxMuted] = useState(() => storedBoolean('avoidance-sfx-muted'))
  const [previewOptionsOpen, setPreviewOptionsOpen] = useState(false)
  const [audioVersion, setAudioVersion] = useState(0)
  const [musicAnalysis, setMusicAnalysis] = useState<MusicAnalysis | null>(null)
  const [recentlyAddedMarkerId, setRecentlyAddedMarkerId] = useState<string | null>(null)
  const markerFlashTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const addMarkerRef = useRef<() => void>(() => {})
  const duplicateBlueprintRef = useRef<() => void>(() => {})
  const [loopRange, setLoopRange] = useState<AudioLoopRange | null>(null)
  const [rangeSelection, setRangeSelection] = useState<TimelineRange | null>(null)
  const [rangeMoveOffset, setRangeMoveOffset] = useState('0.5')
  const [audioLoadStatus, setAudioLoadStatus] = useState<AudioLoadStatus>({ loadPhase: 'idle', analyzeProgress: 0, analyzeStage: '' })
  const [backgroundManager, setBackgroundManager] = useState<BackgroundManager | null>(null)
  const [backgroundAssets, setBackgroundAssets] = useState<BackgroundAsset[]>([])
  const [spriteManager, setSpriteManager] = useState<SpriteManager | null>(null)
  const [spriteEditorOpen, setSpriteEditorOpen] = useState(false)
  const maskEditStarted = useRef(false)
  const [backgroundModalOpen, setBackgroundModalOpen] = useState(false)
  const [inspectorTab, setInspectorTab] = useState<'markers' | 'blueprints' | 'blocks' | 'coordinates'>('markers')
  const [selectedBlockLayoutId, setSelectedBlockLayoutId] = useState('')
  const [selectedCoordinateLayoutId, setSelectedCoordinateLayoutId] = useState('')
  const [coordinateWindowOpen, setCoordinateWindowOpen] = useState(false)
  const [coordinateWindowZ, setCoordinateWindowZ] = useState(3000)
  const [emitterOptionsOpen, setEmitterOptionsOpen] = useState(false)
  const [emitterOptionsEmitterId, setEmitterOptionsEmitterId] = useState('')
  const [emitterOptionsBlueprintId, setEmitterOptionsBlueprintId] = useState('')
  const [emitterOptionsZ, setEmitterOptionsZ] = useState(3100)
  const topZIndexRef = useRef(3200)
  const [blockSnap, setBlockSnap] = useState<number | null>(32)
  const [blockSize, setBlockSize] = useState({ width: 32, height: 32 })
  const [blockGridVisible, setBlockGridVisible] = useState(true)
  const [blockTilesetId, setBlockTilesetId] = useState('tileBasic')
  const [blockTile, setBlockTile] = useState({ x: 0, y: 0 })
  const [aiPanelOpen, setAiPanelOpen] = useState(true)
  const [inspectorPanelOpen, setInspectorPanelOpen] = useState(true)
  const [leftWidth, setLeftWidth] = useState(() => storedPanelWidth('avoidance-left-width', 330))
  const [rightWidth, setRightWidth] = useState(() => storedPanelWidth('avoidance-right-width', 350))
  const [timelineHeight, setTimelineHeight] = useState(storedTimelineHeight)
  const [aiFocusToken, setAiFocusToken] = useState(0)
  const [selectedBlueprintId, setSelectedBlueprintId] = useState<string | null>(() => project.blueprints?.[0]?.id ?? null)
  const [audioInfo, setAudioInfo] = useState<{ duration: number; audioDuration: number; peaks: number[]; filename: string }>({ duration: 90, audioDuration: 0, peaks: [], filename: '' })
  const [canvasFrameSize, setCanvasFrameSize] = useState({ width: 802, height: 610 })
  const canvas = useRef<HTMLCanvasElement>(null)
  const cursorWorld = useRef<{ x: number; y: number } | null>(null)
  const previewWrap = useRef<HTMLDivElement>(null)
  const timelineDock = useRef<HTMLElement>(null)
  const transportTime = useRef<HTMLSpanElement>(null)
  const transportFrame = useRef<HTMLSpanElement>(null)
  const transportTimeText = useRef('')
  const transportTimeBucket = useRef(-1)
  const activeBulletReadout = useRef<HTMLSpanElement>(null)
  const [engineInstance, setEngineInstance] = useState<AvoidanceEngine | null>(null)
  const audioFile = useRef<HTMLInputElement>(null)
  const jsonFile = useRef<HTMLInputElement>(null)
  const audio = useRef(new AudioTimeline())
  const projectLoadToken = useRef(0)
  const importRevision = useRef(0)
  const [exportingGml,setExportingGml] = useState(false)
  const bgmFetchController = useRef<AbortController | null>(null)
  const bgmBlobCache = useRef(new Map<string, Blob>())
  const sfx = useRef(new SfxManager())
  const engine = useRef<AvoidanceEngine | null>(null)
  const playingRef = useRef(false)
  const transportRevision = useRef(0)
  const pauseOnDeathRef = useRef(pauseOnDeath)
  const projectRef = useRef(project)
  const initialProjectId = useRef(ProjectStorage.getActiveProjectId())
  const autosave = useRef<ProjectAutosave | null>(null)
  const pendingBgm = useRef<Promise<void> | null>(null)
  const undoStack = useRef<TimelineProject[]>([])
  const redoStack = useRef<TimelineProject[]>([])
  const [historyState,setHistoryState] = useState({ undo: false, redo: false })
  const syncHistory = useCallback(() => {
    const undo = !!undoStack.current.length, redo = !!redoStack.current.length
    setHistoryState(last => last.undo === undo && last.redo === redo ? last : {undo,redo})
  }, [])
  const markerDragSnapshot = useRef<TimelineProject | null>(null)
  const markerDragIds = useRef<string[]>([])
  const copiedMarkersRef = useRef<TimelineMarker[]>([])
  const panelDrag = useRef<{ side: 'left' | 'right'; startX: number; width: number } | null>(null)
  const timelineDrag = useRef<{ startY: number; height: number } | null>(null)
  const selected = project.markers.find(m => m.id === selectedId) ?? project.markers[0]
  const rangeMarkers = useMemo(() => rangeSelection
    ? project.markers.filter(marker => marker.timeSec >= rangeSelection.startSec && marker.timeSec <= rangeSelection.endSec)
    : project.markers.filter(marker => multiSelectedIds?.includes(marker.id)),
  [rangeSelection, project.markers, multiSelectedIds])
  const targetMarkers = useMemo(() => rangeSelection || multiSelectedIds !== null
    ? rangeMarkers : selected ? [selected] : [], [multiSelectedIds, rangeMarkers, rangeSelection, selected])
  const duration = audioInfo.duration
  const durationRef = useRef(duration)
  useLayoutEffect(() => { durationRef.current = duration }, [duration])
  const blockLayouts = project.blockLayouts ?? []
  const coordinateLayouts = project.coordinateLayouts ?? []

  useEffect(() => {
    const move = (event: PointerEvent) => {
      const timelineResize = timelineDrag.current
      if (timelineResize) {
        const height = Math.max(180, Math.min(500, timelineResize.height + timelineResize.startY - event.clientY))
        setTimelineHeight(height)
        writePreference('avoidance-timeline-height', String(height))
        return
      }
      const drag = panelDrag.current
      if (!drag) return
      const delta = event.clientX - drag.startX
      const requestedWidth = drag.width + (drag.side === 'left' ? delta : -delta)
      const width = Math.max(180, Math.min(520, requestedWidth))
      if (drag.side === 'left') {
        if (requestedWidth < 180) setAiPanelOpen(false)
        else { setAiPanelOpen(true); setLeftWidth(width); writePreference('avoidance-left-width', String(width)) }
      } else {
        if (requestedWidth < 180) setInspectorPanelOpen(false)
        else { setInspectorPanelOpen(true); setRightWidth(width); writePreference('avoidance-right-width', String(width)) }
      }
    }
    const up = () => {
      panelDrag.current = null
      timelineDrag.current = null
      document.body.classList.remove('resizing-panels', 'resizing-timeline')
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
  }, [])

  useEffect(() => audio.current.subscribe(status => {
    setAudioLoadStatus(status)
    setAudioInfo({
      duration: audio.current.duration,
      audioDuration: audio.current.audioDuration,
      peaks: audio.current.peaks,
      filename: audio.current.filename,
    })
    setMusicAnalysis(audio.current.musicAnalysis)
  }), [])

  useEffect(() => {
    engineInstance?.setGmlMusicDuration(audioInfo.audioDuration)
  }, [engineInstance, audioInfo.audioDuration])

  const pause = useCallback(() => {
    transportRevision.current++
    audio.current.pause()
    sfx.current.pauseEngine(engine.current?.getGmlStatus()?.dead)
    playingRef.current = false
    setPlaying(false)
    setGameInput(false)
    engine.current?.clearKeys()
    engine.current?.setRunning(false)
    setFrame(engine.current?.getCurrentFrame() ?? 0)
  }, [])
  const play = useCallback(async () => {
    try {
      const before = audio.current.currentTime
      if (!await audio.current.play()) return
      if (before !== audio.current.playbackStartSec) engine.current?.seek(audio.current.playbackStartSec)
      playingRef.current = true
      setPlaying(true)
      engine.current?.setRunning(true)
    } catch (error) { setNotice(`재생할 수 없습니다: ${error instanceof Error ? error.message : String(error)}`) }
  }, [setNotice])
  const jump = useCallback(async (time: number, resume = false, graceTicks = 0) => {
    const bounded = Math.max(0, Math.min(audio.current.duration, time))
    const revision = ++transportRevision.current
    try {
      if (!await audio.current.seek(bounded) || revision !== transportRevision.current) return
      engine.current?.seek(audio.current.playbackStartSec)
      if (graceTicks > 0) engine.current?.grantPlayerGrace(graceTicks)
      setPlayerDead(false)
      if (resume && !playingRef.current) await play()
    } catch (error) { setNotice(`이동할 수 없습니다: ${error instanceof Error ? error.message : String(error)}`) }
  }, [play, setNotice])
  const legacyMode = !gml
  useEffect(() => {
    if (!legacyMode || !engineInstance) return
    void sfx.current.preload()
    const manager = engineInstance.getSpriteManager()
    void manager.ready.then(() => {
      if (gmlEnabled(projectRef.current) || projectRef.current.spriteMasks || engine.current !== engineInstance) return
      const next = { ...projectRef.current, spriteMasks: manager.getMasks() }
      projectRef.current = next
      setProject(next)
    })
  }, [engineInstance, legacyMode])

  const unlockSfx = useCallback(() => {
    void sfx.current.unlock(!gmlEnabled(projectRef.current)).catch(error => {
      setNotice(`효과음을 시작할 수 없습니다: ${error instanceof Error ? error.message : String(error)}`)
    })
  }, [setNotice])

  useEffect(() => {
    if (!canvas.current) return
    const initial = projectRef.current
    audio.current.virtualDuration = gmlEnabled(initial) ? initial.gml.durationSec : timelineDuration(initial.markers)
    const instance = new AvoidanceEngine(canvas.current, initial, () => audio.current.currentTime)
    const sfxManager = sfx.current
    engine.current = instance
    setEngineInstance(instance)
    sfxManager.onError = setNotice
    instance.onGmlStatus = state => {
      setGmlStatus(state)
      if (state.phase === 'ready') setPlayerDead(state.dead)
      if ((state.phase === 'error' || state.ended) && playingRef.current) pause()
    }
    instance.onGmlSounds = sounds => sfxManager.syncEngine(sounds, audio.current.playbackRate)
    instance.onSfx = sound => {
      void sfxManager.play(sound).catch(error => {
        setNotice(`효과음을 재생할 수 없습니다: ${error instanceof Error ? error.message : String(error)}`)
      })
    }
    setSpriteManager(instance.getSpriteManager())
    setBackgroundManager(instance.getBackgroundManager())
    instance.onError = setNotice
    const writeSnapshotProgress = (progress: number) => {
      if (snapshotBar.current) snapshotBar.current.style.transform = `scaleX(${progress})`
    }
    instance.onSnapshotProgress = writeSnapshotProgress
    writeSnapshotProgress(instance.getSnapshotProgress())
    const writeTransportTime = (currentFrame: number, timeSec = currentFrame / 50) => {
      const timeText = `${timecode(timeSec)} / ${timecode(durationRef.current)}`
      const frameText = `FRAME ${String(currentFrame).padStart(5, '0')}`
      const nextText = `${timeText} | ${frameText}`
      if (transportTime.current && transportTimeText.current !== nextText) {
        transportTime.current.textContent = timeText
        if (transportFrame.current) transportFrame.current.textContent = frameText
        transportTimeText.current = nextText
      }
    }
    const writeActiveBulletCount = (count: number) => {
      if (!activeBulletReadout.current) return
      const nextText = `탄막 ${count.toLocaleString()}`
      if (activeBulletReadout.current.textContent !== nextText) activeBulletReadout.current.textContent = nextText
    }
    writeActiveBulletCount(instance.getActiveBulletCount())
    let lastFrameBucket = -1
    const unsubscribeAppFrame = instance.subscribeFrame((timeSec, count) => {
      const currentFrame = Math.round(timeSec * 50)
      const frameBucket = Math.floor(currentFrame / 5)
      const bucketChanged = frameBucket !== lastFrameBucket
      if (!playingRef.current || bucketChanged) {
        lastFrameBucket = frameBucket
        transportTimeBucket.current = Math.floor(timeSec * 10)
        writeTransportTime(currentFrame, timeSec)
      }
      if (!playingRef.current || bucketChanged) {
        writeActiveBulletCount(count)
      }
    })
    instance.onFrame = (nextFrame, _markerIndex, count, died) => {
      if (!playingRef.current) {
        setFrame(nextFrame)
        setBulletCount(count)
        transportTimeBucket.current = Math.floor(nextFrame / 5)
        writeTransportTime(nextFrame)
      }
      if (died) setPlayerDead(true)
      if (died && pauseOnDeathRef.current) pause()
      else if (playingRef.current && audio.current.currentTime >= audio.current.duration) pause()
    }
    return () => {
      unsubscribeAppFrame()
      if (codeTimer.current !== null) clearTimeout(codeTimer.current)
      instance.dispose()
      sfxManager.dispose()
      engine.current = null
      setEngineInstance(current => current === instance ? null : current)
    }
  }, [pause, setNotice])

  useEffect(() => {
    engine.current?.setBakeHorizonSec(audioInfo.duration)
  }, [audioInfo.duration])

  useEffect(() => {
    const node = previewWrap.current
    if (!node) return
    const resizeCanvasFrame = () => {
      const style = window.getComputedStyle(node)
      const availableWidth = node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 2
      const availableHeight = node.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) - 2
      const scale = Math.max(0, Math.min(1, availableWidth / 800, availableHeight / 608))
      const contentWidth = Math.floor(800 * scale)
      const next = { width: contentWidth + 2, height: contentWidth * 608 / 800 + 2 }
      setCanvasFrameSize(previous =>
        previous.width === next.width && previous.height === next.height ? previous : next)
    }
    resizeCanvasFrame()
    const observer = new ResizeObserver(resizeCanvasFrame)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (local || !backgroundManager) return
    const unsubscribe = backgroundManager.subscribeAssets(setBackgroundAssets)
    let active = true
    void backgroundManager.loadAssets(username ?? '').catch(error => {
      if (active) setNotice(`배경 에셋을 불러오지 못했습니다: ${error instanceof Error ? error.message : String(error)}`)
    })
    return () => { active = false; unsubscribe() }
  }, [backgroundManager, username, setNotice, local])

  useEffect(() => {
    if (engine.current) {
      engine.current.invincible = invincible
      engine.current.infiniteJump = infiniteJump
      engine.current.pauseOnDeath = pauseOnDeath
      engine.current.showHitboxes = hitboxes
    }
    pauseOnDeathRef.current = pauseOnDeath
    writePreference('avoidance-invincible', String(invincible))
    writePreference('avoidance-infinite-jump', String(infiniteJump))
    writePreference('avoidance-pause-on-death', String(pauseOnDeath))
    writePreference('avoidance-hitboxes', String(hitboxes))
  }, [invincible, infiniteJump, pauseOnDeath, hitboxes, engineInstance])

  useEffect(() => {
    engine.current?.setMusicAnalysis(musicAnalysis)
  }, [musicAnalysis])

  useEffect(() => {
    audio.current.setVolume(bgmVolume)
    writePreference('avoidance-bgm-volume', String(bgmVolume))
  }, [bgmVolume])

  useEffect(() => {
    sfx.current.setVolume(sfxVolume)
    sfx.current.setMuted(sfxMuted)
    writePreference('avoidance-sfx-volume', String(sfxVolume))
    writePreference('avoidance-sfx-muted', String(sfxMuted))
  }, [sfxVolume, sfxMuted])

  const updateProject = useCallback((next: TimelineProject, recordHistory = true, reset = false, typing?: string) => {
    const ordered = { ...next, markers: sortMarkersByTime(next.markers) }
    const normalized = normalizeProjectBackgrounds(integrateLegacyBlueprints(ordered))
    validateProject(normalized)
    const current = projectRef.current
    const changed = (key: keyof TimelineProject) => current[key] !== normalized[key] &&
      JSON.stringify(current[key]) !== JSON.stringify(normalized[key])
    const now = performance.now()
    const coalesce = !!typing && typing === editGroup.current.path && now - editGroup.current.time < 750
    editGroup.current = { path: typing ?? '', time: now }
    if (recordHistory && !coalesce && (['mode', 'gml', 'bpm', 'beatOffsetSec', 'seed', 'title', 'markers', 'blockLayouts',
      'coordinateLayouts', 'emitterDefs', 'blueprints', 'concept', 'spriteMasks'] as const).some(changed)) {
      undoStack.current.push(structuredClone(current))
      if (undoStack.current.length > 25) undoStack.current.shift()
      redoStack.current = []
    }
    syncHistory()
    projectRef.current = normalized
    audio.current.virtualDuration = gmlEnabled(normalized) ? normalized.gml.durationSec : timelineDuration(normalized.markers)
    setAudioInfo({ duration: audio.current.duration, audioDuration: audio.current.audioDuration, peaks: audio.current.peaks, filename: audio.current.filename })
    setMusicAnalysis(audio.current.musicAnalysis)
    setProject(normalized)
    if (codeTimer.current !== null) clearTimeout(codeTimer.current)
    if (typing) {
      codeTimer.current = setTimeout(() => {
        codeTimer.current = null
        engine.current?.setProject(projectRef.current)
      }, 180)
    } else {
      codeTimer.current = null
      engine.current?.setProject(normalized, reset)
    }
    if (!reset) autosave.current?.schedule(normalized)
  }, [syncHistory])
  const inspectGml = useCallback((object: string) => engine.current?.inspectGml(object), [])
  const updateGml = (value: GmlProject, path?: string) => {
    if (local && value.instances.some(i => !i.nativeId)) {
      value = { ...value, instances: value.instances.map(i => i.nativeId ? i :
        { ...i, nativeId: 'inst_' + crypto.randomUUID().slice(0,8).toUpperCase() }) }
    }
    const previous = projectRef.current.gml
    const switchRoom = previous?.room !== value.room
    if (switchRoom) pause()
    updateProject({ ...projectRef.current, gml: value }, true, false, path)
    if (switchRoom) void jump(0)
    else if (audio.current.currentTime > audio.current.duration) void jump(audio.current.duration)
  }
  const runGml = () => {
    if (codeTimer.current !== null) {
      clearTimeout(codeTimer.current)
      codeTimer.current = null
    }
    engine.current?.setProject(projectRef.current)
    setPlayerDead(false)
    void jump(0, true)
  }
  const changeMode = () => {
    pause()
    const current = projectRef.current
    const target = gmlEnabled(current) ? 'timeline' : 'gml'
    const data = current.gml ?? { ...defaultGml(), durationSec: Math.min(7200, Math.max(90, Math.ceil(audio.current.duration))) }
    updateProject({ ...current,mode:target,gml:data })
    setProjectVersion(n => n+1)
    setPlayerDead(false)
    void jump(0)
  }
  const updateBlockLayout = (layout: BlockLayoutAsset) => {
    updateProject({
      ...projectRef.current,
      blockLayouts: (projectRef.current.blockLayouts ?? []).map(item => item.id === layout.id ? layout : item),
    })
  }
  const createBlockLayout = () => {
    const layoutId = `layout-${Date.now()}`
    updateProject({
      ...projectRef.current,
      blockLayouts: [...(projectRef.current.blockLayouts ?? []), {
        id: layoutId,
        name: `배치 ${(projectRef.current.blockLayouts?.length ?? 0) + 1}`,
        tiles: [],
      }],
    })
    setSelectedBlockLayoutId(layoutId)
  }
  const duplicateBlockLayout = (sourceId: string) => {
    const source = (projectRef.current.blockLayouts ?? []).find(layout => layout.id === sourceId)
    if (!source) return
    const id = `layout-${Date.now()}`
    updateProject({
      ...projectRef.current,
      blockLayouts: [...(projectRef.current.blockLayouts ?? []), {
        id, name: `${source.name} 복사`,
        tiles: source.tiles.map(tile => ({ ...tile })),
      }],
    })
    setSelectedBlockLayoutId(id)
  }
  const deleteBlockLayout = (layoutId: string) => {
    const current = projectRef.current
    if (current.blueprints?.some(item => item.blockLayoutId === layoutId) ||
        current.markers.some(marker => marker.events.some(event =>
          (event.control ?? event.params.control)?.targetLayoutId === layoutId))) {
      setNotice('사용 중인 블럭 배치는 삭제할 수 없습니다. 오브젝트 및 변형 이벤트 연결을 먼저 해제하세요.')
      return
    }
    updateProject({
      ...projectRef.current,
      blockLayouts: (projectRef.current.blockLayouts ?? []).filter(layout => layout.id !== layoutId),
    })
  }
  const bringEmitterToFront = () => {
    topZIndexRef.current += 1
    setEmitterOptionsZ(topZIndexRef.current)
  }
  const bringCoordToFront = () => {
    topZIndexRef.current += 1
    setCoordinateWindowZ(topZIndexRef.current)
  }
  const updateCoordinateLayout = (layout: CoordinateLayoutAsset, recordHistory = true) => {
    updateProject({
      ...projectRef.current,
      coordinateLayouts: (projectRef.current.coordinateLayouts ?? []).map(item => item.id === layout.id ? layout : item),
    }, recordHistory)
  }
  const createCoordinateLayout = () => {
    const layoutId = `coordinate-layout-${crypto.randomUUID()}`
    const layout: CoordinateLayoutAsset = {
      id: layoutId,
      name: `좌표 배치 ${(projectRef.current.coordinateLayouts?.length ?? 0) + 1}`,
      gridX: 32,
      gridY: 32,
      points: [],
    }
    updateProject({
      ...projectRef.current,
      coordinateLayouts: [...(projectRef.current.coordinateLayouts ?? []), layout],
    })
    setSelectedCoordinateLayoutId(layoutId)
    bringCoordToFront()
    setCoordinateWindowOpen(true)
    return layoutId
  }
  const openCoordinateLayout = (layoutId: string) => {
    setSelectedCoordinateLayoutId(layoutId)
    bringCoordToFront()
    setCoordinateWindowOpen(true)
  }
  const duplicateCoordinateLayout = (sourceId: string) => {
    const source = (projectRef.current.coordinateLayouts ?? []).find(layout => layout.id === sourceId)
    if (!source) return
    const id = `coordinate-layout-${crypto.randomUUID()}`
    const duplicated: CoordinateLayoutAsset = {
      ...source,
      id,
      name: `${source.name} 복사`,
      points: source.points.map(point => ({ ...point, id: `coord-${crypto.randomUUID()}` })),
    }
    updateProject({
      ...projectRef.current,
      coordinateLayouts: [...(projectRef.current.coordinateLayouts ?? []), duplicated],
    })
    setSelectedCoordinateLayoutId(id)
  }
  const deleteCoordinateLayout = (layoutId: string) => {
    if (projectRef.current.blueprints?.some(item =>
      getBlueprintEmitters(item).some(emitter => emitter.coordinateLayoutId === layoutId))) {
      setNotice('사용 중인 좌표 배치는 삭제할 수 없습니다. 발사기 연결을 먼저 해제하세요.')
      return
    }
    updateProject({
      ...projectRef.current,
      coordinateLayouts: (projectRef.current.coordinateLayouts ?? []).filter(layout => layout.id !== layoutId),
    })
    if (selectedCoordinateLayoutId === layoutId) {
      setCoordinateWindowOpen(false)
      setSelectedCoordinateLayoutId('')
    }
  }
  const openEmitterOptions = (emitterId: string, blueprintId: string) => {
    setEmitterOptionsBlueprintId(blueprintId)
    setEmitterOptionsEmitterId(emitterId)
    bringEmitterToFront()
    setEmitterOptionsOpen(true)
  }
  const updateEmitterOptions = (emitter: EmitterConfig) => {
    const blueprintId = emitterOptionsBlueprintId || selectedBlueprintId
    if (!blueprintId) return
    const blueprint = projectRef.current.blueprints?.find(item => item.id === blueprintId)
    if (!blueprint) return
    const emitters = getBlueprintEmitters(blueprint).map(item => item.id === emitter.id ? emitter : item)
    try {
      updateProject({
        ...projectRef.current,
        blueprints: (projectRef.current.blueprints ?? []).map(item =>
          item.id === blueprintId ? { ...item, emitters } : item),
      })
    } catch (error) {
      setNotice(`발사기를 변경할 수 없습니다: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  const paintBlock = (x: number, y: number, erase: boolean) => {
    const layout = (projectRef.current.blockLayouts ?? []).find(item => item.id === selectedBlockLayoutId)
    if (!layout || playingRef.current) return
    const { width, height } = blockSize
    const gx = Math.round(x / 32)
    const gy = Math.round(y / 32)
    const tiles = erase
      ? layout.tiles.filter(tile => !(tile.gx >= gx && tile.gx < gx + Math.ceil(width / 32) &&
        tile.gy >= gy && tile.gy < gy + Math.ceil(height / 32)))
      : [...layout.tiles.filter(tile => !(tile.gx === gx && tile.gy === gy)), {
        gx, gy,
        spriteId: encodeBlockLayoutSpriteId({
          id: `block-${Date.now()}`, x, y, w: width, h: height, width, height,
          tiledRender: true, zIndex: 0,
          tilesetId: (tilesetRegistry.get(blockTilesetId) ?? tilesetRegistry.list()[0])?.id ?? 'tileBasic',
          tileX: blockTile.x, tileY: blockTile.y,
          tileSize: (tilesetRegistry.get(blockTilesetId) ?? tilesetRegistry.list()[0])?.tileSize ?? 32,
        }),
      }]
    updateBlockLayout({ ...layout, tiles })
  }
  const fillBlockRect = (x1: number, y1: number, x2: number, y2: number) => {
    const layout = (projectRef.current.blockLayouts ?? []).find(item => item.id === selectedBlockLayoutId)
    if (!layout || playingRef.current) return
    const unit = blockSnap ?? 1
    const left = Math.min(x1, x2), top = Math.min(y1, y2)
    const right = Math.max(x1, x2), bottom = Math.max(y1, y2)
    const tileset = tilesetRegistry.get(blockTilesetId) ?? tilesetRegistry.list()[0]
    const tiles = [...layout.tiles]
    const occupied = new Set(tiles.map(tile => `${tile.gx}:${tile.gy}`))
    for (let y = top; y <= bottom; y += unit) {
      for (let x = left; x <= right; x += unit) {
        const gx = Math.round(x / 32)
        const gy = Math.round(y / 32)
        const key = `${gx}:${gy}`
        if (occupied.has(key)) continue
        occupied.add(key)
        tiles.push({
          gx, gy,
          spriteId: encodeBlockLayoutSpriteId({
            id: `block-${Date.now()}-${gx}-${gy}`, x, y, w: blockSize.width, h: blockSize.height,
            width: blockSize.width, height: blockSize.height, tiledRender: true, zIndex: 0,
            tilesetId: tileset?.id ?? 'tileBasic', tileX: blockTile.x, tileY: blockTile.y,
            tileSize: tileset?.tileSize ?? 32,
          }),
        })
      }
    }
    if (tiles.length !== layout.tiles.length) updateBlockLayout({ ...layout, tiles })
  }
  const restoreHistory = useCallback((snapshot: TimelineProject) => {
    // Audio files are committed separately and are never part of an undo.
    const { bgmFile, bgmName, updatedAt } = projectRef.current
    updateProject({ ...snapshot, bgmFile, bgmName, updatedAt }, false)
    setSelectedId(snapshot.markers.some(marker => marker.id === selectedId) ? selectedId : snapshot.markers[0].id)
  }, [selectedId, updateProject])
  const undoTimeline = useCallback(() => {
    const previous = undoStack.current.pop()
    if (!previous) return
    redoStack.current.push(structuredClone(projectRef.current))
    restoreHistory(previous)
    setNotice('실행 취소했습니다.')
  }, [restoreHistory, setNotice])
  const redoTimeline = useCallback(() => {
    const next = redoStack.current.pop()
    if (!next) return
    undoStack.current.push(structuredClone(projectRef.current))
    restoreHistory(next)
    setNotice('다시 실행했습니다.')
  }, [restoreHistory, setNotice])
  const deleteMarkers = useCallback((markerIds: string[]) => {
    const ids = new Set(markerIds)
    const protectedStart = projectRef.current.markers.find(marker => marker.timeSec === 0)
    if (protectedStart && ids.has(protectedStart.id)) {
      ids.delete(protectedStart.id)
      setNotice('0초 시작 마커는 삭제할 수 없어 선택에서 제외했습니다.')
    }
    const removed = projectRef.current.markers.filter(marker => ids.has(marker.id))
    if (!removed.length) return
    const next = { ...projectRef.current, markers: projectRef.current.markers.filter(marker => !ids.has(marker.id)) }
    updateProject(next)
    if (ids.has(selectedId)) setSelectedId(next.markers[0].id)
    setNotice(`${removed.length}개의 마커를 삭제했습니다.`)
  }, [selectedId, updateProject, setNotice])

  const copySelectedMarkers = useCallback(() => {
    if (!targetMarkers.length) return
    copiedMarkersRef.current = [...targetMarkers]
      .sort((a, b) => a.timeSec - b.timeSec)
      .map(marker => structuredClone(marker))
    setCopiedMarkerCount(copiedMarkersRef.current.length)
    pushToast(`마커 ${copiedMarkersRef.current.length}개 복사됨`, 'success')
  }, [pushToast, targetMarkers])
  const pasteCopiedMarkers = useCallback(() => {
    if (!copiedMarkersRef.current.length) return
    const current = projectRef.current
    const copied = copiedMarkersRef.current
    const baseTime = copied[0].timeSec
    const targetTime = engine.current?.getCurrentTimeSec() ?? audio.current.currentTime
    const pasted = copied.map(marker => ({
      ...structuredClone(marker),
      id: crypto.randomUUID(),
      timeSec: Math.max(0, Math.min(duration, targetTime + marker.timeSec - baseTime)),
      events: marker.events.map(event => ({ ...structuredClone(event), id: crypto.randomUUID() })),
    }))
    try {
      updateProject({ ...current, markers: sortMarkersByTime([...current.markers, ...pasted]) })
    } catch (error) {
      pushToast(`마커를 붙여넣을 수 없습니다. ${error instanceof Error ? error.message : String(error)}`, 'error')
      return
    }
    setSelectedId(pasted[0].id)
    setMultiSelectedIds(pasted.map(marker => marker.id))
    setRangeSelection(null)
    setFrame(engine.current?.getCurrentFrame() ?? frame)
    pushToast(`마커 ${pasted.length}개 붙여넣기 완료 (${timecode(pasted[0].timeSec)})`, 'success')
  }, [duration, frame, pushToast, updateProject])

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      unlockSfx()
      if (e.defaultPrevented || document.querySelector('[role="dialog"][aria-modal="true"]')) return
      const active = document.activeElement
      const textInputFocused = active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement || active instanceof HTMLSelectElement ||
        (active instanceof HTMLElement && active.isContentEditable)
      const hasTextSelection = Boolean(window.getSelection()?.toString())
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && !textInputFocused &&
          !hasTextSelection && e.code === 'KeyC') {
        const selectedMarkers = targetMarkers
        if (selectedMarkers.length) {
          e.preventDefault()
          copySelectedMarkers()
        }
        return
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && !textInputFocused && e.code === 'KeyV') {
        if (copiedMarkersRef.current.length) { e.preventDefault(); pasteCopiedMarkers() }
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && !textInputFocused && !gmlEnabled(projectRef.current) && e.code === 'KeyD') {
        e.preventDefault()
        if (!e.repeat) duplicateBlueprintRef.current()
        return
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey &&
          (e.code === 'ArrowLeft' || e.code === 'ArrowRight') &&
          (previewWrap.current?.contains(active) || timelineDock.current?.contains(active)) &&
          !(active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement ||
            active instanceof HTMLSelectElement || (active instanceof HTMLElement && active.isContentEditable))) {
        const currentTime = engine.current?.getCurrentTimeSec() ?? audio.current.currentTime
        const orderedMarkers = [...projectRef.current.markers].sort((a, b) => a.timeSec - b.timeSec)
        const currentIdx = orderedMarkers.reduce(
          (index, marker, markerIndex) => marker.timeSec <= currentTime + 0.03 ? markerIndex : index,
          -1,
        )
        const target = e.code === 'ArrowLeft'
          ? currentIdx > 0 ? orderedMarkers[currentIdx - 1] : undefined
          : currentIdx + 1 < orderedMarkers.length ? orderedMarkers[currentIdx + 1] : undefined
        e.preventDefault()
        if (target) {
          setMultiSelectedIds(null)
          setSelectedId(target.id)
          setRevealMarkerId(target.id)
          setRevealMarkerRequest(request => request + 1)
          void jump(target.timeSec, false, 25)
        }
        return
      }
      if (e.code === 'KeyM' && !e.ctrlKey && !e.altKey && !e.metaKey) {
        if (active instanceof HTMLElement && (
          active.isContentEditable || active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT'
        )) return
        e.preventDefault()
        if (!e.repeat) addMarkerRef.current()
        return
      }
      if (active instanceof HTMLElement && (
        active.isContentEditable || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT' ||
        (active instanceof HTMLInputElement && !['range', 'checkbox'].includes(active.type))
      )) return
      if (!e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && !textInputFocused) {
        if (e.code === 'Home') {
          e.preventDefault()
          if (!e.repeat) {
            const next = !invincible
            setInvincible(next)
            pushToast(`무적 ${next ? 'ON' : 'OFF'}`)
          }
          return
        }
        if (e.code === 'Tab') {
          e.preventDefault()
          if (engine.current && cursorWorld.current) {
            engine.current.movePlayerTo(cursorWorld.current.x, cursorWorld.current.y)
          }
          return
        }
        if (e.code === 'End') {
          if (!engine.current) return
          e.preventDefault()
          if (!e.repeat) {
            const next = !infiniteJump
            setInfiniteJump(next)
            pushToast(`무한점프 ${next ? 'ON' : 'OFF'}`)
          }
          return
        }
      }
      if ((e.code === 'KeyR' || e.code === 'KeyT') &&
          !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey &&
          !(active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement ||
            active instanceof HTMLSelectElement || (active instanceof HTMLElement && active.isContentEditable)) &&
          engine.current) {
        e.preventDefault()
        if (e.repeat) return
        if (e.code === 'KeyR') {
          const currentTime = engine.current.getCurrentTimeSec()
          const orderedMarkers = [...projectRef.current.markers].sort((a, b) => a.timeSec - b.timeSec)
          const currentIdx = orderedMarkers.reduce(
            (index, marker, markerIndex) => marker.timeSec <= currentTime + 0.03 ? markerIndex : index,
            -1,
          )
          const targetTime = currentIdx >= 0 ? orderedMarkers[currentIdx].timeSec : 0
          setPlayerDead(false)
          void jump(targetTime, true, 25)
        } else {
          engine.current.revivePlayerInPlace(50)
          setPlayerDead(false)
          if (!playingRef.current) void play()
        }
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
        e.preventDefault()
        if (e.shiftKey) redoTimeline(); else undoTimeline()
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyY') { e.preventDefault(); redoTimeline(); return }
      if (e.code === 'Delete' || e.code === 'Backspace') {
        e.preventDefault()
        deleteMarkers([selectedId])
        return
      }
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault()
      if (e.repeat && (e.code === 'Space' || e.code === 'KeyR' || e.code === 'KeyZ')) return
      if (e.code === 'Space') { if (playingRef.current) pause(); else void play() }
      else if (e.code === 'KeyR') engine.current?.retry()
      else if (e.code === 'KeyZ') engine.current?.shootPlayerBullet()
      else engine.current?.setKey(e.code, true)
    }
    const up = (e: KeyboardEvent) => engine.current?.setKey(e.code, false)
    const blur = () => engine.current?.clearKeys()
    window.addEventListener('keydown', down); window.addEventListener('keyup', up); window.addEventListener('blur', blur)
    window.addEventListener('pointerdown', unlockSfx)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', blur)
      window.removeEventListener('pointerdown', unlockSfx)
    }
  }, [copySelectedMarkers, deleteMarkers, infiniteJump, invincible, jump, pasteCopiedMarkers, pause, play, pushToast, redoTimeline, selectedId, targetMarkers, undoTimeline, unlockSfx])

  useEffect(() => {
    let active = true
    const revision = transportRevision.current
    const applied = audio.current.setLoopRange(loopRange)
    engine.current?.setLoopRange(audio.current.activeLoop)
    void applied.then(movedTo => {
      if (active && revision === transportRevision.current && movedTo !== null) engine.current?.seek(movedTo)
    }).catch(error => {
      if (!active) return
      pause()
      setNotice(`구간 루프를 적용할 수 없습니다: ${error instanceof Error ? error.message : String(error)}`)
    })
    return () => { active = false }
  }, [loopRange, pause, setNotice])
  const addMarker = () => {
    const rawTime = audio.current.currentTime
    if (projectRef.current.markers.some(marker => Math.abs(marker.timeSec - rawTime) <= 0.05)) {
      setNotice('현재 위치의 50ms 이내에 이미 마커가 있습니다.')
      return
    }
    const time = Math.round(rawTime * 50) / 50
    const next = structuredClone(projectRef.current)
    const nextNumber = next.markers.reduce((max, item) => Math.max(max, Number(/^마커 (\d+)$/.exec(item.name)?.[1] ?? 0)), 0) + 1
    const marker: TimelineMarker = { id: crypto.randomUUID(), name: `마커 ${nextNumber}`, timeSec: time, color: DEFAULT_MARKER_COLOR, events: [] }
    next.markers.push(marker); next.markers.sort((a, b) => a.timeSec - b.timeSec)
    updateProject(next); setSelectedId(marker.id); setRecentlyAddedMarkerId(marker.id)
    if (markerFlashTimer.current) clearTimeout(markerFlashTimer.current)
    markerFlashTimer.current = setTimeout(() => setRecentlyAddedMarkerId(null), 300)
    setNotice(`${marker.name}을 ${time.toFixed(2)}초에 추가했습니다.`)
  }
  useLayoutEffect(() => { addMarkerRef.current = addMarker })
  useEffect(() => () => {
    if (markerFlashTimer.current) clearTimeout(markerFlashTimer.current)
  }, [])
  const beginMarkerDrag = (markerId: string, markerIds: string[]) => {
    markerDragSnapshot.current = structuredClone(projectRef.current)
    markerDragIds.current = markerIds
    if (markerIds.length < 2 || !(multiSelectedIds?.includes(markerId))) {
      setSelectedId(markerId)
    }
  }
  const changeMarkerTime = (markerId: string, timeSec: number) => {
    const snapshot = markerDragSnapshot.current
    const selectedIds = markerDragIds.current
    const source = snapshot?.markers.find(item => item.id === markerId)
    if (!snapshot || !source) return
    const dragged = snapshot.markers.filter(item => selectedIds.includes(item.id))
    if (!dragged.length) return
    const requestedDelta = Math.round((timeSec - source.timeSec) * 50) / 50
    const minInitialTime = Math.min(...dragged.map(item => item.timeSec))
    const maxInitialTime = Math.max(...dragged.map(item => item.timeSec))
    const deltaSec = Math.max(-minInitialTime, Math.min(duration - maxInitialTime, requestedDelta))
    const next = structuredClone(snapshot)
    for (const marker of next.markers) {
      if (selectedIds.includes(marker.id)) marker.timeSec = Math.round((marker.timeSec + deltaSec) * 50) / 50
    }
    try { updateProject(next, false) }
    catch (error) { setNotice(error instanceof Error ? error.message : String(error)) }
  }
  const endMarkerDrag = () => {
    const previous = markerDragSnapshot.current
    markerDragSnapshot.current = null
    markerDragIds.current = []
    if (!previous || JSON.stringify(previous.markers) === JSON.stringify(projectRef.current.markers)) return
    undoStack.current.push(previous)
    if (undoStack.current.length > 25) undoStack.current.shift()
    redoStack.current = []
  }
  const moveMarkers = (markerIds: string[], deltaSec: number) => {
    const ids = new Set(markerIds)
    const next = structuredClone(projectRef.current)
    const protectedStart = next.markers.find(marker => marker.timeSec === 0)
    if (protectedStart && ids.has(protectedStart.id)) {
      setNotice('0초 시작 마커는 이동할 수 없어 일괄 이동을 취소했습니다.')
      return
    }
    const deltaFrames = Math.round(deltaSec * 50)
    if (!Number.isFinite(deltaFrames) || deltaFrames === 0) return
    for (const marker of next.markers) {
      if (ids.has(marker.id)) marker.timeSec = Math.max(0, Math.round(marker.timeSec * 50 + deltaFrames) / 50)
    }
    try {
      updateProject(next)
      setNotice(`${ids.size}개 마커를 ${(deltaFrames / 50).toFixed(2)}초 이동했습니다.`)
    } catch (error) {
      setNotice(`일괄 이동을 적용할 수 없습니다: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  const analyzeAudio = useCallback(async (applyTempo: boolean) => {
    const before = projectRef.current
    try {
      const analysis = await audio.current.analyze()
      const current = projectRef.current
      if (!analysis || !applyTempo || current.bpm !== before.bpm || current.beatOffsetSec !== before.beatOffsetSec) return
      if (analysis.beatConfidence < 0.15 || analysis.beats.length < 4) {
        setNotice('박자를 확실히 감지하지 못해 기존 BPM을 유지합니다. 프리뷰 옵션에서 조절할 수 있습니다.')
        return
      }
      updateProject({ ...current, bpm: analysis.bpm, beatOffsetSec: analysis.beats[0] })
      setNotice(`음악 분석 완료 · ${analysis.bpm} BPM 적용`)
    } catch (error) {
      setNotice(`음악 분석 실패 · ${error instanceof Error ? error.message : String(error)}`)
    }
  }, [setNotice, updateProject])

  const uploadAudio = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) { e.target.value = ''; return }
    e.target.value = ''
    const requestToken = ++projectLoadToken.current
    bgmFetchController.current?.abort()
    bgmFetchController.current = null
    bgmBlobCache.current.clear()
    AudioTimeline.clearDecodedCache()
    try {
      pause()
      setLoopRange(null)
      audio.current.stop()
      engine.current?.seek(0)
      setFrame(0)
      setMusicAnalysis(null)
      const loaded = await audio.current.load(file, file.name)
      if (!loaded || requestToken !== projectLoadToken.current) return
      setAudioVersion(v => v + 1)
      if (username && activeProjectId && storageReady) {
        const saving = ProjectStorage.saveBgm(username, activeProjectId, file, file.name).then(stored => {
          if (requestToken !== projectLoadToken.current) return
          updateProject({ ...projectRef.current, ...stored })
          setNotice(`오디오 로드 및 서버 저장 완료 · ${file.name}`)
        })
        pendingBgm.current = saving
        try {
          await saving
        } catch (error) {
          if (requestToken !== projectLoadToken.current) return
          setNotice(`오디오는 로드했지만 서버 저장에 실패했습니다. ${error instanceof Error ? error.message : String(error)}`)
          void analyzeAudio(false)
          return
        } finally {
          if (pendingBgm.current === saving) pendingBgm.current = null
        }
      }
      if (requestToken === projectLoadToken.current) void analyzeAudio(true)
    } catch (error) { setNotice(`오디오를 불러올 수 없습니다. ${error instanceof Error ? error.message : String(error)}`) }
  }
  const importProject = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const revision = ++importRevision.current
    const session = autosave.current
    const before = projectRef.current
    const archive = /\.(zip|yyz)$/i.test(file.name)
    try {
      if (archive) setNotice('GameMaker 프로젝트의 코드와 룸 배치를 읽고 있습니다.')
      const imported = archive
        ? await (await import('./gml/archive')).openGameMaker(file)
        : migrateLegacyProject(JSON.parse(await file.text()))
      if (session !== autosave.current || revision !== importRevision.current) return
      if (before !== projectRef.current) throw new Error('읽는 동안 편집한 내용을 유지했습니다. 다시 불러와 주세요.')
      validateProject(imported)
      const next = normalizeProjectBackgrounds(imported)
      // Import code only. Never rebind the active project's BGM from a local archive.
      next.bgmFile = projectRef.current.bgmFile
      next.bgmName = projectRef.current.bgmName
      pause()
      setLoopRange(null)
      updateProject(next)
      setProjectVersion(version => version + 1)
      setSelectedId(next.markers[0].id)
      await jump(0)
      if (revision === importRevision.current && session === autosave.current) {
        setNotice(archive ? 'GameMaker 코드를 불러왔습니다. 기존 BGM 연결은 유지됩니다.' :
          gmlEnabled(next) ? 'GML 프로젝트를 불러왔습니다.' : '타임라인을 불러왔습니다.')
      }
    } catch (error) {
      if (revision === importRevision.current && session === autosave.current) {
        setNotice(`가져오기 실패 · ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }
  const exportProject = () => {
    const url = URL.createObjectURL(new Blob([json(project)], { type: 'application/json' }))
    const link = document.createElement('a'); link.href = url; link.download = gml ? 'avoidance-gml.json' : 'timeline.json'; link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const switchRate = async (value: number) => {
    try {
      if (!await audio.current.setRate(value)) return
      setRate(value)
      engine.current?.setRunning(playingRef.current)
    }
    catch (error) { setNotice(`배속을 변경할 수 없습니다: ${error instanceof Error ? error.message : String(error)}`) }
  }
  const selectMarker = (marker: TimelineMarker, extendSelection = false) => {
    setInspectorTab('markers')
    if (extendSelection) {
      setRangeSelection(null)
      setMultiSelectedIds(current => {
        const selectedIds = current ?? [selectedId]
        return selectedIds.includes(marker.id)
          ? selectedIds.filter(id => id !== marker.id)
          : [...selectedIds, marker.id]
      })
      setSelectedId(marker.id)
      return
    }
    setMultiSelectedIds(null)
    setSelectedId(marker.id)
    void jump(marker.timeSec)
  }
  const clearTargetMarkers = () => {
    setRangeSelection(null)
    setMultiSelectedIds([])
    setLoopRange(null)
  }
  const handleRangeChange = (nextRange: TimelineRange | null) => {
    setRangeSelection(nextRange)
    if (nextRange) setInspectorTab('markers')
  }
  const updateMarkerColors = (markerIds: string[], color: string) => {
    if (!/^#[0-9a-f]{6}$/i.test(color) || markerIds.length === 0) return
    const ids = new Set(markerIds)
    const next = structuredClone(projectRef.current)
    let changed = false
    for (const marker of next.markers) {
      if (ids.has(marker.id) && (marker.color ?? DEFAULT_MARKER_COLOR) !== color) {
        marker.color = color
        changed = true
      }
    }
    if (!changed) return
    try { updateProject(next) }
    catch (error) { setNotice(`마커 색상을 변경할 수 없습니다: ${error instanceof Error ? error.message : String(error)}`) }
  }
  const updateSpriteMasks = (masks: Record<string, SpriteMaskConfig>) => {
    if (!maskEditStarted.current) {
      maskEditStarted.current = true
      undoStack.current.push(structuredClone(projectRef.current))
      if (undoStack.current.length > 25) undoStack.current.shift()
      redoStack.current = []
    }
    const next = { ...projectRef.current, spriteMasks: masks }
    projectRef.current = next
    setProject(next)
    autosave.current?.schedule(next)
  }
  const updateMarkerEvents = useCallback((events: TimelineMarker['events']) => {
    const next = structuredClone(projectRef.current)
    const marker = next.markers.find(item => item.id === selectedId)
    if (!marker) return
    marker.events = events
    try {
      updateProject(next)
    } catch (error) { setNotice(`수정 실패 · ${error instanceof Error ? error.message : String(error)}`) }
  }, [selectedId, updateProject, setNotice])
  const updateMarkerName = useCallback((name: string) => {
    const markerName = name.trim() || '마커'
    const next = structuredClone(projectRef.current)
    const marker = next.markers.find(item => item.id === selectedId)
    if (!marker || marker.name === markerName) return
    marker.name = markerName
    try { updateProject(next) }
    catch (error) { setNotice(`수정 실패 · ${error instanceof Error ? error.message : String(error)}`) }
  }, [selectedId, updateProject, setNotice])
  const createBlueprint = useCallback(() => {
      const defaultSprite = spriteManager?.getFirstSpriteKey() ?? 'cherry'
    const blueprint: EntityBlueprint = {
      id: crypto.randomUUID(),
      name: `새 오브젝트 ${(projectRef.current.blueprints?.length ?? 0) + 1}`,
      updatedAt: Date.now(),
      kind: 'bullet',
      collidable: true,
      isPlatform: false,
      visual: {
        sprite: defaultSprite, fillColor: 'rgba(239, 68, 68, 1)',
        outlineColor: 'rgba(0, 0, 0, 1)', scale: 1,
      },
      modules: [],
    }
    try {
      updateProject({ ...projectRef.current, blueprints: [...(projectRef.current.blueprints ?? []), blueprint] })
      setSelectedBlueprintId(blueprint.id)
      setInspectorTab('blueprints')
    } catch (error) {
      setNotice(`오브젝트를 추가할 수 없습니다: ${error instanceof Error ? error.message : String(error)}`)
    }
  }, [updateProject, spriteManager, setNotice])
  const duplicateBlueprint = useCallback((blueprint: EntityBlueprint) => {
    const current = projectRef.current
    const duplicate = createBlueprintCopy(blueprint)
    try {
      updateProject({ ...current, blueprints: [...(current.blueprints ?? []), duplicate] })
      setSelectedBlueprintId(duplicate.id)
      setInspectorTab('blueprints')
      setInspectorPanelOpen(true)
      setNotice(`"${blueprint.name}" 복제됨`)
    } catch (error) {
      setNotice(`오브젝트를 복제할 수 없습니다: ${error instanceof Error ? error.message : String(error)}`)
    }
  }, [updateProject, setNotice])
  useLayoutEffect(() => {
    duplicateBlueprintRef.current = () => {
      const blueprint = projectRef.current.blueprints?.find(item => item.id === selectedBlueprintId)
      if (blueprint) duplicateBlueprint(blueprint)
    }
  }, [duplicateBlueprint, selectedBlueprintId])
  const updateBlueprint = useCallback((blueprint: EntityBlueprint) => {
    const current = projectRef.current
    if (!current.blueprints?.some(item => item.id === blueprint.id)) return
    try {
      updateProject({
        ...current,
        blueprints: current.blueprints.map(item => item.id === blueprint.id
          ? { ...blueprint, updatedAt: Date.now() }
          : item),
      })
    } catch (error) {
      setNotice(`오브젝트를 수정할 수 없습니다: ${error instanceof Error ? error.message : String(error)}`)
    }
  }, [updateProject, setNotice])
  const placeBlueprint = useCallback((blueprint: EntityBlueprint) => {
    const current = projectRef.current
    const marker = current.markers.find(item => item.id === selectedId)
    if (!marker) {
      setNotice('오브젝트를 배치할 선택 마커가 없습니다.')
      return
    }
    const markerIndex = current.markers.findIndex(item => item.id === marker.id)
    const nextMarker = current.markers[markerIndex + 1]
    const playheadSec = engine.current?.getCurrentTimeSec() ?? frame / 50
    const delayTicks = playheadSec >= marker.timeSec && (!nextMarker || playheadSec < nextMarker.timeSec)
      ? Math.round((playheadSec - marker.timeSec) * 50)
      : 0
    const next = structuredClone(current)
    const target = next.markers.find(item => item.id === marker.id)!
    target.events.push({
      delayTicks,
      type: 'spawn',
      params: {
        spawn: {
          blueprintId: blueprint.id,
          instanceId: `actor-${crypto.randomUUID().slice(0, 16)}`,
          x: blueprint.blockSource === 'layout' ? 0 : 400,
          y: blueprint.blockSource === 'layout' ? 0 : (blueprint.kind === 'platform' ? 400 : 150),
        },
      },
    })
    try {
      updateProject(next)
      setNotice(`"${blueprint.name}" 오브젝트를 "${marker.name}" 마커에 배치했습니다.`)
    } catch (error) {
      setNotice(`오브젝트를 배치할 수 없습니다: ${error instanceof Error ? error.message : String(error)}`)
    }
  }, [frame, selectedId, updateProject, setNotice])
  const addBlueprints = useCallback((blueprints: EntityBlueprint[], rootId: string) => {
    try {
      updateProject({
        ...projectRef.current,
        blueprints: [...(projectRef.current.blueprints ?? []),
          ...blueprints.map(blueprint => ({ ...blueprint, updatedAt: Date.now() }))],
      })
      setSelectedBlueprintId(rootId)
      setInspectorTab('blueprints')
      setNotice(`예시 오브젝트 ${blueprints.length}개를 등록했습니다.`)
    } catch (error) {
      setNotice(`예시 오브젝트를 추가할 수 없습니다: ${error instanceof Error ? error.message : String(error)}`)
    }
  }, [updateProject, setNotice])
  const deleteBlueprint = useCallback((blueprint: EntityBlueprint, force = false, report = true) => {
    const current = projectRef.current
    const generatedEmitterId = blueprint.id.startsWith('legacy-emitter:')
      ? blueprint.id.slice('legacy-emitter:'.length)
      : blueprint.id.startsWith('legacy-bullet:') ? blueprint.id.slice('legacy-bullet:'.length) : null
    const references = getBlueprintReferences(current, blueprint.id)
    if (references.length > 0 && !force) {
      if (report) setNotice(`"${blueprint.name}" 오브젝트의 참조를 확인하고 삭제하세요.`)
      return false
    }
    const next = structuredClone(current)
    if (force) {
      next.markers = next.markers.map(marker => ({
        ...marker,
        events: marker.events.flatMap(event => {
          const spawn = event.spawn ?? event.params.spawn
          if (spawn?.blueprintId === blueprint.id ||
              (generatedEmitterId !== null && event.type === 'spawn_emitter' &&
              event.params.emitterDefId === generatedEmitterId)) return []
          if (event.type === 'set_emitter' && event.params.targetBlueprintId === blueprint.id) return []
          const control = event.control ?? event.params.control
          if (control?.targetBlueprintId === blueprint.id) {
            const nextControl = { ...control }
            delete nextControl.targetBlueprintId
            return [{
              ...event,
              control: event.control ? nextControl : event.control,
              params: {
                ...event.params,
                control: event.params.control ? nextControl : event.params.control,
              },
            }]
          }
          return [event]
        }),
      }))
      next.blueprints = (next.blueprints ?? []).map(owner => {
        const emitters = getBlueprintEmitters(owner).map(emitter => emitter.spawnBlueprintId === blueprint.id
          ? { ...emitter, enabled: false, spawnBlueprintId: '' }
          : emitter)
        return {
          ...owner,
          emitter: emitters[0],
          emitters,
          attachments: owner.attachments?.filter(attachment => attachment.blueprintId !== blueprint.id),
          modules: owner.modules.filter(module => module.type !== 'Split' || module.spawnBlueprintId !== blueprint.id),
        }
      })
    }
    next.blueprints = (next.blueprints ?? []).filter(item => item.id !== blueprint.id)
    if (generatedEmitterId) {
      next.blueprints = next.blueprints.filter(item =>
        item.id !== `legacy-emitter:${generatedEmitterId}` && item.id !== `legacy-bullet:${generatedEmitterId}`)
      next.emitterDefs = (next.emitterDefs ?? []).filter(item => item.id !== generatedEmitterId)
    }
    try {
      updateProject(next)
      setSelectedBlueprintId(next.blueprints?.[0]?.id ?? null)
      setInspectorTab('blueprints')
      setInspectorPanelOpen(true)
      setNotice(`"${blueprint.name}" 오브젝트를 삭제했습니다.`)
      return true
    } catch (error) {
      if (report) setNotice(`오브젝트를 삭제할 수 없습니다: ${error instanceof Error ? error.message : String(error)}`)
      return false
    }
  }, [updateProject, setNotice])
  const upsertBlueprint = (value: unknown) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error('upsert_blueprint.blueprint는 객체여야 합니다.')
    }
    const raw = mergeBlueprintPatch(value as EntityBlueprint, projectRef.current.blueprints ?? [])
    const incoming: EntityBlueprint = {
      ...normalizeBlueprintEmitters(raw),
      updatedAt: Date.now(),
      visual: normalizeBlueprintVisual(raw.visual),
    }
    if (typeof incoming.id !== 'string' || !incoming.id.trim()) {
      throw new Error('upsert_blueprint.blueprint.id는 비어 있지 않은 문자열이어야 합니다.')
    }
    const current = projectRef.current
    const candidate: unknown = {
      ...current,
      blueprints: [
        ...(current.blueprints ?? []).filter(item => item.id !== incoming.id),
        incoming,
      ],
    }
    validateProject(candidate)
    updateProject(candidate)
    setSelectedBlueprintId(incoming.id)
    setInspectorTab('blueprints')
    setInspectorPanelOpen(true)
    setNotice(`AI 디렉터가 "${incoming.name}" 오브젝트를 반영했습니다.`)
    return { blueprint: incoming, appliedImmediately: true }
  }
  const removeBlueprintById = (id: string) => {
    const blueprint = projectRef.current.blueprints?.find(item => item.id === id)
    if (!blueprint) throw new Error(`삭제할 오브젝트를 찾을 수 없습니다: ${id}`)
    if (!deleteBlueprint(blueprint, false, false)) throw new Error(`"${blueprint.name}" 오브젝트는 타임라인 또는 다른 오브젝트에서 사용 중입니다.`)
    return { blueprintId: id, deleted: true }
  }
  const directorHandlers = {
    updateProjectConcept: (value: unknown) => {
      const candidate: unknown = { ...projectRef.current, concept: value }
      validateProject(candidate)
      updateProject(candidate)
      setNotice(`프로젝트 컨셉 "${candidate.concept?.title}"을 저장했습니다.`)
      return { concept: candidate.concept, appliedImmediately: true }
    },
    getOverview: () => {
      const current = projectRef.current
      const tags = new Set<string>()
      for (const blueprint of current.blueprints ?? []) {
        for (const emitter of getBlueprintEmitters(blueprint)) {
          if (emitter.bulletTag) tags.add(emitter.bulletTag)
        }
      }
      for (const marker of current.markers) {
        for (const event of marker.events) {
          const spawn = event.spawn ?? event.params.spawn
          const control = event.control ?? event.params.control
          for (const tag of [spawn?.tag, control?.targetTag, event.params.emitterClass, event.params.bulletClass, event.params.targetClass]) {
            if (typeof tag === 'string' && tag.trim()) tags.add(tag.trim())
          }
        }
      }
      return {
        markers: current.markers.map(({ id, name, timeSec, events }) => ({ id, name, timeSec, eventCount: events.length })),
        emitterDefs: (current.emitterDefs ?? []).map(({ id, name, pattern, speed, intervalTicks }) =>
          ({ id, name, pattern, speed, intervalTicks })),
        blueprints: (current.blueprints ?? []).map(blueprint => ({
          id: blueprint.id,
          name: blueprint.name,
          kind: blueprint.kind,
          modules: blueprint.modules.map(module => module.type),
          children: blueprint.attachments?.length ?? 0,
        })),
        tags: [...tags].sort(),
        bpm: current.bpm,
        duration: audio.current.duration,
      }
    },
    upsertBlueprint,
    deleteBlueprint: removeBlueprintById,
    readMarkers: (markerIds: string[]) => markerIds.map(markerId => {
      if (typeof markerId !== 'string') throw new Error(`read_markers.markerIds 항목은 문자열이어야 합니다. 받은 값: ${JSON.stringify(markerId)}`)
      const marker = projectRef.current.markers.find(item => item.id === markerId)
      if (!marker) throw new Error(`read_markers에서 마커를 찾을 수 없습니다: ${JSON.stringify(markerId)}`)
      return marker
    }),
    upsertMarkers: async (markerValues: unknown[]) => {
      if (!Array.isArray(markerValues) || markerValues.length === 0) {
        throw new Error(`upsert_markers.markers: 하나 이상의 마커 객체가 필요합니다. 받은 값: ${JSON.stringify(markerValues)}`)
      }
      const current = projectRef.current
      let nextMarkers = [...current.markers]
      const updatedMarkers: TimelineMarker[] = []
      for (let index = 0; index < markerValues.length; index++) {
        const marker = normalizeUpsertMarkerArgs(markerValues[index], nextMarkers, frame / 50)
        if (updatedMarkers.some(item => item.id === marker.id)) {
          throw new Error(`upsert_markers.markers[${index}].markerId: 같은 일괄 호출에 중복 ID가 있습니다. 받은 값: ${JSON.stringify(marker.id)}`)
        }
        updatedMarkers.push(marker)
        nextMarkers = [...nextMarkers.filter(item => item.id !== marker.id), marker]
      }
      const candidate = { ...current, markers: sortMarkersByTime(nextMarkers) }
      try {
        validateProject(candidate)
      } catch (reason) {
        const received = JSON.stringify(updatedMarkers)
        const excerpt = received.length > 2400 ? `${received.slice(0, 2400)}…` : received
        throw new Error(`upsert_markers 검증 실패: ${reason instanceof Error ? reason.message : String(reason)} 받은 값: ${excerpt}`)
      }
      const orderedUpdates = sortMarkersByTime(updatedMarkers)
      const firstUpdated = orderedUpdates[0]
      updateProject(candidate)
      setSelectedId(firstUpdated.id)
      setInspectorTab('markers')
      setInspectorPanelOpen(true)
      if (orderedUpdates.length === 1) {
        setNotice(`AI 디렉터가 "${firstUpdated.name}" 마커를 반영했습니다.`)
        return { markers: orderedUpdates, appliedImmediately: true }
      }
      setMultiSelectedIds(orderedUpdates.map(marker => marker.id))
      await jump(firstUpdated.timeSec)
      setNotice(`${orderedUpdates.length}개 마커를 일괄 반영하고 ${firstUpdated.timeSec.toFixed(2)}초로 이동했습니다.`)
      return { markers: orderedUpdates, appliedImmediately: true, playheadSec: firstUpdated.timeSec }
    },
    deleteMarker: (markerId: string) => {
      const current = projectRef.current
      const marker = current.markers.find(item => item.id === markerId)
      if (!marker) throw new Error(`마커를 찾을 수 없습니다: ${markerId}`)
      if (marker.timeSec === 0) throw new Error('0초 시작 마커는 타임라인 필수 항목이라 삭제할 수 없습니다.')
      const candidate: unknown = { ...current, markers: current.markers.filter(item => item.id !== markerId) }
      validateProject(candidate)
      updateProject(candidate)
      if (selectedId === markerId) setSelectedId(candidate.markers[0].id)
      setInspectorTab('markers')
      setInspectorPanelOpen(true)
      setNotice(`"${marker.name}" 마커를 삭제했습니다.`)
      return { deleted: markerId }
    },
    jumpPreview: async (timeSec: number) => {
      if (!Number.isFinite(timeSec)) throw new Error('이동 시간은 유한한 숫자여야 합니다.')
      const bounded = Math.max(0, Math.min(audio.current.duration, timeSec))
      await jump(bounded)
      return { timeSec: bounded }
    },
    analyzeMusicWindow: (startSec: number, endSec: number) => {
      const analysis = audio.current.musicAnalysis
      if (!analysis) throw new Error('먼저 분석할 BGM을 불러와 주세요.')
      if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || startSec < 0 || endSec <= startSec) {
        throw new Error('음악 분석 구간은 0초 이상의 시작·끝 시간으로 지정해야 합니다.')
      }
      const start = Math.min(audio.current.duration, startSec)
      const end = Math.min(audio.current.duration, endSec)
      if (end <= start) throw new Error('음악 분석 구간이 BGM 길이를 벗어났습니다.')
      const onsets = (band: 'low' | 'mid' | 'high') => analysis.onsets
        .filter(onset => onset.band === band && onset.timeSec >= start && onset.timeSec <= end)
        .sort((a, b) => b.strength - a.strength)
        .slice(0, 8)
        .map(({ timeSec, strength }) => ({ timeSec: Number(timeSec.toFixed(2)), strength: Number(strength.toFixed(2)) }))
      return {
        bpm: analysis.bpm,
        beatSec: Number(analysis.beatSec.toFixed(3)),
        sections: analysis.sections.filter(section => section.endSec > start && section.startSec < end),
        beats: analysis.beats.filter(time => time >= start && time <= end),
        downbeats: analysis.downbeats.filter(time => time >= start && time <= end),
        onsets: { low: onsets('low'), mid: onsets('mid'), high: onsets('high') },
        silences: analysis.silences.filter(segment => segment.endSec > start && segment.startSec < end),
        sustains: analysis.sustains.filter(segment => segment.endSec > start && segment.startSec < end),
      }
    },
  }

  const placeConceptMarkers = useCallback(() => {
    const concept = projectRef.current.concept
    if (!concept?.scenes.length) return
    const next = structuredClone(projectRef.current)
    const occupiedFrames = new Set<number>()
    const placed: TimelineMarker[] = []
    let skipped = 0
    for (const scene of [...concept.scenes].sort((a, b) => a.startSec - b.startSec)) {
      const frameNumber = Math.max(0, Math.round(scene.startSec * 50))
      if (occupiedFrames.has(frameNumber)) { skipped++; continue }
      occupiedFrames.add(frameNumber)
      const existing = next.markers.find(marker => Math.round(marker.timeSec * 50) === frameNumber)
      let generatedId = `scene-${scene.id}`.slice(0, 64)
      let suffix = 1
      while (!existing && next.markers.some(marker => marker.id === generatedId)) {
        generatedId = `scene-${scene.id}`.slice(0, 54) + `-${suffix++}`
      }
      const marker: TimelineMarker = existing
        ? { ...existing, name: scene.name, color: scene.color }
        : {
            id: generatedId,
            name: scene.name,
            timeSec: frameNumber / 50,
            color: scene.color,
            events: [],
          }
      placed.push(marker)
      next.markers = [...next.markers.filter(item => item.id !== marker.id), marker]
    }
    if (!placed.length) return
    try {
      next.markers = sortMarkersByTime(next.markers)
      updateProject(next)
      setSelectedId(placed[0].id)
      setNotice(`${placed.length}개 장면 콘티를 마커로 배치했습니다.${skipped ? ` 시작 프레임 중복 ${skipped}개는 건너뛰었습니다.` : ''}`)
    } catch (error) {
      setNotice(`콘티 마커를 배치할 수 없습니다: ${error instanceof Error ? error.message : String(error)}`)
    }
  }, [updateProject, setNotice])
  const getAudioFallback = useCallback(() => {
    const data = audio.current.originalAudioData
    if (!data) return null
    if (data.byteLength > 15 * 1024 * 1024) {
      throw new Error('저장되지 않은 음원은 15MB 이하만 직접 전송할 수 있습니다. BGM을 프로젝트에 저장한 뒤 다시 감상해 주세요.')
    }
    const bytes = new Uint8Array(data)
    let binary = ''
    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 0x8000, bytes.length)))
    }
    const extension = audioInfo.filename.split('.').pop()?.toLowerCase()
    const mimeTypes: Record<string, string> = {
      mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', m4a: 'audio/mp4',
      webm: 'audio/webm', opus: 'audio/ogg',
    }
    return { audioBase64: btoa(binary), audioMimeType: mimeTypes[extension ?? ''] ?? 'application/octet-stream' }
  }, [audioInfo.filename])

  const flushChanges = useCallback(async () => {
    if (pendingBgm.current) await pendingBgm.current
    await autosave.current?.flush()
  }, [])

  const activateProject = useCallback(async (user: string, projectId: string) => {
    await flushChanges()
    const session = autosave.current
    const previousToken = projectLoadToken.current
    // Keep the active project, its audio and its autosave session intact on a failed load.
    const restored = normalizeProjectBackgrounds(await ProjectStorage.loadProject(user, projectId))
    validateProject(restored)
    if (session !== autosave.current || previousToken !== projectLoadToken.current) return
    if (session?.dirty) throw new Error('불러오는 동안 기존 프로젝트가 변경되었습니다. 저장 후 다시 선택하세요.')
    const requestToken = ++projectLoadToken.current
    bgmFetchController.current?.abort()
    bgmFetchController.current = null
    pause()
    setLoopRange(null)
    audio.current.clear()
    setMusicAnalysis(null)
    setMultiSelectedIds(null)
    setRangeSelection(null)
    setSelectedBlueprintId(restored.blueprints?.[0]?.id ?? null)
    setCoordinateWindowOpen(false)
    setEmitterOptionsOpen(false)
    setPlayerDead(false)
    setProjectVersion(version => version + 1)
    undoStack.current = []
    redoStack.current = []
    updateProject(restored, false, true)
    autosave.current = new ProjectAutosave(
      snapshot => ProjectStorage.saveProject(user, projectId, snapshot),
      (status, error) => {
        setSaveStatus(status)
        if (status === 'error') setNotice(`프로젝트 저장 실패 · ${error instanceof Error ? error.message : String(error)}`)
      },
    )
    setSelectedId(restored.markers[0].id)
    ProjectStorage.setActiveProjectId(projectId)
    initialProjectId.current = projectId
    setActiveProjectId(projectId)
    setAudioVersion(value => value + 1)
    setStorageReady(true)
    setSaveStatus('saved')
    if (restored.bgmFile) {
      const filename = restored.bgmName || restored.bgmFile
      const cacheKey = `${user}/${projectId}/${restored.bgmFile}`
      const controller = new AbortController()
      bgmFetchController.current = controller
      audio.current.beginLoading(filename)
      void (async () => {
        try {
          const bgm = bgmBlobCache.current.get(cacheKey) ??
            await ProjectStorage.loadBgm(user, projectId, controller.signal)
          if (requestToken !== projectLoadToken.current || controller.signal.aborted) return
          bgmBlobCache.current.set(cacheKey, bgm)
          if (bgmBlobCache.current.size > 3) {
            const oldestKey = bgmBlobCache.current.keys().next().value
            if (oldestKey) bgmBlobCache.current.delete(oldestKey)
          }
          const loaded = await audio.current.load(bgm, filename, cacheKey)
          if (!loaded || requestToken !== projectLoadToken.current) return
          engine.current?.seek(0)
          setAudioVersion(value => value + 1)
          void analyzeAudio(false)
        } catch (error) {
          if (controller.signal.aborted || requestToken !== projectLoadToken.current) return
          audio.current.clear()
          setNotice(`프로젝트는 복원했지만 BGM을 불러오지 못했습니다: ${error instanceof Error ? error.message : String(error)}`)
        }
      })()
    }
  }, [analyzeAudio, flushChanges, pause, setNotice, updateProject])

  const startWithUser = async (value: string) => {
    const nextUser = value.trim()
    await flushChanges()
    ProjectStorage.setUsername(nextUser)
    if (nextUser !== username) {
      autosave.current = null
      projectLoadToken.current++
      bgmFetchController.current?.abort()
      pause()
      audio.current.clear()
      setProjectVersion(version => version + 1)
      ProjectStorage.clearActiveProjectId()
      initialProjectId.current = null
      setActiveProjectId(null)
      setStorageReady(false)
      setUsername(nextUser)
    }
    setProjectModalMode(null)
  }

  const createStoredProject = useCallback(async (title: string, user = username, template: GmlTemplate = 'example') => {
    if (!user) throw new Error('먼저 작업자 이름을 선택해 주세요.')
    const projectId = crypto.randomUUID()
    await flushChanges()
    const fresh = createGmlProject(title,template)
    validateProject(fresh)
    await ProjectStorage.saveProject(user, projectId, fresh)
    await activateProject(user, projectId)
    setStoredProjects(await ProjectStorage.listProjects(user))
    setProjectModalMode(null)
    setNotice(`"${title}" 프로젝트를 만들었습니다.`)
  }, [username, activateProject, flushChanges, setNotice])

  const chooseStoredProject = async (projectId: string) => {
    if (!username) throw new Error('작업자 이름이 설정되지 않았습니다.')
    await activateProject(username, projectId)
    setStoredProjects(await ProjectStorage.listProjects(username))
    setProjectModalMode(null)
    setNotice('프로젝트를 불러왔습니다. 저장된 BGM은 백그라운드에서 로딩 중입니다.')
  }

  const deleteStoredProject = async (projectId: string) => {
    if (!username) throw new Error('작업자 이름이 설정되지 않았습니다.')
    const deletingActive = projectId === activeProjectId
    if (deletingActive) await flushChanges()
    await ProjectStorage.deleteProject(username, projectId)
    if (deletingActive) {
      autosave.current = null
      setStorageReady(false)
      projectLoadToken.current++
      bgmFetchController.current?.abort()
      ProjectStorage.clearActiveProjectId()
      setActiveProjectId(null)
    }
    const remaining = await ProjectStorage.listProjects(username)
    setStoredProjects(remaining)
    if (deletingActive) {
      if (remaining.length) await activateProject(username, remaining[0].id)
      else await createStoredProject('First Light')
    }
  }

  const openProjectLibrary = async () => {
    if (!username) { setProjectModalMode('user'); return }
    try {
      setStoredProjects(await ProjectStorage.listProjects(username))
      setProjectModalMode('projects')
    } catch (error) {
      setNotice(`프로젝트 목록을 불러오지 못했습니다: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  const saveProjectNow = async () => {
    if (local) return local.save(projectRef.current)
    if (!autosave.current) return
    autosave.current.schedule(projectRef.current)
    await flushChanges().catch(() => {}) // Status and errors are reported by the save session.
  }

  useEffect(() => {
    if (!username) return
    let cancelled = false
    const restoreLastProject = async () => {
      try {
        const projects = await ProjectStorage.listProjects(username)
        if (cancelled) return
        setStoredProjects(projects)
        const savedId = initialProjectId.current
        const active = projects.find(item => item.id === savedId) ?? projects[0]
        if (active) {
          await activateProject(username, active.id)
        } else {
          await createStoredProject('First Light', username)
        }
        if (!cancelled) setProjectModalMode(null)
      } catch (error) {
        if (!cancelled) {
          setStorageReady(false)
          setSaveStatus('error')
          setNotice(`저장된 작업을 복원하지 못했습니다: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }
    void restoreLastProject()
    return () => { cancelled = true }
  }, [username, activateProject, createStoredProject, setNotice])

  useEffect(() => {
    const flush = () => { void flushChanges().catch(() => {}) }
    const onVisibility = () => { if (document.hidden) flush() }
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!autosave.current?.dirty && !pendingBgm.current) return
      flush()
      event.preventDefault()
      event.returnValue = true
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('beforeunload', beforeUnload)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('beforeunload', beforeUnload)
      flush()
    }
  }, [flushChanges])

  const focusAiForSelectedMarker = () => {
    setRangeSelection(null)
    setMultiSelectedIds(null)
    setAiPanelOpen(true)
    setAiFocusToken(token => token + 1)
  }
  const testSelectedMarkerEvent = useCallback((delayTicks: number) => {
    void jump(selected.timeSec + Math.max(0, delayTicks) / 50, true)
  }, [jump, selected.timeSec])
  const openBlueprintFromMarker = useCallback((id: string) => {
    setSelectedBlueprintId(id)
    setInspectorTab('blueprints')
    setInspectorPanelOpen(true)
  }, [])

  const exportGml = async () => {
    if (!gml || exportingGml) return
    setExportingGml(true)
    try {
      const audioData = audio.current.originalAudioData
      const { downloadGameMaker } = await import('./gml/archive')
      await downloadGameMaker(project, audioData)
      setNotice('GameMaker 프로젝트 ZIP을 내보냈습니다.')
    } catch (error) { setNotice('GameMaker 내보내기 실패 · ' + String(error)) }
    finally { setExportingGml(false) }
  }
  const stepFrame = (delta: number) => {
    const frame = engine.current?.getCurrentFrame() ?? 0
    pause()
    void jump((frame + delta)/50)
  }
  return <div className={'app-shell' + (gml ? ' gml-mode' : '')}>
    <header className="topbar">
      <div className="brand"><div className="brand-icon">✳</div><div><strong>AVOIDANCE<span>STUDIO</span></strong><small>{local ? 'GameMaker · 로컬' : gml ? 'GML · YoYoYo_test' : '탄막 제작 스튜디오'}</small></div></div>
      <div className="top-divider" />
      {local ? local.toolbar(project) : <div className="project-access">
        <button className="top-action user-select" onClick={() => setProjectModalMode('user')}>{gml ? <UserRound size={14}/> : '👤'} {username || '작업자'}</button>
        <button className="top-action project-select" onClick={() => void openProjectLibrary()} title={project.title}>{gml ? <><FolderOpen size={15}/><b>{project.title}</b></> : '📂 프로젝트 (' + project.title + ')'}</button>
        <button className="top-action save-project" onClick={() => void saveProjectNow()} disabled={!storageReady}>{gml ? <Save size={14}/> : '💾'} 저장</button>
        <span className={`save-status ${saveStatus}`}>{saveStatus === 'saving' ? '저장 중...' : saveStatus === 'error' ? '저장 실패' : saveStatus === 'saved' ? '저장됨 ✓' : '저장 대기'}</span>
      </div>}
      <div className="top-spacer" />
      {gml ? <>
        <button type="button" className="top-action gm-history" aria-label="실행 취소" title="실행 취소" disabled={!historyState.undo} onClick={undoTimeline}><Undo2 size={15}/></button>
        <button type="button" className="top-action gm-history" aria-label="다시 실행" title="다시 실행" disabled={!historyState.redo} onClick={redoTimeline}><Redo2 size={15}/></button>
        {!local && <>
        <button className="top-action" title="이전 방식의 프로젝트 편집 화면" onClick={changeMode}>기존 편집기</button>
        <button className="top-action" title="Studio JSON 또는 YoYoYo_test 기반 ZIP · YYZ" onClick={() => jsonFile.current?.click()}><Upload size={14}/> 불러오기</button>
        <button className="top-action" onClick={exportProject}><Download size={14}/> JSON</button>
        <button className="top-action export" disabled={exportingGml} onClick={() => void exportGml()}><Archive size={15}/> {exportingGml ? 'ZIP 생성 중' : 'GameMaker ZIP'}</button>
        </>}
      </> : <>
      <button className="top-action export" onClick={changeMode}><CodeXml size={14}/> GML로 열기</button>
      <a className="top-action sprite-link" href="/sprite-bundle" target="_blank" rel="noopener noreferrer">스프라이트 합치기 ↗</a>
      <button className="top-action" onClick={() => setSpriteEditorOpen(true)}>🎯 스프라이트 / 마스크</button>
      <button className="top-action" onClick={() => setBackgroundModalOpen(true)} disabled={!backgroundManager}>🖼️ 배경 에셋</button>
      <button className="top-action" title="Studio JSON 또는 YoYoYo_test 기반 ZIP · YYZ" onClick={() => jsonFile.current?.click()}><span>↥</span> 불러오기</button>
      <button className="top-action export" onClick={exportProject}><span>↧</span> 내보내기</button>
      </>}
      <input ref={jsonFile} type="file" accept=".json,application/json,.zip,.yyz,application/zip" hidden onChange={importProject} />
    </header>

    <div className="workspace">
      {gml ? <Suspense fallback={null}>
        <GmlStudio key={projectVersion} project={gml} status={gmlStatus} onUpdate={updateGml}
          onInspect={inspectGml} onNotice={setNotice} onSave={() => void saveProjectNow()} onRun={runGml}
          marker={selected} setMarker={updateMarkerName} seed={project.seed ?? 0x6d2b79f5}
          setSeed={seed => updateProject({ ...projectRef.current,seed })}/>
      </Suspense> : <>
      <aside className={`ai-sidebar ${aiPanelOpen ? '' : 'collapsed'}`} style={aiPanelOpen ? { width: leftWidth, flexBasis: leftWidth } : undefined}>
        {aiPanelOpen ? <div className="ai-sidebar-header">
          <strong>🤖 AI 디렉터</strong>
          <button type="button" className="panel-collapse-button" aria-label="AI 디렉터 패널 접기"
            title="AI 디렉터 패널 접기" onClick={() => setAiPanelOpen(false)}>◀</button>
        </div> : <button type="button" className="collapsed-panel-tab" aria-label="AI 디렉터 패널 펼치기"
          title="AI 디렉터 패널 펼치기" onClick={() => { setLeftWidth(width => Math.max(280, width)); setAiPanelOpen(true) }}>🤖 AI</button>}
        <div className="ai-panel-content" style={{ display: aiPanelOpen ? 'flex' : 'none' }}>
          <Suspense fallback={null}>
          <AiDirectorPanel key={projectVersion} project={project} selected={selected} targetMarkers={targetMarkers} onClearTargets={clearTargetMarkers}
            duration={duration} musicAnalysis={musicAnalysis}
            backgroundAssets={backgroundAssets} handlers={directorHandlers} formatTime={timecode}
            username={username ?? ''} projectId={activeProjectId ?? ''} getAudioFallback={getAudioFallback}
            onPlaceConceptMarkers={placeConceptMarkers} hasAudio={audioInfo.audioDuration > 0}
            focusComposerToken={aiFocusToken} />
          </Suspense>
        </div>
      </aside>
      <div className="panel-resizer left-resizer" role="separator" aria-label="AI 패널 크기 조절"
        onPointerDown={event => { panelDrag.current = { side: 'left', startX: event.clientX, width: aiPanelOpen ? leftWidth : 38 }; document.body.classList.add('resizing-panels'); event.preventDefault() }} />
      </>}
      <main className="main-column">
        <div className="section-heading preview-heading">
          <div><span className="section-icon">◈</span><strong>프리뷰</strong><span className="heading-sub">{gml ? gmlStatus.room || gml.room : 'PREVIEW'}</span></div>
          {gml && <button type="button" className="gm-input-toggle" aria-pressed={gameInput}
            title="Space, R, M 등 단축키를 게임으로 전달합니다. Esc로 해제합니다."
            disabled={gmlStatus.phase === 'error' || !!gmlStatus.ended}
            onMouseDown={e => e.preventDefault()}
            onClick={() => {
              engine.current?.clearKeys()
              setGameInput(!gameInput)
              if (!gameInput) {
                previewWrap.current?.focus({ preventScroll:true })
                if (!playingRef.current) void play()
              }
            }}>
            <Keyboard size={14}/>{gameInput ? 'Esc 해제' : '게임 입력'}
          </button>}
          {gml ? <div className={'live-tag gm-state ' + gmlStatus.phase}><i />
            {gmlStatus.phase === 'error' ? '코드 확인' : gmlStatus.phase === 'starting' ? '코드 적용 중' :
              gmlStatus.phase === 'seeking' ? '탐색 중 ' + Math.round((gmlStatus.progress ?? 0)*100) + '%' :
              gmlStatus.ended ? '실행 종료' : 'LIVE · ' + gmlStatus.backend}
          </div> : <div className="live-tag"><i /> LIVE PREVIEW</div>}
        </div>
        <div className="preview-wrap" ref={previewWrap} tabIndex={0}
          data-game-input={!!gml && gameInput}
          onBlur={e => {
            if (gameInput && e.target === e.currentTarget) { setGameInput(false); engine.current?.clearKeys() }
          }}
          onKeyDown={e => {
            if (!gml || !gameInput || e.target !== e.currentTarget) return
            e.preventDefault()
            e.stopPropagation()
            if (e.code === 'Escape') { setGameInput(false); engine.current?.clearKeys() }
            else engine.current?.setKey(e.code,true)
          }}
          onPointerDownCapture={event => event.currentTarget.focus({ preventScroll: true })}>
          <div className="canvas-frame" style={canvasFrameSize}
            onPointerMove={event => {
              const bounds = canvas.current?.getBoundingClientRect()
              if (!bounds || !bounds.width || !bounds.height) return
              cursorWorld.current = {
                x: (event.clientX - bounds.left) * 800 / bounds.width,
                y: (event.clientY - bounds.top) * 608 / bounds.height,
              }
              if (gml) engine.current?.setGmlMouse(cursorWorld.current.x, cursorWorld.current.y, event.buttons)
            }}
            onPointerDown={event => {
              if (!gml) return
              const bounds = canvas.current!.getBoundingClientRect()
              event.currentTarget.setPointerCapture(event.pointerId)
              const x = (event.clientX-bounds.left)*800/bounds.width, y = (event.clientY-bounds.top)*608/bounds.height
              cursorWorld.current = { x,y }
              engine.current?.setGmlMouse(x,y,event.buttons)
            }}
            onPointerUp={event => {
              if (gml) engine.current?.setGmlMouse(cursorWorld.current?.x ?? 0,cursorWorld.current?.y ?? 0,event.buttons)
            }}
            onPointerCancel={() => {
              if (gml) engine.current?.setGmlMouse(cursorWorld.current?.x ?? 0,cursorWorld.current?.y ?? 0,0)
            }}
            onContextMenu={e => { if (gml) e.preventDefault() }}>
            <canvas ref={canvas} width={800} height={608} aria-label="탄막 게임 프리뷰" />
            {!gml && <BlockCanvasOverlay enabled={inspectorTab === 'blocks' && !playing}
              snap={blockSnap} width={blockSize.width} height={blockSize.height} tilesetId={blockTilesetId}
              tileX={blockTile.x} tileY={blockTile.y} showGrid={blockGridVisible}
              layout={blockLayouts.find(layout => layout.id === selectedBlockLayoutId)}
              onPaint={paintBlock} onFill={fillBlockRect} />}
            {playerDead && <div className="death-shortcuts" role="status">R: 현재 마커 다시 시작 <span>·</span> T: 이어서 진행</div>}
            {gml && gmlStatus.phase === 'error' && <div className="gm-preview-error" title={gmlStatus.problem?.message}>실행 중단 · 마지막 정상 화면</div>}
            <div className="canvas-badge"><span /> PLAYFIELD <b>800 × 608</b></div>
            <div className="canvas-status">50 <span>FPS</span></div>
          </div>
          {previewOptionsOpen && <section id="preview-options-panel" className="preview-options-panel" aria-label="프리뷰 옵션">
            <header>
              <strong>프리뷰 옵션</strong>
              <button type="button" aria-label="옵션 닫기" onClick={() => setPreviewOptionsOpen(false)}>×</button>
            </header>
            <div className="preview-option-toggles">
              <button className={`toggle-button ${pauseOnDeath ? 'on' : ''}`} onClick={() => setPauseOnDeath(value => !value)} aria-pressed={pauseOnDeath}><span>⏸</span> 사망 시 정지</button>
              <button className={`toggle-button ${invincible ? 'on' : ''}`} onClick={() => setInvincible(value => !value)} aria-pressed={invincible}><span>◇</span> 무적</button>
              <button className={`toggle-button ${infiniteJump ? 'on' : ''}`} onClick={() => setInfiniteJump(value => !value)} aria-pressed={infiniteJump}><span>↟</span> 무한점프</button>
              <button className={`toggle-button ${hitboxes ? 'on' : ''}`} onClick={() => setHitboxes(value => !value)} aria-pressed={hitboxes}><span>⊞</span> 히트박스</button>
            </div>
            <div className="preview-tempo">
              <label>BPM
                <CommitNumberInput min={1} max={1000} step="any" value={project.bpm}
                  onCommit={bpm => updateProject({ ...projectRef.current, bpm })} />
              </label>
              <label>첫 박자 (ms)
                <CommitNumberInput min={0} max={1000} step={1} value={Math.round((project.beatOffsetSec ?? 0) * 1000)}
                  onCommit={ms => updateProject({ ...projectRef.current, beatOffsetSec: ms / 1000 })} />
              </label>
              {musicAnalysis && musicAnalysis.beatConfidence >= 0.15 && musicAnalysis.beats.length >= 4 &&
                <button className="toggle-button" onClick={() => updateProject({
                  ...projectRef.current, bpm: musicAnalysis.bpm, beatOffsetSec: musicAnalysis.beats[0],
                })}>분석값 적용 · {musicAnalysis.bpm} BPM</button>}
            </div>
            <label className="preview-option-volume">
              <span>BGM <output>{Math.round(bgmVolume * 100)}%</output></span>
              <input aria-label="BGM 볼륨" title="BGM 볼륨" type="range" min={0} max={1} step={0.05} value={bgmVolume} onChange={event => setBgmVolume(Number(event.target.value))} />
            </label>
            <label className="preview-option-volume">
              <span>SFX <output>{Math.round(sfxVolume * 100)}%</output></span>
              <input aria-label="효과음 볼륨" type="range" min={0} max={1} step={0.05} value={sfxVolume} onChange={event => setSfxVolume(Number(event.target.value))} />
            </label>
            <button className={`toggle-button preview-option-mute ${sfxMuted ? 'on' : ''}`} onClick={() => setSfxMuted(value => !value)} aria-pressed={sfxMuted}>
              <span>{sfxMuted ? '🔇' : '🔊'}</span> {sfxMuted ? '음소거 해제' : '음소거'}
            </button>
          </section>}
        </div>
        <div className="timeline-resizer" role="separator" aria-label="타임라인 높이 조절"
          onPointerDown={event => {
            timelineDrag.current = { startY: event.clientY, height: timelineHeight }
            document.body.classList.add('resizing-timeline')
            event.preventDefault()
          }} />
        <section ref={timelineDock} className="timeline-dock" tabIndex={-1}
          onPointerDownCapture={event => {
            if (event.target instanceof Element && event.target.closest('.timeline-area')) {
              event.currentTarget.focus({ preventScroll: true })
            }
          }} style={{
          flexBasis: timelineHeight, height: timelineHeight, minHeight: timelineHeight, maxHeight: timelineHeight,
        }}>
          <div ref={snapshotBar} className="snapshot-progress" aria-hidden="true" />
          <div className="timeline-transport">
            <input ref={audioFile} type="file" accept=".ogg,audio/ogg,.mp3,audio/mpeg,.wav,audio/wav,audio/*" hidden onChange={uploadAudio} />
            <div className="transport-main">
              {gml && <button className="gm-frame-btn" title="한 프레임 전" aria-label="한 프레임 전" onClick={() => stepFrame(-1)}><StepBack size={15}/></button>}
              <button className="play-button" onClick={() => playing ? pause() : void play()} aria-label={playing ? '일시정지' : '재생'}>{playing ? 'Ⅱ' : '▶'}</button>
              {gml && <button className="gm-frame-btn" title="한 프레임 후" aria-label="한 프레임 후" onClick={() => stepFrame(1)}><StepForward size={15}/></button>}
              <div className="time-display">
                <span className="transport-time-readout" ref={transportTime}>{timecode(frame / 50)} / {timecode(duration)}</span>
                <span className="transport-frame-readout" ref={transportFrame}>FRAME {String(frame).padStart(5, '0')}</span>
                <span className="active-bullet-readout" ref={activeBulletReadout}>탄막 {bulletCount.toLocaleString()}</span>
              </div>
              <select aria-label="재생 배속" value={rate} onChange={e => void switchRate(Number(e.target.value))}><option value={0.5}>0.5x</option><option value={1}>1.0x</option></select>
            </div>
            <div className="transport-options">
              <button type="button" className="preview-options-trigger" aria-expanded={previewOptionsOpen}
                aria-controls="preview-options-panel" onClick={() => setPreviewOptionsOpen(open => !open)}>
                ⚙ 옵션
              </button>
              <button className="upload-button" onClick={() => audioFile.current?.click()}>＋ BGM</button>
            </div>
          </div>
          <WaveformTrack key={audioVersion}
            headerActions={<div className="timeline-actions">
              <button onClick={addMarker}>＋ 마커 (M)</button>
              <button type="button" className="studio-action-button marker-toolbar-action" title="선택한 마커 복사" onClick={copySelectedMarkers} disabled={!targetMarkers.length}>복사</button>
              <button type="button" className="studio-action-button marker-toolbar-action" title="복사한 마커 붙여넣기" onClick={pasteCopiedMarkers} disabled={!copiedMarkerCount}>붙여넣기</button>
              <span className="audio-name" title={audioInfo.filename}>{audioInfo.filename || '오디오 없음 · 가상 타이머'}</span>
            </div>}
            peaks={audioInfo.peaks} audioDuration={audioInfo.audioDuration} duration={duration}
            emitterSpans={gml ? [] : deriveEmitterTimelineSpans(project.markers, duration, project.emitterDefs)}
            current={frame / 50} recentlyAddedMarkerId={recentlyAddedMarkerId}
            isPlaying={playing} engine={engineInstance}
            markers={project.markers} targetMarkerIds={targetMarkers.map(marker => marker.id)}
            selectedId={selectedId}
            revealMarkerId={revealMarkerId}
            revealMarkerRequest={revealMarkerRequest}
            loadStatus={audioLoadStatus} formatTime={timecode} onSeek={t => void jump(t)} onMarker={selectMarker}
            onMarkerDragStart={beginMarkerDrag} onMarkerTimeChange={changeMarkerTime} onMarkerDragEnd={endMarkerDrag}
            onDeleteMarker={id => deleteMarkers([id])} onDeleteRange={deleteMarkers} onMoveRange={moveMarkers}
            onColorRange={updateMarkerColors} range={rangeSelection} onRangeChange={handleRangeChange} onLoopRange={setLoopRange} />
          <div className="timeline-footer"><span><i /> MARKERS <b>{project.markers.length}</b></span><span className="timeline-hint">휠: 좌우 이동 · Ctrl+휠: 확대/축소 · 드래그 범위 선택 · Space+드래그 패닝</span></div>
        </section>
      </main>
      {!gml && <>
      <div className="panel-resizer right-resizer" role="separator" aria-label="우측 패널 크기 조절"
        onPointerDown={event => { panelDrag.current = { side: 'right', startX: event.clientX, width: inspectorPanelOpen ? rightWidth : 38 }; document.body.classList.add('resizing-panels'); event.preventDefault() }} />
      <aside className={`inspector ${inspectorPanelOpen ? '' : 'collapsed'}`} style={inspectorPanelOpen ? { width: rightWidth, flexBasis: rightWidth } : undefined}>
        {inspectorPanelOpen ? <div className="inspector-header">
          <div className="inspector-tabs">
            <button className={inspectorTab === 'markers' ? 'active' : ''} onClick={() => setInspectorTab('markers')}>🎛️ 마커 인스펙터</button>
            <button className={inspectorTab === 'blueprints' ? 'active' : ''} onClick={() => setInspectorTab('blueprints')}>📦 오브젝트</button>
            <button className={inspectorTab === 'blocks' ? 'active' : ''} onClick={() => setInspectorTab('blocks')}>🧱 블럭 배치</button>
            <button className={inspectorTab === 'coordinates' ? 'active' : ''} onClick={() => setInspectorTab('coordinates')}>✣ 좌표 배치</button>
          </div>
          <button type="button" className="panel-collapse-button" aria-label="우측 패널 접기"
            title="우측 패널 접기" onClick={() => setInspectorPanelOpen(false)}>▶</button>
        </div> : <button type="button" className="collapsed-panel-tab" aria-label="우측 패널 펼치기"
          title="우측 패널 펼치기" onClick={() => { setRightWidth(width => Math.max(280, width)); setInspectorPanelOpen(true) }}>🎛️ 편집</button>}
        <div className="inspector-content" style={{ display: inspectorPanelOpen ? 'flex' : 'none' }}>
          <div className="inspector-tab-panel" style={{ display: inspectorTab === 'markers' ? 'flex' : 'none' }}>
            <div className="inspector-scroll">
          {(rangeSelection || rangeMarkers.length > 1) && <section className="range-inspector">
            <div className="range-inspector-heading">
              <strong>{rangeSelection ? '범위 선택' : '다중 선택'} · {rangeMarkers.length}개 선택됨</strong>
              <button onClick={clearTargetMarkers}>해제</button>
            </div>
            <div className="range-inspector-colors">
              <input aria-label="선택 마커 색상" type="color" value={rangeMarkers[0]?.color ?? DEFAULT_MARKER_COLOR}
                disabled={!rangeMarkers.length} onChange={event => updateMarkerColors(rangeMarkers.map(marker => marker.id), event.target.value)} />
              <div className="marker-color-palette">
                {MARKER_COLOR_PALETTE.map(color => <button key={color} type="button" title={`색상 ${color}`}
                  aria-label={`선택 마커 색상 ${color}`} style={{ backgroundColor: color }}
                  disabled={!rangeMarkers.length} onClick={() => updateMarkerColors(rangeMarkers.map(marker => marker.id), color)} />)}
              </div>
            </div>
            <div className="range-inspector-actions">
              <button className="range-delete-button" onClick={() => deleteMarkers(rangeMarkers.map(marker => marker.id))}
                disabled={!rangeMarkers.some(marker => marker.timeSec !== 0)}>🗑️ 선택 마커 일괄 삭제</button>
              <div><input aria-label="선택 마커 시간 오프셋" type="number" step="0.1" value={rangeMoveOffset}
                onChange={event => setRangeMoveOffset(event.target.value)} />
                <button onClick={() => {
                  const delta = Number(rangeMoveOffset)
                  if (Number.isFinite(delta)) moveMarkers(rangeMarkers.map(marker => marker.id), delta)
                }} disabled={!rangeMarkers.length}>⏩ 일괄 이동</button>
              </div>
            </div>
          </section>}
          {targetMarkers.length > 1
            ? <SelectedMarkerList markers={targetMarkers} blueprints={project.blueprints ?? []}
              onSelectSingleMarker={markerId => {
                const marker = project.markers.find(item => item.id === markerId)
                if (marker) selectMarker(marker)
              }} />
            : <>
          <div className="marker-title"><div className="marker-symbol">◆</div><div><span>SELECTED MARKER · {timecode(selected.timeSec)}</span></div>
            <input aria-label="마커 색상 선택" type="color" value={selected.color ?? '#5eead4'}
              onChange={event => updateMarkerColors([selected.id], event.target.value)} />
            <button type="button" className="delete-marker-button" onClick={() => deleteMarkers([selected.id])}
              disabled={selected.timeSec === 0}>🗑️ 마커 삭제</button>
            <button type="button" className="ai-request-button" onClick={focusAiForSelectedMarker}>🤖 AI에게 이 마커 요청</button>
          </div>
          <MarkerEditor key={selected.id} marker={selected} markers={project.markers} assets={backgroundAssets}
            blueprints={project.blueprints ?? []} blockLayouts={project.blockLayouts ?? []} emitterDefs={project.emitterDefs ?? []}
            onNameChange={updateMarkerName}
            onEventsChange={updateMarkerEvents}
            onTestEvent={testSelectedMarkerEvent}
            onOpenBlueprint={openBlueprintFromMarker} />
            </>}
            </div>
            <div className="inspector-bottom"><span>● 엔진 준비됨</span><span>{bulletCount} BULLETS</span></div>
          </div>
          <div className="inspector-tab-panel" style={{ display: inspectorTab === 'blueprints' ? 'flex' : 'none' }}>
            <ObjectLibraryPanel
              blueprints={project.blueprints ?? []} spriteManager={spriteManager} markers={project.markers} project={project} selectedMarker={selected}
              selectedId={selectedBlueprintId} onSelect={setSelectedBlueprintId}
              onCreate={createBlueprint} onDuplicate={duplicateBlueprint} onUpdate={updateBlueprint} onPlace={placeBlueprint}
              onDelete={deleteBlueprint} onAddObjects={addBlueprints}
              onOpenEmitterOptions={(emitter, blueprintId) => openEmitterOptions(emitter.id, blueprintId)} />
          </div>
          <div className="inspector-tab-panel" style={{ display: inspectorTab === 'blocks' ? 'flex' : 'none' }}>
            <BlockEditorPanel selectedId={selectedBlockLayoutId}
              layouts={blockLayouts}
              onSelectLayout={id => {
                setSelectedBlockLayoutId(id)
              }}
              onUpdateLayout={updateBlockLayout} onNewLayout={createBlockLayout}
              onDuplicateLayout={duplicateBlockLayout} onDeleteLayout={deleteBlockLayout}
              snap={blockSnap} onSnapChange={setBlockSnap} width={blockSize.width} height={blockSize.height}
              onSizeChange={(width, height) => setBlockSize({ width, height })}
              showGrid={blockGridVisible} onShowGridChange={setBlockGridVisible}
              tilesetId={blockTilesetId} onTilesetChange={setBlockTilesetId}
              tileX={blockTile.x} tileY={blockTile.y} onTileChange={(x, y) => setBlockTile({ x, y })} />
          </div>
          <div className="inspector-tab-panel" style={{ display: inspectorTab === 'coordinates' ? 'flex' : 'none' }}>
            <CoordinateLayoutPanel
              layouts={coordinateLayouts}
              selectedId={selectedCoordinateLayoutId}
              onSelectLayout={openCoordinateLayout}
              onUpdateLayout={layout => updateCoordinateLayout(layout)}
              onNewLayout={createCoordinateLayout}
              onDuplicateLayout={duplicateCoordinateLayout}
              onDeleteLayout={deleteCoordinateLayout} />
          </div>
        </div>
      </aside>
      </>}
    </div>
    {gml ? <footer className="statusbar gm-statusbar">
      <div><span className="status-dot"/> YoYoYo_test · 50 FPS <span className="status-separator">|</span> {project.bpm} BPM
        <span className="status-separator">|</span> ← → 이동　 Shift 점프　 Z 발사　 R 마커 재시작　 T 이어서　 Home 무적</div>
      <div>{gameInput ? '게임 키 입력 중　 Esc로 해제' : 'Space 재생/정지　 Ctrl+Enter 처음부터 실행'}</div>
    </footer> : <footer className="statusbar"><div><span className="status-dot" /> 시스템 정상 <span className="status-separator">|</span> 50 FPS FIXED STEP <span className="status-separator">|</span> {project.bpm} BPM {audioLoadStatus.loadPhase === 'analyzing' && ` · 음악 분석 ${audioLoadStatus.analyzeProgress}%`} <span className="status-separator">|</span> 방향키: 이동 / Shift: 점프 / Z: 발사 <span className="status-separator">|</span> R / T: 재시작 / 이어서 (사망 시) <span className="status-separator">|</span> Space: 재생/일시정지 · M: 마커 찍기 <span className="status-separator">|</span> Ctrl+← / →: 이전 / 다음 마커 <span className="status-separator">|</span> Ctrl+C / V: 마커 복사/붙여넣기</div><div>AVOIDANCE STUDIO v0.1</div></footer>}
    <ToastStack toasts={toasts} onDismiss={dismissToast} onCopy={message => { void copyToastMessage(message) }} />
    <Suspense fallback={null}>
    {spriteEditorOpen && spriteManager && <SpriteEditorModal manager={spriteManager} onClose={() => {
      if (maskEditStarted.current) engine.current?.setProject(projectRef.current)
      maskEditStarted.current = false
      setSpriteEditorOpen(false)
    }} onMasksChange={updateSpriteMasks} />}
    {backgroundModalOpen && backgroundManager && <BackgroundAssetModal manager={backgroundManager} onClose={() => setBackgroundModalOpen(false)} />}
    {coordinateWindowOpen && coordinateLayouts.find(layout => layout.id === selectedCoordinateLayoutId) &&
      <CoordinateLayoutWindow key={selectedCoordinateLayoutId}
        layout={coordinateLayouts.find(layout => layout.id === selectedCoordinateLayoutId)!}
        isOpen={coordinateWindowOpen}
        onClose={() => setCoordinateWindowOpen(false)}
        zIndex={coordinateWindowZ}
        onFocus={bringCoordToFront}
        onUpdateLayout={updateCoordinateLayout} />}
    {emitterOptionsOpen && emitterOptionsBlueprintId &&
      getBlueprintEmitters(project.blueprints?.find(blueprint => blueprint.id === emitterOptionsBlueprintId) ?? { id: '', name: '', modules: [] } as EntityBlueprint)
        .find(emitter => emitter.id === emitterOptionsEmitterId) &&
      <EmitterOptionsWindow
        emitter={getBlueprintEmitters(project.blueprints!.find(blueprint => blueprint.id === emitterOptionsBlueprintId)!).find(emitter => emitter.id === emitterOptionsEmitterId)!}
        blueprints={project.blueprints ?? []}
        layouts={coordinateLayouts}
        spriteManager={spriteManager}
        isOpen={emitterOptionsOpen}
        zIndex={emitterOptionsZ}
        onFocus={bringEmitterToFront}
        onClose={() => setEmitterOptionsOpen(false)}
        onUpdateEmitter={updateEmitterOptions}
        onCreateLayout={() => {
          const layoutId = createCoordinateLayout()
          const blueprint = projectRef.current.blueprints?.find(item => item.id === emitterOptionsBlueprintId)
          const emitter = blueprint ? getBlueprintEmitters(blueprint).find(item => item.id === emitterOptionsEmitterId) : undefined
          if (emitter) updateEmitterOptions({ ...emitter, coordinateLayoutId: layoutId })
        }}
        onOpenLayout={layoutId => {
          openCoordinateLayout(layoutId)
        }} />}
    </Suspense>
    {projectModalMode && <UserProjectModal mode={projectModalMode} username={username} activeProjectId={activeProjectId}
      projects={storedProjects} required={!username} onClose={() => setProjectModalMode(null)} onStart={startWithUser}
      onCreate={(title,template) => createStoredProject(title,username,template)} onSelect={chooseStoredProject} onDelete={deleteStoredProject} />}
  </div>
}

export default App
