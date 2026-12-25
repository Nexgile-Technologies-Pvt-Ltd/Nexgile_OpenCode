/** The controls of a form (STU-5). Each one hands over a finished value: a text when the person leaves the field or presses Enter, a choice at once. */
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { textOfValue, valueOfText, type TextForm } from '@nexgile/agent-spec/forms'
import type { Json } from '@nexgile/agent-spec/schema'
import { FOCUS } from '../changes/parts'

export const CONTROL = `w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm ${FOCUS} aria-invalid:border-destructive disabled:opacity-60`

export interface ControlProps {
  id: string
  /** Its name, where no label beside it says it. */
  label?: string
  /** The ids of what is said about the field. */
  describedBy?: string
  isWrong?: boolean
  disabled?: boolean
}

/** What such a text looks like. These are no words: they are written the same in every language. */
const EXAMPLES: Partial<Record<TextForm, string>> = {
  duration: '24h', amount: '500.00', currency: 'EUR', date: '2027-01-31', moment: '2027-01-31T09:00:00+01:00', role: 'role:finance-lead', owner: 'role:finance-head',
  time_zone: 'Europe/Berlin', schedule: '0 6 * * 1-5', expression: '${input.amount} > 500',
}
const AS_CODE: ReadonlySet<TextForm> = new Set(['expression', 'schedule', 'id', 'field_name', 'code'])
const LONG: ReadonlySet<TextForm> = new Set(['lines', 'expression'])

export interface TextInputProps extends ControlProps {
  value: string
  form: TextForm
  most?: number
  /** Several lines, whatever the text is: the whole text of a policy. */
  isLong?: boolean
  /** What such a text looks like at this place, where the usual one would mislead. */
  example?: string
  /** Not empty and different from before, or '' for a field that was emptied. False: the text is not taken, and stays in the field. */
  onCommit(text: string): boolean | void
}

/**
 * A text while somebody writes it. It is handed over when the person leaves the field, or with Enter in one line and Ctrl+Enter in several.
 * Escape takes back what was written since. When somebody else changes the field meanwhile, the words of this person stay in it.
 */
export function TextInput({ id, value, form, example = EXAMPLES[form], most, isLong: isWhole = false, label, describedBy, isWrong, disabled, onCommit }: TextInputProps) {
  const [draft, setDraft] = useState<string | null>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const isLong = isWhole || LONG.has(form)
  const shown = draft ?? value
  useEffect(() => {
    const box = area.current
    if (!box) return
    // As high as its text, up to about twenty lines
    box.style.height = 'auto'
    box.style.height = `${Math.min(box.scrollHeight + 2, 400)}px`
  }, [shown])
  const commit = () => {
    if (draft === null) return
    const text = isWhole ? draft : form === 'lines' ? draft.replace(/\s+$/, '') : draft.trim()
    if (text !== value && onCommit(text) === false) return
    setDraft(null)
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter' && (!isLong || event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      commit()
    } else if (event.key === 'Escape' && draft !== null) {
      event.preventDefault()
      event.stopPropagation()
      setDraft(null)
    }
  }
  const shared = {
    id: id || undefined, 'aria-label': label, value: shown, disabled, onKeyDown, onBlur: commit, spellCheck: AS_CODE.has(form) ? false : undefined, autoComplete: 'off', dir: AS_CODE.has(form) ? 'ltr' : 'auto', placeholder: example,
    'aria-describedby': describedBy, 'aria-invalid': isWrong || undefined, 'data-written': draft !== null && draft !== value ? '' : undefined, maxLength: most,
    onChange: (event: { target: { value: string } }) => setDraft(event.target.value),
  } as const
  const look = `${CONTROL} ${AS_CODE.has(form) ? 'font-mono' : ''}`
  if (isLong) return <textarea ref={area} rows={form === 'expression' ? 1 : 3} className={`${look} resize-y py-1.5`} {...shared} />
  if (form === 'date' && (value === '' || /^\d{4}-\d\d-\d\d$/.test(value))) return <input type="date" className={`${look} h-9`} {...shared} />
  return <input type="text" className={`${look} h-9`} {...shared} />
}

/** A whole number. What is none stays in the field, with a word about it. */
export function NumberInput({ value, least, most, onCommit, describedBy = '', ...rest }: ControlProps & { value: string; least?: number; most?: number; onCommit(value: number | undefined): void }) {
  const { t } = useTranslation()
  const about = useId()
  const [wrong, setWrong] = useState(false)
  const commit = (text: string): boolean => {
    const number = Number(text)
    const isRight = text === '' || (/^-?\d+$/.test(text) && Number.isSafeInteger(number) && number >= (least ?? -Infinity) && number <= (most ?? Infinity))
    setWrong(!isRight)
    if (isRight) onCommit(text === '' ? undefined : number)
    return isRight
  }
  const said = least !== undefined && most !== undefined ? t('studio.form.range', { least, most }) : least !== undefined ? t('studio.form.from', { least }) : most !== undefined ? t('studio.form.upTo', { most }) : t('studio.form.whole')
  return (
    <>
      <TextInput {...rest} form="line" value={value} isWrong={rest.isWrong || wrong} describedBy={`${describedBy} ${wrong ? about : ''}`.trim() || undefined} onCommit={commit} />
      <p id={about} role="alert" className="text-label-sm text-destructive empty:hidden">{wrong ? said : ''}</p>
    </>
  )
}

/** A value of any shape, written as in the file. */
export function AnyInput({ value, onCommit, describedBy = '', ...rest }: ControlProps & { value: unknown; onCommit(value: Json | undefined): void }) {
  const about = useId()
  const [wrong, setWrong] = useState<string | null>(null)
  const commit = (text: string): boolean => {
    const read = text === '' ? { ok: true as const, value: undefined } : valueOfText(text)
    setWrong(read.ok ? null : read.message)
    if (read.ok) onCommit(read.value)
    return read.ok
  }
  const text = value === undefined ? '' : textOfValue(value).replace(/\n$/, '')
  return (
    <>
      <TextInput {...rest} form="expression" value={text} isWrong={rest.isWrong || wrong !== null} describedBy={`${describedBy} ${wrong === null ? '' : about}`.trim() || undefined} onCommit={commit} />
      <p id={about} role="alert" dir="auto" className="text-label-sm text-destructive wrap-anywhere empty:hidden">{wrong ?? ''}</p>
    </>
  )
}

export interface Option {
  value: string
  label: string
}

/** One of several words. What nobody has chosen says so, and nothing is chosen for the person. */
export function ChoiceInput({ id, label, value, options, isRequired, describedBy, isWrong, disabled, onCommit }: ControlProps & { value: string | null; options: readonly Option[]; isRequired: boolean; onCommit(value: string | null): void }) {
  const { t } = useTranslation()
  return (
    <select id={id} aria-label={label} value={value ?? ''} disabled={disabled} aria-describedby={describedBy} aria-invalid={isWrong || undefined} onChange={(event) => onCommit(event.target.value || null)} className={`${CONTROL} h-9 truncate`}>
      {(value === null || !isRequired) && <option value="" disabled={isRequired}>{t(isRequired ? 'studio.form.choose' : 'studio.form.notSaid')}</option>}
      {options.map((one) => <option key={one.value} value={one.value}>{one.label}</option>)}
    </select>
  )
}
