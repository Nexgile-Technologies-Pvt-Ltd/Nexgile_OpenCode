/**
 * TRC-4: from which and until which day a knowledge file holds, on its row, and who says so.
 *
 * - `ValidityBadge` is the badge, also beside a search hit, on the page of a file and at a requirement's source.
 * - `FileValidity` shows it with the person or the source that says it. What the text itself names is a question ("The text says
 *   “valid until 30 June 2026”"), and counts only once a person answers it.
 * - `DaysForm` takes the two days, for a file and for one passage (sources/SourceValidity.tsx).
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { KNOWLEDGE_VALIDITY_FIRST_DAY, KNOWLEDGE_VALIDITY_LAST_DAY, type KnowledgeFile, type KnowledgeValidityBody, type KnowledgeValidityFound, type KnowledgeValidityMark } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import { badgeWords, isBackwards, periodWords, saidWords, type Days } from './validity-model'

const FIELD_KEYS = { from: 'specs.knowledge.validity.form.from', to: 'specs.knowledge.validity.form.to' } as const

const LOOKS: Record<KnowledgeValidityMark['holds'], string> = {
  now: 'border-border',
  not_yet: 'border-accent/40 bg-accent/10',
  ended: 'border-info/40 bg-info/10',
}

export function ValidityBadge({ mark }: { mark: KnowledgeValidityMark }) {
  const { t } = useTranslation()
  const words = badgeWords(mark)
  if (!words) return null
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-label-sm text-foreground ${LOOKS[mark.holds]}`} data-knowledge-holds={mark.holds}>
      {t(words.key, words.values)}
    </span>
  )
}

const LINK = 'rounded-sm underline underline-offset-2 disabled:opacity-60'

export interface FoundDaysProps {
  found: KnowledgeValidityFound
  busy: boolean
  /** What the question is about, for a screen reader. */
  name: string
  onYes(): void
  /** Absent where nobody is asked again (a passage's words). */
  onNo?(): void
}

/** The days that the text itself names, as a question. */
export function FoundDays({ found, busy, name, onYes, onNo }: FoundDaysProps) {
  const { t } = useTranslation()
  const period = periodWords(found)!
  return (
    <span role="group" aria-label={t('specs.knowledge.validity.found.of', { name })} className="flex flex-wrap gap-x-3 gap-y-1">
      <button type="button" className={LINK} disabled={busy} onClick={onYes} data-knowledge-days-yes="">
        {t('specs.knowledge.validity.found.yes', { period: t(period.key, period.values) })}
      </button>
      {onNo && (
        <button type="button" className={LINK} disabled={busy} onClick={onNo} data-knowledge-days-no="">
          {t('specs.knowledge.validity.found.no')}
        </button>
      )}
    </span>
  )
}

export interface FileValidityProps {
  file: Pick<KnowledgeFile, 'name' | 'validity'>
  busy: boolean
  /** Saves it; answers why that failed, or null. Absent for people who may not change files, and while this is switched off. */
  onSet?(body: KnowledgeValidityBody): Promise<string | null>
}

export function FileValidity({ file, busy, onSet }: FileValidityProps) {
  const { t } = useTranslation()
  const { validity } = file
  const { open, setOpen, error, setError, change, said, save } = useDays(busy, onSet)
  const by = validity ? saidWords(validity, t('specs.knowledge.someone')) : null
  if (!validity && !onSet) return null
  const found = validity?.found ?? null

  return (
    <div className="flex flex-col gap-2 text-label-sm" data-knowledge-file-days={validity ? (validity.by ?? 'found') : undefined}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <p ref={said} tabIndex={-1} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 outline-none empty:hidden">
          {validity && badgeWords(validity) && <ValidityBadge mark={validity} />}
          {by && <span className="min-w-0 break-words text-foreground/70" data-knowledge-days-by="">{t(by.key, by.values)}</span>}
          {found && <span className="min-w-0 break-words text-foreground/70" data-knowledge-days-found="">{t('specs.knowledge.validity.found.text', { words: found.words })}</span>}
        </p>
        {onSet && !open && found && (
          <FoundDays found={found} name={file.name} busy={busy} onYes={() => void save({ validity: { from: found.from, to: found.to } })} onNo={() => void save({ validity: { from: null, to: null } })} />
        )}
        {onSet && !open && validity?.by === 'person' && (
          <button type="button" className={LINK} disabled={busy} aria-label={t('specs.knowledge.validity.undoOf', { name: file.name })} onClick={() => void save({ validity: null })} data-knowledge-days-undo="">
            {t('specs.knowledge.validity.undo')}
          </button>
        )}
        {onSet && !open && (
          <button
            ref={change}
            type="button"
            className={LINK}
            disabled={busy}
            aria-label={t(validity ? 'specs.knowledge.validity.changeOf' : 'specs.knowledge.validity.setOf', { name: file.name })}
            onClick={() => {
              setError(null)
              setOpen(true)
            }}
            data-knowledge-days-change=""
          >
            {t(found ? 'specs.knowledge.validity.found.other' : validity ? 'specs.knowledge.validity.change' : 'specs.knowledge.validity.set')}
          </button>
        )}
      </div>
      {error && !open && <p role="alert" className="text-destructive" data-knowledge-days-error="">{error}</p>}
      {onSet && open && (
        <DaysForm
          label={t(validity ? 'specs.knowledge.validity.changeOf' : 'specs.knowledge.validity.setOf', { name: file.name })}
          days={found ?? validity ?? { from: null, to: null }}
          mayBeNone={validity !== undefined}
          busy={busy}
          error={error}
          onCancel={() => setOpen(false)}
          onSave={(days) => void save({ validity: days })}
        />
      )}
    </div>
  )
}

