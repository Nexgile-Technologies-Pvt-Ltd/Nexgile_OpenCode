/**
 * TRC-4: from which and until which day a requirement's source holds: the days of its file, or the passage's own. Near the last
 * day, and after it, it asks whether the place still holds, until somebody answers. A person who may say so gives the
 * passage days of its own, or takes over those that its words name.
 */
import { useTranslation } from 'react-i18next'
import type { KnowledgeValidityBody, RequirementSource } from '@nexgile/platform-client'
import { DaysForm, FoundDays, ValidityBadge } from '../knowledge/FileValidity'
import { useRowForm } from '../knowledge/useRowForm'
import { badgeWords, dayWords } from '../knowledge/validity-model'

const LINK = 'rounded-sm underline underline-offset-2 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

type Validity = NonNullable<RequirementSource['validity']>

/** The question about the end, above what was quoted. */
export function SourceEnds({ validity }: { validity: Validity }) {
  const { t } = useTranslation()
  if (!validity.asks || validity.to === null) return null
  return (
    <p className="font-medium" data-source-ends={validity.asks.step}>
      {t(validity.asks.step === 'ending' ? 'specs.sources.validity.ending' : 'specs.sources.validity.ended', { date: dayWords(validity.to) })}
    </p>
  )
}

export interface SourceValidityProps {
  name: string
  validity: Validity | undefined
  busy: boolean
  /** Saves it; answers why that failed, or null. Absent for people who may not, and while this is switched off. */
  onSet?(body: KnowledgeValidityBody): Promise<string | null>
}

export function SourceValidity({ name, validity, busy, onSet }: SourceValidityProps) {
  const { t } = useTranslation()
  const { open, setOpen, error, setError, change, said, save } = useRowForm(busy, onSet)
  if (!validity && !onSet) return null
  const found = validity?.found ?? null
  return (
    <div className="flex min-w-0 flex-col gap-1" data-source-days={validity ? (validity.own ? 'own' : 'file') : undefined}>
      <p ref={said} tabIndex={-1} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 outline-none empty:hidden">
        {validity && badgeWords(validity) && <ValidityBadge mark={validity} />}
        {validity?.own && <span className="text-foreground/70" data-source-days-own="">{t(badgeWords(validity) ? 'specs.sources.validity.own' : 'specs.sources.validity.ownNone')}</span>}
        {found && onSet && <span className="min-w-0 break-words text-foreground/70" data-knowledge-days-found="">{t('specs.sources.validity.found', { words: found.words })}</span>}
      </p>
      {onSet && !open && (
        <div className="flex flex-wrap gap-x-3 gap-y-1">
          {found && <FoundDays found={found} name={name} busy={busy} onYes={() => void save({ validity: { from: found.from, to: found.to } })} />}
          <button
            ref={change}
            type="button"
            className={LINK}
            disabled={busy}
            aria-label={t('specs.sources.validity.setOf', { name })}
            onClick={() => {
              setError(null)
              setOpen(true)
            }}
            data-source-days-set=""
          >
            {t('specs.sources.validity.set')}
          </button>
          {validity?.own && (
            <button type="button" className={LINK} disabled={busy} aria-label={t('specs.sources.validity.undoOf', { name })} onClick={() => void save({ validity: null })} data-source-days-undo="">
              {t('specs.sources.validity.undo')}
            </button>
          )}
        </div>
      )}
      {error && !open && <p role="alert" className="text-destructive" data-knowledge-days-error="">{error}</p>}
      {onSet && open && (
        <DaysForm
          label={t('specs.sources.validity.setOf', { name })}
          days={found ?? validity ?? { from: null, to: null }}
          mayBeNone={validity !== undefined && (validity.own || badgeWords(validity) !== null)}
          busy={busy}
          error={error}
          onCancel={() => setOpen(false)}
          onSave={(days) => void save({ validity: days })}
        />
      )}
    </div>
  )
}
