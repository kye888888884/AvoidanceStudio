import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import type { CoordinateLayoutAsset, CoordinatePoint } from '../types/blueprint'
import { CommitNumberInput, CommitTextInput } from './components/CommitInputs'
import { FloatingWindow } from './FloatingWindow'
import './CoordinateLayout.css'

interface Props {
  layout: CoordinateLayoutAsset
  isOpen: boolean
  onClose: () => void
  zIndex: number
  onFocus: () => void
  onUpdateLayout: (layout: CoordinateLayoutAsset, recordHistory?: boolean) => void
}

interface Gesture {
  pointerId: number
  before: CoordinatePoint[]
  pointId: string | null
  changed: boolean
  moved: boolean
  brush: boolean
}

export function CoordinateLayoutWindow({
  layout, isOpen, onClose, zIndex, onFocus, onUpdateLayout,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const gestureRef = useRef<Gesture | null>(null)
  const isRightErasingRef = useRef(false)
  const rightEraseBeforeRef = useRef<CoordinatePoint[]>([])
  const rightEraseChangedRef = useRef(false)
  const pointsRef = useRef<CoordinatePoint[]>(layout.points)
  // Mirror only an active pointer gesture. Otherwise the project is the
  // source of truth, including edits from the main editor's undo stack.
  const [draft, setDraft] = useState<CoordinatePoint[] | null>(null)
  const points = draft ?? layout.points
  const [gridVisible, setGridVisible] = useState(true)
  const [hoverId, setHoverId] = useState<string | null>(null)
  const [dragId, setDragId] = useState<string | null>(null)
  const [mouse, setMouse] = useState({ dx: 0, dy: 0 })
  const [ghost, setGhost] = useState<{ dx: number; dy: number; visible: boolean }>({ dx: 0, dy: 0, visible: false })
  const windowActiveRef = useRef(false)
  const [past, setPast] = useState<CoordinatePoint[][]>([])
  const [future, setFuture] = useState<CoordinatePoint[][]>([])

  useLayoutEffect(() => {
    pointsRef.current = points
  }, [points])

  const clonePoints = (items: CoordinatePoint[]) => items.map(point => ({ ...point }))

  const commitPoints = (next: CoordinatePoint[], before?: CoordinatePoint[]) => {
    pointsRef.current = next
    setDraft(null)
    onUpdateLayout({ ...layout, points: next.map(point => ({ ...point })) }, false)
    if (before) {
      setPast(current => [...current.slice(-49), clonePoints(before)])
      setFuture([])
    }
  }

  const undo = () => {
    if (!past.length) return
    const previous = past[past.length - 1]
    setPast(current => current.slice(0, -1))
    setFuture(current => [...current, clonePoints(points)])
    commitPoints(clonePoints(previous))
  }

  const redo = () => {
    if (!future.length) return
    const next = future[future.length - 1]
    setFuture(current => current.slice(0, -1))
    setPast(current => [...current.slice(-49), clonePoints(points)])
    commitPoints(clonePoints(next))
  }

  const applyHistory = useEffectEvent((forward: boolean) => {
    if (gestureRef.current || isRightErasingRef.current) return
    if (forward) redo()
    else undo()
  })

  useEffect(() => {
    if (!isOpen) return
    const handler = (event: KeyboardEvent) => {
      if (!windowActiveRef.current) return
      if (!event.ctrlKey && !event.metaKey) return
      const active = document.activeElement
      if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement ||
          active instanceof HTMLSelectElement || (active instanceof HTMLElement && active.isContentEditable)) return
      if (event.code === 'KeyZ') {
        event.preventDefault()
        event.stopImmediatePropagation()
        applyHistory(event.shiftKey)
      } else if (event.code === 'KeyY') {
        event.preventDefault()
        event.stopImmediatePropagation()
        applyHistory(true)
      }
    }
    window.addEventListener('keydown', handler, true)
    const trackFocus = (event: Event) => {
      windowActiveRef.current = event.target instanceof Element
        ? Boolean(event.target.closest('.coordinate-layout-window'))
        : false
    }
    document.addEventListener('pointerdown', trackFocus, true)
    document.addEventListener('focusin', trackFocus, true)
    return () => {
      window.removeEventListener('keydown', handler, true)
      document.removeEventListener('pointerdown', trackFocus, true)
      document.removeEventListener('focusin', trackFocus, true)
    }
  }, [isOpen])

  const draw = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, 800, 608)
    ctx.fillStyle = '#0d1420'
    ctx.fillRect(0, 0, 800, 608)

    if (gridVisible) {
      ctx.lineWidth = 1
      ctx.strokeStyle = 'rgba(130, 155, 180, .18)'
      ctx.beginPath()
      for (let x = 400; x <= 800; x += layout.gridX) {
        ctx.moveTo(x + .5, 0)
        ctx.lineTo(x + .5, 608)
      }
      for (let x = 400 - layout.gridX; x >= 0; x -= layout.gridX) {
        ctx.moveTo(x + .5, 0)
        ctx.lineTo(x + .5, 608)
      }
      for (let y = 304; y <= 608; y += layout.gridY) {
        ctx.moveTo(0, y + .5)
        ctx.lineTo(800, y + .5)
      }
      for (let y = 304 - layout.gridY; y >= 0; y -= layout.gridY) {
        ctx.moveTo(0, y + .5)
        ctx.lineTo(800, y + .5)
      }
      ctx.stroke()
      ctx.strokeStyle = 'rgba(136, 230, 204, .72)'
      ctx.beginPath()
      ctx.moveTo(400.5, 0)
      ctx.lineTo(400.5, 608)
      ctx.moveTo(0, 304.5)
      ctx.lineTo(800, 304.5)
      ctx.stroke()
    }

    ctx.strokeStyle = '#95ead7'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(400 - 7, 304)
    ctx.lineTo(400 + 7, 304)
    ctx.moveTo(400, 304 - 7)
    ctx.lineTo(400, 304 + 7)
    ctx.stroke()
    ctx.fillStyle = '#95ead7'
    ctx.fillRect(397, 301, 6, 6)

    if (ghost.visible && !dragId) {
      const ghostX = 400 + ghost.dx
      const ghostY = 304 + ghost.dy
      ctx.beginPath()
      ctx.arc(ghostX, ghostY, 7, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(56, 189, 248, 0.45)'
      ctx.fill()
      ctx.setLineDash([3, 3])
      ctx.lineWidth = 1
      ctx.strokeStyle = '#38bdf8'
      ctx.stroke()
      ctx.setLineDash([])
      ctx.font = '10px DM Mono, monospace'
      ctx.fillStyle = '#d7f3ff'
      ctx.fillText(`(${ghost.dx}, ${ghost.dy})`, ghostX + 10, ghostY - 10)
    }

    ctx.imageSmoothingEnabled = false
    for (const point of points) {
      const x = 400 + point.dx
      const y = 304 + point.dy
      const active = hoverId === point.id || dragId === point.id
      ctx.beginPath()
      ctx.arc(x, y, active ? 8 : 6, 0, Math.PI * 2)
      ctx.fillStyle = active ? '#e7fff8' : '#74d7c1'
      ctx.fill()
      ctx.lineWidth = active ? 3 : 2
      ctx.strokeStyle = active ? '#55a897' : '#d0fff4'
      ctx.stroke()
    }
  }

  useEffect(draw, [points, layout.gridX, layout.gridY, gridVisible, hoverId, dragId, ghost])

  const canvasPosition = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect()
    return {
      pointerX: (event.clientX - bounds.left) * 800 / bounds.width,
      pointerY: (event.clientY - bounds.top) * 608 / bounds.height,
    }
  }

  const snappedTarget = (rawDx: number, rawDy: number, altKey: boolean) => ({
    targetDx: altKey ? Math.round(rawDx) : Math.round(rawDx / layout.gridX) * layout.gridX,
    targetDy: altKey ? Math.round(rawDy) : Math.round(rawDy / layout.gridY) * layout.gridY,
  })

  const pointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const { pointerX, pointerY } = canvasPosition(event)
    const rawDx = pointerX - 400
    const rawDy = pointerY - 304
    setMouse({ dx: Math.round(rawDx), dy: Math.round(rawDy) })
    const target = snappedTarget(rawDx, rawDy, event.altKey)
    setGhost({ dx: target.targetDx, dy: target.targetDy, visible: !gestureRef.current })
    if (isRightErasingRef.current && (event.buttons & 2) !== 0) {
      const eraseRadius = Math.max(10, Math.min(layout.gridX, layout.gridY) * 0.5)
      const next = pointsRef.current.filter(point =>
        Math.hypot(point.dx - rawDx, point.dy - rawDy) > eraseRadius)
      if (next.length !== pointsRef.current.length) {
        rightEraseChangedRef.current = true
        pointsRef.current = next
        setDraft(next)
        setHoverId(null)
      }
      setGhost(current => ({ ...current, visible: false }))
      return
    }
    const gesture = gestureRef.current
    if (gesture && gesture.pointerId === event.pointerId) {
      if (gesture.brush) {
        const duplicate = pointsRef.current.some(point =>
          point.dx === target.targetDx && point.dy === target.targetDy)
        if (!duplicate) {
          const next = [...pointsRef.current, {
            id: `coord-${crypto.randomUUID()}`,
            dx: target.targetDx,
            dy: target.targetDy,
          }]
          pointsRef.current = next
          gesture.changed = true
          gesture.moved = true
          setDraft(next)
        }
        setGhost({ dx: target.targetDx, dy: target.targetDy, visible: false })
        return
      }
      if (gesture.pointId) {
        const { targetDx, targetDy } = snappedTarget(rawDx, rawDy, event.altKey)
        const next = pointsRef.current.map(point => point.id === gesture.pointId
          ? { ...point, dx: targetDx, dy: targetDy }
          : point)
        const changed = JSON.stringify(next) !== JSON.stringify(gesture.before)
        gesture.changed = changed
        gesture.moved = true
        pointsRef.current = next
        setDraft(next)
        setDragId(gesture.pointId)
      }
      return
    }
    const hit = points.find(point => Math.hypot(point.dx - rawDx, point.dy - rawDy) <= 9)
    setHoverId(hit?.id ?? null)
  }

  const pointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.button === 2) {
      event.preventDefault()
      onFocus()
      isRightErasingRef.current = true
      rightEraseBeforeRef.current = clonePoints(pointsRef.current)
      rightEraseChangedRef.current = false
      event.currentTarget.setPointerCapture(event.pointerId)
      const { pointerX, pointerY } = canvasPosition(event)
      const rawDx = pointerX - 400
      const rawDy = pointerY - 304
      const eraseRadius = Math.max(10, Math.min(layout.gridX, layout.gridY) * 0.5)
      const next = pointsRef.current.filter(point =>
        Math.hypot(point.dx - rawDx, point.dy - rawDy) > eraseRadius)
      if (next.length !== pointsRef.current.length) {
        rightEraseChangedRef.current = true
        pointsRef.current = next
        setDraft(next)
      }
      return
    }
    if (event.button !== 0) return
    event.preventDefault()
    onFocus()
    const { pointerX, pointerY } = canvasPosition(event)
    const rawDx = pointerX - 400
    const rawDy = pointerY - 304
    const hit = points.find(point => Math.hypot(point.dx - rawDx, point.dy - rawDy) <= 9)
    const { targetDx, targetDy } = snappedTarget(rawDx, rawDy, event.altKey)
    if (event.shiftKey) {
      const before = clonePoints(points)
      let next = clonePoints(points)
      if (!next.some(point => point.dx === targetDx && point.dy === targetDy)) {
        next = [...next, { id: `coord-${crypto.randomUUID()}`, dx: targetDx, dy: targetDy }]
        pointsRef.current = next
        setDraft(next)
      }
      gestureRef.current = {
        pointerId: event.pointerId,
        before,
        pointId: null,
        changed: JSON.stringify(next) !== JSON.stringify(points),
        moved: true,
        brush: true,
      }
      setDragId(null)
      setGhost({ dx: targetDx, dy: targetDy, visible: false })
      event.currentTarget.setPointerCapture(event.pointerId)
      return
    }
    let pointId = hit?.id ?? null
    let next = clonePoints(points)
    if (!pointId) {
      const duplicate = points.find(point => point.dx === targetDx && point.dy === targetDy)
      if (duplicate) pointId = duplicate.id
      else {
        pointId = `coord-${crypto.randomUUID()}`
        next = [...next, { id: pointId, dx: targetDx, dy: targetDy }]
        pointsRef.current = next
        setDraft(next)
      }
    }
    gestureRef.current = {
      pointerId: event.pointerId,
      before: clonePoints(points),
      pointId,
      changed: JSON.stringify(next) !== JSON.stringify(points),
      moved: false,
      brush: false,
    }
    setDragId(pointId)
    setHoverId(pointId)
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const pointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (isRightErasingRef.current) {
      setDraft(null)
      if (rightEraseChangedRef.current) {
        setPast(current => [...current.slice(-49), clonePoints(rightEraseBeforeRef.current)])
        setFuture([])
        onUpdateLayout({
          ...layout,
          points: pointsRef.current.map(point => ({ ...point })),
        }, false)
      }
      isRightErasingRef.current = false
      rightEraseChangedRef.current = false
      rightEraseBeforeRef.current = []
      return
    }
    const gesture = gestureRef.current
    if (!gesture || gesture.pointerId !== event.pointerId) return
    setDraft(null)
    if (gesture.changed || gesture.moved) {
      setPast(current => [...current.slice(-49), clonePoints(gesture.before)])
      setFuture([])
      onUpdateLayout({ ...layout, points: pointsRef.current.map(point => ({ ...point })) }, false)
    }
    gestureRef.current = null
    setDragId(null)
  }

  const clearAll = () => {
    if (!points.length) return
    commitPoints([], clonePoints(points))
  }

  return <FloatingWindow title={`좌표 배치 · ${layout.name}`} isOpen={isOpen} onClose={onClose}
    initialPosition={{ x: 140, y: 44 }} zIndex={zIndex} onFocus={onFocus} width={840}>
    <div className="coordinate-layout-window" tabIndex={-1}
      onPointerDown={event => {
        windowActiveRef.current = true
        event.currentTarget.focus({ preventScroll: true })
      }}>
      <div className="coordinate-layout-toolbar">
        <CommitTextInput aria-label="좌표 배치 이름" value={layout.name}
          onCommit={name => onUpdateLayout({ ...layout, name: name.trim() || '새 좌표 배치' })} />
        <label>격자 X
          <CommitNumberInput min={4} max={200} step={1} required
            value={layout.gridX}
            onCommit={value => onUpdateLayout({ ...layout, gridX: Math.max(4, Math.min(200, Math.round(value))) })} />
        </label>
        <label>격자 Y
          <CommitNumberInput min={4} max={200} step={1} required
            value={layout.gridY}
            onCommit={value => onUpdateLayout({ ...layout, gridY: Math.max(4, Math.min(200, Math.round(value))) })} />
        </label>
        <label className="coordinate-grid-toggle"><input type="checkbox" checked={gridVisible}
          onChange={event => setGridVisible(event.target.checked)} /> 격자 표시</label>
        <button type="button" onClick={undo} disabled={!past.length}>↶ 실행 취소</button>
        <button type="button" onClick={redo} disabled={!future.length}>↷ 다시 실행</button>
        <button type="button" onClick={clearAll} disabled={!points.length}>전체 비우기</button>
      </div>
      <canvas ref={canvasRef} width={800} height={608}
        className="coordinate-layout-canvas"
        onPointerMove={pointerMove} onPointerLeave={() => {
          setHoverId(null)
          setGhost(current => ({ ...current, visible: false }))
        }}
        onPointerDown={pointerDown} onPointerUp={pointerUp} onPointerCancel={pointerUp}
        onContextMenu={event => event.preventDefault()}
        aria-label="좌표 배치 시뮬레이션 캔버스" />
      <div className="coordinate-layout-status">
        <span>마우스 ({mouse.dx}, {mouse.dy})</span>
        <span>Alt: 자유 배치 / 좌클릭·드래그: 생성·이동 / 우클릭: 삭제</span>
      </div>
    </div>
  </FloatingWindow>
}
