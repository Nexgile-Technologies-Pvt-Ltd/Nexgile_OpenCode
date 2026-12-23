/** What the Impact tab and the Approve dialog say alike of a report (IMP-1): the sentence with its numbers, why it is old, and what it could not look at. */
import { useTranslation } from 'react-i18next'
import type { ImpactReport } from '@nexgile/platform-client'
import { missingOf, oldWords, sentenceOf } from './model'

export function ImpactSentence({ report, className = '' }: { report: Pick<ImpactReport, 'counts' | 'missing'>; className?: string }) {
  const { t } = useTranslation()
  const { counts } = report
  return (
    <p className={`wrap-anywhere ${className}`} data-impact-sentence={`${counts.files}/${counts.modules}/${counts.routes}/${counts.jobs}/${counts.rules}/${counts.rulesWithoutTest ?? ''}/${counts.specs}`}>
      {sentenceOf(counts, t)}
      {missingOf(report.missing).isPartly && <strong className="font-medium"> {t('specs.impact.partly')}</strong>}
    </p>
  )
}

export function ImpactOldWords({ old }: { old: NonNullable<ImpactReport['old']> }) {
  const { t } = useTranslation()
  return <span data-impact-old={old.why.join(' ')}>{t('specs.impact.old.is')} {oldWords(old, t).join(' ')}</span>
}

/** Each thing that is missing once, with the repositories it is about. */
export function ImpactMissing({ missing }: Pick<ImpactReport, 'missing'>) {
  const { t } = useTranslation()
  return (
    <ul className="flex min-w-0 flex-col gap-1" data-impact-missing={missing.map((m) => m.reason).join(' ')}>
      {missingOf(missing).lines.map(({ key, repositories }) => (
        <li key={key} className="wrap-anywhere">
          {repositories.length > 0 && <><bdi className="font-mono">{repositories.join(', ')}</bdi>: </>}
          {t(key)}
        </li>
      ))}
    </ul>
  )
}
