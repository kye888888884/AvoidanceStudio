import { useEffect, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import type { SpriteKey, SpriteManager } from '../engine/SpriteManager'
import type { SpriteMaskConfig } from '../types/timeline'
import './SpriteEditorModal.css'

const sprites: { key: SpriteKey; label: string }[] = [
  { key: 'player_idle', label: '플레이어 대기' },
  { key: 'player_run', label: '플레이어 달리기' },
  { key: 'player_jump', label: '플레이어 점프' },
  { key: 'player_fall', label: '플레이어 낙하' },
  { key: 'cherry', label: 'Cherry' },
  { key: 'blood', label: '피 파티클' },
]

type ToolMode = 'mask' | 'origin'
type Point = { x: number; y: number }
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))
const defaultMask: SpriteMaskConfig = {
  originX: 0, originY: 0, shape: 'rectangle',
  bboxLeft: 0, bboxRight: 1, bboxTop: 0, bboxBottom: 1,
}

export function SpriteEditorModal({ manager, onClose, onMasksChange }: {
  manager: SpriteManager
  onClose: () => void
  onMasksChange: (masks: Record<string, SpriteMaskConfig>) => void
}) {
  const [selected, setSelected] = useState<SpriteKey>('player_idle')
  const [mask, setMask] = useState<SpriteMaskConfig>(() => manager.getMask('player_idle') ?? defaultMask)
  const [mode, setMode] = useState<ToolMode>('mask')
  const [frame, setFrame] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const canvas = useRef<HTMLCanvasElement>(null)
  const dragStart = useRef<Point | null>(null)
  const frameCount = manager.getFrameCount(selected) ?? 1
  const size = manager.getFrameSize(selected)
  const frameWidth = size?.width
  const frameHeight = size?.height
  const zoom = 12

  useEffect(() => {
    let active = true
    void manager.ready.then(() => {
      if (!active) return
      setMask(manager.getMask('player_idle') ?? defaultMask)
      setReady(true)
    })
    return () => { active = false }
  }, [manager])

  useEffect(() => {
    if (!playing) return
    const timer = window.setInterval(() => setFrame(current => (current + 1) % frameCount), 1000 / 8)
    return () => window.clearInterval(timer)
  }, [playing, frameCount])

  useEffect(() => {
    const canvasElement = canvas.current
    if (!canvasElement || !frameWidth || !frameHeight || !ready) return
    const width = Math.max(1, Math.ceil(frameWidth * zoom))
    const height = Math.max(1, Math.ceil(frameHeight * zoom))
    canvasElement.width = width
    canvasElement.height = height
    const ctx = canvasElement.getContext('2d')
    if (!ctx) return
    ctx.imageSmoothingEnabled = false
    ctx.fillStyle = '#171d2d'
    ctx.fillRect(0, 0, width, height)
    manager.drawSprite(ctx, selected, mask.originX * zoom, mask.originY * zoom, frame, {
      scaleX: zoom,
      scaleY: zoom,
    })
    manager.drawMask(ctx, selected, mask.originX * zoom, mask.originY * zoom, {
      scaleX: zoom,
      scaleY: zoom,
      color: '#ff7777',
    })
    ctx.strokeStyle = 'rgba(255,255,255,.16)'
    ctx.lineWidth = 1
    ctx.beginPath()
    for (let x = 0; x <= width; x += zoom) { ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, height) }
    for (let y = 0; y <= height; y += zoom) { ctx.moveTo(0, y + 0.5); ctx.lineTo(width, y + 0.5) }
    ctx.stroke()
    ctx.strokeStyle = '#ffe66b'
    ctx.lineWidth = 2
    ctx.beginPath()
    const originX = mask.originX * zoom + 0.5, originY = mask.originY * zoom + 0.5
    ctx.moveTo(originX - 10, originY); ctx.lineTo(originX + 10, originY)
    ctx.moveTo(originX, originY - 10); ctx.lineTo(originX, originY + 10)
    ctx.stroke()
  }, [manager, selected, mask, frame, ready, frameWidth, frameHeight])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const updateMask = (next: SpriteMaskConfig) => {
    try {
      manager.setMask(selected, next)
      setMask(next)
      setError('')
      onMasksChange(manager.getMasks())
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }

  const pointFromEvent = (event: PointerEvent<HTMLCanvasElement>): Point => {
    const bounds = event.currentTarget.getBoundingClientRect()
    return {
      x: clamp(Math.floor((event.clientX - bounds.left) / bounds.width * event.currentTarget.width / zoom), 0, (size?.width ?? 1) - 1),
      y: clamp(Math.floor((event.clientY - bounds.top) / bounds.height * event.currentTarget.height / zoom), 0, (size?.height ?? 1) - 1),
    }
  }

  const updateFromDrag = (start: Point, end: Point) => {
    updateMask({
      ...mask,
      bboxLeft: Math.min(start.x, end.x),
      bboxRight: Math.max(start.x, end.x) + 1,
      bboxTop: Math.min(start.y, end.y),
      bboxBottom: Math.max(start.y, end.y) + 1,
    })
  }

  const onPointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!size) return
    event.preventDefault()
    const point = pointFromEvent(event)
    event.currentTarget.setPointerCapture(event.pointerId)
    if (mode === 'origin') {
      updateMask({ ...mask, originX: point.x, originY: point.y })
      return
    }
    dragStart.current = point
    updateFromDrag(point, point)
  }

  const onPointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!dragStart.current) return
    updateFromDrag(dragStart.current, pointFromEvent(event))
  }

  const onPointerUp = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!dragStart.current) return
    updateFromDrag(dragStart.current, pointFromEvent(event))
    dragStart.current = null
  }

  const updateNumber = (key: 'originX' | 'originY' | 'bboxLeft' | 'bboxRight' | 'bboxTop' | 'bboxBottom', value: string) => {
    const number = Number(value)
    if (Number.isFinite(number)) updateMask({ ...mask, [key]: number })
  }

  const presetOrigin = (preset: 'top-left' | 'center' | 'bottom-center') => {
    if (!size) return
    const origin = preset === 'top-left'
      ? { originX: 0, originY: 0 }
      : preset === 'center'
        ? { originX: size.width / 2, originY: size.height / 2 }
        : { originX: size.width / 2, originY: size.height }
    updateMask({ ...mask, ...origin })
  }

  const applyPlayerMasks = () => {
    const playerKeys: SpriteKey[] = ['player_idle', 'player_run', 'player_jump', 'player_fall']
    for (const key of playerKeys) manager.setMask(key, mask)
    onMasksChange(manager.getMasks())
  }

  return <div className="sprite-mask-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <section className="sprite-mask-modal" role="dialog" aria-modal="true" aria-labelledby="sprite-mask-title">
      <header className="sprite-mask-header">
        <div><span>🎯</span><div><h2 id="sprite-mask-title">스프라이트 / 마스크</h2><small>SPRITE ORIGIN & COLLISION MASK</small></div></div>
        <button type="button" className="sprite-mask-close" onClick={onClose} aria-label="닫기">×</button>
      </header>
      <div className="sprite-mask-content">
        <nav className="sprite-mask-list" aria-label="스프라이트 선택">
          {sprites.map(item => <button key={item.key} type="button" className={selected === item.key ? 'selected' : ''}
            onClick={() => {
              setSelected(item.key)
              setMask(manager.getMask(item.key) ?? defaultMask)
              setFrame(0)
              setPlaying(false)
            }}>
            <span>{item.label}</span><small>{item.key}</small>
          </button>)}
        </nav>
        <div className="sprite-mask-preview">
          <div className="sprite-mask-preview-title"><strong>{sprites.find(item => item.key === selected)?.label}</strong>
            <span>{size ? `${size.width} × ${size.height}px · ${zoom}×` : '로딩 중'}</span>
          </div>
          <div className="sprite-mask-canvas-wrap">
            {ready && size
              ? <canvas ref={canvas} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
                  onPointerCancel={() => { dragStart.current = null }} aria-label="확대 스프라이트 마스크 편집 캔버스" />
              : <div className="sprite-mask-loading">스프라이트 로드 중…</div>}
          </div>
          <div className="sprite-frame-controls">
            <button type="button" onClick={() => setPlaying(value => !value)}>{playing ? 'Ⅱ 정지' : '▶ 재생'}</button>
            <input aria-label="스프라이트 프레임" type="range" min={0} max={Math.max(0, frameCount - 1)} value={frame}
              onChange={event => setFrame(Number(event.target.value))} />
            <span>FRAME {frame + 1}/{frameCount}</span>
          </div>
          <div className="sprite-tool-switch">
            <button type="button" className={mode === 'mask' ? 'active' : ''} onClick={() => setMode('mask')}>마스크 드래그</button>
            <button type="button" className={mode === 'origin' ? 'active' : ''} onClick={() => setMode('origin')}>원점 클릭</button>
          </div>
          <p className="sprite-mask-help">노란 십자선은 Origin, 빨간 도형은 충돌 Mask입니다. 프레임 안에서 직접 드래그하거나 원점을 지정하세요.</p>
        </div>
        <aside className="sprite-mask-settings">
          <div className="sprite-mask-settings-title">ORIGIN</div>
          <div className="sprite-mask-number-pair">
            <label>Origin X<input type="number" step="0.5" value={mask.originX} onChange={event => updateNumber('originX', event.target.value)} /></label>
            <label>Origin Y<input type="number" step="0.5" value={mask.originY} onChange={event => updateNumber('originY', event.target.value)} /></label>
          </div>
          <div className="sprite-origin-presets">
            <button type="button" onClick={() => presetOrigin('top-left')}>Top-Left</button>
            <button type="button" onClick={() => presetOrigin('center')}>Center</button>
            <button type="button" onClick={() => presetOrigin('bottom-center')}>Bottom-Center</button>
          </div>
          <div className="sprite-mask-settings-title">COLLISION MASK</div>
          <label className="sprite-mask-shape">Shape
            <select value={mask.shape} onChange={event => updateMask({ ...mask, shape: event.target.value as SpriteMaskConfig['shape'] })}>
              <option value="rectangle">rectangle</option><option value="ellipse">ellipse</option><option value="diamond">diamond</option>
            </select>
          </label>
          <div className="sprite-mask-number-pair">
            <label>Left<input type="number" value={mask.bboxLeft} onChange={event => updateNumber('bboxLeft', event.target.value)} /></label>
            <label>Right<input type="number" value={mask.bboxRight} onChange={event => updateNumber('bboxRight', event.target.value)} /></label>
            <label>Top<input type="number" value={mask.bboxTop} onChange={event => updateNumber('bboxTop', event.target.value)} /></label>
            <label>Bottom<input type="number" value={mask.bboxBottom} onChange={event => updateNumber('bboxBottom', event.target.value)} /></label>
          </div>
          <button type="button" className="sprite-mask-wide-button" onClick={() => {
            const fitted = manager.autoFitMask(selected)
            if (fitted) { setMask(fitted); onMasksChange(manager.getMasks()) }
          }}>Auto-Fit (자동 맞춤)</button>
          <button type="button" className="sprite-mask-wide-button player-apply" onClick={applyPlayerMasks}>플레이어 4종 일괄 적용</button>
          {error && <p className="sprite-mask-error" role="alert">{error}</p>}
        </aside>
      </div>
    </section>
  </div>
}
