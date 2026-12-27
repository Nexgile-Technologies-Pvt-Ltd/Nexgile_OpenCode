/**
 * The pull requests of a work item, on its page (SPC-12 step 8): each linked pull request with its state, checks,
 * review, head branch, author and last change, how it was linked, "Not reachable since <date>" when its Git host no
 * longer returns it, and Unlink for people who may change the item. A Done item with a pull request still open says
 * so ("Done, with an open pull request"): the status rules never move an item out of Done.
 *
 * Titles, branches and logins are the host's data, written as text; only the https address of a pull request is a link.
 * A pull request a person unlinks is never linked again by its mentions (SPC-12 step 3).
 */
import { dateTimeFormat } from '../../format'
import { useTranslation } from 'react-i18next'
import type { PullRequestLink, WorkItemStatus } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { CHECKS_KEYS, doneWithOpenPullRequest, ORIGIN_KEYS, pullRequestName, REVIEW_KEYS, safePullRequestUrl, shownChecks, STATE_KEYS } from './model'

export interface PullRequestListProps {
  links: readonly PullRequestLink[]
  status: WorkItemStatus
  /** Unlink is offered (the person may change the item, and it is not canceled). */
  canUnlink: boolean
  busy?: boolean
  now: number
  onUnlink(link: PullRequestLink): void
}

function dateOf(iso: string, locale: string): string {
  const at = new Date(iso)
  return Number.isNaN(at.getTime()) ? iso : dateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric' }).format(at)
}

export function PullRequestRow({ link, canUnlink, busy, now, onUnlink }: { link: PullRequestLink; canUnlink: boolean; busy: boolean; now: number; onUnlink(link: PullRequestLink): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const ref = link.ref
  const href = safePullRequestUrl(ref.url)
  const name = pullRequestName(ref)
  const checks = shownChecks(ref)
  const updated = ref.updatedAt ? relativeTime(ref.updatedAt, now, locale) : null
  return (
    <li className="flex flex-col gap-1 rounded-md border border-border p-2 text-label-sm" data-item-link="pull_request" data-pr={name} data-pr-state={ref.state ?? ''}>
      <div className="flex flex-wrap items-center gap-2">
        {href ? <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="font-mono underline-offset-2 hover:underline">{name}</a> : <span className="font-mono">{name}</span>}
        {ref.title && <span className="min-w-0 break-words" data-pr-title="" {...nameProps(ref.title, 200)} />}
        {canUnlink && (
          <SecondaryButton className="ml-auto" onClick={() => onUnlink(link)} disabled={busy} aria-label={t('specs.prs.unlinkLabel', { pr: name })} data-pr-unlink="">
            {t('specs.prs.unlink')}
          </SecondaryButton>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-foreground/70">
        {ref.state ? <span className="rounded-full border border-border px-2 py-0.5 text-foreground" data-pr-field="state">{t(STATE_KEYS[ref.state])}</span> : <span data-pr-field="state">{t('specs.prs.notRead')}</span>}
        {checks && <span data-pr-field="checks" data-pr-checks={checks}>{t('specs.prs.checksLabel', { checks: t(CHECKS_KEYS[checks]) })}</span>}
        {ref.review && <span data-pr-field="review" data-pr-review={ref.review}>{t('specs.prs.reviewLabel', { review: t(REVIEW_KEYS[ref.review]) })}</span>}
        {ref.headRef && <span className="font-mono" data-pr-field="branch" {...nameProps(ref.headRef, 80)} />}
        {ref.author && <span data-pr-field="author">{t('specs.prs.byAuthor', { author: ref.author })}</span>}
        {updated && ref.updatedAt && <time dateTime={ref.updatedAt} data-pr-field="updated">{t('specs.prs.updated', { when: updated })}</time>}
        <span data-pr-field="origin">{t(ORIGIN_KEYS[link.origin])}</span>
      </div>
      {ref.staleSince && <p className="text-label-sm text-foreground/70" data-pr-stale="">{t('specs.prs.notReachable', { date: dateOf(ref.staleSince, locale) })}</p>}
    </li>
  )
}

export function PullRequestList({ links, status, canUnlink, busy = false, now, onUnlink }: PullRequestListProps) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-2 empty:hidden" data-item-pull-requests="">
      {doneWithOpenPullRequest(status, links.map(l => l.ref)) && <p className="text-label-sm text-foreground/70" data-pr-done-open="">{t('specs.prs.doneWithOpen')}</p>}
      {links.length > 0 && <ul className="flex flex-col gap-2">{links.map(link => <PullRequestRow key={link.id} link={link} canUnlink={canUnlink} busy={busy} now={now} onUnlink={onUnlink} />)}</ul>}
    </div>
  )
}
