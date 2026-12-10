import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import { AudioTimeline } from './audio/AudioTimeline'
import type { AudioLoopRange } from './audio/AudioTimeline'
import type { AudioLoadStatus } from './audio/AudioTimeline'
import type { MusicAnalysis } from './audio/MusicAnalyzer'
import { SfxManager } from './audio/SfxManager'
import { normalizeUpsertMarkerArgs } from './ai/avoidanceTools'
import { AvoidanceEngine } from './engine/AvoidanceEngine'
import { deriveEmitterTimelineSpans } from './engine/EmitterManager'
import { integrateLegacyBlueprints } from './engine/core/BlueprintAdapter'
import type { BackgroundAsset, BackgroundManager } from './engine/BackgroundManager'
import type { SpriteManager } from './engine/SpriteManager'
import { tilesetRegistry } from './engine/TilesetRegistry'
import { demoTimeline } from './presets/demoTimeline'
import { createBlueprintCopy, getBlueprintEmitters, normalizeBlueprintEmitters, normalizeBlueprintVisual } from './types/blueprint'
import type { EntityBlueprint } from './types/blueprint'
import { createDefaultArenaBlocks, DEFAULT_MARKER_COLOR, MARKER_COLOR_PALETTE, sortMarkersByTime, validateProject } from './types/timeline'
import { normalizeProjectBackgrounds } from './types/timeline'
import type { BlockSegment, PlacedBlock, SpriteMaskConfig, TimelineMarker, TimelineProject, TimelineRange } from './types/timeline'
import { SpriteEditorModal } from './ui/SpriteEditorModal'
import { AiDirectorPanel } from './ui/AiDirectorPanel'
import { BackgroundAssetModal } from './ui/BackgroundAssetModal'
import { ObjectLibraryPanel } from './ui/ObjectLibraryPanel'
import { MarkerEditor, SelectedMarkerList } from './ui/MarkerEditor'
import { UserProjectModal } from './ui/UserProjectModal'
import { ProjectStorage } from './storage/ProjectStorage'
import type { StoredProject } from './storage/ProjectStorage'
import { WaveformTrack } from './ui/WaveformTrack'
import { BlockEditorPanel } from './ui/BlockEditorPanel'
import { BlockCanvasOverlay } from './ui/BlockCanvasOverlay'
import { ToastStack } from './ui/components/ToastStack'
import type { ToastItem, ToastType } from './ui/components/ToastStack'
import { formatTime as timecode } from './utils/time'
import { getBlueprintReferences } from './utils/blueprintReferences'
import './App.css'

const json = (value: unknown) => JSON.stringify(value, null, 2)
const storedPanelWidth = (key: string, fallback: number) => {
  const value = Number(localStorage.getItem(key))
  return Number.isFinite(value) && value >= 180 && value <= 520 ? value : fallback
}
const storedTimelineHeight = () => {
  const value = Number(localStorage.getItem('avoidance-timeline-height'))
  return Number.isFinite(value) && value >= 180 && value <= 500 ? value : 225
}

