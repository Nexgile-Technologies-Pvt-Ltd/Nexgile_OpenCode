/** The controls of a form (STU-5). Each one hands over a finished value: a text when the person leaves the field or presses Enter, a choice at once. */
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { textOfValue, valueOfText, type TextForm } from '@nexgile/agent-spec/forms'
import { textOfRows, typedRowsBack } from '@nexgile/agent-spec/own-tables'
import type { Json, RowsBack } from '@nexgile/agent-spec/schema'
import { withoutStrange } from '@nexgile/agent-spec/signs'
import { dropHalfDate, saysHalfDate } from '@nexgile/ui/half-dates'
import { numberProblemWords, readTypedNumber } from '@nexgile/ui/typed-number'
import { formatNumber } from '../../format'
import { FOCUS } from '../changes/parts'

export const CONTROL = `w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm ${FOCUS} aria-invalid:border-destructive disabled:opacity-60`

const DECIDE = `inline-flex min-h-7 items-center rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm font-medium hover:bg-fill-hover ${FOCUS}`

export interface ControlProps {
  id: string
  /** Its name, where no label beside it says it. */
  label?: string
  /** The ids of what is said about the field. */
  describedBy?: string
  isWrong?: boolean
  disabled?: boolean
  /** Hands over each sign, and not only the finished text: for a form with a button of its own. */
  asTyped?: boolean
}

/** What such a text looks like. These are no words: they are written the same in every language. */
const EXAMPLES: Partial<Record<TextForm, string>> = {
  duration: '24h', days: '30d', amount: '500.00', currency: 'EUR', date: '2027-01-31', moment: '2027-01-31T09:00:00+01:00', role: 'role:finance-lead', owner: 'role:finance-head',
  time_zone: 'Europe/Berlin', schedule: '0 6 * * 1-5', time_or_duration: '06:00', expression: '${input.amount} > 500',
}
const AS_CODE: ReadonlySet<TextForm> = new Set(['expression', 'schedule', 'id', 'field_name', 'code', 'xml'])
const LONG: ReadonlySet<TextForm> = new Set(['lines', 'expression', 'xml'])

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
 * Escape takes back what was written since. When somebody else changes the field meanwhile, the words of this person stay in it, and nothing
 * is handed over before the person has said whose text it is.
 */
/** Several lines end with a line break, as a file does. One line has it only where it stood before, so that a new word changes no other line. */
export const withLastBreak = (text: string, before: string): string => (text !== '' && (text.includes('\n') || before.endsWith('\n')) ? `${text}\n` : text)

/** What a field takes of the text in it. A copy from Word or a PDF brings signs along that nobody sees, and none of them is taken. */
export function takenText(draft: string, before: string, form: TextForm | 'whole'): string {
  const seen = withoutStrange(draft)
  return form === 'whole' ? seen : form === 'lines' || form === 'xml' ? withLastBreak(seen.replace(/\s+$/, ''), before) : seen.trim()
}

