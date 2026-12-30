import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ClipboardEvent, ChangeEvent, ReactNode } from 'react'
import type { Content, FunctionCall, Part } from '@google/genai'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { avoidanceTools, directorSystemInstruction, runDirectorTools } from '../ai/avoidanceTools'
import type { MusicAnalysis } from '../audio/MusicAnalyzer'
import type { BackgroundAsset } from '../engine/BackgroundManager'
import type { TimelineMarker, TimelineProject } from '../types/timeline'
import { getBlueprintEmitters } from '../types/blueprint'
import { formatTime as formatMarkerTime } from '../utils/time'
import './AiDirectorPanel.css'

interface ToolHandlers {
  updateProjectConcept: (concept: unknown) => unknown
  getOverview: () => unknown
  readMarkers: (markerIds: string[]) => unknown
  upsertBlueprint: (blueprint: unknown) => unknown
  deleteBlueprint: (blueprintId: string) => unknown
  upsertMarkers: (markers: unknown[]) => Promise<unknown>
  deleteMarker: (markerId: string) => unknown
  jumpPreview: (timeSec: number) => Promise<unknown>
  analyzeMusicWindow: (startSec: number, endSec: number) => unknown
}

interface ChatMessage {
  role: 'user' | 'assistant'
  text: string
  badges?: string[]
  quickOptions?: string[]
  quickOptionsUsed?: boolean
}

interface GeminiResponse {
  candidates?: Array<{ content?: Content }>
  usageMetadata?: { totalTokenCount?: number | null } | null
}

interface ReferenceImage {
  data: string
  preview: string
}

interface AiDirectorPanelProps {
  project: TimelineProject
  selected: TimelineMarker
  targetMarkers: TimelineMarker[]
  onClearTargets: () => void
  duration: number
  musicAnalysis: MusicAnalysis | null
  backgroundAssets: BackgroundAsset[]
  handlers: ToolHandlers
  formatTime: (timeSec: number) => string
  username: string
  projectId: string
  getAudioFallback: () => { audioBase64: string; audioMimeType: string } | null
  onPlaceConceptMarkers: () => void
  hasAudio: boolean
  focusComposerToken: number
}

const markdownComponents = {
  strong: ({ children }: { children?: ReactNode }) => <strong className="ai-md-strong">{children}</strong>,
  ul: ({ children }: { children?: ReactNode }) => <ul className="ai-md-list ai-md-ul">{children}</ul>,
  ol: ({ children }: { children?: ReactNode }) => <ol className="ai-md-list ai-md-ol">{children}</ol>,
  p: ({ children }: { children?: ReactNode }) => <p className="ai-md-paragraph">{children}</p>,
  pre: ({ children }: { children?: ReactNode }) => <pre className="ai-md-code-block">{children}</pre>,
  code: ({ children, className }: { children?: ReactNode; className?: string }) =>
    <code className={`ai-md-code ${className ?? ''}`}>{children}</code>,
  table: ({ children }: { children?: ReactNode }) =>
    <div className="ai-md-table-wrap"><table className="ai-md-table">{children}</table></div>,
  a: ({ children, href }: { children?: ReactNode; href?: string }) =>
    <a className="ai-md-link" href={href} target="_blank" rel="noreferrer">{children}</a>,
}

const promptChips = [
  {
    group: '패턴 생성',
    items: [
      { label: '🌀 회전 수축→팽창', prompt: '화면 외곽에서 회전하며 안쪽으로 수축했다가 플레이어 점프 높이만 남기고 다시 바깥으로 퍼지는 원형 탄막 짜줘' },
      { label: '⬆️ 더블점프 유도', prompt: '바닥과 1단 점프 높이를 가로막아 더블점프로만 넘을 수 있는 파도 탄막과 상단 압박 패턴 짜줘' },
      { label: '⏸️ 비트 정지 후 개화', prompt: '음악 비트에 맞춰 정지 탄막 도형을 배치했다가 다음 강박에 색반전·줌 펄스와 함께 일제히 퍼지게 짜줘' },
      { label: '🧱 공중 발판 회피', prompt: '이동·점멸하는 공중 발판 2개를 배치하고, 발판을 밟고 건너가며 피하는 입체 탄막 패턴 짜줘' },
      { label: '🔥 드랍 클라이맥스', prompt: '선택된 구간의 음악 비트와 드랍 타이밍에 맞춰 카메라 회전, 줌 펄스, 고밀도 복합 탄막을 총동원해 짜줘' },
    ],
  },
  {
    group: '플레이테스트 후 감각 튜닝',
    items: [
      { label: '🍃 피할 틈 넓히기', prompt: '방금 만든 패턴의 뼈대는 유지하되 플레이어가 피할 안전 각도와 간격을 25% 넓혀줘' },
      { label: '🐢 탄속 20% 감속', prompt: '기존 패턴 배치는 유지하고 탄막 속도만 전체적으로 20% 낮춰줘' },
      { label: '🔄 회전 방향 반전', prompt: '기존 패턴의 회전·공전 방향을 반대로 뒤집어줘' },
    ],
  },
]

