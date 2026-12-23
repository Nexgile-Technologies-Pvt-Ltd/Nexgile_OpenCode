/**
 * What happens here to files that are gone at a connected source (SRC-19), a line in the source's row: the copies stay, or
 * they are deleted after so many days. Owners and Admins choose; a rule that deletes is asked about once more in the row,
 * with the number of files that are gone there already. Everyone else reads the rule as a sentence.
 *
 * While the operator has turned deleting off, a rule can only be taken away, and the line says that nothing is deleted.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formatNumber } from '../../format'
import { DangerButton, SecondaryButton } from '../../pages/page-parts'
import { deleteAfterChoices, deleteAfterKey } from './removal-model'
import type { ConnectedSource } from './sources-model'

export interface SourceDeletionProps {
  source: ConnectedSource
  locale: string
  canDecide: boolean
  /** `specs.knowledge_removals` is on. */
  on: boolean
  busy: boolean
  onSet(days: number | null): void
  /** What is asked about when the row opens (a test shows it). */
  asking?: number
}

const KEEP = 'keep'

export function SourceDeletion({ source, locale, canDecide, on, busy, onSet, asking }: SourceDeletionProps) {
  const { t } = useTranslation()
  const id = useId()
  const [pending, setPending] = useState<number | null>(asking ?? null)
  const select = useRef<HTMLSelectElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const wasAsking = useRef(false)
  // The safe answer has the focus while it is asked, and the choice gets it back
  useEffect(() => {
    if (pending !== null) cancel.current?.focus()
    else if (wasAsking.current) select.current?.focus()
    wasAsking.current = pending !== null
  }, [pending])
  const days = source.deleteAfterDays
  const line = days === null ? null : t(deleteAfterKey(days, 'line'), { count: days })
  const off = days !== null && !on ? t('specs.knowledge.removal.rule.off') : null
  if (!canDecide || (!on && days === null)) {
    return line ? (
      <p className="break-words text-label-sm text-foreground/70" data-knowledge-deletion={days}>
        {line} {off}
      </p>
    ) : null
  }
  const gone = source.withdrawnCount
  return (
    <div className="flex min-w-0 flex-col gap-2 text-label-sm" data-knowledge-deletion={days ?? KEEP}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <label htmlFor={`${id}-after`} className="min-w-0 break-words">
          {t('specs.knowledge.removal.rule.label')}
          <span className="sr-only"> {t('specs.knowledge.removal.rule.labelOf', { source: source.name })}</span>
        </label>
        <select
          ref={select}
          id={`${id}-after`}
          className="min-h-9 min-w-0 max-w-full rounded-md border border-border bg-background px-2 py-1 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent"
          value={pending ?? days ?? KEEP}
          onChange={(event) => {
            if (busy) return
            if (event.target.value !== KEEP) return setPending(Number(event.target.value) === days ? null : Number(event.target.value))
            setPending(null)
            if (days !== null) onSet(null)
          }}
          data-knowledge-deletion-rule=""
        >
          <option value={KEEP}>{t(deleteAfterKey(null, 'option'))}</option>
          {(on ? deleteAfterChoices(days) : [days!]).map((choice) => (
            <option key={choice} value={choice}>
              {t(deleteAfterKey(choice, 'option'), { count: choice })}
            </option>
          ))}
        </select>
      </div>
      {off && <p className="break-words">{off}</p>}
      {pending !== null && (
        <div role="group" aria-labelledby={`${id}-ask`} className="flex min-w-0 flex-col gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3" data-knowledge-deletion-ask={pending}>
          <p id={`${id}-ask`} className="break-words">
            {t(deleteAfterKey(pending, 'ask'), { count: pending, source: source.name })}
            {gone > 0 && ` ${t(pending === 0 ? 'specs.knowledge.removal.rule.ask.now' : 'specs.knowledge.removal.rule.ask.nowLonger', { count: gone, number: formatNumber(gone, { locale }) })}`}
          </p>
          <div className="flex flex-wrap gap-2">
            <SecondaryButton ref={cancel} onClick={() => setPending(null)} disabled={busy}>
              {t('specs.knowledge.cancel')}
            </SecondaryButton>
            <DangerButton
              onClick={() => {
                onSet(pending)
                setPending(null)
              }}
              disabled={busy}
              data-knowledge-deletion-yes=""
            >
              {t('specs.knowledge.removal.rule.ask.yes')}
            </DangerButton>
          </div>
        </div>
      )}
    </div>
  )
}