export function TextInput({ id, value, form, example = EXAMPLES[form], most, isLong: isWhole = false, label, describedBy, isWrong, disabled, asTyped, onCommit }: TextInputProps) {
  const { t } = useTranslation()
  /** What was written, and what the field said when the person began. */
  const [written, setWritten] = useState<{ text: string; from: string; isHandedOver?: boolean } | null>(null)
  if (written?.isHandedOver && written.from !== value) setWritten({ text: written.text, from: value })
  const draft = written?.text ?? null
  const setDraft = (text: string | null) => setWritten(text === null ? null : { text, from: written?.from ?? value })
  const isTheirs = written !== null && !written.isHandedOver && written.from !== value && written.text !== value
  const theirs = useId()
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
    // The field as it is now, for an answer that is refused
    setWritten({ text: draft, from: value })
    const text = takenText(draft, value, isWhole ? 'whole' : form)
    if (text !== value && onCommit(text) === false) return
    setDraft(null)
  }
  const onText = (text: string) => {
    // An empty one is handed over when the person leaves it: they may be about to write another word
    const taken = asTyped ? takenText(text, value, isWhole ? 'whole' : form) : ''
    const isHandedOver = taken !== '' && taken !== value && onCommit(taken) !== false
    setWritten({ text, from: written?.from ?? value, isHandedOver })
  }
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter' && (!isLong || event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      if (!saysHalfDate(event.currentTarget)) commit()
    } else if (event.key === 'Escape' && draft !== null) {
      event.preventDefault()
      event.stopPropagation()
      if (event.currentTarget instanceof HTMLInputElement) dropHalfDate(event.currentTarget)
      setDraft(null)
    }
  }
  const shared = {
    id: id || undefined, 'aria-label': label, value: shown, disabled, onKeyDown, onBlur: ({ currentTarget }: { currentTarget: HTMLElement }) => { if (!isTheirs && !saysHalfDate(currentTarget)) commit() }, spellCheck: AS_CODE.has(form) ? false : undefined, autoComplete: 'off', dir: AS_CODE.has(form) ? 'ltr' : 'auto', placeholder: example,
    'aria-describedby': `${describedBy ?? ''} ${isTheirs ? theirs : ''}`.trim() || undefined, 'aria-invalid': isWrong || undefined, 'data-written': draft !== null && draft !== value ? '' : undefined, maxLength: most,
    // handed over, it stands in the draft, which is kept in this browser. In a form with a button of its own nobody has kept it
    'data-is-stored': written === null && !asTyped ? '' : undefined,
    onChange: (event: { target: { value: string } }) => onText(event.target.value),
  } as const
  const look = `${CONTROL} ${AS_CODE.has(form) ? 'font-mono' : ''}`
  return (
    <>
      {isLong ? <textarea ref={area} rows={form === 'expression' ? 1 : 3} className={`${look} resize-y py-1.5`} {...shared} />
        : form === 'date' && (value === '' || /^\d{4}-\d\d-\d\d$/.test(value)) ? <input type="date" className={`${look} h-9`} {...shared} />
        : <input type="text" className={`${look} h-9`} {...shared} />}
      <div role="status" className="min-w-0 empty:sr-only">
        {isTheirs && (
          <div className="flex min-w-0 flex-col items-start gap-1.5 rounded-md bg-fill-selected p-2 text-label-sm" data-somebody-else="">
            <p id={theirs} dir="auto" className="max-h-40 max-w-full overflow-auto whitespace-pre-line wrap-anywhere">{value === '' ? t('studio.form.theirs.emptied') : t('studio.form.theirs.wrote', { text: value })}</p>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" className={DECIDE} onClick={commit} data-keep-mine="">{t('studio.code.decide.keepMine')}</button>
              <button type="button" className={DECIDE} onClick={() => setDraft(null)} data-take-theirs="">{t('studio.code.decide.takeTheirs')}</button>
            </div>
          </div>
        )}
      </div>
    </>
  )
}

