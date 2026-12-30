import { useCallback, useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import './FloatingWindow.css'

interface Props {
  title: string
  isOpen: boolean
  onClose: () => void
  initialPosition?: { x: number; y: number }
  zIndex: number
  onFocus: () => void
  width?: number
  children: ReactNode
}

export function FloatingWindow({
  title, isOpen, onClose, initialPosition, zIndex, onFocus, width = 840, children,
}: Props) {
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; left: number; top: number } | null>(null)
  const [position, setPosition] = useState(() => ({
    x: Math.max(8, Math.min(initialPosition?.x ?? 180, window.innerWidth - width - 8)),
    y: Math.max(8, Math.min(initialPosition?.y ?? 80, window.innerHeight - 120)),
  }))

  const clampPosition = useCallback((x: number, y: number) => ({
    x: Math.max(8, Math.min(x, window.innerWidth - width - 8)),
    y: Math.max(8, Math.min(y, window.innerHeight - 80)),
  }), [width])

  useEffect(() => {
    if (!isOpen) return
    const resize = () => setPosition(current => clampPosition(current.x, current.y))
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [isOpen, clampPosition])

  if (!isOpen || typeof document === 'undefined') return null

  const visible = clampPosition(position.x, position.y)
  const beginDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    onFocus()
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      left: visible.x,
      top: visible.y,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const moveDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const next = clampPosition(drag.left + event.clientX - drag.startX, drag.top + event.clientY - drag.startY)
    setPosition(next)
  }
  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null
  }

  return createPortal(<div className="floating-window-layer" style={{ zIndex, pointerEvents: 'none' }}
    onPointerDownCapture={onFocus}>
    <section className="floating-window" style={{ left: visible.x, top: visible.y, width }}
      role="dialog" aria-label={title}>
      <div className="floating-window-titlebar"
        onPointerDown={beginDrag} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}>
        <strong>{title}</strong>
        <button type="button" aria-label="닫기" onPointerDown={event => event.stopPropagation()} onClick={onClose}>✕</button>
      </div>
      {children}
    </section>
  </div>, document.body)
}
