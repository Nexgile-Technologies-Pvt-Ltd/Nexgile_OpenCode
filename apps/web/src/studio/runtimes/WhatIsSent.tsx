/** "Which data leaves our network?" On the page of the Runtimes: the complete list, for whoever answers for data protection (FIN-3). */
import { useTranslation } from 'react-i18next'
import { SUMMARY } from '../layout'

/** One sentence for each kind of thing. `__tests__/what-is-sent.test.tsx` says which field of which message belongs to which, and fails when a new one belongs to none. */
export const SENT = {
  itself: 'studio.runtimes.sent.itself', areas: 'studio.runtimes.sent.areas', numbers: 'studio.runtimes.sent.numbers', use: 'studio.runtimes.sent.use', now: 'studio.runtimes.sent.now', console: 'studio.runtimes.sent.console', programs: 'studio.runtimes.sent.programs', rules: 'studio.runtimes.sent.rules', judges: 'studio.runtimes.sent.judges',
  proofs: 'studio.runtimes.sent.proofs', asked: 'studio.runtimes.sent.asked', cases: 'studio.runtimes.sent.cases', sources: 'studio.runtimes.sent.sources',
} as const

export function WhatIsSent() {
  const { t } = useTranslation()
  return (
    <details className="min-w-0 max-w-3xl" data-runtimes-send="">
      <summary className={SUMMARY}>{t('studio.runtimes.sent.heading')}</summary>
      <div className="mt-3 flex min-w-0 flex-col gap-3 text-label">
        <ul role="list" className="flex min-w-0 list-disc flex-col gap-1.5 ps-5">
          {Object.entries(SENT).map(([one, words]) => <li key={one} data-sent={one}>{t(words)}</li>)}
        </ul>
        <p>{t('studio.runtimes.sent.never')}</p>
        <p className="text-secondary">{t('studio.runtimes.sent.back')}</p>
      </div>
    </details>
  )
}
