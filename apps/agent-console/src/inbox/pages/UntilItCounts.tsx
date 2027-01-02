/** Everybody who has to has decided, and for some seconds nothing happens: who may take it back does it here too, such as on a second device or after the page was loaded anew. */
import type { ReactNode } from 'react'
import { useNow, useTexts } from '../../state/console.tsx'
import { aheadIn } from '../../ui/time.ts'
import type { Approval } from '../words.ts'
import { Section } from './parts.tsx'

/** `deed`: null where it stands above already. `children`: the button, for whoever may press it. */
export function UntilItCounts({ view, deed, at, children }: { view: Approval; deed: string | null; at: string; children: ReactNode }) {
  const { t } = useTexts()
  return (
    <Section title={t('inbox.counts.title')}>
      <div className="space-y-3 rounded-lg border bg-paper px-4 py-4">
        {deed && <p className="font-medium break-words">{deed}</p>}
        <p className="text-label"><Counts at={at} /> {t(view.you.mayTakeBack ? 'inbox.counts.mayTakeBack' : 'inbox.counts.others')}</p>
        {children}
      </div>
    </Section>
  )
}

/** `It counts in 4 seconds.` */
export function Counts({ at }: { at: string }) {
  const { t, language } = useTexts()
  const left = Date.parse(at) - useNow(500)
  return <span>{left > 0 ? t('inbox.counts.ahead', { ahead: aheadIn(language, left) }) : t('inbox.counts.now')}</span>
}