/** The form's state, what a click came to, and where the focus goes after it: to what is said now, or to the button when nothing is. */
export function useDays(busy: boolean, onSet: ((body: KnowledgeValidityBody) => Promise<string | null>) | undefined) {
  const [open, show] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const change = useRef<HTMLButtonElement>(null)
  const said = useRef<HTMLParagraphElement>(null)
  const [answered, setAnswered] = useState<'saved' | 'closed' | null>(null)
  useEffect(() => {
    if (!answered) return
    setAnswered(null)
    ;(answered === 'saved' && said.current?.textContent ? said.current : change.current)?.focus()
  }, [answered])
  const setOpen = (next: boolean) => {
    show(next)
    if (!next) setAnswered('closed')
  }
  const save = async (body: KnowledgeValidityBody) => {
    if (!onSet || busy) return
    setError(null)
    const problem = await onSet(body)
    setError(problem)
    if (problem) return
    show(false)
    setAnswered('saved')
  }
  return { open, setOpen, error, setError, change, said, save }
}

export interface DaysFormProps {
  label: string
  days: Days
  /** Saving two empty fields says that there are no such days; false where nothing says any. */
  mayBeNone: boolean
  busy: boolean
  error: string | null
  onSave(days: Days): void
  onCancel(): void
}

export function DaysForm({ label, days, mayBeNone, busy, error, onSave, onCancel }: DaysFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const [from, setFrom] = useState(days.from ?? '')
  const [to, setTo] = useState(days.to ?? '')
  const now: Days = { from: from || null, to: to || null }
  const backwards = isBackwards(now)
  const none = !mayBeNone && now.from === null && now.to === null
  const field = (name: 'from' | 'to', value: string, set: (value: string) => void) => (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={`${id}-${name}`} className="font-medium">{t(FIELD_KEYS[name])}</label>
      <input
        id={`${id}-${name}`}
        type="date"
        className={SPECS_FIELD}
        value={value}
        min={KNOWLEDGE_VALIDITY_FIRST_DAY}
        max={KNOWLEDGE_VALIDITY_LAST_DAY}
        autoFocus={name === 'from'}
        disabled={busy}
        aria-invalid={(name === 'to' && backwards) || undefined}
        aria-describedby={`${id}-hint${name === 'to' && backwards ? ` ${id}-backwards` : ''}`}
        onChange={(event) => set(event.target.value)}
        data-knowledge-days-field={name}
      />
    </div>
  )
  return (
    <form
      className="flex flex-col gap-3 rounded-md border border-border p-3"
      aria-label={label}
      onSubmit={(event) => {
        event.preventDefault()
        if (!busy && !backwards && !none) onSave(now)
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        onCancel()
      }}
      data-knowledge-days-form=""
    >
      <div className="flex flex-wrap gap-3">
        {field('from', from, setFrom)}
        {field('to', to, setTo)}
      </div>
      {backwards && <p id={`${id}-backwards`} role="alert" className="text-destructive" data-knowledge-days-backwards="">{t('specs.knowledge.validity.form.backwards')}</p>}
      <p id={`${id}-hint`} className="text-foreground/70">{t(mayBeNone ? 'specs.knowledge.validity.form.hintNone' : 'specs.knowledge.validity.form.hint')}</p>
      {error && <p role="alert" className="text-destructive" data-knowledge-days-error="">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <SecondaryButton onClick={onCancel} disabled={busy}>{t('specs.knowledge.cancel')}</SecondaryButton>
        <PrimaryButton type="submit" disabled={busy || backwards || none} aria-disabled={busy || backwards || none} data-knowledge-days-save="">{t('specs.knowledge.validity.form.save')}</PrimaryButton>
      </div>
    </form>
  )
}
