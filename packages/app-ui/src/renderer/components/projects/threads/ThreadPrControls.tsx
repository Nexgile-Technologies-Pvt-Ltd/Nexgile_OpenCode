/**
 * A thread's pull request on the project page: the PR card under the thread's card (THR-15), its
 * switches and the lines the PR watcher posts under it (THR-16), the badge on an Overview row and
 * the buttons the Pull requests tab shares with the card.
 */

import * as React from 'react'
import { useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, GitMerge, GitPullRequest, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Info_Badge } from '@/components/info'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import type { ProjectChatEntry, ThreadPr, ThreadRecord } from '@nexgile/shared/threads/types'
import { threadState } from '@nexgile/shared/threads/state'
import { requestHostName, threadPrButtonKeys, threadPrButtons, threadPrLabelKeys, threadPrStatusKeys, type ThreadPrButton } from '@nexgile/shared/threads/pull-requests'
import { THREAD_PR_BADGE_KEYS, isPrWatched, threadPrBadge, type ThreadPrBadge } from '@nexgile/shared/threads/pr-watch'
import { prNewsText } from './pr-news-text'

type BadgeColor = 'success' | 'warning' | 'destructive' | 'default' | 'muted'

/** The color of each PR badge: red when checks fail, amber when changes are asked for. */
const BADGE_COLORS: Record<ThreadPrBadge, BadgeColor> = {
  merged: 'success',
  closed: 'muted',
  draft: 'muted',
  checks_failing: 'destructive',
  changes_requested: 'warning',
  checks_running: 'default',
  approved: 'success',
  open: 'default',
}

/** THR-16: a thread's PR in one word (Merged, Closed, Draft, Checks failing, …), with its number (RUN-19: `!12` for a GitLab merge request). */
export function ThreadPrBadgeView({ pr }: { pr: Pick<ThreadPr, 'number' | 'state' | 'checks' | 'review'> & { url?: string } }) {
  const { t } = useTranslation()
  const badge = threadPrBadge(pr)
  const key = threadPrLabelKeys(pr.url).badge
  return (
    <Info_Badge color={BADGE_COLORS[badge]} data-pr-badge={badge} data-pr-number={pr.number}>
      {t(key, { pr: pr.number, badge: t(THREAD_PR_BADGE_KEYS[badge]) })}
    </Info_Badge>
  )
}

function cleanError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  return message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

/**
 * THR-15: a button of a thread's pull request. **Review PR** opens the address the app gives back
 * (only a PR's https address); the others act in the app. **Create PR** says which one it opened: its
 * card stands below the thread's last report, often far from the button that was pressed.
 */
export async function threadPrAction(action: ThreadPrButton, workspaceId: string, projectSlug: string, threadId: string, t: TFunction): Promise<void> {
  try {
    const result = await window.electronAPI.threads.prAction(workspaceId, projectSlug, threadId, action)
    if (result.openUrl) await window.electronAPI.openUrl(result.openUrl)
    if (action === 'create_pr' && result.pr) {
      const { number, url } = result.pr
      toast.success(t('threads.pr.created', { requestTitle: t(threadPrLabelKeys(url).title, { pr: number }) }), {
        description: t('threads.pr.createdHint'),
        action: {
          label: t(threadPrButtonKeys('review_pr', url).label),
          onClick: () => { void threadPrAction('review_pr', workspaceId, projectSlug, threadId, t) },
        },
      })
    }
  } catch (err) {
    toast.error(t('threads.pr.actionFailed'), { description: cleanError(err) })
  }
}

/** THR-15: the buttons a thread's PR shows now (`threadPrButtons`); one runs at a time. */
export function ThreadPrButtons({ thread, onAction }: { thread: ThreadRecord; onAction: (action: ThreadPrButton) => void | Promise<void> }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState<ThreadPrButton | null>(null)
  const buttons = threadPrButtons({ state: threadState(thread), pr: thread.pr, branch: thread.branch, pushed: thread.pushed })
  if (buttons.length === 0) return null
  const run = (action: ThreadPrButton) => {
    setBusy(action)
    void Promise.resolve(onAction(action)).finally(() => setBusy(null))
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="thread-pr-buttons">
      {buttons.map(action => (
        <Button
          key={action}
          size="sm"
          variant={action === 'merge_it' || action === 'create_pr' ? 'secondary' : 'ghost'}
          disabled={busy !== null}
          title={t(threadPrButtonKeys(action, thread.pr?.url).hint, { host: requestHostName(thread.pr?.url ?? '') })}
          onClick={() => run(action)}
          data-pr-action={action}
        >
          {busy === action && <Loader2 className="size-3 animate-spin" aria-hidden="true" />}
          {t(threadPrButtonKeys(action, thread.pr?.url).label)}
        </Button>
      ))}
    </div>
  )
}

/**
 * THR-16: the PR card's switches, while the PR is open: **Tell the thread about failing checks and
 * review comments** (on until the person turns it off) and **Merge when ready** (off until the
 * person turns it on).
 */
