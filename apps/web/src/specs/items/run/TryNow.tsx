/**
 * **Try now** beside a run that waits to ask its AI model again (QAL-1): whoever paid the bill, or knows that the limit is over, does not
 * wait for the next time. The run says the rest itself: with its next report this is gone, or it waits again and can be asked again.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CloudRun } from '@nexgile/platform-client'
import { focusSoon, isFocusLost } from '@nexgile/ui/focus-soon'
import { serviceWords, statusOf } from '../../../shell/errors'
import { SecondaryButton } from '../../../pages/page-parts'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { specsProblem } from '../../specs-errors'

/** A run that says nothing after it was asked can be asked again. */
const HEARD_WITHIN_MS = 20_000

/** `asked`: the run as it was then (`updatedAt`). A later report of the run is an answer. */
type Said = { is: 'asking' } | { is: 'asked'; of: string } | { is: 'refused'; key: string; values?: Record<string, string | number> } | null

export function TryNow({ client, orgId, run }: { client: SpecsClient; orgId: string; run: Pick<CloudRun, 'id' | 'updatedAt'> }) {
  const { t } = useTranslation()
  const [said, setSaid] = useState<Said>(null)
  const isBusy = said?.is === 'asking' || (said?.is === 'asked' && said.of === run.updatedAt)
  useEffect(() => {
    if (said?.is !== 'asked') return
    const timer = setTimeout(() => setSaid(null), HEARD_WITHIN_MS)
    return () => clearTimeout(timer)
  }, [said])

  // It goes away with the wait, and whoever pressed it stays in the box of the run
  const place = useRef<HTMLElement | null>(null)
  const isThere = useRef(true)
  useEffect(() => {
    isThere.current = true
    return () => {
      isThere.current = false
      const box = place.current
      if (box && isFocusLost()) focusSoon(() => box.querySelector<HTMLElement>('a[href], button:enabled'))
    }
  }, [])

  const tryNow = async (button: HTMLElement) => {
    place.current = button.closest('section')
    setSaid({ is: 'asking' })
    try {
      await client.call('specs.cloudRuns.tryNow', { params: { orgId, runId: run.id } })
      if (isThere.current) setSaid({ is: 'asked', of: run.updatedAt })
    } catch (error) {
      if (!isThere.current) return
      const problem = specsProblem(error)
      setSaid(problem.silent ? null : statusOf(error) === 503 && !serviceWords(error) ? { is: 'refused', key: 'specs.cloudRun.waits.notReached' } : { is: 'refused', key: problem.key, values: problem.values })
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <SecondaryButton onClick={(event) => void tryNow(event.currentTarget)} disabled={isBusy} className="h-8 !px-3 text-label-sm" data-run-try-now="">{t('specs.cloudRun.waits.tryNow')}</SecondaryButton>
      <p role="status" data-press-result="" className="min-w-0 text-foreground/70" data-run-tried-now={said?.is}>{isBusy ? t('specs.cloudRun.waits.askedNow') : said?.is === 'refused' ? t(said.key, said.values) : ''}</p>
    </div>
  )
}
