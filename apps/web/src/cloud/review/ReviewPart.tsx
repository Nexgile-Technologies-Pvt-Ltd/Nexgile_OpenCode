/**
 * PRQ-1: what the automatic review says of a pull request, under every card in Cowork that shows one: how much is open, and with one press each finding with
 * what a person can do about it. It draws nothing for a pull request that nobody reviews. PRQ-2: also which rules of the team it followed, and what the reviews
 * of the pull request cost of what they may.
 */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight, RefreshCw, ScanSearch } from 'lucide-react'
import { FINDING_SEVERITIES, memberAllows, type MemberStanding, type PullRequestReviewAnswer, type ReviewFinding } from '@nexgile/platform-client'
import { requestHostName } from '@nexgile/shared/threads/pull-requests'
import { Info_Badge, type BadgeColor } from '@/components/info/Info_Badge'
import { Button } from '@/components/ui/button'
import type { HostPullRequestReviewProps } from '@/host/types'
import { formatDollars } from '../../format'
import { apart } from '../../shell/display'
import { useFlagOffByDefault } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { FindingCard } from './FindingCard'
import { isReviewing, usePullRequestReview, type ReviewClient, type ReviewState, type ReviewStore } from './review-store'
import { brokenRules, COUNT_KEYS, keyAt, pullRequestAt, rulesOf, standKey, type ReviewProblem } from './review-words'
import { Words } from './Words'

const COUNT_COLORS: Readonly<Record<ReviewFinding['severity'], BadgeColor>> = { must: 'destructive', should: 'warning', note: 'default' }

/** Of one pull request, read while it is on the screen. */
export default function ReviewOfPullRequest({ orgId, who, client = platform, url, isOpen }: HostPullRequestReviewProps & { orgId: string; who: MemberStanding; client?: ReviewClient }) {
  const canStart = useFlagOffByDefault('cloud.start_outside', orgId) === 'on'
  const at = pullRequestAt(url)
  const [place, isInSight] = useInSight()
  const { state, store } = usePullRequestReview(client, orgId, at, { isOpen, isInSight: isInSight && at !== null })
  const mayWrite = memberAllows(who, 'workspace.create')
  const mayStart = memberAllows(who, 'cowork.threads.start')
  return (
    <div ref={place} className="min-w-0 empty:h-px">
      {at && <ReviewPart url={url} isOpen={isOpen} state={state} store={store} mayWrite={mayWrite} mayAsk={mayStart} canStart={mayStart && canStart} />}
    </div>
  )
}

/** Whether it is on the screen, or nearly: a long chat has many cards, and only those that somebody sees ask. */
function useInSight(): [(element: HTMLElement | null) => void, boolean] {
  const [element, setElement] = useState<HTMLElement | null>(null)
  const [isInSight, setInSight] = useState(typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    if (!element || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver((entries) => setInSight(entries.at(-1)?.isIntersecting ?? false), { rootMargin: '200px' })
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])
  return [setElement, isInSight]
}

export interface ReviewPartProps {
  url: string
  isOpen: boolean
  state: ReviewState
  store: Pick<ReviewStore, 'load' | 'again' | 'setStatus' | 'fix'>
  mayWrite: boolean
  mayAsk: boolean
  canStart: boolean
}