const stripJsonCodeBlocks = (text: string) => text.replace(/```json\b[\s\S]*?```/gi, '').trim()
const conceptChoices = ['A안', 'B안', 'C안']

async function prepareReferenceImage(file: File): Promise<ReferenceImage> {
  if (!file.type.startsWith('image/')) throw new Error('이미지 파일만 첨부할 수 있습니다.')
  const bitmap = await createImageBitmap(file)
  try {
    const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('이미지 축소용 캔버스를 만들 수 없습니다.')
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(
      value => value ? resolve(value) : reject(new Error('JPEG 이미지 변환에 실패했습니다.')),
      'image/jpeg',
      0.82,
    ))
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('이미지 읽기에 실패했습니다.'))
      reader.onerror = () => reject(new Error('이미지 읽기에 실패했습니다.'))
      reader.readAsDataURL(blob)
    })
    return { data: dataUrl.split(',', 2)[1], preview: dataUrl }
  } finally {
    bitmap.close()
  }
}

const parseQuickOptions = (rawText: string) => {
  const text = stripJsonCodeBlocks(rawText)
  const match = /\[\[OPTIONS:\s*([^\]]*)\]\]\s*$/.exec(text)
  if (!match || match.index === undefined) return { text, quickOptions: [] as string[] }

  const quickOptions = match[1]
    .split('|')
    .map(option => option.trim())
    .filter(Boolean)
    .slice(0, 3)
    .map(option => option.slice(0, 25))
  return { text: text.slice(0, match.index).trimEnd(), quickOptions }
}

