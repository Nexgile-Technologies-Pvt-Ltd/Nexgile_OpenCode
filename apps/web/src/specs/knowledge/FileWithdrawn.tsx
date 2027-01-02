/**
 * TRC-3: a knowledge file whose original was archived, deleted or taken out of reach: since when and why. It stays here with
 * its versions, and does not count any more.
 *
 * - `WithdrawnBadge` is the badge, also beside a search hit and a requirement's source; `WithdrawnReason` the sentence.
 * - `FileWithdrawn` is both on the file's row. Of a file with a source only the source says it. One without is marked by a
 *   person who may change files, with a reason and a note (`WithdrawForm`), and counts again with one click.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { KNOWLEDGE_WITHDRAWAL_NOTE_MAX_CHARS, type KnowledgeFile, type KnowledgeMarkWithdrawnBody, type KnowledgeReasonByHand, type KnowledgeWithdrawnMark } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useOpened, type Opened } from '../../shell/opened'
import { PersonalDataHint } from '../personal-data/PersonalDataHint'
import { rowLine } from './useRowForm'
import { asksLater, WITHDRAWN_CHOICES, withdrawnReasonKey } from './withdrawn-model'

export function WithdrawnBadge({ mark }: { mark: KnowledgeWithdrawnMark }) {
  const { t } = useTranslation()
  return (
    <span className="inline-flex shrink-0 items-center rounded-full border border-info/40 bg-info/10 px-2 py-0.5 text-label-sm text-foreground" data-knowledge-withdrawn={mark.reason ?? 'not_listed'}>
      {t('specs.knowledge.withdrawn.badge', { date: formatDate(mark.at) })}
    </span>
  )
}

/** Why, and for a lost right from when on people are asked. */
export function WithdrawnReason({ mark }: { mark: KnowledgeWithdrawnMark }) {
  const { t } = useTranslation()
  const later = asksLater(mark)
  return (
    <span className="min-w-0 break-words text-foreground/70" data-knowledge-withdrawn-reason="">
      {t(withdrawnReasonKey(mark.reason))}
      {later && <> {t('specs.knowledge.withdrawn.asksLater', { date: formatDate(later) })}</>}
    </span>
  )
}

const LINK = 'rounded-sm underline underline-offset-2 disabled:opacity-60'

/** What was said of the file when a person began to say it themselves. */
export type SeenWithdrawal = Opened<NonNullable<KnowledgeMarkWithdrawnBody['was']>>

export interface FileWithdrawnProps {
  file: Pick<KnowledgeFile, 'name' | 'withdrawn' | 'source'>
  busy: boolean
  /** Saves it; answers why that failed, or null. Absent for people who may not change files, and while this is switched off. */
  onSet?(body: KnowledgeMarkWithdrawnBody, seen?: SeenWithdrawal): Promise<string | null>
}

export function FileWithdrawn({ file, busy, onSet }: FileWithdrawnProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const change = useRef<HTMLButtonElement>(null)
  /** After a click the button is another one: the focus goes to it. */
  const [answered, setAnswered] = useState(false)
  useEffect(() => {
    if (!answered) return
    setAnswered(false)
    change.current?.focus()
  }, [answered])
  const { withdrawn } = file
  const maySet = file.source === null ? onSet : undefined
  if (!withdrawn && !maySet) return null

  const save = async (body: KnowledgeMarkWithdrawnBody, seen?: SeenWithdrawal) => {
    if (!maySet || busy) return
    setError(null)
    const problem = await maySet(body, seen)
    setError(problem)
    if (problem) return
    setOpen(false)
    setAnswered(true)
  }

  return (
    <div className={rowLine(open || !!withdrawn || !!error)} data-knowledge-file-withdrawn={withdrawn ? '' : undefined}>
      {withdrawn && (
        <div className="flex min-w-0 flex-col gap-1">
          <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <WithdrawnBadge mark={withdrawn} />
            <WithdrawnReason mark={withdrawn} />
            {withdrawn.byName && <span className="min-w-0 break-words text-foreground/70" data-knowledge-withdrawn-by="">{t('specs.knowledge.withdrawn.by', { name: withdrawn.byName })}</span>}
          </p>
          {withdrawn.note && (
            <p className="min-w-0 whitespace-pre-line wrap-anywhere" dir="auto" data-knowledge-withdrawn-note="">
              {withdrawn.note}
            </p>
          )}
        </div>
      )}
      {maySet && !open && (
        <button
          ref={change}
          type="button"
          className={`${LINK} w-fit text-left`}
          disabled={busy}
          aria-label={t(withdrawn ? 'specs.knowledge.withdrawn.countsAgainOf' : 'specs.knowledge.withdrawn.markOf', { name: file.name })}
          onClick={() => {
            setError(null)
            if (withdrawn) void save({ withdrawn: null })
            else setOpen(true)
          }}
          data-knowledge-withdraw={withdrawn ? 'undo' : 'open'}
        >
          {t(withdrawn ? 'specs.knowledge.withdrawn.countsAgain' : 'specs.knowledge.withdrawn.mark')}
        </button>
      )}
      {error && !open && <p role="alert" className="wrap-anywhere text-destructive" data-knowledge-withdraw-error="">{error}</p>}
      {maySet && open && (
        <WithdrawForm
          name={file.name}
          busy={busy}
          error={error}
          onCancel={() => {
            setOpen(false)
            setAnswered(true)
          }}
          onSave={(withdrawal, seen) => void save({ withdrawn: withdrawal, was: seen.opened }, seen)}
        />
      )}
    </div>
  )
}