/** A whole number, or a decimal one with a point or a comma. What is none stays in the field, with a word about it. */
export function NumberInput({ value, isDecimal, least, most, onCommit, describedBy = '', ...rest }: ControlProps & { value: string; isDecimal?: boolean; least?: number; most?: number; onCommit(value: number | undefined): void }) {
  const { t } = useTranslation()
  const about = useId()
  const [wrong, setWrong] = useState<string | null>(null)
  const said = isDecimal ? (least !== undefined && most !== undefined ? t('studio.form.decimalRange', { least, most, example: Number(((least + most) / 2).toFixed(2)) }) : t('studio.form.decimal'))
    : least !== undefined && most !== undefined ? t('studio.form.range', { least, most }) : least !== undefined ? t('studio.form.from', { least }) : most !== undefined ? t('studio.form.upTo', { most }) : t('studio.form.whole')
  const commit = (text: string): boolean => {
    const read = readTypedNumber(text, { isWhole: !isDecimal })
    // a file writes its numbers with a point, so `1.125` is one and an eighth here. Of `1,125` nobody knows
    const number = read.is === 'number' ? read.value : isDecimal && read.is === 'two_ways' && !text.includes(',') ? Number(text) : Number.NaN
    const isRight = read.is === 'empty' || (Math.abs(number) <= Number.MAX_SAFE_INTEGER && number >= (least ?? -Infinity) && number <= (most ?? Infinity))
    const words = !isRight && read.is === 'two_ways' ? numberProblemWords('two_ways', text, { isWhole: !isDecimal }) : null
    setWrong(isRight ? null : words ? t(words.key, words.values) : said)
    if (isRight) onCommit(read.is === 'empty' ? undefined : number)
    return isRight
  }
  return (
    <>
      <TextInput {...rest} form="line" value={value} isWrong={rest.isWrong || wrong !== null} describedBy={`${describedBy} ${wrong === null ? '' : about}`.trim() || undefined} onCommit={commit} />
      <p id={about} role="alert" className="text-label-sm text-destructive wrap-anywhere empty:hidden">{wrong ?? ''}</p>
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

/** The rows that have to come back in a test: one line for each of them, as they stand in a spreadsheet. */
export function RowsInput({ value, most, onCommit, describedBy = '', ...rest }: ControlProps & { value: unknown; most: number; onCommit(value: Json | undefined): void }) {
  const { t } = useTranslation()
  const about = useId()
  const [wrong, setWrong] = useState<string | null>(null)
  const rows = isRows(value) ? value : null
  // what is no list of rows yet stands there as it is in the file
  if (value !== undefined && rows === null) return <AnyInput {...rest} describedBy={describedBy} value={value} onCommit={onCommit} />
  const commit = (text: string): boolean => {
    const typed = typedRowsBack(text)
    const problem = !typed.ok ? t(`studio.try.chat.test.rows.${typed.why}`, { line: formatNumber(typed.line) }) : typed.rows.length > most ? t('studio.try.chat.test.rows.most', { number: formatNumber(most) }) : null
    setWrong(problem)
    if (problem === null && typed.ok) onCommit(typed.rows.length === 0 ? undefined : (typed.rows as Json))
    return problem === null
  }
  return (
    <>
      <TextInput {...rest} form="expression" isLong example="DE, 300.50" value={textOfRows(rows ?? [])} isWrong={rest.isWrong || wrong !== null} describedBy={`${describedBy} ${wrong === null ? '' : about}`.trim() || undefined} onCommit={commit} />
      <p id={about} role="alert" dir="auto" className="text-label-sm text-destructive wrap-anywhere empty:hidden">{wrong ?? ''}</p>
      <label className="flex min-h-7 min-w-0 items-center gap-2 text-label-sm">
        <input type="checkbox" className={`size-4 shrink-0 ${FOCUS}`} checked={rows?.length === 0} disabled={rest.disabled || (rows !== null && rows.length > 0)} onChange={({ target }) => onCommit(target.checked ? [] : undefined)} data-no-rows="" />
        <span className="min-w-0 wrap-anywhere">{t('studio.form.noRows')}</span>
      </label>
    </>
  )
}
const isRows = (value: unknown): value is RowsBack => Array.isArray(value) && value.every((row) => Array.isArray(row) && row.every((cell) => cell === null || typeof cell !== 'object'))

export interface Option {
  value: string
  label: string
}

/** One of several words. What nobody has chosen says so, and nothing is chosen for the person. */
export function ChoiceInput({ id, label, value, options, isRequired, describedBy, isWrong, disabled, onCommit }: ControlProps & { value: string | null; options: readonly Option[]; isRequired: boolean; onCommit(value: string | null): void }) {
  const { t } = useTranslation()
  return (
    <select id={id} aria-label={label} value={value ?? ''} disabled={disabled} aria-describedby={describedBy} aria-invalid={isWrong || undefined} onChange={(event) => onCommit(event.target.value || null)} className={`${CONTROL} select-long-label h-9 truncate`}>
      {(value === null || !isRequired) && <option value="" disabled={isRequired}>{t(isRequired ? 'studio.form.choose' : 'studio.form.notSaid')}</option>}
      {options.map((one) => <option key={one.value} value={one.value}>{one.label}</option>)}
    </select>
  )
}