export function PrCardSwitches({ workspaceId, projectSlug, thread }: { workspaceId: string; projectSlug: string; thread: ThreadRecord }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  if (!isPrWatched(thread)) return null
  const pr = thread.pr
  const set = async (name: 'watch' | 'mergeWhenReady', on: boolean) => {
    setBusy(true)
    try {
      await window.electronAPI.threads.setPrSwitch(workspaceId, projectSlug, thread.id, name, on)
    } catch (err) {
      toast.error(t('threads.pr.switchFailed'), { description: cleanError(err) })
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-1.5" data-testid="pr-card-switches">
      <label className="flex items-center justify-between gap-3 text-label-sm">
        <span>{t('threads.pr.watch')}</span>
        <Switch
          checked={pr.watch !== false}
          disabled={busy}
          onCheckedChange={(on) => { void set('watch', on) }}
          aria-label={t('threads.pr.watch')}
          data-testid="pr-switch-watch"
        />
      </label>
      <label className="flex items-center justify-between gap-3 text-label-sm" title={t('threads.pr.mergeWhenReadyHint')}>
        <span>{t('threads.pr.mergeWhenReady')}</span>
        <Switch
          checked={pr.mergeWhenReady === true}
          disabled={busy}
          onCheckedChange={(on) => { void set('mergeWhenReady', on) }}
          aria-label={t('threads.pr.mergeWhenReady')}
          data-testid="pr-switch-merge-when-ready"
        />
      </label>
    </div>
  )
}

/**
 * THR-15: a thread's pull request under its card. The entry names the PR; its state, buttons and
 * switches come from the thread's record as it is now, so the card follows the PR each time it is read.
 */
export function PrCard({ entry, thread, workspaceId, projectSlug, onAction }: {
  entry: Extract<ProjectChatEntry, { kind: 'pr_card' }>
  thread?: ThreadRecord
  workspaceId: string
  projectSlug: string
  onAction: (action: ThreadPrButton) => void | Promise<void>
}) {
  const { t } = useTranslation()
  // THR-13: a PR in another of the thread's repositories: its state, read only (buttons and switches act on the thread's own PR).
  if (entry.repo) {
    const other = thread?.repos?.find(r => r.folder === entry.repo)?.pr
    const repoPr = other?.number === entry.number ? other : undefined
    return (
      <li className="ml-4 space-y-1.5 rounded-md px-3 py-2 text-label inset-ring inset-ring-border" data-chat-kind="pr-card" data-thread-id={entry.threadId} data-pr-number={entry.number} data-pr-repo={entry.repo} data-pr-state={repoPr?.state}>
        <div className="flex min-w-0 items-center gap-2">
          <GitPullRequest className="size-4 shrink-0 text-secondary" aria-hidden="true" />
          <span className="shrink-0 font-medium">{t(threadPrLabelKeys(entry.url).title, { pr: entry.number })}</span>
          {repoPr?.title && <span className="min-w-0 truncate text-secondary">{repoPr.title}</span>}
        </div>
        <div className="truncate text-label-sm text-tertiary">{t('threads.pr.inRepo', { repo: repoPr?.repo || entry.repo })}</div>
        {repoPr && <div className="text-label-sm text-secondary" data-testid="pr-card-status">{threadPrStatusKeys(repoPr).map(key => t(key)).join(' · ')}</div>}
        {entry.by === 'person' && <div className="text-label-sm text-tertiary">{t('threads.pr.openedByYou')}</div>}
      </li>
    )
  }
  const pr = thread?.pr?.number === entry.number ? thread.pr : undefined
  return (
    <li className="ml-4 space-y-1.5 rounded-md px-3 py-2 text-label inset-ring inset-ring-border" data-chat-kind="pr-card" data-thread-id={entry.threadId} data-pr-number={entry.number} data-pr-state={pr?.state}>
      <div className="flex min-w-0 items-center gap-2">
        <GitPullRequest className="size-4 shrink-0 text-secondary" aria-hidden="true" />
        <span className="shrink-0 font-medium">{t(threadPrLabelKeys(entry.url).title, { pr: entry.number })}</span>
        {pr?.title && <span className="min-w-0 truncate text-secondary">{pr.title}</span>}
      </div>
      {/* THR-13: a thread across several repositories names each PR's repository. */}
      {pr?.repo && !!thread?.repos?.length && <div className="truncate text-label-sm text-tertiary">{t('threads.pr.inRepo', { repo: pr.repo })}</div>}
      {pr && <div className="text-label-sm text-secondary" data-testid="pr-card-status">{threadPrStatusKeys(pr).map(key => t(key)).join(' · ')}</div>}
      {entry.by === 'person' && <div className="text-label-sm text-tertiary">{t('threads.pr.openedByYou')}</div>}
      {!thread && <div className="text-label-sm text-tertiary">{t('threads.pr.gone')}</div>}
      {thread && pr && <PrCardSwitches workspaceId={workspaceId} projectSlug={projectSlug} thread={thread} />}
      {thread && pr && <ThreadPrButtons thread={thread} onAction={onAction} />}
    </li>
  )
}

/** THR-16: what the PR watcher saw, under the thread's card (ready, a conflict, merged, …). */
export function PrWatchLine({ entry, thread }: { entry: Extract<ProjectChatEntry, { kind: 'event' }>; thread?: ThreadRecord }) {
  const { t } = useTranslation()
  if (!entry.news || !entry.number) return null
  const repoName = entry.folder ? entry.folder.split(/[\\/]/).filter(Boolean).pop() : undefined
  const warn = entry.news === 'conflict' || entry.news === 'merge_failed' || entry.news === 'repair_stopped' || entry.news === 'closed'
  return (
    <li className="ml-4 flex items-start gap-2 px-1 py-1 text-label text-secondary" data-chat-kind="pr-watch" data-thread-id={entry.threadId} data-pr-news={entry.news} data-pr-number={entry.number}>
      {warn ? <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" /> : <GitMerge className="mt-0.5 size-4 shrink-0" aria-hidden="true" />}
      <span>
        {prNewsText(entry, thread, t)}
        {repoName && <span className="text-tertiary" data-testid="pr-watch-repo"> · {repoName}</span>}
      </span>
    </li>
  )
}
