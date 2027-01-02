/** A list of short lines that a person writes: the points or the levels of a scale. Enter goes on with a new line, and a pasted list is one line for each of its lines. */
import { startOf } from '@nexgile/agent-spec/cut'
import { useEffect, useId, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, X } from 'lucide-react'
import { formatNumber } from '../../format'
import { FOCUS } from '../changes/parts'
import { FIELD } from './parts'

const SMALL = `grid size-9 shrink-0 place-items-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground disabled:opacity-40 ${FOCUS}`

interface LinesProps {
  /** Above the list. */
  label: string
  hint: string
  /** "Point 2" */
  nameOf(place: number): string
  addWords: string
  value: readonly string[]
  most: number
  least: number
  maxLength: number
  problem?: string
  disabled: boolean
  onChange(lines: string[]): void
  name: string
}

export function Lines({ label, hint, nameOf, addWords, value, most, least, maxLength, problem, disabled, onChange, name }: LinesProps) {
  const { t } = useTranslation()
  const id = useId()
  const root = useRef<HTMLFieldSetElement>(null)
  // A line that was added or taken away moves the focus, once the list is drawn
  const [wanted, setWanted] = useState<number | null>(null)
  useEffect(() => {
    if (wanted === null) return
    root.current?.querySelectorAll('input')[Math.min(wanted, value.length - 1)]?.focus()
    setWanted(null)
  }, [wanted, value.length])
  const put = (at: number, take: number, lines: readonly string[]) => {
    const next = [...value.slice(0, at), ...lines, ...value.slice(at + take)].slice(0, most)
    onChange(next)
    setWanted(Math.max(0, Math.min(at + lines.length, next.length) - 1))
  }
  const onKey = (event: KeyboardEvent<HTMLInputElement>, at: number) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter') {
      event.preventDefault()
      if (value.length < most) put(at + 1, 0, [''])
    } else if (event.key === 'Backspace' && value[at] === '' && value.length > least) {
      event.preventDefault()
      onChange(value.filter((_, index) => index !== at))
      setWanted(Math.max(0, at - 1))
    }
  }
  const onPaste = (event: ClipboardEvent<HTMLInputElement>, at: number) => {
    const pasted = event.clipboardData.getData('text/plain').split(/\r\n?|\n/).map((one) => startOf(one.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim(), maxLength)).filter((one) => one !== '')
    if (pasted.length < 2) return
    event.preventDefault()
    put(at, value[at] === '' ? 1 : 0, pasted)
  }
  return (
    <fieldset ref={root} className="flex min-w-0 flex-col gap-1.5" disabled={disabled} aria-describedby={`${id}-hint${problem ? ` ${id}-problem` : ''}`} data-judge-lines={name}>
      <legend className="mb-1 text-label-sm font-medium">{label}</legend>
      <p id={`${id}-hint`} className="text-label-sm text-secondary">{hint}</p>
      <ol role="list" className="flex min-w-0 flex-col gap-1.5">
        {value.map((one, index) => (
          <li key={index} className="flex min-w-0 items-center gap-1.5">
            <span aria-hidden="true" className="w-5 shrink-0 text-end text-label-sm text-secondary tabular-nums">{formatNumber(index + 1)}</span>
            <input
              dir="auto" value={one} maxLength={maxLength} aria-label={nameOf(index + 1)} aria-invalid={problem && one.trim() === '' ? true : undefined} className={`${FIELD} h-9 flex-1`}
              onChange={(event) => onChange(value.map((before, at) => (at === index ? event.target.value : before)))} enterKeyHint="done" onKeyDown={(event) => onKey(event, index)} onPaste={(event) => onPaste(event, index)}
            />
            <button
              type="button" className={SMALL} disabled={value.length <= least} aria-label={t('studio.judges.form.takeAway', { what: nameOf(index + 1) })}
              onClick={() => { onChange(value.filter((_, at) => at !== index)); setWanted(index) }}
            ><X aria-hidden="true" className="size-4" /></button>
          </li>
        ))}
      </ol>
      {problem && <p id={`${id}-problem`} className="text-label-sm text-destructive wrap-anywhere">{problem}</p>}
      {value.length < most && (
        <button type="button" onClick={() => put(value.length, 0, [''])} className={`inline-flex min-h-8 w-fit items-center gap-1 rounded-md px-2 text-label-sm font-medium text-accent hover:bg-fill-hover ${FOCUS}`} data-add-line=""><Plus aria-hidden="true" className="size-4" />{addWords}</button>
      )}
    </fieldset>
  )
}
