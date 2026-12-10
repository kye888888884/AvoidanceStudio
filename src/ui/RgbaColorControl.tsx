import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { parseRgba, toHexColor, toRgbaString } from '../utils/color'

const presets = [
  { label: '빨강', value: '#EF4444' },
  { label: '주황', value: '#F97316' },
  { label: '노랑', value: '#EAB308' },
  { label: '초록', value: '#22C55E' },
  { label: '파랑', value: '#3B82F6' },
  { label: '남색', value: '#3730A3' },
  { label: '보라', value: '#A855F7' },
  { label: '흰색', value: '#FFFFFF' },
  { label: '검정', value: '#000000' },
  { label: '갈색', value: '#8B5A2B' },
  { label: '회색', value: '#9CA3AF' },
]

export function RgbaColorControl({ label, value, onChange }: {
  label: string
  value: string
  onChange: (value: string) => void
}) {
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const popover = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)
  const parsed = parseRgba(value) ?? { r: 239, g: 68, b: 68, a: 1 }
  const setColor = (color: typeof parsed) => onChange(toRgbaString(color))

  useLayoutEffect(() => {
    if (!open) return
    const placePopover = () => {
      const rect = trigger.current?.getBoundingClientRect()
      if (!rect) return
      const width = 214
      const height = 180
      const left = Math.max(8, Math.min(window.innerWidth - width - 8, rect.right - width))
      const below = rect.bottom + 5
      const top = below + height <= window.innerHeight - 8
        ? below
        : Math.max(8, rect.top - height - 5)
      setPosition({ left, top })
    }
    placePopover()
    window.addEventListener('resize', placePopover)
    window.addEventListener('scroll', placePopover, true)
    return () => {
      window.removeEventListener('resize', placePopover)
      window.removeEventListener('scroll', placePopover, true)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node &&
          !root.current?.contains(event.target) &&
          !popover.current?.contains(event.target)) setOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [open])

  return <div className="rgba-color-control" ref={root}>
    <button ref={trigger} type="button" className="rgba-color-trigger" aria-expanded={open}
      onClick={() => { setPosition(null); setOpen(current => !current) }}>
      <span className="rgba-color-swatch">
        <span className="rgba-color-swatch-checker" />
        <span className="rgba-color-swatch-color" style={{ backgroundColor: toRgbaString(parsed) }} />
      </span>
      <span>{label}</span>
    </button>
    {open && position && createPortal(<div ref={popover} className="rgba-color-popover"
      style={{ left: position.left, top: position.top }}>
      <label className="rgba-color-picker">
        <span>색상</span>
        <input aria-label={`${label} RGB 색상`} type="color" value={toHexColor(parsed)}
          onChange={event => {
            const rgb = parseRgba(event.target.value)
            if (rgb) setColor({ ...rgb, a: parsed.a })
          }} />
      </label>
      <label className="rgba-alpha-control">
        <span>투명도 <output>{Math.round(parsed.a * 100)}%</output></span>
        <input aria-label={`${label} 투명도`} type="range" min="0" max="1" step="0.01"
          value={parsed.a} onChange={event => setColor({ ...parsed, a: Number(event.target.value) })} />
      </label>
      <div className="rgba-color-presets">
        {presets.map(preset => <button type="button" key={preset.label} title={preset.label}
          aria-label={`${label} ${preset.label}`} style={{ backgroundColor: preset.value }}
          onClick={() => {
            const rgb = parseRgba(preset.value)
            if (rgb) setColor({ ...rgb, a: parsed.a === 0 ? 1 : parsed.a })
          }} />)}
      </div>
    </div>, document.body)}
  </div>
}
