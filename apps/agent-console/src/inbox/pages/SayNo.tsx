/** A no to an approval: with a reason, and with the values that the person would have wanted. */
import { decimalIn, meaningOf, nameOf } from '@nexgile/agent-spec/values'
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { decimalOf, isUnclear } from '@nexgile/agent-spec/answers'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { visible } from '../../ui/outside.ts'
import type { Approval } from '../words.ts'

/** A field for some sentences, which has to be filled in. */
export function Sentences({ label, hint, name, error }: { label: string; hint?: ReactNode; name: string; error: string | null }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-label font-medium">
        {label}
      </label>
      {hint && (
        <p id={`${id}-hint`} className="mb-1 text-label text-secondary">
          {hint}
        </p>
      )}
      <textarea id={id} name={name} rows={3} aria-invalid={error !== null} aria-describedby={`${hint ? `${id}-hint` : ''} ${error ? `${id}-error` : ''}`.trim() || undefined} className={`${FIELD} py-1`} />
      {error && (
        <p id={`${id}-error`} className="mt-1 text-label font-medium text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

/** The text of a field of the form that was sent. Without one, the field gets the focus and its error. */
export function useNeeded(name: string): { error: boolean; read(event: FormEvent<HTMLFormElement>): string | null } {
  const [error, setError] = useState(false)
  return {
    error,
    read(event) {
      event.preventDefault()
      const field = event.currentTarget.elements.namedItem(name) as HTMLTextAreaElement
      const text = field.value.trim()
      setError(text === '')
      if (text !== '') return text
      field.focus()
      return null
    },
  }
}

const isScalar = (value: unknown): value is string | number | boolean => ['string', 'number', 'boolean'].includes(typeof value)

export interface SayNoProps {
  view: Approval
  isOff: boolean
  onSend(reason: string, wanted: Record<string, unknown> | null): void
}
export function SayNo({ view, isOff, onSend }: SayNoProps) {
  const { t, language } = useTexts()
  const id = useId()
  const reason = useNeeded('reason')
  const [bad, setBad] = useState<{ name: string; isUnclear: boolean } | null>(null)
  const written = useRef<Record<string, unknown>>({})
  const fields = Object.entries(view.input).filter(([, value]) => isScalar(value))
  const isDecimal = (name: string): boolean => typeof view.input[name] === 'string' && meaningOf([name], view.inputFields)?.format === 'decimal'
  /** An amount stands in its field as the page above has it. */
  const shownOf = (name: string): unknown => (isDecimal(name) ? decimalIn(language, view.input[name] as string) : view.input[name])
  const send = (event: FormEvent<HTMLFormElement>): void => {
    const text = reason.read(event)
    const changed = Object.entries(written.current).filter(([name, value]) => value !== shownOf(name)).map(([name, value]) => [name, isDecimal(name) ? decimalOf(String(value).trim()) : value] as const)
    const wrong = changed.flatMap(([name, value]) => {
      const isUnclearHere = isDecimal(name) && isUnclear(String(value))
      return isUnclearHere || (typeof value === 'number' && !Number.isFinite(value)) || (isDecimal(name) && !/^-?\d+(?:\.\d+)?$/.test(String(value))) ? [{ name, isUnclear: isUnclearHere }] : []
    })[0] ?? null
    setBad(wrong)
    if (text !== null && wrong === null) onSend(text, changed.length === 0 ? null : { ...view.input, ...Object.fromEntries(changed) })
  }
  return (
    <form onSubmit={send} className="space-y-3">
      <Sentences name="reason" label={t('inbox.no.reason')} hint={t('inbox.no.reason.more')} error={reason.error ? t('inbox.problem.reason_missing') : null} />
      {fields.length > 0 && (
        <details>
          <summary className="min-h-8 cursor-pointer text-label pointer-coarse:min-h-11">{t('inbox.no.wanted')}</summary>
          <p className="mb-2 text-label text-secondary">{t(view.isTheirsAlone ? 'inbox.no.wanted.own' : 'inbox.no.wanted.more')}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {fields.map(([name]) => (
              <label key={name} className="min-w-0 text-label">
                <span className="mb-1 block break-words text-secondary">{visible(nameOf([name], view.inputFields))}</span>
                <Wanted value={shownOf(name) as string | number | boolean} problemId={bad?.name === name ? `${id}-problem` : undefined} onChange={(next) => (written.current[name] = next)} />
              </label>
            ))}
          </div>
          {bad && <p id={`${id}-problem`} className="mt-1 text-label font-medium text-destructive">{bad.isUnclear ? `${visible(nameOf([bad.name], view.inputFields))}: ${t('inbox.field.unclear')}` : t('inbox.no.wanted.number', { field: visible(nameOf([bad.name], view.inputFields)) })}</p>}
        </details>
      )}
      <Button type="submit" disabled={isOff}>
        {t('inbox.no.send')}
      </Button>
    </form>
  )
}

/** A value of the same kind as the one that is there. */
function Wanted({ value, problemId, onChange }: { value: string | number | boolean; /** Where it stands why it is wrong. */ problemId: string | undefined; onChange(value: string | number | boolean): void }) {
  const { t } = useTexts()
  const wrong = { 'aria-invalid': problemId !== undefined, 'aria-describedby': problemId }
  if (typeof value === 'boolean')
    return (
      <select defaultValue={String(value)} onChange={(event) => onChange(event.target.value === 'true')} className={FIELD}>
        <option value="true">{t('runs.yes')}</option>
        <option value="false">{t('runs.no')}</option>
      </select>
    )
  if (typeof value === 'number') return <input inputMode="decimal" defaultValue={String(value)} {...wrong} onChange={(event) => onChange(event.target.value.trim() === '' ? Number.NaN : Number(event.target.value))} className={FIELD} />
  return /\n/.test(value) || value.length > 80 ? <textarea rows={3} defaultValue={value} onChange={(event) => onChange(event.target.value)} className={`${FIELD} py-1`} /> : <input defaultValue={value} {...wrong} onChange={(event) => onChange(event.target.value)} className={FIELD} />
}
