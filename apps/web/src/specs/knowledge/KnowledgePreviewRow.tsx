/**
 * A source that was only counted (SRC-4.2, #902), in the list of **Connected sources**: nothing is copied yet, and only
 * people who may choose places see it. **See the numbers** opens the dialog again; **Discard** gives the count up.
 */
import { useTranslation } from 'react-i18next'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { SpecsProblemNotice } from '../components/parts'
import type { SpecsProblem } from '../specs-errors'
import { TONES } from './model'
import { openRun, phaseOf, phaseWords, type ConnectedSource } from './sources-model'

export interface KnowledgePreviewRowProps {
  source: ConnectedSource
  now: number
  locale: string
  busy: boolean
  problem: SpecsProblem | null
  /** Absent where nothing can be begun any more, in a project that can only be read. */
  onReview?(): void
  onDiscard(): void
}

export function KnowledgePreviewRow({ source, now, locale, busy, problem, onReview, onDiscard }: KnowledgePreviewRowProps) {
  const { t } = useTranslation()
  const phase = phaseOf(source, now)
  const status = phaseWords(phase)
  const found = source.sync.run?.counts?.listed ?? 0
  const failed = phase === 'countFailed'
  return (
    <li className="flex min-w-0 flex-col gap-3 p-3 sm:p-4" data-knowledge-connected={source.id} data-knowledge-connected-phase={phase}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 tabIndex={-1} className="min-w-0 rounded text-label font-medium outline-none wrap-anywhere focus-visible:ring-2 focus-visible:ring-accent" data-knowledge-connected-name="">
              {source.name}
            </h3>
            <span className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-label-sm ${TONES[status.tone]}`} data-knowledge-connected-status="">
              {t(status.key)}
            </span>
          </div>
          <p className="break-words text-label-sm text-foreground/70">
            {openRun(source) ? t('specs.knowledge.choose.foundSoFar', { count: found, number: formatNumber(found, { locale }) }) : t(phase === 'counted' ? 'specs.knowledge.choose.rowCounted' : 'specs.knowledge.choose.failed.nothingCopied')}
          </p>
        </div>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          {onReview && <SecondaryButton className="min-h-9" aria-label={t(failed ? 'specs.knowledge.choose.whyOf' : 'specs.knowledge.choose.reviewOf', { source: source.name })} onClick={onReview} disabled={busy} data-knowledge-review="">
            {t(failed ? 'specs.knowledge.choose.why' : 'specs.knowledge.choose.review')}
          </SecondaryButton>}
          <SecondaryButton className="min-h-9" aria-label={t('specs.knowledge.choose.discardOf', { source: source.name })} onClick={onDiscard} disabled={busy} data-knowledge-discard="">
            {t('specs.knowledge.choose.discard')}
          </SecondaryButton>
        </div>
      </div>
      <SpecsProblemNotice problem={problem} />
    </li>
  )
}