export interface WithdrawFormProps {
  name: string
  busy: boolean
  error: string | null
  onSave(withdrawn: NonNullable<KnowledgeMarkWithdrawnBody['withdrawn']>, seen: SeenWithdrawal): void
  onCancel(): void
}

export function WithdrawForm({ name, busy, error, onSave, onCancel }: WithdrawFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const [reason, setReason] = useState<KnowledgeReasonByHand>(WITHDRAWN_CHOICES[0]!.reason)
  const [note, setNote] = useState('')
  // the form is there for a file that counts
  const seen: SeenWithdrawal = useOpened({ withdrawn: null })
  const used = note.trim().length
  const over = used > KNOWLEDGE_WITHDRAWAL_NOTE_MAX_CHARS
  return (
    <form
      className="flex flex-col gap-3 rounded-md border border-border p-3"
      aria-label={t('specs.knowledge.withdrawn.markOf', { name })}
      onSubmit={(event) => {
        event.preventDefault()
        if (!busy && !over) onSave({ reason, ...(used > 0 ? { note: note.trim() } : {}) }, seen)
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        onCancel()
      }}
      data-knowledge-withdraw-form=""
    >
      <fieldset className="flex flex-col gap-1.5" aria-describedby={`${id}-hint`}>
        <legend className="mb-1 font-medium">{t('specs.knowledge.withdrawn.why')}</legend>
        {WITHDRAWN_CHOICES.map(({ reason: value, key }, i) => (
          <label key={value} className="flex items-start gap-2">
            <input type="radio" name={`${id}-reason`} className="mt-0.5 shrink-0" value={value} checked={reason === value} autoFocus={i === 0} disabled={busy} onChange={() => setReason(value)} data-knowledge-withdraw-reason={value} />
            <span className="min-w-0 break-words">{t(key)}</span>
          </label>
        ))}
      </fieldset>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-note`} className="font-medium">{t('specs.knowledge.withdrawn.note')}</label>
        <textarea
          id={`${id}-note`}
          rows={2}
          value={note}
          disabled={busy}
          aria-invalid={over || undefined}
          aria-describedby={`${id}-used`}
          onChange={(event) => setNote(event.target.value)}
          className={`rounded-md border bg-background px-3 py-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${over ? 'border-destructive' : 'border-border'}`}
          data-knowledge-withdraw-note=""
        />
        <PersonalDataHint text={note} onHide={setNote} />
        <p id={`${id}-used`} className={over ? 'text-destructive' : 'text-foreground/70'} data-knowledge-withdraw-used="">{t('specs.knowledge.withdrawn.noteHint', { used, max: KNOWLEDGE_WITHDRAWAL_NOTE_MAX_CHARS })}</p>
      </div>
      <p id={`${id}-hint`} className="text-foreground/70">{t('specs.knowledge.withdrawn.hint')}</p>
      {error && <p role="alert" className="wrap-anywhere text-destructive" data-knowledge-withdraw-error="">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <SecondaryButton onClick={onCancel} disabled={busy}>{t('specs.knowledge.cancel')}</SecondaryButton>
        <PrimaryButton type="submit" disabled={busy || over} aria-disabled={busy || over} data-knowledge-withdraw-save="">{t('specs.knowledge.withdrawn.save')}</PrimaryButton>
      </div>
    </form>
  )
}