function App() {
  const [project, setProject] = useState<TimelineProject>(() => integrateLegacyBlueprints(normalizeProjectBackgrounds(structuredClone(demoTimeline))))
  const [selectedId, setSelectedId] = useState('m01')
  const [multiSelectedIds, setMultiSelectedIds] = useState<string[] | null>(null)
  const [revealMarkerId, setRevealMarkerId] = useState<string | null>(null)
  const [revealMarkerRequest, setRevealMarkerRequest] = useState(0)
  const [, setInitText] = useState('')
  const [, setEventsText] = useState('')
  const [, setEditError] = useState('')
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const [copiedMarkerCount, setCopiedMarkerCount] = useState(0)
  const pushToast = useCallback((message: string, type: ToastType = 'info') => {
    const toast = { id: crypto.randomUUID(), message, type }
    setToasts(current => [...current, toast].slice(-5))
  }, [])
  const dismissToast = useCallback((id: string) => {
    setToasts(current => current.filter(toast => toast.id !== id))
  }, [])
  const setNotice = (message: string) => {
    const type: ToastType = /실패|수 없습니다|못했습니다|오류/.test(message) ? 'error'
      : /주의|건너뛰|경계/.test(message) ? 'warning'
        : /완료|저장했습니다|불러왔습니다|추가했습니다|복사됨|복제됨|붙여넣기 완료/.test(message) ? 'success' : 'info'
    pushToast(message, type)
  }
  const [playing, setPlaying] = useState(false)
  const [username, setUsername] = useState(() => ProjectStorage.getUsername())
  const [activeProjectId, setActiveProjectId] = useState(() => ProjectStorage.getActiveProjectId())
  const [storageReady, setStorageReady] = useState(false)
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [projectModalMode, setProjectModalMode] = useState<'user' | 'projects' | null>(() =>
    ProjectStorage.getUsername() ? null : 'user')
  const [storedProjects, setStoredProjects] = useState<StoredProject[]>([])
  const [frame, setFrame] = useState(0)
  const snapshotBar = useRef<HTMLDivElement>(null)
  const [bulletCount, setBulletCount] = useState(0)
  const [playerDead, setPlayerDead] = useState(false)
  const [invincible, setInvincible] = useState(false)
  const [infiniteJump, setInfiniteJump] = useState(false)
  const [pauseOnDeath, setPauseOnDeath] = useState(() => localStorage.getItem('avoidance-pause-on-death') !== 'false')
  const [hitboxes, setHitboxes] = useState(false)
  const [rate, setRate] = useState(1)
  const [bgmVolume, setBgmVolume] = useState(1)
  const [sfxVolume, setSfxVolume] = useState(0.7)
  const [sfxMuted, setSfxMuted] = useState(false)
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
  const [backgroundModalOpen, setBackgroundModalOpen] = useState(false)
  const [inspectorTab, setInspectorTab] = useState<'inspector' | 'blueprints' | 'blocks'>('inspector')
  const [selectedBlockSegmentId, setSelectedBlockSegmentId] = useState('room-default')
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
  const [audioInfo, setAudioInfo] = useState<{ duration: number; audioDuration: number; peaks: number[]; filename: string }>({ duration: 25, audioDuration: 0, peaks: [], filename: '' })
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
  const bgmFetchController = useRef<AbortController | null>(null)
  const bgmBlobCache = useRef(new Map<string, Blob>())
  const sfx = useRef(new SfxManager())
  const engine = useRef<AvoidanceEngine | null>(null)
  const playingRef = useRef(false)
  const pauseOnDeathRef = useRef(pauseOnDeath)
  const projectRef = useRef(project)
  const initialProjectId = useRef(ProjectStorage.getActiveProjectId())
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const undoStack = useRef<TimelineProject[]>([])
  const redoStack = useRef<TimelineProject[]>([])
  const markerDragSnapshot = useRef<TimelineProject | null>(null)
  const markerDragIds = useRef<string[]>([])
  const copiedMarkersRef = useRef<TimelineMarker[]>([])
  const panelDrag = useRef<{ side: 'left' | 'right'; startX: number; width: number } | null>(null)
  const timelineDrag = useRef<{ startY: number; height: number } | null>(null)
  const selected = project.markers.find(m => m.id === selectedId) ?? project.markers[0]
  const rangeMarkers = rangeSelection
    ? project.markers.filter(marker => marker.timeSec >= rangeSelection.startSec && marker.timeSec <= rangeSelection.endSec)
    : multiSelectedIds === null
      ? []
      : project.markers.filter(marker => multiSelectedIds.includes(marker.id))
  const targetMarkers = rangeSelection
    ? rangeMarkers
    : multiSelectedIds === null
      ? selected ? [selected] : []
      : project.markers.filter(marker => multiSelectedIds.includes(marker.id))
  const duration = audioInfo.duration
  const durationRef = useRef(duration)
  durationRef.current = duration
  const blockTimeSec = engine.current?.getCurrentTimeSec() ?? frame / 50
  const blockSegments = project.blockSegments ?? []

  useEffect(() => {
    const move = (event: PointerEvent) => {
      const timelineResize = timelineDrag.current
      if (timelineResize) {
        const height = Math.max(180, Math.min(500, timelineResize.height + timelineResize.startY - event.clientY))
        setTimelineHeight(height)
        localStorage.setItem('avoidance-timeline-height', String(height))
        return
      }
      const drag = panelDrag.current
      if (!drag) return
      const delta = event.clientX - drag.startX
      const requestedWidth = drag.width + (drag.side === 'left' ? delta : -delta)
      const width = Math.max(180, Math.min(520, requestedWidth))
      if (drag.side === 'left') {
        if (requestedWidth < 180) setAiPanelOpen(false)
        else { setAiPanelOpen(true); setLeftWidth(width); localStorage.setItem('avoidance-left-width', String(width)) }
      } else {
        if (requestedWidth < 180) setInspectorPanelOpen(false)
        else { setInspectorPanelOpen(true); setRightWidth(width); localStorage.setItem('avoidance-right-width', String(width)) }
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

  const pause = useCallback(() => {
    audio.current.pause()
    playingRef.current = false
    setPlaying(false)
    engine.current?.setRunning(false)
    setFrame(engine.current?.getCurrentFrame() ?? 0)
  }, [])
  const play = useCallback(async () => {
    try {
      if (audio.current.currentTime >= audio.current.duration) {
        await audio.current.seek(0)
        engine.current?.seek(0)
      }
      await audio.current.play()
      playingRef.current = true
      setPlaying(true)
      engine.current?.setRunning(true)
    } catch (error) { setNotice(`재생할 수 없습니다: ${error instanceof Error ? error.message : String(error)}`) }
  }, [])
  const jump = useCallback(async (time: number, resume = false, graceTicks = 0) => {
    const bounded = Math.max(0, Math.min(audio.current.duration, time))
    try {
      await audio.current.seek(bounded)
      engine.current?.seek(bounded)
      if (graceTicks > 0) engine.current?.grantPlayerGrace(graceTicks)
      setPlayerDead(false)
      if (resume && !playingRef.current) await play()
    } catch (error) { setNotice(`이동할 수 없습니다: ${error instanceof Error ? error.message : String(error)}`) }
  }, [play])
  const unlockSfx = useCallback(() => {
    void sfx.current.unlock().catch(error => {
      setNotice(`효과음을 시작할 수 없습니다: ${error instanceof Error ? error.message : String(error)}`)
    })
  }, [])

  useEffect(() => {
    if (!canvas.current) return
    const instance = new AvoidanceEngine(canvas.current, projectRef.current, () => audio.current.currentTime)
    instance.invincible = invincible
    instance.infiniteJump = infiniteJump
    const sfxManager = sfx.current
    engine.current = instance
    setEngineInstance(instance)
    sfxManager.onError = setNotice
    instance.onSfx = sound => {
      void sfxManager.play(sound).catch(error => {
        setNotice(`효과음을 재생할 수 없습니다: ${error instanceof Error ? error.message : String(error)}`)
      })
    }
    void sfxManager.preload()
    const manager = instance.getSpriteManager()
    setSpriteManager(manager)
    setBackgroundManager(instance.getBackgroundManager())
    void manager.ready.then(() => {
      if (projectRef.current.spriteMasks) return
      const next = { ...projectRef.current, spriteMasks: manager.getMasks() }
      projectRef.current = next
      setProject(next)
    })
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
    writeActiveBulletCount(bulletCount)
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
      instance.dispose()
      sfxManager.dispose()
      engine.current = null
      setEngineInstance(current => current === instance ? null : current)
    }
  }, [pause])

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
    if (!backgroundManager) return
    const unsubscribe = backgroundManager.subscribeAssets(setBackgroundAssets)
    let active = true
    void backgroundManager.loadAssets(username ?? '').catch(error => {
      if (active) setNotice(`배경 에셋을 불러오지 못했습니다: ${error instanceof Error ? error.message : String(error)}`)
    })
    return () => { active = false; unsubscribe() }
  }, [backgroundManager, username])

  useEffect(() => {
    const marker = projectRef.current.markers.find(m => m.id === selectedId)
    if (marker) { setInitText(json(marker.initState ?? {})); setEventsText(json(marker.events)); setEditError('') }
  }, [selectedId])

  useEffect(() => {
    if (engine.current) {
      engine.current.invincible = invincible
      engine.current.infiniteJump = infiniteJump
      engine.current.pauseOnDeath = pauseOnDeath
      engine.current.showHitboxes = hitboxes
    }
    pauseOnDeathRef.current = pauseOnDeath
    localStorage.setItem('avoidance-pause-on-death', String(pauseOnDeath))
  }, [invincible, infiniteJump, pauseOnDeath, hitboxes, engineInstance])

  useEffect(() => {
    engine.current?.setMusicAnalysis(musicAnalysis)
  }, [musicAnalysis])

  useEffect(() => {
    audio.current.setVolume(bgmVolume)
  }, [bgmVolume])

  useEffect(() => {
    sfx.current.setVolume(sfxVolume)
    sfx.current.setMuted(sfxMuted)
  }, [sfxVolume, sfxMuted])

  const updateProject = useCallback((next: TimelineProject, recordHistory = true) => {
    const ordered = { ...next, markers: sortMarkersByTime(next.markers) }
    const normalized = normalizeProjectBackgrounds(integrateLegacyBlueprints(ordered))
    validateProject(normalized)
    const markersChanged = JSON.stringify(projectRef.current.markers) !== JSON.stringify(normalized.markers)
    const blocksChanged = JSON.stringify(projectRef.current.blockSegments ?? []) !== JSON.stringify(normalized.blockSegments ?? [])
    const emitterDefsChanged = JSON.stringify(projectRef.current.emitterDefs ?? []) !== JSON.stringify(normalized.emitterDefs ?? [])
    const blueprintsChanged = JSON.stringify(projectRef.current.blueprints ?? []) !== JSON.stringify(normalized.blueprints ?? [])
    const conceptChanged = JSON.stringify(projectRef.current.concept) !== JSON.stringify(normalized.concept)
    if (recordHistory && (markersChanged || blocksChanged || emitterDefsChanged || blueprintsChanged || conceptChanged)) {
      undoStack.current.push(structuredClone(projectRef.current))
      if (undoStack.current.length > 25) undoStack.current.shift()
      redoStack.current = []
    }
    projectRef.current = normalized
    audio.current.virtualDuration = Math.max(25, normalized.markers[normalized.markers.length - 1].timeSec + 9)
    setAudioInfo({ duration: audio.current.duration, audioDuration: audio.current.audioDuration, peaks: audio.current.peaks, filename: audio.current.filename })
    setMusicAnalysis(audio.current.musicAnalysis)
    setProject(normalized)
    engine.current?.setProject(normalized)
  }, [])
  useEffect(() => {
    const segments = projectRef.current.blockSegments ?? []
    if (segments.length !== 1 || segments[0].id !== 'room-default' || segments[0].blocks.length ||
        Math.abs(segments[0].endSec - audioInfo.duration) < 0.01) return
    updateProject({
      ...projectRef.current,
      blockSegments: [{ ...segments[0], startSec: 0, endSec: Math.max(0.1, audioInfo.duration) }],
    }, false)
  }, [audioInfo.duration])
  const updateBlockSegment = (segment: BlockSegment) => {
    updateProject({
      ...projectRef.current,
      blockSegments: (projectRef.current.blockSegments ?? []).map(item => item.id === segment.id ? segment : item),
    })
  }
  const splitBlockSegment = (empty = false) => {
    const segments = projectRef.current.blockSegments ?? []
    const time = Math.max(0, Math.min(duration, engine.current?.getCurrentTimeSec() ?? frame / 50))
    const source = segments.find(item => time > item.startSec && time < item.endSec) ??
      segments.find(item => time >= item.startSec && time < item.endSec) ??
      (empty ? segments.find(item => item.id === selectedBlockSegmentId) : undefined) ?? segments[0]
    const splitAt = source && empty && (time <= source.startSec || time >= source.endSec)
      ? source.startSec + (source.endSec - source.startSec) / 2
      : time
    if (!source || splitAt <= source.startSec || splitAt >= source.endSec) {
      setNotice('현재 위치가 구간 경계입니다. 구간 내부에서 분할해 주세요.')
      return
    }
    const newSegment: BlockSegment = {
      id: `room-${Date.now()}`, name: empty ? '새 빈 구간' : `${source.name} (분할)`,
      startSec: splitAt, endSec: source.endSec,
      blocks: empty ? [] : structuredClone(source.blocks),
    }
    updateProject({
      ...projectRef.current,
      blockSegments: segments.flatMap(item => item.id === source.id
        ? [{ ...item, endSec: splitAt }, newSegment] : [item]).sort((a, b) => a.startSec - b.startSec),
    })
    setSelectedBlockSegmentId(newSegment.id)
  }
  const copyPreviousBlocks = () => {
    const segments = [...(projectRef.current.blockSegments ?? [])].sort((a, b) => a.startSec - b.startSec)
    const index = segments.findIndex(item => item.id === selectedBlockSegmentId)
    if (index <= 0) return
    updateBlockSegment({ ...segments[index], blocks: structuredClone(segments[index - 1].blocks) })
  }
  const clearBlockSegment = () => {
    const segment = blockSegments.find(item => item.id === selectedBlockSegmentId)
    if (segment) updateBlockSegment({ ...segment, blocks: [] })
  }
  const fillDefaultArena = () => {
    const segment = (projectRef.current.blockSegments ?? []).find(item => item.id === selectedBlockSegmentId)
    if (segment) updateBlockSegment({ ...segment, blocks: createDefaultArenaBlocks() })
  }
  const deleteBlockSegment = () => {
    const segments = [...(projectRef.current.blockSegments ?? [])].sort((a, b) => a.startSec - b.startSec)
    if (segments.length < 2) return
    const index = segments.findIndex(item => item.id === selectedBlockSegmentId)
    const removed = segments[index]
    if (!removed) return
    const remaining = segments.filter(item => item.id !== removed.id)
    if (index === 0) remaining[0] = { ...remaining[0], startSec: 0 }
    else if (index === segments.length - 1) remaining[index - 1] = { ...remaining[index - 1], endSec: removed.endSec }
    else remaining[index - 1] = { ...remaining[index - 1], endSec: remaining[index].startSec }
    updateProject({ ...projectRef.current, blockSegments: remaining })
    setSelectedBlockSegmentId(remaining[Math.max(0, index - 1)].id)
  }
  const paintBlock = (x: number, y: number, erase: boolean) => {
    const segment = (projectRef.current.blockSegments ?? []).find(item => item.id === selectedBlockSegmentId)
    if (!segment || playingRef.current) return
    const { width, height } = blockSize
    const blocks = segment.blocks.filter(block => {
      const sameCell = block.x === x && block.y === y && block.w === width && block.h === height
      return erase ? !(x < block.x + block.w && x + width > block.x && y < block.y + block.h && y + height > block.y) : !sameCell
    })
    if (!erase) {
      const tileset = tilesetRegistry.get(blockTilesetId) ?? tilesetRegistry.list()[0]
      const block: PlacedBlock = {
        id: `block-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        x, y, w: width, h: height, tilesetId: tileset.id, tileX: blockTile.x,
        tileY: blockTile.y, tileSize: tileset.tileSize,
      }
      blocks.push(block)
    }
    updateBlockSegment({ ...segment, blocks })
  }
  const fillBlockRect = (x1: number, y1: number, x2: number, y2: number) => {
    const segment = (projectRef.current.blockSegments ?? []).find(item => item.id === selectedBlockSegmentId)
    if (!segment || playingRef.current) return
    const unit = blockSnap ?? 1
    const left = Math.min(x1, x2), top = Math.min(y1, y2)
    const right = Math.max(x1, x2), bottom = Math.max(y1, y2)
    const tileset = tilesetRegistry.get(blockTilesetId) ?? tilesetRegistry.list()[0]
    const blocks = segment.blocks.filter(block =>
      block.x >= left + blockSize.width || block.x + block.w <= left ||
      block.y >= top + blockSize.height || block.y + block.h <= top)
    for (let y = top; y <= bottom; y += unit) {
      for (let x = left; x <= right; x += unit) {
        blocks.push({
          id: `block-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          x, y, w: blockSize.width, h: blockSize.height, tilesetId: tileset.id,
          tileX: blockTile.x, tileY: blockTile.y, tileSize: tileset.tileSize,
        })
      }
    }
    updateBlockSegment({ ...segment, blocks })
  }
  const undoTimeline = useCallback(() => {
    const previous = undoStack.current.pop()
    if (!previous) return
    redoStack.current.push(structuredClone(projectRef.current))
    updateProject(previous, false)
    const nextSelected = previous.markers.some(marker => marker.id === selectedId) ? selectedId : previous.markers[0].id
    setSelectedId(nextSelected)
    const marker = previous.markers.find(item => item.id === nextSelected) ?? previous.markers[0]
    setInitText(json(marker.initState ?? {})); setEventsText(json(marker.events)); setEditError('')
    setNotice('실행 취소했습니다.')
  }, [selectedId, updateProject])
  const redoTimeline = useCallback(() => {
    const next = redoStack.current.pop()
    if (!next) return
    undoStack.current.push(structuredClone(projectRef.current))
    updateProject(next, false)
    const nextSelected = next.markers.some(marker => marker.id === selectedId) ? selectedId : next.markers[0].id
    setSelectedId(nextSelected)
    const marker = next.markers.find(item => item.id === nextSelected) ?? next.markers[0]
    setInitText(json(marker.initState ?? {})); setEventsText(json(marker.events)); setEditError('')
    setNotice('다시 실행했습니다.')
  }, [selectedId, updateProject])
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
  }, [selectedId, updateProject])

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
    updateProject({ ...current, markers: sortMarkersByTime([...current.markers, ...pasted]) })
    setSelectedId(pasted[0].id)
    setMultiSelectedIds(pasted.map(marker => marker.id))
    setRangeSelection(null)
    setFrame(engine.current?.getCurrentFrame() ?? frame)
    pushToast(`마커 ${pasted.length}개 붙여넣기 완료 (${timecode(pasted[0].timeSec)})`, 'success')
  }, [duration, frame, pushToast, updateProject])

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      unlockSfx()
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
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && !textInputFocused && e.code === 'KeyD') {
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
      if (['Space', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault()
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
  }, [copySelectedMarkers, deleteMarkers, infiniteJump, invincible, jump, pasteCopiedMarkers, pause, play, pushToast, redoTimeline, selectedId, undoTimeline, unlockSfx])

  useEffect(() => {
    engine.current?.setLoopRange(loopRange)
    void audio.current.setLoopRange(loopRange).catch(error => {
      setNotice(`구간 루프를 적용할 수 없습니다: ${error instanceof Error ? error.message : String(error)}`)
    })
  }, [loopRange])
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
  addMarkerRef.current = addMarker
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
  const uploadAudio = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) { e.target.value = ''; return }
    e.target.value = ''
    projectLoadToken.current++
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
      if (!loaded) return
      engine.current?.seek(0)
      setAudioInfo({ duration: audio.current.duration, audioDuration: audio.current.audioDuration, peaks: audio.current.peaks, filename: audio.current.filename })
      setMusicAnalysis(audio.current.musicAnalysis)
      setAudioVersion(v => v + 1)
      if (username && activeProjectId && storageReady) {
        const source = audio.current.originalAudioData
        if (source) {
          try {
            const stored = await ProjectStorage.saveBgm(username, activeProjectId, new Blob([source], { type: file.type }), file.name)
            const next = { ...projectRef.current, bgmFile: stored.bgmFile, bgmName: stored.bgmName, updatedAt: stored.updatedAt }
            updateProject(next)
            setNotice(`오디오 로드 및 서버 저장 완료: ${file.name}`)
          } catch (error) {
            setNotice(`오디오는 로드했지만 서버 저장에 실패했습니다: ${error instanceof Error ? error.message : String(error)}`)
          }
        }
      } else {
        setNotice(`오디오 로드 완료: ${file.name}`)
      }
    } catch (error) { setNotice(`오디오를 불러올 수 없습니다: ${error instanceof Error ? error.message : String(error)}`) }
    finally { e.target.value = '' }
  }
  const importProject = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const imported: unknown = JSON.parse(await file.text())
      validateProject(imported)
      delete (imported as TimelineProject & { tempoMap?: unknown }).tempoMap
      const next = normalizeProjectBackgrounds(imported)
      pause(); updateProject(next); setSelectedId(next.markers[0].id)
      setInitText(json(next.markers[0].initState ?? {})); setEventsText(json(next.markers[0].events)); setEditError('')
      await jump(0)
      setNotice('타임라인을 불러왔습니다.')
    } catch (error) { setNotice(`가져오기 실패: ${error instanceof Error ? error.message : String(error)}`) }
  }
  const exportProject = () => {
    const url = URL.createObjectURL(new Blob([json(project)], { type: 'application/json' }))
    const link = document.createElement('a'); link.href = url; link.download = 'timeline.json'; link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const switchRate = async (value: number) => {
    try { await audio.current.setRate(value); setRate(value); engine.current?.setRunning(playingRef.current) }
    catch (error) { setNotice(`배속을 변경할 수 없습니다: ${error instanceof Error ? error.message : String(error)}`) }
  }
  const selectMarker = (marker: TimelineMarker, extendSelection = false) => {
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
    if (nextRange) setInspectorTab('inspector')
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
    const next = { ...projectRef.current, spriteMasks: masks }
    projectRef.current = next
    setProject(next)
  }
  const updateMarkerEvents = useCallback((events: TimelineMarker['events']) => {
    const next = structuredClone(projectRef.current)
    const marker = next.markers.find(item => item.id === selectedId)
    if (!marker) return
    marker.events = events
    try {
      updateProject(next)
      setEventsText(json(events))
      setEditError('')
    } catch (error) { setEditError(error instanceof Error ? error.message : String(error)) }
  }, [selectedId, updateProject])
  const updateMarkerName = useCallback((name: string) => {
    const markerName = name.trim() || '마커'
    const next = structuredClone(projectRef.current)
    const marker = next.markers.find(item => item.id === selectedId)
    if (!marker || marker.name === markerName) return
    marker.name = markerName
    try { updateProject(next) }
    catch (error) { setEditError(error instanceof Error ? error.message : String(error)) }
  }, [selectedId, updateProject])
  const createBlueprint = useCallback(() => {
    const blueprint: EntityBlueprint = {
      id: crypto.randomUUID(),
      name: `새 오브젝트 ${(projectRef.current.blueprints?.length ?? 0) + 1}`,
      updatedAt: Date.now(),
      kind: 'bullet',
      collidable: true,
      isPlatform: false,
      visual: {
        sprite: 'cherry', fillColor: 'rgba(239, 68, 68, 1)',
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
  }, [updateProject])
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
  }, [updateProject])
  duplicateBlueprintRef.current = () => {
    const blueprint = projectRef.current.blueprints?.find(item => item.id === selectedBlueprintId)
    if (blueprint) duplicateBlueprint(blueprint)
  }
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
  }, [updateProject])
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
    const offsetSec = playheadSec >= marker.timeSec && (!nextMarker || playheadSec < nextMarker.timeSec)
      ? playheadSec - marker.timeSec
      : 0
    const next = structuredClone(current)
    const target = next.markers.find(item => item.id === marker.id)!
    target.events.push({
      offsetSec,
      type: 'spawn',
      params: {
        spawn: {
          blueprintId: blueprint.id,
          instanceId: `actor-${crypto.randomUUID().slice(0, 16)}`,
          x: 400,
          y: blueprint.kind === 'platform' ? 400 : 150,
        },
      },
    })
    try {
      updateProject(next)
      setNotice(`"${blueprint.name}" 오브젝트를 "${marker.name}" 마커에 배치했습니다.`)
    } catch (error) {
      setNotice(`오브젝트를 배치할 수 없습니다: ${error instanceof Error ? error.message : String(error)}`)
    }
  }, [frame, selectedId, updateProject])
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
  }, [updateProject])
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
      next.blockSegments = next.blockSegments?.map(segment => ({
        ...segment,
        blocks: segment.blocks.map(block => {
          const validBlock = { ...block } as typeof block & { blueprintId?: string }
          delete validBlock.blueprintId
          return validBlock
        }),
      }))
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
  }, [updateProject])
  const upsertBlueprint = (value: unknown) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error('upsert_blueprint.blueprint는 객체여야 합니다.')
    }
    const raw = value as EntityBlueprint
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
      setInspectorTab('inspector')
      setInspectorPanelOpen(true)
      if (orderedUpdates.length === 1) {
        setInitText(json(firstUpdated.initState ?? {}))
        setEventsText(json(firstUpdated.events))
        setEditError('')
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
      setInspectorTab('inspector')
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
  }, [updateProject])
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

  const activateProject = useCallback(async (user: string, projectId: string) => {
    const requestToken = ++projectLoadToken.current
    bgmFetchController.current?.abort()
    bgmFetchController.current = null
    setStorageReady(false)
    pause()
    setLoopRange(null)
    audio.current.clear()
    setMusicAnalysis(null)
    let restored: TimelineProject
    try {
      restored = await ProjectStorage.loadProject(user, projectId)
      if (requestToken !== projectLoadToken.current) return
      validateProject(restored)
      restored = normalizeProjectBackgrounds(restored)
    } catch (error) {
      throw new Error(`프로젝트를 불러오지 못했습니다: ${error instanceof Error ? error.message : String(error)}`)
    }

    audio.current.virtualDuration = Math.max(25, restored.markers[restored.markers.length - 1].timeSec + 9)
    undoStack.current = []
    redoStack.current = []
    updateProject(restored, false)
    setSelectedId(restored.markers[0].id)
    setInitText(json(restored.markers[0].initState ?? {}))
    setEventsText(json(restored.markers[0].events))
    setEditError('')
    engine.current?.seek(0)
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
        } catch (error) {
          if (controller.signal.aborted || requestToken !== projectLoadToken.current) return
          audio.current.clear()
          setNotice(`프로젝트는 복원했지만 BGM을 불러오지 못했습니다: ${error instanceof Error ? error.message : String(error)}`)
        }
      })()
    }
  }, [pause, updateProject])

  const startWithUser = async (value: string) => {
    const nextUser = value.trim()
    ProjectStorage.setUsername(nextUser)
    if (nextUser !== username) {
      if (saveTimer.current) clearTimeout(saveTimer.current)
      ProjectStorage.clearActiveProjectId()
      initialProjectId.current = null
      setActiveProjectId(null)
      setStorageReady(false)
      setUsername(nextUser)
    }
    setProjectModalMode(null)
  }

  const createStoredProject = useCallback(async (title: string, user = username) => {
    if (!user) throw new Error('먼저 작업자 이름을 선택해 주세요.')
    const projectId = crypto.randomUUID()
    const fresh = structuredClone(demoTimeline)
    fresh.title = title
    validateProject(fresh)
    await ProjectStorage.saveProject(user, projectId, fresh)
    await activateProject(user, projectId)
    setStoredProjects(await ProjectStorage.listProjects(user))
    setProjectModalMode(null)
    setNotice(`"${title}" 프로젝트를 만들었습니다.`)
  }, [username, activateProject])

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
    if (deletingActive) {
      setStorageReady(false)
      if (saveTimer.current) clearTimeout(saveTimer.current)
    }
    await ProjectStorage.deleteProject(username, projectId)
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
    if (!username || !activeProjectId || !storageReady) return
    if (saveTimer.current) clearTimeout(saveTimer.current)
    setSaveStatus('saving')
    try {
      await ProjectStorage.saveProject(username, activeProjectId, projectRef.current)
      setSaveStatus('saved')
    } catch (error) {
      setSaveStatus('error')
      setNotice(`프로젝트 저장에 실패했습니다: ${error instanceof Error ? error.message : String(error)}`)
    }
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
  }, [username, activateProject, createStoredProject])

  useEffect(() => {
    if (!storageReady || !username || !activeProjectId) return
    if (saveTimer.current) clearTimeout(saveTimer.current)
    const user = username
    const projectId = activeProjectId
    saveTimer.current = setTimeout(() => {
      setSaveStatus('saving')
      void ProjectStorage.saveProject(user, projectId, projectRef.current)
        .then(() => setSaveStatus('saved'))
        .catch(error => {
          setSaveStatus('error')
          setNotice(`자동 저장에 실패했습니다: ${error instanceof Error ? error.message : String(error)}`)
        })
    }, 1000)
    return () => { if (saveTimer.current) clearTimeout(saveTimer.current) }
  }, [project, username, activeProjectId, storageReady])

  const focusAiForSelectedMarker = () => {
    setRangeSelection(null)
    setMultiSelectedIds(null)
    setAiPanelOpen(true)
    setAiFocusToken(token => token + 1)
  }
  const testSelectedMarkerEvent = useCallback((offsetSec: number) => {
    void jump(selected.timeSec + offsetSec, true)
  }, [jump, selected.timeSec])
  const openBlueprintFromMarker = useCallback((id: string) => {
    setSelectedBlueprintId(id)
    setInspectorTab('blueprints')
    setInspectorPanelOpen(true)
  }, [])

  return <div className="app-shell">
    <header className="topbar">
      <div className="brand"><div className="brand-icon">✳</div><div><strong>AVOIDANCE<span>STUDIO</span></strong><small>탄막 제작 스튜디오</small></div></div>
      <div className="top-divider" />
      <div className="project-access">
        <button className="top-action user-select" onClick={() => setProjectModalMode('user')}>👤 {username || '작업자'}</button>
        <button className="top-action project-select" onClick={() => void openProjectLibrary()}>📂 프로젝트 ({project.title})</button>
        <button className="top-action save-project" onClick={() => void saveProjectNow()} disabled={!storageReady}>💾 저장</button>
        <span className={`save-status ${saveStatus}`}>{saveStatus === 'saving' ? '저장 중...' : saveStatus === 'error' ? '저장 실패' : saveStatus === 'saved' ? '저장됨 ✓' : '저장 대기'}</span>
      </div>
      <div className="top-spacer" />
      <a className="top-action sprite-link" href="/sprite-bundle" target="_blank" rel="noopener noreferrer">스프라이트 합치기 ↗</a>
      <button className="top-action" onClick={() => setSpriteEditorOpen(true)}>🎯 스프라이트 / 마스크</button>
      <button className="top-action" onClick={() => setBackgroundModalOpen(true)} disabled={!backgroundManager}>🖼️ 배경 에셋</button>
      <button className="top-action" onClick={() => jsonFile.current?.click()}><span>↥</span> 불러오기</button>
      <button className="top-action export" onClick={exportProject}><span>↧</span> 내보내기</button>
      <input ref={jsonFile} type="file" accept=".json,application/json" hidden onChange={importProject} />
    </header>

    <div className="workspace">
      <aside className={`ai-sidebar ${aiPanelOpen ? '' : 'collapsed'}`} style={aiPanelOpen ? { width: leftWidth, flexBasis: leftWidth } : undefined}>
        {aiPanelOpen ? <div className="ai-sidebar-header">
          <strong>🤖 AI 디렉터</strong>
          <button type="button" className="panel-collapse-button" aria-label="AI 디렉터 패널 접기"
            title="AI 디렉터 패널 접기" onClick={() => setAiPanelOpen(false)}>◀</button>
        </div> : <button type="button" className="collapsed-panel-tab" aria-label="AI 디렉터 패널 펼치기"
          title="AI 디렉터 패널 펼치기" onClick={() => { setLeftWidth(width => Math.max(280, width)); setAiPanelOpen(true) }}>🤖 AI</button>}
        <div className="ai-panel-content" style={{ display: aiPanelOpen ? 'flex' : 'none' }}>
          <AiDirectorPanel project={project} selected={selected} targetMarkers={targetMarkers} onClearTargets={clearTargetMarkers}
            duration={duration} musicAnalysis={musicAnalysis}
            backgroundAssets={backgroundAssets} handlers={directorHandlers} formatTime={timecode}
            username={username ?? ''} projectId={activeProjectId ?? ''} getAudioFallback={getAudioFallback}
            onPlaceConceptMarkers={placeConceptMarkers} hasAudio={audioInfo.audioDuration > 0}
            focusComposerToken={aiFocusToken} />
        </div>
      </aside>
      <div className="panel-resizer left-resizer" role="separator" aria-label="AI 패널 크기 조절"
        onPointerDown={event => { panelDrag.current = { side: 'left', startX: event.clientX, width: aiPanelOpen ? leftWidth : 38 }; document.body.classList.add('resizing-panels'); event.preventDefault() }} />
      <main className="main-column">
        <div className="section-heading preview-heading"><div><span className="section-icon">◈</span><strong>프리뷰</strong><span className="heading-sub">PREVIEW</span></div><div className="live-tag"><i /> LIVE PREVIEW</div></div>
        <div className="preview-wrap" ref={previewWrap} tabIndex={0}
          onPointerDownCapture={event => event.currentTarget.focus({ preventScroll: true })}>
          <div className="canvas-frame" style={canvasFrameSize}
            onPointerMove={event => {
              const bounds = canvas.current?.getBoundingClientRect()
              if (!bounds || !bounds.width || !bounds.height) return
              cursorWorld.current = {
                x: (event.clientX - bounds.left) * 800 / bounds.width,
                y: (event.clientY - bounds.top) * 608 / bounds.height,
              }
            }}>
            <canvas ref={canvas} width={800} height={608} aria-label="탄막 게임 프리뷰" />
            <BlockCanvasOverlay enabled={inspectorTab === 'blocks' && !playing}
              snap={blockSnap} width={blockSize.width} height={blockSize.height} tilesetId={blockTilesetId}
              tileX={blockTile.x} tileY={blockTile.y} showGrid={blockGridVisible}
              onPaint={paintBlock} onFill={fillBlockRect} />
            {playerDead && <div className="death-shortcuts" role="status">R: 현재 마커 다시 시작 <span>·</span> T: 이어서 진행</div>}
            <div className="canvas-badge"><span /> PLAYFIELD <b>800 × 608</b></div>
            <div className="canvas-status">50 <span>FPS</span></div>
          </div>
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
              <button className="play-button" onClick={() => playing ? pause() : void play()} aria-label={playing ? '일시정지' : '재생'}>{playing ? 'Ⅱ' : '▶'}</button>
              <div className="time-display">
                <span className="transport-time-readout" ref={transportTime}>{timecode(frame / 50)} / {timecode(duration)}</span>
                <span className="transport-frame-readout" ref={transportFrame}>FRAME {String(frame).padStart(5, '0')}</span>
                <span className="active-bullet-readout" ref={activeBulletReadout}>탄막 {bulletCount.toLocaleString()}</span>
              </div>
              <select aria-label="재생 배속" value={rate} onChange={e => void switchRate(Number(e.target.value))}><option value={0.5}>0.5x</option><option value={1}>1.0x</option></select>
            </div>
            <div className="transport-options">
              <button className={`toggle-button ${pauseOnDeath ? 'on' : ''}`} onClick={() => setPauseOnDeath(value => !value)} aria-pressed={pauseOnDeath}><span>⏸</span> 사망 시 정지</button>
              <button className={`toggle-button ${invincible ? 'on' : ''}`} onClick={() => setInvincible(v => !v)} aria-pressed={invincible}><span>◇</span> 무적</button>
              <button className={`toggle-button ${hitboxes ? 'on' : ''}`} onClick={() => setHitboxes(v => !v)} aria-pressed={hitboxes}><span>⊞</span> 히트박스</button>
              <label className="bgm-volume"><span>BGM</span><input aria-label="BGM 볼륨" title="BGM 볼륨" type="range" min={0} max={1} step={0.05} value={bgmVolume} onChange={e => setBgmVolume(Number(e.target.value))} /></label>
              <label className="sfx-volume"><span>SFX</span><input aria-label="효과음 볼륨" type="range" min={0} max={1} step={0.05} value={sfxVolume} onChange={e => setSfxVolume(Number(e.target.value))} /></label>
              <button className={`toggle-button sfx-mute ${sfxMuted ? 'on' : ''}`} onClick={() => setSfxMuted(value => !value)} aria-pressed={sfxMuted} aria-label={sfxMuted ? '효과음 음소거 해제' : '효과음 음소거'}>{sfxMuted ? '🔇' : '🔊'}</button>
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
            emitterSpans={deriveEmitterTimelineSpans(project.markers, duration, project.emitterDefs)}
            current={frame / 50} recentlyAddedMarkerId={recentlyAddedMarkerId}
            isPlaying={playing} engine={engineInstance}
            markers={project.markers} targetMarkerIds={targetMarkers.map(marker => marker.id)}
            selectedId={selectedId}
            revealMarkerId={revealMarkerId}
            revealMarkerRequest={revealMarkerRequest}
            loadStatus={audioLoadStatus} formatTime={timecode} onSeek={t => void jump(t)} onMarker={selectMarker}
            onMarkerDragStart={beginMarkerDrag} onMarkerTimeChange={changeMarkerTime} onMarkerDragEnd={endMarkerDrag}
            onDeleteMarker={id => deleteMarkers([id])} onDeleteRange={deleteMarkers} onMoveRange={moveMarkers}
            onColorRange={updateMarkerColors} range={rangeSelection} onRangeChange={handleRangeChange} onLoopRange={setLoopRange}
            blockSegments={blockSegments} selectedBlockSegmentId={selectedBlockSegmentId}
            onSelectBlockSegment={id => {
              setSelectedBlockSegmentId(id)
              const segment = blockSegments.find(item => item.id === id)
              if (segment && !(blockTimeSec >= segment.startSec && blockTimeSec < segment.endSec)) void jump(segment.startSec)
            }}
            onBlockSegmentChange={updateBlockSegment} />
          <div className="timeline-footer"><span><i /> MARKERS <b>{project.markers.length}</b></span><span className="timeline-hint">휠: 좌우 이동 · Ctrl+휠: 확대/축소 · 드래그 범위 선택 · Space+드래그 패닝</span></div>
        </section>
      </main>
      <div className="panel-resizer right-resizer" role="separator" aria-label="우측 패널 크기 조절"
        onPointerDown={event => { panelDrag.current = { side: 'right', startX: event.clientX, width: inspectorPanelOpen ? rightWidth : 38 }; document.body.classList.add('resizing-panels'); event.preventDefault() }} />
      <aside className={`inspector ${inspectorPanelOpen ? '' : 'collapsed'}`} style={inspectorPanelOpen ? { width: rightWidth, flexBasis: rightWidth } : undefined}>
        {inspectorPanelOpen ? <div className="inspector-header">
          <div className="inspector-tabs">
            <button className={inspectorTab === 'inspector' ? 'active' : ''} onClick={() => setInspectorTab('inspector')}>🎛️ 마커 인스펙터</button>
            <button className={inspectorTab === 'blueprints' ? 'active' : ''} onClick={() => setInspectorTab('blueprints')}>📦 오브젝트</button>
            <button className={inspectorTab === 'blocks' ? 'active' : ''} onClick={() => setInspectorTab('blocks')}>🧱 블럭 배치</button>
          </div>
          <button type="button" className="panel-collapse-button" aria-label="우측 패널 접기"
            title="우측 패널 접기" onClick={() => setInspectorPanelOpen(false)}>▶</button>
        </div> : <button type="button" className="collapsed-panel-tab" aria-label="우측 패널 펼치기"
          title="우측 패널 펼치기" onClick={() => { setRightWidth(width => Math.max(280, width)); setInspectorPanelOpen(true) }}>🎛️ 편집</button>}
        <div className="inspector-content" style={{ display: inspectorPanelOpen ? 'flex' : 'none' }}>
          <div className="inspector-tab-panel" style={{ display: inspectorTab === 'inspector' ? 'flex' : 'none' }}>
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
            <button type="button" className="studio-action-button marker-toolbar-action" title="선택한 마커 복사" onClick={copySelectedMarkers}>복사</button>
            <button type="button" className="studio-action-button marker-toolbar-action" title="복사한 마커 붙여넣기" onClick={pasteCopiedMarkers} disabled={!copiedMarkerCount}>붙여넣기</button>
            <button type="button" className="delete-marker-button" onClick={() => deleteMarkers([selected.id])}
              disabled={selected.timeSec === 0}>🗑️ 마커 삭제</button>
            <button type="button" className="ai-request-button" onClick={focusAiForSelectedMarker}>🤖 AI에게 이 마커 요청</button>
          </div>
          <MarkerEditor marker={selected} markers={project.markers} assets={backgroundAssets}
            blueprints={project.blueprints ?? []} emitterDefs={project.emitterDefs ?? []}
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
              onDelete={deleteBlueprint} onAddObjects={addBlueprints} />
          </div>
          <div className="inspector-tab-panel" style={{ display: inspectorTab === 'blocks' ? 'flex' : 'none' }}>
            <BlockEditorPanel segments={blockSegments} selectedId={selectedBlockSegmentId}
              timeSec={blockTimeSec} onSelect={id => {
                setSelectedBlockSegmentId(id)
                const segment = blockSegments.find(item => item.id === id)
                if (segment) void jump(segment.startSec)
              }}
              onUpdateSegment={updateBlockSegment} onSplit={() => splitBlockSegment(false)}
              onNewEmpty={() => splitBlockSegment(true)}
              onCopyPrevious={copyPreviousBlocks} onClear={clearBlockSegment} onDelete={deleteBlockSegment}
              onFillDefaultArena={fillDefaultArena}
              snap={blockSnap} onSnapChange={setBlockSnap} width={blockSize.width} height={blockSize.height}
              onSizeChange={(width, height) => setBlockSize({ width, height })}
              showGrid={blockGridVisible} onShowGridChange={setBlockGridVisible}
              tilesetId={blockTilesetId} onTilesetChange={setBlockTilesetId}
              tileX={blockTile.x} tileY={blockTile.y} onTileChange={(x, y) => setBlockTile({ x, y })} />
          </div>
        </div>
      </aside>
    </div>
    <footer className="statusbar"><div><span className="status-dot" /> 시스템 정상 <span className="status-separator">|</span> 50 FPS FIXED STEP <span className="status-separator">|</span> {project.bpm} BPM <span className="status-separator">|</span> 방향키: 이동 / Shift: 점프 / Z: 발사 <span className="status-separator">|</span> R / T: 재시작 / 이어서 (사망 시) <span className="status-separator">|</span> Space: 재생/일시정지 · M: 마커 찍기 <span className="status-separator">|</span> Ctrl+← / →: 이전 / 다음 마커 <span className="status-separator">|</span> Ctrl+C / V: 마커 복사/붙여넣기</div><div>AVOIDANCE STUDIO v0.1</div></footer>
    <ToastStack toasts={toasts} onDismiss={dismissToast} />
    {spriteEditorOpen && spriteManager && <SpriteEditorModal manager={spriteManager} onClose={() => setSpriteEditorOpen(false)} onMasksChange={updateSpriteMasks} />}
    {backgroundModalOpen && backgroundManager && <BackgroundAssetModal manager={backgroundManager} onClose={() => setBackgroundModalOpen(false)} />}
    {projectModalMode && <UserProjectModal mode={projectModalMode} username={username} activeProjectId={activeProjectId}
      projects={storedProjects} required={!username} onClose={() => setProjectModalMode(null)} onStart={startWithUser}
      onCreate={createStoredProject} onSelect={chooseStoredProject} onDelete={deleteStoredProject} />}
  </div>
}

export default App