export function ReviewPart({ url, isOpen, state, store, mayWrite, mayAsk, canStart }: ReviewPartProps) {
  const { t } = useTranslation()
  const id = useId()
  const [isShown, setShown] = useState(false)
  const [isAsking, setAsking] = useState(false)
  const [refused, setRefused] = useState<ReviewProblem | null>(null)
  const { answer } = state
  const review = answer?.review ?? null
  const findings = answer?.findings ?? []
  // a repository that nobody turned on, or that this person may not read, shows nothing at all
  if (!answer || (!answer.isOn && !review)) return null
  const host = requestHostName(url)
  const counts = FINDING_SEVERITIES.map((severity) => ({ severity, count: findings.filter((f) => f.status === 'open' && f.severity === severity).length })).filter((c) => c.count > 0)
  const isBusy = isReviewing(answer)
  const stand = standKey(review)
  const again = async () => {
    if (isAsking) return
    setAsking(true)
    setRefused(null)
    const problem = await store.again()
    setRefused(problem?.silent ? null : problem)
    setAsking(false)
  }
  const says = stand ? t(keyAt(url, stand), { host }) : counts.length === 0 ? t('cloud.review.nothing') : null
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-1.5 border-t border-separator pt-2 text-label-sm" data-review={review?.status ?? 'none'}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <h4 id={`${id}-title`} className="flex items-center gap-1.5 font-medium">
          <ScanSearch aria-hidden="true" className="size-4 shrink-0 text-secondary" />
          {t('cloud.review.title')}
        </h4>
        {counts.map(({ severity, count }) => <Info_Badge key={severity} color={COUNT_COLORS[severity]} data-review-count={severity}>{t(COUNT_KEYS[severity], { count })}</Info_Badge>)}
        {isOpen && mayAsk && answer.isOn && !isBusy && (
          <Button size="sm" variant="ghost" className="ml-auto max-sm:min-h-11" disabled={isAsking} aria-busy={isAsking || undefined} onClick={() => void again()} data-review-again="">
            <RefreshCw aria-hidden="true" className="size-3.5" />
            {t(review ? 'cloud.review.again' : 'cloud.review.now.button')}
          </Button>
        )}
      </div>
      <p role="status" className="min-w-0 wrap-anywhere text-secondary empty:hidden" data-review-stand="">{says}</p>
      {review?.status === 'completed' && review.summary && <p dir="auto" className="min-w-0 wrap-anywhere text-foreground"><Words text={review.summary} /></p>}
      {review?.status === 'completed' && review.counts && (
        <p className="text-tertiary">{t('cloud.review.read', { count: review.counts.files, read: review.counts.filesRead, commit: review.headSha.slice(0, 7) })}</p>
      )}
      {review && <Followed answer={answer} />}
      {review?.hostError && <p className="wrap-anywhere text-info">{t(review.hostError === 'access_lost' ? 'cloud.review.notAllowed' : 'cloud.review.notShown', { host })}</p>}
      {state.problem && (
        <p role="alert" className="flex min-w-0 flex-wrap items-center gap-2 text-destructive">
          <span className="min-w-0 wrap-anywhere">{t(state.problem.key, state.problem.values)}</span>
          <Button size="sm" variant="secondary" className="max-sm:min-h-11" disabled={state.isReading} onClick={() => void store.load()}>{t('cloud.review.retry')}</Button>
        </p>
      )}
      {refused && <p role="alert" className="wrap-anywhere text-destructive">{t(keyAt(url, refused.key), refused.values)}</p>}
      {findings.length > 0 && (
        <>
          <Button size="sm" variant="ghost" className="-ml-1 self-start max-sm:min-h-11" aria-expanded={isShown} aria-controls={`${id}-list`} onClick={() => setShown((v) => !v)} data-review-show="">
            <ChevronRight aria-hidden="true" className={`size-3.5 ${isShown ? 'rotate-90' : 'rtl:rotate-180'}`} />
            {t(isShown ? 'cloud.review.hide' : 'cloud.review.show', { count: findings.length })}
          </Button>
          <ul id={`${id}-list`} hidden={!isShown} className={isShown ? 'flex min-w-0 flex-col gap-2' : undefined} aria-label={t('cloud.review.findings')}>
            {isShown &&
              findings.map((f) => (
                <FindingCard
                  key={f.id} finding={f} url={url} isOpen={isOpen}
                  onStatus={mayWrite ? (status) => store.setStatus(f.id, status) : undefined}
                  onFix={canStart ? () => store.fix(f.id) : undefined}
                />
              ))}
          </ul>
        </>
      )}
    </section>
  )
}

/** "Follows REVIEW.md", the rule that the change breaks, and "$0.34 of $2.00". */
function Followed({ answer: { review, findings, spentUsd, limitUsd } }: { answer: PullRequestReviewAnswer }) {
  const { t } = useTranslation()
  const { files, isOneUnread } = rulesOf(review)
  const [rule, ...rules] = brokenRules(findings)
  // a platform of the release before does not say it
  const cost = spentUsd !== undefined && limitUsd !== undefined && spentUsd > 0 ? t('cloud.review.cost', { spent: formatDollars(spentUsd), limit: formatDollars(limitUsd) }) : null
  if (files.length === 0 && !isOneUnread && cost === null) return null
  const more = [
    ...(rule === undefined ? [] : [rules.length === 0 ? t('cloud.review.rules.broken', { rule: apart(rule) }) : t('cloud.review.rules.brokenMore', { rule: apart(rule), count: rules.length })]),
    ...(cost === null ? [] : [cost]),
  ].join(' · ')
  return (
    <div className="flex min-w-0 flex-col text-tertiary" data-review-followed={files.length}>
      {files.length > 0 && <p className="wrap-anywhere text-secondary" title={files.join('\n')}>{files.length === 1 ? t('cloud.review.rules.follows', { path: apart(files[0]!) }) : t('cloud.review.rules.followsMore', { path: apart(files[0]!), count: files.length - 1 })}</p>}
      {more !== '' && <p dir="auto" className="wrap-anywhere">{more}</p>}
      {isOneUnread && <p className="wrap-anywhere text-info">{t('cloud.review.rules.unread')}</p>}
    </div>
  )
}
