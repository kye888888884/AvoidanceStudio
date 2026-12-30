import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { SpriteManager, SpriteKey } from '../engine/SpriteManager'

function renderPreview(
  canvas: HTMLCanvasElement,
  key: string,
  manager: SpriteManager | null,
  fillColor: string,
  outlineColor: string,
  rotationDeg: number,
) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.imageSmoothingEnabled = false
  if (key === 'none') return
  const rotation = rotationDeg * Math.PI / 180

  if (manager?.hasSprite(key)) {
    const spriteKey: SpriteKey = key
    const size = manager.getFrameSize(spriteKey)
    if (!size) return
    const mask = manager.getMask(spriteKey)
    const scale = Math.min(40 / size.width, 40 / size.height)
    const originX = mask?.originX ?? size.width / 2
    const originY = mask?.originY ?? size.height / 2
    ctx.save()
    ctx.translate(canvas.width / 2, canvas.height / 2)
    ctx.rotate(rotation)
    manager.drawSprite(ctx, spriteKey, -(size.width / 2 - originX) * scale,
      -(size.height / 2 - originY) * scale, 0,
      { scaleX: scale, scaleY: scale, fillColor, outlineColor })
    ctx.restore()
    return
  }

  const color = fillColor
  ctx.save()
  ctx.translate(canvas.width / 2, canvas.height / 2)
  ctx.rotate(rotation)
  ctx.fillStyle = color
  ctx.strokeStyle = outlineColor
  ctx.lineWidth = 2
  if (key === 'needle') {
    ctx.beginPath()
    ctx.ellipse(0, 0, 19, 5, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
  } else if (key === 'star') {
    ctx.beginPath()
    for (let i = 0; i < 10; i++) {
      const angle = -Math.PI / 2 + i * Math.PI / 5
      const radius = i % 2 === 0 ? 19 : 8
      const x = Math.cos(angle) * radius
      const y = Math.sin(angle) * radius
      if (i === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
  } else if (key === 'block') {
    ctx.fillRect(-14, -14, 28, 28)
    ctx.strokeRect(-14, -14, 28, 28)
  } else {
    ctx.beginPath()
    ctx.arc(0, 0, 14, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
  }
  ctx.restore()
}

export function SpritePicker({
  value, manager, fillColor, outlineColor, rotationDeg = 0, onChange,
}: {
  value: string
  manager: SpriteManager | null
  fillColor: string
  outlineColor: string
  rotationDeg?: number
  onChange: (sprite: string) => void
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const popover = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)
  const [spriteRevision, setSpriteRevision] = useState(0)
  const spriteOptions = manager?.getAvailableSprites() ?? [
    { key: 'cherry', label: 'Cherry' },
    { key: 'none', label: '없음(투명)' },
  ]
  void spriteRevision
  useEffect(() => {
    let active = true
    void manager?.ready.then(() => { if (active) setSpriteRevision(value => value + 1) })
    return () => { active = false }
  }, [manager])
  const current = spriteOptions.find(option => option.key === value) ?? { key: value, label: value || '없음(투명)' }

  useEffect(() => {
    if (!open) return
    const place = () => {
      const rect = trigger.current?.getBoundingClientRect()
      if (!rect) return
      const width = 228
      const height = 150
      setPosition({
        left: Math.max(8, Math.min(window.innerWidth - width - 8, rect.left)),
        top: rect.bottom + height <= window.innerHeight - 8
          ? rect.bottom + 5
          : Math.max(8, rect.top - height - 5),
      })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !trigger.current?.contains(event.target) &&
          !popover.current?.contains(event.target)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  useEffect(() => {
    let active = true
    const draw = () => {
      if (active) {
        const canvas = trigger.current?.querySelector('canvas')
        if (canvas) renderPreview(canvas, current.key, manager, fillColor, outlineColor, rotationDeg)
      }
    }
    if (manager) void manager.ready.then(draw)
    else draw()
    return () => { active = false }
  }, [current.key, manager, fillColor, outlineColor, rotationDeg])

  return <div className="sprite-picker">
    <div className="sprite-picker-current">
      <button type="button" className="sprite-current-preview" ref={trigger}
        aria-label="스프라이트 선택" aria-expanded={open} onClick={() => {
          setPosition(null)
          setOpen(value => !value)
        }}>
        <canvas width={48} height={48} />
      </button>
      <span className="sprite-current-name">{current.label}</span>
      <button type="button" className="sprite-select-button" aria-expanded={open}
        onClick={() => {
          setPosition(null)
          setOpen(value => !value)
        }}>스프라이트 선택 ▾</button>
    </div>
    {open && position && createPortal(<div ref={popover} className="sprite-picker-popover"
      style={{ left: position.left, top: position.top }}>
      <div className="sprite-picker-grid">
        {spriteOptions.map(option => <button type="button" key={option.key}
          className={value === option.key ? 'selected' : ''}
          aria-label={option.label} onClick={() => {
            onChange(option.key)
            setOpen(false)
          }}>
          <span className="sprite-thumb">
            <canvas width={48} height={48} ref={canvas => {
              if (!canvas) return
              const draw = () => renderPreview(canvas, option.key, manager, fillColor, outlineColor, rotationDeg)
              if (manager) void manager.ready.then(draw)
              else draw()
            }} />
          </span>
          <small>{option.label}</small>
        </button>)}
      </div>
    </div>, document.body)}
  </div>
}
