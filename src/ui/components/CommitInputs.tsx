import { useEffect, useRef, useState } from 'react'
import type { InputHTMLAttributes } from 'react'
import type { NumberOrRange } from '../../types/randomRange'
import { getPreviewNumber, isNumberRange } from '../../types/randomRange'
import './CommitInputs.css'

type CommitNumberInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onBlur'> & {
  value: number
  onCommit: (value: number) => void
}

type CommitTextInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onBlur'> & {
  value: string
  onCommit: (value: string) => void
}

export function CommitTextInput({ value, onCommit, ...props }: CommitTextInputProps) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const commit = () => {
    if (draft !== value) onCommit(draft)
  }
  return <input {...props} type="text" value={draft}
    onChange={event => setDraft(event.target.value)} onBlur={commit}
    onKeyDown={event => {
      if (event.key === 'Enter') event.currentTarget.blur()
      if (event.key === 'Escape') setDraft(value)
    }} />
}

export function CommitNumberInput({ value, onCommit, ...props }: CommitNumberInputProps) {
  const [draft, setDraft] = useState(String(value))
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => setDraft(String(value)), [value])
  const commit = () => {
    const parsed = Number(draft)
    if (draft.trim() === '' || !Number.isFinite(parsed) || !inputRef.current?.checkValidity()) {
      inputRef.current?.reportValidity()
      setDraft(String(value))
      return
    }
    if (parsed !== value) onCommit(parsed)
  }
  return <input {...props} ref={inputRef} type="number" value={draft}
    onChange={event => setDraft(event.target.value)} onBlur={commit}
    onKeyDown={event => {
      if (event.key === 'Enter') event.currentTarget.blur()
      if (event.key === 'Escape') setDraft(String(value))
    }} />
}

interface RandomizableNumberInputProps {
  label: string
  value: NumberOrRange | undefined
  defaultValue: number
  onCommit: (next: NumberOrRange) => void
  min?: number
  max?: number
  step?: number
  integer?: boolean
  unit?: string
}

export function RandomizableNumberInput({
  label, value, defaultValue, onCommit, min, max, step = 1, integer, unit,
}: RandomizableNumberInputProps) {
  const random = isNumberRange(value)
  const preview = getPreviewNumber(value, defaultValue)
  const [minDraft, setMinDraft] = useState(random ? String(value.min) : String(preview))
  const [maxDraft, setMaxDraft] = useState(random ? String(value.max) : String(preview))
  useEffect(() => {
    const currentIsRange = isNumberRange(value)
    setMinDraft(currentIsRange ? String(value.min) : String(getPreviewNumber(value, defaultValue)))
    setMaxDraft(currentIsRange ? String(value.max) : String(getPreviewNumber(value, defaultValue)))
  }, [value, defaultValue])
  const common = { min, max, step: integer ? 1 : step, required: true }
  return <div className="randomizable-number-input">
    <div className="randomizable-number-label">
      <span>{label}{unit ? ` (${unit})` : ''}</span>
      <label title="값을 결정론적 랜덤 범위로 설정">
        <input type="checkbox" checked={random} onChange={event => {
          if (event.target.checked) {
            const current = getPreviewNumber(value, defaultValue)
            setMinDraft(String(current))
            setMaxDraft(String(current))
            onCommit({ min: current, max: current })
          } else {
            onCommit(random ? value.min : defaultValue)
          }
        }} /> 🎲 랜덤
      </label>
    </div>
    {random
      ? <div className="randomizable-number-range">
        <CommitNumberInput aria-label={`${label} 최솟값`} placeholder="최소" value={Number(minDraft)}
          onCommit={next => {
            const lo = Math.min(next, Number(maxDraft))
            const hi = Math.max(next, Number(maxDraft))
            setMinDraft(String(lo))
            setMaxDraft(String(hi))
            onCommit({ min: lo, max: hi })
          }} {...common} />
        <span>~</span>
        <CommitNumberInput aria-label={`${label} 최댓값`} placeholder="최대" value={Number(maxDraft)}
          onCommit={next => {
            const lo = Math.min(Number(minDraft), next)
            const hi = Math.max(Number(minDraft), next)
            setMinDraft(String(lo))
            setMaxDraft(String(hi))
            onCommit({ min: lo, max: hi })
          }} {...common} />
      </div>
      : <CommitNumberInput aria-label={label} value={preview} onCommit={onCommit} {...common} />}
  </div>
}
