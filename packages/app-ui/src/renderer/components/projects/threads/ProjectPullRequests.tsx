/**
 * The threads panel's **Pull requests** group (THR-16, issue #157), as the Coding Agent's "The Pull
 * requests tab and badges": shown once a thread has a pull request, it lists each one with its
 * number, title and badge, its repository, its thread (click it to open the thread), its checks
 * and review in words, and its buttons. Open and draft pull requests come first
 * (`pullRequestRows`).
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import type { ProjectThreadsState } from '@nexgile/shared/threads/types'
import { requestNumber, threadPrStatusKeys } from '@nexgile/shared/threads/pull-requests'
import { pullRequestRows } from '@nexgile/shared/threads/pr-watch'
import { stackHold, type StackPlaceRow } from '@nexgile/shared/threads/stacks'
import { ThreadPrBadgeView, ThreadPrButtons } from './ThreadPrControls'
import { StackPlaceLine, threadsById } from './StackCard'
import { threadPrAction } from './thread-pr-action'
import { useOpenThreadPane } from './useOpenThreadPane'

/** More rows than a panel shows at once, and how many come with each step after. */
const FIRST_ROWS = 40
const MORE_ROWS = 200

/** How many rows of a long list are drawn: the first ones at once, the others right after that, in parts between which the page answers. */
export function useRowsInSteps(count: number): number {
  const [drawn, setDrawn] = React.useState(FIRST_ROWS)
  React.useEffect(() => {
    if (drawn >= count) return
    const timer = setTimeout(() => React.startTransition(() => setDrawn(rows => rows + MORE_ROWS)), 0)
    return () => clearTimeout(timer)
  }, [drawn, count])
  return drawn
}

export function ProjectPullRequests({ workspaceId, projectSlug, state, places }: {
  workspaceId: string
  projectSlug: string
  state: ProjectThreadsState
  /** PRQ-10: the parts of stacks. */
  places: ReadonlyMap<string, StackPlaceRow>
}) {
  const { t } = useTranslation()
  const openPane = useOpenThreadPane(workspaceId, projectSlug)
  const rows = pullRequestRows(state.threads)
  const drawn = useRowsInSteps(rows.length)
  if (rows.length === 0) {
    return <div className="pane-empty min-h-full px-3.5 py-6 text-label text-tertiary" data-testid="pull-requests-empty">{t('threads.pullRequests.empty')}</div>
  }
  return (
    <ul className="space-y-1.5" data-testid="pull-requests">
      {rows.slice(0, drawn).map(({ thread, pr }) => (
        <li
          key={`${thread.id}#${pr.repo}#${pr.number}`}
          className="space-y-1 rounded-md px-3 py-2 text-label inset-ring inset-ring-border"
          data-thread-id={thread.id}
          data-pr-number={pr.number}
          data-pr-state={pr.state}
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="font-medium tabular-nums">{requestNumber(pr.url, pr.number)}</span>
            <span className="min-w-0 truncate">{pr.title ?? thread.title}</span>
            <ThreadPrBadgeView pr={pr} />
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 text-label-sm text-secondary">
            {pr.repo && <span className="font-mono" data-testid="pull-request-repo">{pr.repo}</span>}
            <span aria-hidden="true">·</span>
            <button type="button" className="min-w-0 truncate text-left hover:underline" onClick={() => openPane(thread.id)} title={t('threads.card.open')} data-testid="pull-request-thread">
              {t('threads.pullRequests.thread', { title: thread.title })}
            </button>
          </div>
          <div className="text-label-sm text-secondary" data-testid="pull-request-status">{threadPrStatusKeys(pr).map(key => t(key)).join(' · ')}</div>
          <StackPlaceLine row={places.get(thread.id)} />
          <ThreadPrButtons thread={thread} hold={state.stacks && places.has(thread.id) ? stackHold(thread, threadsById(state.threads)) : undefined} onAction={(action) => threadPrAction(action, workspaceId, projectSlug, thread.id, t)} />
        </li>
      ))}
    </ul>
  )
}
