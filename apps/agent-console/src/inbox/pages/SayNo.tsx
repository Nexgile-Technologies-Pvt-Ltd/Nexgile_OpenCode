/** A no to an approval: with a reason, and with the values that the person would have wanted. */
import { nameOf } from '@nexgile/agent-spec/values'
import { numberKeys } from '@nexgile/ui/number-keys'
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { visible } from '../../ui/outside.ts'
import { shownIn, wantedIn, type WrongWanted } from '../wanted.ts'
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
  const [bad, setBad] = useState<WrongWanted | null>(null)
  const written = useRef<Record<string, string | boolean>>({})
  const fields = Object.entries(view.input).filter(([, value]) => isScalar(value))
  const send = (event: FormEvent<HTMLFormElement>): void => {
    const text = reason.read(event)
    const read = wantedIn(view, written.current, language)
    setBad('wrong' in read ? read.wrong : null)
    if (text !== null && 'wanted' in read) onSend(text, read.wanted)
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
                <Wanted value={shownIn(view, name, language)} isNumber={typeof view.input[name] === 'number'} problemId={bad?.name === name ? `${id}-problem` : undefined} onChange={(next) => (written.current[name] = next)} />
              </label>
            ))}
          </div>
          {bad && <p id={`${id}-problem`} className="mt-1 text-label font-medium text-destructive">{bad.isUnclear ? `${visible(nameOf([bad.name], view.inputFields))}: ${t('unsure.number')}` : t('inbox.no.wanted.number', { field: visible(nameOf([bad.name], view.inputFields)) })}</p>}
        </details>
      )}
      <Button type="submit" disabled={isOff}>
        {t('inbox.no.send')}
      </Button>
    </form>
  )
}

/** A value of the same kind as the one that is there. */
function Wanted({ value, isNumber, problemId, onChange }: { value: string | boolean; isNumber: boolean; /** Where it stands why it is wrong. */ problemId: string | undefined; onChange(value: string | boolean): void }) {
  const { t } = useTexts()
  const wrong = { 'aria-invalid': problemId !== undefined, 'aria-describedby': problemId }
  if (typeof value === 'boolean')
    return (
      <select defaultValue={String(value)} onChange={(event) => onChange(event.target.value === 'true')} className={FIELD}>
        <option value="true">{t('runs.yes')}</option>
        <option value="false">{t('runs.no')}</option>
      </select>
    )
  if (isNumber) return <input {...numberKeys()} defaultValue={value} {...wrong} onChange={(event) => onChange(event.target.value)} className={FIELD} />
  return /\n/.test(value) || value.length > 80 ? <textarea rows={3} defaultValue={value} onChange={(event) => onChange(event.target.value)} className={`${FIELD} py-1`} /> : <input defaultValue={value} {...wrong} onChange={(event) => onChange(event.target.value)} className={FIELD} />
}
