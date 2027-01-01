/** Small pieces that the list and the page of pull requests share. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert, CircleCheck, CircleDashed, CircleX, GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft, UserCheck, type LucideIcon } from 'lucide-react'
import type { PullRequestEntry } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { pullRequestRefusal } from './problems'
import { CHECKS_KEYS, REVIEW_KEYS, sizeWords, STATE_KEYS } from './words'

export type Tone = 'good' | 'bad' | 'waits' | 'plain' | 'done'
const TONES: Readonly<Record<Tone, string>> = {
  good: 'bg-success-tint text-success', bad: 'bg-destructive-tint text-destructive', waits: 'bg-info-tint text-info', plain: 'bg-fill-hover text-secondary', done: 'bg-accent-tint text-accent',
}

export function Pill({ tone, icon: Icon, children, name }: { tone: Tone; icon?: LucideIcon; children: ReactNode; name?: string }) {
  return (
    <span className={`inline-flex max-w-full items-center gap-1 rounded-full px-2.5 py-0.5 text-label-sm font-medium ${TONES[tone]}`} data-pill={name}>
      {Icon && <Icon aria-hidden="true" className="size-3.5 shrink-0" />}
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </span>
  )
}

const CHECKS_LOOK: Readonly<Record<Exclude<PullRequestEntry['checks'], 'none'>, readonly [Tone, LucideIcon]>> = { passing: ['good', CircleCheck], failing: ['bad', CircleX], pending: ['waits', CircleDashed] }
/** Nothing where the Git host has no checks. */
export function ChecksPill({ checks }: { checks: PullRequestEntry['checks'] }) {
  const { t } = useTranslation()
  if (checks === 'none') return null
  const [tone, icon] = CHECKS_LOOK[checks]
  return <Pill tone={tone} icon={icon} name={`checks-${checks}`}>{t(CHECKS_KEYS[checks])}</Pill>
}

/** `missing`: how many approvals a merge waits for, where the Git host says a number. */
export function ReviewPill({ review, missing = null }: { review: PullRequestEntry['review']; missing?: number | null }) {
  const { t } = useTranslation()
  if (review === 'changes_requested') return <Pill tone="bad" icon={CircleAlert} name="review-changes">{t(REVIEW_KEYS[review])}</Pill>
  if (missing) return <Pill tone="waits" icon={UserCheck} name="review-missing">{t('web.pullRequests.review.missing', { count: missing, number: formatNumber(missing) })}</Pill>
  if (review === 'none') return null
  return <Pill tone={review === 'approved' ? 'good' : 'waits'} icon={UserCheck} name={`review-${review}`}>{t(REVIEW_KEYS[review])}</Pill>
}

const STATE_LOOK: Readonly<Record<PullRequestEntry['state'], readonly [Tone, LucideIcon]>> = { open: ['good', GitPullRequest], draft: ['plain', GitPullRequestDraft], merged: ['done', GitMerge], closed: ['bad', GitPullRequestClosed] }
export function StatePill({ state }: { state: PullRequestEntry['state'] }) {
  const { t } = useTranslation()
  const [tone, icon] = STATE_LOOK[state]
  return <Pill tone={tone} icon={icon} name={`state-${state}`}>{t(STATE_KEYS[state])}</Pill>
}

/** `+120 −30`, and read out in words. */
export function Size({ additions, deletions }: { additions: number | null; deletions: number | null }) {
  const { t } = useTranslation()
  if (additions === null && deletions === null) return null
  return (
    <span className="whitespace-nowrap tabular-nums" data-size="">
      <span aria-hidden="true">{additions !== null && <span className="text-success">+{formatNumber(additions)}</span>} {deletions !== null && <span className="text-destructive">−{formatNumber(deletions)}</span>}</span>
      <span className="sr-only">{sizeWords(t, { additions, deletions })}</span>
    </span>
  )
}

/** What could not be read, and a way to try again. */
export function NotRead({ error, reading, onRetry }: { error: unknown; reading: boolean; onRetry(): void }) {
  const { t } = useTranslation()
  const { key, values, silent } = pullRequestRefusal(error)
  if (silent) return null
  return (
    <Notice>
      <span className="flex flex-wrap items-center justify-between gap-2" data-not-read="">
        <span className="min-w-0 wrap-anywhere">{t(key, values)}</span>
        <SecondaryButton onClick={onRetry} disabled={reading} className="min-h-9" data-try-again="">{t('cloud.common.tryAgain')}</SecondaryButton>
      </span>
    </Notice>
  )
}