export function AiDirectorPanel({
  project, selected, targetMarkers, onClearTargets, duration, musicAnalysis, backgroundAssets, handlers, formatTime,
  username, projectId, getAudioFallback, onPlaceConceptMarkers,
  hasAudio, focusComposerToken,
}: AiDirectorPanelProps) {
  const [apiStatus, setApiStatus] = useState<'checking' | 'ready' | 'missing' | 'unavailable'>('checking')
  const [apiStatusMessage, setApiStatusMessage] = useState('')
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [prompt, setPrompt] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [referenceImages, setReferenceImages] = useState<ReferenceImage[]>([])
  const [listening, setListening] = useState(false)
  const scroll = useRef<HTMLDivElement>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const history = useRef<Content[]>([])
  const completedTurns = useRef(0)
  const referenceFile = useRef<HTMLInputElement>(null)
  const activeRequest = useRef<AbortController | null>(null)

  // App remounts this panel on project changes and imports. Stop before the
  // next tool can edit the new project's shared projectRef.
  useLayoutEffect(() => () => { activeRequest.current?.abort() }, [])

  useEffect(() => {
    let active = true
    void fetch('/api/gemini/status')
      .then(async response => {
        if (!response.ok) throw new Error(`상태 확인 실패 (${response.status})`)
        if (!response.headers.get('content-type')?.includes('application/json')) {
          throw new Error('상태 API 대신 웹 페이지가 응답했습니다. Vite/PM2 서버를 재시작해 주세요.')
        }
        const status = await response.json() as { hasServerKey?: unknown }
        if (typeof status.hasServerKey !== 'boolean') throw new Error('상태 API 응답 형식이 올바르지 않습니다.')
        return status
      })
      .then(status => { if (active) setApiStatus(status.hasServerKey ? 'ready' : 'missing') })
      .catch(reason => {
        if (active) {
          setApiStatus('unavailable')
          setApiStatusMessage(reason instanceof Error ? reason.message : String(reason))
        }
      })
    return () => { active = false }
  }, [])

  useEffect(() => { scroll.current?.scrollTo({ top: scroll.current.scrollHeight, behavior: 'smooth' }) }, [messages, busy])
  useEffect(() => {
    if (focusComposerToken > 0) composer.current?.focus()
  }, [focusComposerToken])

  const request = async (
    signal: AbortSignal,
    contents: Content[],
    mode: 'simple' | 'compact',
    includeTools: boolean,
    systemInstruction = directorSystemInstruction,
  ): Promise<GeminiResponse> => {
    if (apiStatus !== 'ready') throw new Error('Gemini 서버 키를 확인할 수 없습니다. Vite/PM2 설정을 확인해 주세요.')
    const response = await fetch('/api/gemini/chat', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents,
        systemInstruction,
        ...(includeTools ? { tools: [{ functionDeclarations: avoidanceTools }] } : {}),
        mode,
      }),
    })
    const result = await response.json() as GeminiResponse & { error?: string }
    signal.throwIfAborted()
    if (!response.ok) throw new Error(result.error || `Gemini 요청 실패 (${response.status})`)
    return result
  }

  const executeTool = async (call: FunctionCall) => {
    const args = call.args ?? {}
    const stringArg = (name: string) => typeof args[name] === 'string' ? args[name] as string : ''
    const numberArg = (name: string) => typeof args[name] === 'number' ? args[name] as number : Number.NaN
    const name = call.name ?? ''
    let output: unknown
    let badge = `⚙️ ${name}`

    switch (name) {
      case 'update_project_concept':
        output = handlers.updateProjectConcept(args)
        badge = '🎨 프로젝트 컨셉 저장'
        break
      case 'get_timeline_overview':
        output = handlers.getOverview()
        badge = '📋 타임라인 조회'
        break
      case 'upsert_blueprint':
        output = handlers.upsertBlueprint(args.blueprint)
        badge = '📦 오브젝트 업데이트'
        break
      case 'delete_blueprint':
        output = handlers.deleteBlueprint(stringArg('blueprintId'))
        badge = `🗑️ 오브젝트 ${stringArg('blueprintId')} 삭제`
        break
      case 'read_markers': {
        const rawIds = args.markerIds
        if (!Array.isArray(rawIds) || rawIds.length === 0 || rawIds.some(id => typeof id !== 'string')) {
          throw new Error(`read_markers.markerIds는 비어 있지 않은 문자열 배열이어야 합니다. 받은 값: ${JSON.stringify(rawIds)}`)
        }
        output = handlers.readMarkers(rawIds)
        badge = `🔎 ${rawIds.length}개 마커 읽음`
        break
      }
      case 'upsert_markers': {
        const rawMarkers = args.markers
        try {
          if (!Array.isArray(rawMarkers)) throw new Error(`upsert_markers.markers는 배열이어야 합니다. 받은 값: ${JSON.stringify(rawMarkers)}`)
          output = await handlers.upsertMarkers(rawMarkers)
          const updated = (output as { markers?: TimelineMarker[] } | null)?.markers ?? []
          const labels = updated.map(marker => {
            const index = project.markers.findIndex(item => item.id === marker.id)
            return index >= 0 ? `M${String(index + 1).padStart(2, '0')}` : marker.id
          })
          const span = labels.length > 1 ? `${labels[0]}~${labels[labels.length - 1]}` : labels[0] ?? ''
          badge = `✏️ ${updated.length}개 마커 일괄 업데이트됨${span ? ` (${span})` : ''}`
        } catch (reason) {
          const message = reason instanceof Error ? reason.message : String(reason)
          output = { error: message, received: rawMarkers, retryable: true }
          badge = '⚠️ 일괄 마커 입력 수정 필요'
        }
        break
      }
      case 'delete_marker':
        output = handlers.deleteMarker(stringArg('markerId'))
        badge = `🗑️ ${stringArg('markerId')} 삭제`
        break
      case 'jump_preview': {
        const timeSec = numberArg('timeSec')
        output = await handlers.jumpPreview(timeSec)
        badge = `⏩ ${formatTime(timeSec)} 이동`
        break
      }
      case 'analyze_music_window':
        output = handlers.analyzeMusicWindow(numberArg('startSec'), numberArg('endSec'))
        badge = '🎼 음악 구간 분석'
        break
      default:
        throw new Error(`알 수 없는 도구입니다: ${name}`)
    }
    return {
      part: { functionResponse: { name, ...(call.id ? { id: call.id } : {}), response: { output } } } satisfies Part,
      badge,
    }
  }

  const send = async (submittedText?: string) => {
    const text = (submittedText ?? prompt).trim() ||
      (referenceImages.length ? '첨부한 레퍼런스 이미지의 분위기와 구도를 참고해 주세요.' : '')
    if ((!text && referenceImages.length === 0) || activeRequest.current || apiStatus !== 'ready') return
    const controller = new AbortController()
    const { signal } = controller
    activeRequest.current = controller
    setPrompt('')
    setError('')
    setBusy(true)
    setMessages(previous => [...previous, { role: 'user', text }])
    try {
      let context = history.current
      if (completedTurns.current >= 8) {
        const summary = await request(signal, [{
          role: 'user',
          parts: [{ text: `Summarize this prior conversation in no more than 5 concise Korean lines. Preserve project decisions and user preferences.\n${JSON.stringify(context)}` }],
        }], 'compact', false, 'Summarize the prior conversation in no more than 5 concise Korean lines. Preserve project decisions and user preferences. Do not execute tools.')
        const summaryText = summary.candidates?.[0]?.content?.parts?.map(part => part.text ?? '').join('\n').trim()
        if (summaryText) context = [{ role: 'user', parts: [{ text: `이전 대화 요약:\n${summaryText}` }] }]
        history.current = context
        completedTurns.current = 0
      }

      const markerIndex = project.markers.findIndex(marker => marker.id === selected.id)
      const previousMarker = markerIndex > 0 ? project.markers[markerIndex - 1] : null
      const musicOverview = musicAnalysis ? {
        bpm: musicAnalysis.bpm,
        beatSec: Number(musicAnalysis.beatSec.toFixed(3)),
        barSec: Number((musicAnalysis.beatSec * 4).toFixed(3)),
        sections: musicAnalysis.sections.map(section => ({
          startSec: Number(section.startSec.toFixed(2)),
          endSec: Number(section.endSec.toFixed(2)),
          kind: section.kind,
          avgEnergy: Number(section.avgEnergy.toFixed(2)),
        })),
        silences: musicAnalysis.silences.slice(0, 20).map(segment => ({
          startSec: Number(segment.startSec.toFixed(2)),
          endSec: Number(segment.endSec.toFixed(2)),
          durationSec: Number(segment.durationSec.toFixed(2)),
        })),
        sustains: musicAnalysis.sustains.slice(0, 20).map(segment => ({
          startSec: Number(segment.startSec.toFixed(2)),
          endSec: Number(segment.endSec.toFixed(2)),
          band: segment.band,
        })),
      } : { status: '분석된 BGM 없음' }
      const availableBackgrounds = backgroundAssets.map(({ id, gmName, filename, width, height }) => ({
        id, gmName, filename, width, height,
      }))
      const targetSummary = targetMarkers.map(marker => {
        const nextMarker = project.markers.find(item => item.timeSec > marker.timeSec)
        const markerIndex = project.markers.findIndex(item => item.id === marker.id)
        return {
          id: marker.id,
          label: `M${String(markerIndex + 1).padStart(2, '0')}`,
          name: marker.name,
          timeSec: marker.timeSec,
          durationSec: Math.max(0, (nextMarker?.timeSec ?? duration) - marker.timeSec),
          eventsSummary: {
            count: marker.events.length,
            events: marker.events,
          },
        }
      })
      const markerTimes = targetMarkers.length ? targetMarkers.map(marker => marker.timeSec) : [selected.timeSec]
      const conceptScenes = project.concept?.scenes
        .filter(scene => markerTimes.some(time => time >= scene.startSec && time < scene.endSec))
        .slice(0, 2)
        .map(({ name, visualImage, playerChoreography, motifNote, intensity }) =>
          ({ name, visualImage, playerChoreography, motifNote, intensity }))
      const conceptContext = project.concept ? {
        title: project.concept.title,
        colorPalette: project.concept.colorPalette,
        allowedSprites: project.concept.allowedSprites,
        forbiddenRules: project.concept.forbiddenRules,
        relevantScenes: conceptScenes ?? [],
      } : null
      const blueprintSummary = (project.blueprints ?? []).map(blueprint => ({
        id: blueprint.id,
        name: blueprint.name,
        kind: blueprint.kind,
        modules: blueprint.modules.map(module => module.type),
        children: blueprint.attachments?.length ?? 0,
      }))
      const usedTags = new Set<string>()
      for (const blueprint of project.blueprints ?? []) {
        for (const emitter of getBlueprintEmitters(blueprint)) {
          if (emitter.bulletTag?.trim()) usedTags.add(emitter.bulletTag.trim())
        }
      }
      for (const marker of project.markers) {
        for (const event of marker.events) {
          const spawn = event.spawn ?? event.params.spawn
          const control = event.control ?? event.params.control
          for (const tag of [spawn?.tag, control?.targetTag, event.params.emitterClass, event.params.bulletClass, event.params.targetClass]) {
            if (typeof tag === 'string' && tag.trim()) usedTags.add(tag.trim())
          }
        }
      }
      const injectedText = [
        `현재 상태 (오브젝트 요약 및 사용 tag):\n${JSON.stringify({ blueprints: blueprintSummary, tags: [...usedTags].sort() })}`,
        `블럭 및 좌표 배치:\n${JSON.stringify({
          blockLayouts: project.blockLayouts?.map(({ id, name }) => ({ id, name })),
          coordinateLayouts: project.coordinateLayouts?.map(({ id, name, points }) => ({ id, name, count: points.length })),
        })}`,
        `현재 선택 마커 (${selected.id}):\n${JSON.stringify(selected, null, 2)}`,
        `직전 마커:\n${previousMarker ? JSON.stringify(previousMarker, null, 2) : '없음'}`,
        `현재 AI 작업 대상 마커 (${targetSummary.length}개, 시간순):\n${targetSummary.length ? JSON.stringify(targetSummary, null, 2) : '선택된 타깃 없음. 전체 타임라인 기준으로 작업하세요.'}`,
        `프로젝트 BPM=${project.bpm}, 총 길이=${duration.toFixed(2)}초`,
        `music_overview:\n${JSON.stringify(musicOverview, null, 2)}`,
        `사용 가능한 배경 에셋(bg_*):\n${JSON.stringify(availableBackgrounds, null, 2)}`,
        ...(conceptContext ? [`현재 확정 프로젝트 컨셉(컴팩트):\n${JSON.stringify(conceptContext)}`] : []),
        `사용자 지시: ${text}`,
      ].join('\n\n')
      const userContent: Content = { role: 'user', parts: [
        { text: injectedText },
        ...referenceImages.map(image => ({ inlineData: { data: image.data, mimeType: 'image/jpeg' } })),
      ] }
      const working: Content[] = [...context, userContent]
      const badges: string[] = []
      let finalText = ''
      const systemInstruction = `${directorSystemInstruction}\n\n현재 사용자 배경 에셋 목록(bg_*): ${JSON.stringify(availableBackgrounds)}`

      for (let step = 0; step < 10; step++) {
        const response = await request(signal, working, 'simple', true, systemInstruction)
        const modelContent = response.candidates?.[0]?.content
        if (!modelContent) throw new Error('Gemini가 응답 내용을 반환하지 않았습니다.')
        working.push(modelContent)
        const parts = modelContent.parts ?? []
        finalText = parts.map(part => part.text ?? '').filter(Boolean).join('\n').trim()
        const calls = parts.flatMap(part => part.functionCall ? [part.functionCall] : [])
        if (!calls.length) break
        const results = await runDirectorTools(calls, executeTool, signal)
        badges.push(...results.map(result => result.badge))
        working.push({ role: 'user', parts: results.map(result => result.part) })
        if (step === 9) finalText = `${finalText}${finalText ? '\n' : ''}도구 실행은 10단계 제한에 도달했습니다.`
      }

      history.current = working
      completedTurns.current++
      const { text: visibleText, quickOptions } = parseQuickOptions(finalText || '요청한 도구를 실행했습니다.')
      setReferenceImages([])
      setMessages(previous => [...previous, {
        role: 'assistant',
        text: visibleText,
        ...(quickOptions.length ? { quickOptions } : {}),
        ...(badges.length ? { badges } : {}),
      }])
    } catch (reason) {
      if (signal.aborted) return
      const message = reason instanceof Error ? reason.message : String(reason)
      setError(message)
      setMessages(previous => [...previous, { role: 'assistant', text: `요청에 실패했습니다: ${message}` }])
    } finally {
      activeRequest.current = null
      if (!signal.aborted) setBusy(false)
    }
  }

  const attachImages = async (files: FileList | File[]) => {
    const images = Array.from(files).filter(file => file.type.startsWith('image/'))
    if (!images.length) return
    try {
      const prepared = await Promise.all(images.slice(0, 4 - referenceImages.length).map(prepareReferenceImage))
      setReferenceImages(current => [...current, ...prepared].slice(0, 4))
      setError('')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }

  const handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(event.clipboardData.items)
      .filter(item => item.type.startsWith('image/'))
      .map(item => item.getAsFile())
      .filter((file): file is File => file !== null)
    if (files.length) {
      event.preventDefault()
      void attachImages(files)
    }
  }

  const handleImageSelection = (event: ChangeEvent<HTMLInputElement>) => {
    if (event.target.files) void attachImages(event.target.files)
    event.target.value = ''
  }

  const listenToConcept = async () => {
    if (activeRequest.current || apiStatus !== 'ready') return
    const controller = new AbortController()
    const { signal } = controller
    activeRequest.current = controller
    setListening(true)
    setError('')
    setMessages(previous => [...previous, { role: 'user', text: '현재 프로젝트의 실제 음원을 듣고 컨셉 시안 3종을 요청합니다.' }])
    try {
      const analysis = musicAnalysis
      const musicSummary = {
        bpm: project.bpm,
        durationSec: Number(duration.toFixed(2)),
        energySections: analysis?.sections.map(section => ({
          startSec: Number(section.startSec.toFixed(2)),
          endSec: Number(section.endSec.toFixed(2)),
          kind: section.kind,
          energy: Number(section.avgEnergy.toFixed(2)),
        })) ?? [],
        silenceBreaks: analysis?.silences.map(({ startSec, endSec }) => ({
          startSec: Number(startSec.toFixed(2)), endSec: Number(endSec.toFixed(2)),
        })) ?? [],
      }
      const fallback = project.bgmFile ? null : getAudioFallback()
      const response = await fetch('/api/gemini/listen-concept', {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId,
          user: username,
          audioFileName: project.bgmFile,
          ...(fallback ?? {}),
          audioMimeType: fallback?.audioMimeType ?? undefined,
          musicSummary,
          userHint: project.concept ? `기존 컨셉 "${project.concept.title}"을 참고해 새로 감상하되, 이전 컨셉과 다른 3개 제안을 주세요.` : undefined,
        }),
      })
      const result = await response.json() as { text?: string; usageMetadata?: GeminiResponse['usageMetadata']; error?: string }
      signal.throwIfAborted()
      if (!response.ok) throw new Error(result.error || `음원 감상 요청 실패 (${response.status})`)
      const text = result.text?.trim()
      if (!text) throw new Error('Gemini가 음원 감상 제안을 반환하지 않았습니다.')
      const tokenCount = result.usageMetadata?.totalTokenCount
      history.current = [
        ...history.current,
        { role: 'user', parts: [{ text: '프로젝트의 실제 음원 감상과 A/B/C 컨셉 시안을 요청했습니다.' }] },
        { role: 'model', parts: [{ text }] },
      ]
      completedTurns.current++
      setMessages(previous => [...previous, {
        role: 'assistant',
        text,
        quickOptions: conceptChoices.map(choice => `${choice}으로 확정·구체화`),
        ...(typeof tokenCount === 'number' ? { badges: [`🎧 실제 음원 감상 · ${tokenCount.toLocaleString()} tokens`] } : { badges: ['🎧 실제 음원 감상'] }),
      }])
    } catch (reason) {
      if (signal.aborted) return
      const message = reason instanceof Error ? reason.message : String(reason)
      setError(message)
      setMessages(previous => [...previous, { role: 'assistant', text: `음원 감상 요청에 실패했습니다: ${message}` }])
    } finally {
      activeRequest.current = null
      if (!signal.aborted) setListening(false)
    }
  }

  const concept = project.concept

  return <div className="ai-director">
    <details className="ai-concept-card" open={!concept}>
      <summary>🎨 프로젝트 컨셉 {concept ? <strong>{concept.title}</strong> : <span>아직 확정된 컨셉이 없습니다</span>}</summary>
      {concept ? <div className="ai-concept-content">
        <p className="ai-concept-impression">{concept.audioImpression}</p>
        <div className="ai-concept-palette">
          {concept.colorPalette.map(color => <i key={color} title={color} style={{ backgroundColor: color }} />)}
          <span>{concept.allowedSprites.join(' · ')}</span>
        </div>
        {concept.forbiddenRules.length > 0 && <p className="ai-concept-forbidden">금지: {concept.forbiddenRules.join(' · ')}</p>}
        <details className="ai-concept-scenes">
          <summary>{concept.scenes.length}개 장면 · 콘티 보기</summary>
          {concept.scenes.map(scene => <div className="ai-concept-scene" key={scene.id}>
            <i style={{ backgroundColor: scene.color }} />
            <div><strong>{formatMarkerTime(scene.startSec, 2)} {scene.name}</strong>
              <span>{scene.visualImage} · {scene.playerChoreography}</span></div>
          </div>)}
        </details>
        <div className="ai-concept-actions">
          <button type="button" onClick={onPlaceConceptMarkers}>📍 콘티대로 마커 자동 배치</button>
          <button type="button" disabled={!hasAudio || listening || busy || apiStatus !== 'ready'} onClick={() => void listenToConcept()}>🎧 다시 감상하기</button>
        </div>
      </div> : <div className="ai-concept-content">
        <p>프로젝트의 실제 음원을 분석해 서로 다른 컨셉 시안과 장면 콘티를 제안합니다.</p>
        <button className="ai-concept-listen" type="button" disabled={!hasAudio || listening || busy || apiStatus !== 'ready'}
          onClick={() => void listenToConcept()}>{listening ? '🎧 음원 감상 중…' : '🎧 곡 듣고 컨셉 시안 3종 받기'}</button>
      </div>}
    </details>
    {apiStatus === 'checking' && <div className="ai-system-note">서버 설정 확인 중…</div>}
    {apiStatus === 'missing' && <div className="ai-system-note ai-server-key-missing" role="status">
      Gemini 서버 키가 설정되지 않았습니다. 서버의 <code>.env</code>에 <code>GEMINI_API_KEY</code>를 설정한 뒤 재시작해 주세요.
    </div>}
    {apiStatus === 'unavailable' && <div className="ai-system-note ai-server-key-missing" role="alert">
      Gemini 상태 API에 연결할 수 없습니다: {apiStatusMessage} 실행 중인 Vite/PM2 서버를 재시작해 주세요.
    </div>}
    <div className="ai-chat-log" ref={scroll} aria-live="polite">
      {!messages.length && <div className="ai-empty">
        <span>✦</span><strong>AI 디렉터와 함께 설계하세요</strong>
        <p>“이 구간에 오망성 탄막과 카메라 회전을 넣어줘”처럼 요청해 보세요.</p>
        <small>선택된 마커와 직전 마커 정보가 자동으로 전달됩니다.</small>
      </div>}
      {messages.map((message, index) => <div key={`${index}-${message.role}`} className={`ai-message ${message.role}`}>
        <div className="ai-message-role">{message.role === 'user' ? 'YOU' : 'AI DIRECTOR'}</div>
        {message.role === 'assistant'
          ? <div className="ai-message-content"><ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>{stripJsonCodeBlocks(message.text)}</ReactMarkdown></div>
          : <p>{message.text}</p>}
        {message.quickOptions?.length ? <div className="ai-quick-options">
          {message.quickOptions.map(option => <button
            className="ai-quick-option"
            key={option}
            type="button"
            disabled={message.quickOptionsUsed || busy || listening || apiStatus !== 'ready'}
            onClick={() => {
              setMessages(previous => previous.map((item, messageIndex) =>
                messageIndex === index ? { ...item, quickOptionsUsed: true } : item))
              const choice = option.match(/^[ABC]안/)?.[0]
              void send(choice
                ? `${choice}을 프로젝트 컨셉으로 확정·구체화해 주세요. 제안한 곡 감상과 장면 흐름을 보존하면서 ProjectConcept 전체를 구성하고 update_project_concept 도구로 저장하세요.`
                : option)
            }}
          >{option}</button>)}
        </div> : null}
        {message.badges?.map((badge, badgeIndex) => <span className="ai-tool-badge" key={`${badge}-${badgeIndex}`}>{badge}</span>)}
      </div>)}
      {busy && <div className="ai-working">타임라인을 분석하고 있습니다<span>…</span></div>}
    </div>
    {error && <div className="ai-error" role="alert">{error}</div>}
    <div className="ai-target-status" role="status">
      <strong>🎯 선택된 마커</strong>
      {targetMarkers.length === 0 && <span className="ai-target-empty">대상 없음 (전체 타임라인 기준)</span>}
      {targetMarkers.length === 1 && (() => {
        const marker = targetMarkers[0]
        const index = project.markers.findIndex(item => item.id === marker.id)
        const label = `M${String(index + 1).padStart(2, '0')}`
        return <span className="ai-target-single" title={marker.name}>
          <i style={{ backgroundColor: marker.color ?? '#38bdf8' }} />
          대상: {label} · {formatMarkerTime(marker.timeSec, 2)}
        </span>
      })()}
      {targetMarkers.length > 1 && <>
        <div className="ai-target-chip-list">
          {targetMarkers.map(marker => {
            const index = project.markers.findIndex(item => item.id === marker.id)
            const label = `M${String(index + 1).padStart(2, '0')}`
            return <span className="ai-target-chip" key={marker.id} title={marker.name}>
              <i style={{ backgroundColor: marker.color ?? '#38bdf8' }} />
              {label} ({formatMarkerTime(marker.timeSec, 0)})
            </span>
          })}
        </div>
        <button className="ai-target-clear" type="button" onClick={onClearTargets}>선택 해제</button>
      </>}
    </div>
    <div className="ai-prompt-chips" aria-label="빠른 패턴 및 감각 튜닝">
      {promptChips.map(group => <div className="ai-prompt-chip-group" key={group.group}>
        <span className="ai-prompt-chip-heading">{group.group}</span>
        <div className="ai-prompt-chip-list">
          {group.items.map(item => <div className="ai-prompt-chip" key={item.label}>
            <button type="button" className="ai-prompt-chip-edit" title="입력창에 프롬프트 채우기"
              disabled={busy || apiStatus !== 'ready'} onClick={() => setPrompt(item.prompt)}>{item.label}</button>
            <button type="button" className="ai-prompt-chip-send" title="즉시 전송"
              aria-label={`${item.label} 즉시 전송`} disabled={busy || apiStatus !== 'ready'}
              onClick={() => { void send(item.prompt) }}>⚡</button>
          </div>)}
        </div>
      </div>)}
    </div>
    <form className="ai-compose" onSubmit={event => { event.preventDefault(); void send() }}>
      <input ref={referenceFile} type="file" accept="image/*" multiple hidden onChange={handleImageSelection} />
      <textarea ref={composer} aria-label="AI 디렉터 지시" value={prompt} onChange={event => setPrompt(event.target.value)}
        onPaste={handlePaste}
        onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void send() } }}
        placeholder="마커 수정 지시를 입력하세요…" disabled={busy || apiStatus !== 'ready'} />
      <div className="ai-compose-actions">
        <button type="button" aria-label="레퍼런스 이미지 첨부" title="레퍼런스 이미지 첨부"
          disabled={busy || apiStatus !== 'ready' || referenceImages.length >= 4}
          onClick={() => referenceFile.current?.click()}>📎</button>
        <button type="submit" disabled={busy || listening || (!prompt.trim() && referenceImages.length === 0) || apiStatus !== 'ready'}>전송 ↗</button>
      </div>
      {referenceImages.length > 0 && <div className="ai-image-previews">
        {referenceImages.map((image, index) => <div key={`${index}-${image.preview}`}>
          <img src={image.preview} alt={`첨부 이미지 ${index + 1}`} />
          <button type="button" aria-label={`이미지 ${index + 1} 삭제`} onClick={() =>
            setReferenceImages(current => current.filter((_, itemIndex) => itemIndex !== index))}>×</button>
        </div>)}
      </div>}
    </form>
  </div>
}
