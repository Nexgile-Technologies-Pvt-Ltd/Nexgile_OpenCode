/** **Let an agent repair this**: for a comment, a conversation or a failed check (PRQ-5). It starts a thread that works on the branch, and says how far it is. */
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink } from 'lucide-react'
import type { PullRequestRepair, PullRequestRepairBody } from '@nexgile/platform-client'
import { isEndedCoworkThread } from '@nexgile/platform-client'
import { requestNumber } from '@nexgile/shared/threads/pull-requests'
import { fixKey, keyAt } from '../../review/review-words'
import { SecondaryButton } from '../../../pages/page-parts'
import { useStep } from '../../use-step'
import { LINK } from '../../looks'
import type { PullRequestClient } from '../differences'
import type { At } from '../use-pull-requests'
import { repairRefusal } from './words'

export type RepairAbout = PullRequestRepairBody['about']
/** Starts the thread; the page then shows its state. */
export type StartRepair = (about: RepairAbout) => Promise<void>

export function useStartRepair(client: PullRequestClient, at: At, head: string | null, onStarted: () => void): StartRepair {
  return useCallback(async (about) => {
    if (head === null) return
    await client.call('pullRequestReview.repair', { params: at, body: { head, about } })
    onStarted()
  }, [client, at, head, onStarted])
}

/** An agent is at it, or its repair waits to be taken: a second one would do the same. */
export const isBeingRepaired = (repair: PullRequestRepair | null): boolean => repair !== null && (!isEndedCoworkThread(repair.state) || repair.pullRequest?.state === 'open')

function Out({ href, children }: { href: string; children: string }) {
  if (!/^https?:\/\//.test(href)) return null
  return <a href={href} target="_blank" rel="noopener noreferrer" className={`${LINK} inline-flex items-center gap-1 max-sm:min-h-11`}>{children}<ExternalLink aria-hidden="true" className="size-3 shrink-0" /></a>
}

export function RepairLine({ repair }: { repair: PullRequestRepair | null }) {
  const { t } = useTranslation()
  if (!repair) return null
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-label-sm text-secondary" role="status" data-repair={repair.state}>
      <span>{t(fixKey(repair))}</span>
      {repair.pullRequest && <Out href={repair.pullRequest.url}>{t(keyAt(repair.pullRequest.url, 'cloud.review.fix.pullRequest'), { number: repair.pullRequest.number === null ? '' : requestNumber(repair.pullRequest.url, repair.pullRequest.number) })}</Out>}
      {repair.link && <Out href={repair.link}>{t('cloud.review.fix.thread')}</Out>}
    </p>
  )
}

/** `before`: what has to be done first, such as storing the words that the agent reads. */
export function RepairButton({ about, repair, host, start, before }: { about: RepairAbout; repair: PullRequestRepair | null; host: string; start: StartRepair; before?: () => Promise<unknown> }) {
  const { t } = useTranslation()
  const { busy, error, run } = useStep()
  if (isBeingRepaired(repair)) return null
  const refusal = error === null ? null : repairRefusal(error, host)
  return (
    <>
      <SecondaryButton className="min-h-9 max-sm:min-h-11" disabled={busy} aria-busy={busy || undefined} title={t('web.pullRequests.repair.hint')} onClick={() => run(async () => { await before?.(); await start(about) })} data-repair-this="">
        {t(busy ? 'cloud.review.fix.busy' : 'web.pullRequests.repair.button')}
      </SecondaryButton>
      {refusal && !refusal.silent && <p role="alert" className="basis-full text-label-sm wrap-anywhere text-destructive" data-repair-refused="">{t(refusal.key, refusal.values)}</p>}
    </>
  )
}
