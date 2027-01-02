/**
 * **Code** of a work item (WRK-2): its pull requests (SPC-12) with their branch, state, checks and review, and the
 * cloud threads that worked on it. When and by whom a pull request was changed stands in its tooltip and is read out.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { GitBranch, GitPullRequest, MessagesSquare } from 'lucide-react'
import type { PullRequestLink, WorkItemDetail, WorkItemLink } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { formatDate, formatList } from '../../format'
import { nameProps } from '../../shell/display'
import { CHECKS_KEYS, doneNote, ORIGIN_KEYS, pullRequestLinks, pullRequestName, REVIEW_KEYS, safePullRequestUrl, shownChecks, STATE_KEYS } from '../prs/model'
import { emptied } from '../hooks/emptied'
import { SectionHeading } from './ItemFold'
import { useKept } from './item-memory'
import { AddOrNot, Rest } from './ItemRestsOn'

export interface ItemCodeProps {
  item: Pick<WorkItemDetail, 'links' | 'status'>
  canChange: boolean
  saving: boolean
  now: number
  /** The address of a pull request is being written. */
  isOpen: boolean
  onDone(): void
  onAdd(url: string, done: () => void): void
  onUnlink(linkId: string): void
}

export function ItemCode({ item, canChange, saving, now, isOpen, onDone, onAdd, onUnlink }: ItemCodeProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const locale = i18n.language || 'en'
  const pullRequests = pullRequestLinks(item.links)
  const note = doneNote(item.status, pullRequests.map((link) => link.ref))
  const threads = item.links.filter((link): link is Extract<WorkItemLink, { kind: 'thread' }> => link.kind === 'thread')
  if (pullRequests.length + threads.length === 0 && !isOpen) return null
  return (
    <section aria-labelledby={id} className="item-code" data-item-code="">
      <SectionHeading id={id}>{t('specs.workItems.fields.code')}</SectionHeading>
      {note && <p className="text-label-sm" data-pr-done-open="">{'pr' in note ? t(note.key, { pr: note.pr }) : t(note.key)}</p>}
      <ul className="flex min-w-0 flex-col gap-1.5 empty:hidden" data-item-pull-requests="">
        {pullRequests.map((link) => <PullRequest key={link.id} link={link} canChange={canChange} saving={saving} now={now} locale={locale} onUnlink={onUnlink} />)}
        {threads.map((link) => (
          <Rest key={link.id} icon={MessagesSquare} data-item-link="thread">
            {t('specs.workItems.page.thread')} <time dateTime={link.createdAt} className="text-secondary">{relativeTime(link.createdAt, now, locale) ?? ''}</time>
          </Rest>
        ))}
      </ul>
      {isOpen && <PullRequestForm saving={saving} onAdd={onAdd} onDone={onDone} />}
    </section>
  )
}

function PullRequest({ link, canChange, saving, now, locale, onUnlink }: { link: PullRequestLink; canChange: boolean; saving: boolean; now: number; locale: string; onUnlink(linkId: string): void }) {
  const { t } = useTranslation()
  const { ref } = link
  const href = safePullRequestUrl(ref.url)
  const name = pullRequestName(ref)
  const checks = shownChecks(ref)
  const updated = ref.updatedAt ? relativeTime(ref.updatedAt, now, locale) : null
  const facts = [
    ref.takesBack && t('specs.prs.takesBack'),
    ref.state ? t(STATE_KEYS[ref.state]) : t('specs.prs.notRead'),
    checks && t('specs.prs.checksLabel', { checks: t(CHECKS_KEYS[checks]) }),
    ref.review && t('specs.prs.reviewLabel', { review: t(REVIEW_KEYS[ref.review]) }),
  ].filter((fact): fact is string => !!fact)
  const about = [ref.author && t('specs.prs.byAuthor', { author: ref.author }), updated && t('specs.prs.updated', { when: updated }), t(ORIGIN_KEYS[link.origin])].filter((fact): fact is string => !!fact)
  return (
    <>
      <Rest icon={GitPullRequest} data-item-link="pull_request" data-pr={name} data-pr-state={ref.state ?? ''} data-pr-takes-back={ref.takesBack} busy={saving} off={canChange ? t('specs.prs.unlinkLabel', { pr: name }) : undefined} onOff={() => onUnlink(link.id)}>
        {href ? <a href={href} target="_blank" rel="noopener noreferrer nofollow" title={formatList(about, { locale })} className="rounded-sm underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{name}</a> : name}
        {ref.title && <span className="line-clamp-2" data-pr-title="" {...nameProps(ref.title, 200)} />}
        <span className="block text-caption text-secondary" data-pr-field="state" data-pr-checks={checks ?? undefined} data-pr-review={ref.review ?? undefined}>{facts.join(' · ')}</span>
        <span className="sr-only">{formatList(about, { locale })}</span>
        {ref.staleSince && <span className="block text-caption" data-pr-stale="">{t('specs.prs.notReachable', { date: formatDate(ref.staleSince, { locale }) })}</span>}
      </Rest>
      {ref.headRef && <Rest icon={GitBranch} data-pr-field="branch"><span {...nameProps(ref.headRef, 80)} /></Rest>}
    </>
  )
}

function PullRequestForm({ saving, onAdd, onDone }: { saving: boolean; onAdd: ItemCodeProps['onAdd']; onDone(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [url, setUrl] = useKept('pullRequest', '')
  const stop = () => {
    setUrl('')
    onDone()
  }
  return (
    <form
      className="flex min-w-0 flex-col gap-1.5 text-label-sm"
      onSubmit={(event) => {
        event.preventDefault()
        if (!url.trim()) return
        onAdd(url.trim(), () => {
          setUrl(emptied(url))
          onDone()
        })
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        stop()
      }}
    >
      <label htmlFor={id} className="text-secondary">{t('specs.workItems.page.addPullRequest')}</label>
      <input id={id} type="url" autoFocus className="item-value-box" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://github.com/owner/repo/pull/1" aria-describedby={`${id}-hint`} data-item-pr-url="" />
      <p id={`${id}-hint`} className="text-caption text-secondary">{t('specs.workItems.page.addPullRequestHint')}</p>
      <AddOrNot disabled={saving || !url.trim()} onNot={stop} />
    </form>
  )
}
