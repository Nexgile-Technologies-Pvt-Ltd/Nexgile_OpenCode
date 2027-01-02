/**
 * THR-24: what the project chat and a thread's card say about Threads' limits and Pause: the
 * line above a paused project's chat (with Resume), a thread's card while it tries a failed
 * request again or waits for the provider's limit or for money (CTL-1), a thread Pause stopped, and
 * the chat's lines for the Daily cap, the Cost limit, a budget at its end, a thread run again after a long idle, Pause / Resume and a chat
 * continued as the project.
 */

import * as React from 'react'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Ban, Clock, Hourglass, MessageSquareShare, Pause, Play, RefreshCw, Wallet } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { ProjectChatEntry, ThreadRecord } from '@nexgile/shared/threads/types'
import { budgetEndWords } from '@nexgile/shared/budgets'
import { idleDuration, THREAD_RETRY_ATTEMPTS } from '@nexgile/shared/threads/limits'
import { builtInLine } from '@nexgile/shared/i18n/built-in'
import { hostNow } from '@nexgile/ui/host-clock'
import { useMemberId } from '@/host'

type EventEntry = Extract<ProjectChatEntry, { kind: 'event' }>

/** The chat events this file draws. */
export const LIMIT_EVENTS = new Set<EventEntry['event']>(['daily_cap', 'cost_limit', 'budget_end', 'idle_wake', 'paused', 'resumed', 'continued_from_chat'])

/** Pause or resume a project; a refusal shows as a toast. */
export async function setProjectPaused(workspaceId: string, projectSlug: string, paused: boolean, t: (key: string) => string): Promise<boolean> {
  try {
    await window.electronAPI.threads.setPaused(workspaceId, projectSlug, paused)
    return true
  } catch (err) {
    toast.error(t(paused ? 'threads.pause.failed' : 'threads.pause.resumeFailed'), { description: err instanceof Error ? err.message : String(err) })
    return false
  }
}

/** The line above a paused project's chat: it is paused, with Resume. */
export function PausedBanner({ workspaceId, projectSlug, pausedAt }: { workspaceId: string; projectSlug: string; pausedAt?: string }) {
  const { t } = useTranslation()
  const [busy, setBusy] = React.useState(false)
  if (!pausedAt) return null
  return (
    <div className="flex items-center gap-2 rounded-md bg-fill-hover px-3 py-2 text-label" role="status" data-testid="project-paused">
      <Pause className="size-4 shrink-0 text-secondary" aria-hidden="true" />
      <span className="min-w-0 flex-1">{t('threads.pause.banner')}</span>
      <Button
        size="sm"
        variant="secondary"
        disabled={busy}
        onClick={() => {
          setBusy(true)
          void setProjectPaused(workspaceId, projectSlug, false, t).finally(() => setBusy(false))
        }}
        data-testid="project-resume"
      >
        <Play className="size-3" aria-hidden="true" />
        {t('threads.pause.resume')}
      </Button>
    </div>
  )
}

/** What is said of a budget at its end: whose it is, and when the work goes on. */
function useBudgetEndWords(): (end: NonNullable<EventEntry['budgetEnd']>) => { title: string; text: string } {
  const { t, i18n } = useTranslation()
  const memberId = useMemberId()
  return (end) => budgetEndWords(end, { say: (key, values) => t(key, values), language: i18n.language, isOwn: memberId !== undefined && end.person === memberId, now: new Date(hostNow()) })
}

/** What is wrong with the provider, and that the thread goes on by itself (#2305). Who repairs a key or an account is what the error says. */
function providerWaitWords(t: TFunction, { trouble, detail }: NonNullable<ThreadRecord['retry']>): string {
  if (trouble === 'account') return [detail && builtInLine(detail, t), t('threads.limits.providerAccount')].filter(Boolean).join(' ')
  return t(trouble === 'away' ? 'threads.limits.providerAway' : 'threads.limits.providerWait')
}

/** A thread's card while it tries a failed request again, waits for a provider limit, or Pause stopped it. */
export function ThreadLimitLine({ thread }: { thread: ThreadRecord }) {
  const { t } = useTranslation()
  const budgetWords = useBudgetEndWords()
  if (thread.running && thread.retry?.kind === 'budget') {
    const words = thread.retry.budgetEnd ? budgetWords(thread.retry.budgetEnd) : null
    return (
      <div className="flex items-start gap-2 px-3 pb-2 text-label-sm text-secondary" data-testid="thread-retry" data-retry-kind="budget">
        <Wallet className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        <span>{words ? `${words.title} ${words.text}` : thread.retry.detail}</span>
      </div>
    )
  }
  if (thread.running && thread.retry) {
    const providerLimit = thread.retry.kind === 'provider_limit'
    return (
      <div className="flex items-start gap-2 px-3 pb-2 text-label-sm text-secondary" data-testid="thread-retry" data-retry-kind={thread.retry.kind} title={thread.retry.detail}>
        {providerLimit ? <Hourglass className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" /> : <RefreshCw className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />}
        <span>
          {providerLimit
            ? providerWaitWords(t, thread.retry)
            : t('threads.limits.retrying', { attempt: thread.retry.attempt, of: THREAD_RETRY_ATTEMPTS })}
        </span>
      </div>
    )
  }
  if (!thread.running && !thread.resolvedAt && thread.stopped?.reason === 'paused') {
    return (
      <div className="flex items-start gap-2 px-3 pb-2 text-label-sm text-secondary" data-testid="thread-stopped-paused">
        <Pause className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        <span>{t('threads.pause.stopped')}</span>
      </div>
    )
  }
  return null
}

/** How long a thread sat idle, in words. */
function useIdleWords(): (minutes: number) => string {
  const { t } = useTranslation()
  return (minutes: number) => {
    const { days, hours, minutes: rest } = idleDuration(minutes)
    if (days > 0) return t('threads.limits.idle.days', { count: days })
    if (hours > 0) return t('threads.limits.idle.hours', { count: hours })
    return t('threads.limits.idle.minutes', { count: rest })
  }
}

/** A day of the workspace ends by its clock, which is not midnight for everybody who reads it. */
function isMidnight(at: string): boolean {
  const time = new Date(at)
  return time.getHours() === 0 && time.getMinutes() === 0
}

/** One of the chat's lines for the limits, Pause and a chat continued as the project. */
export function LimitEventLine({ entry, thread }: { entry: EventEntry; thread?: ThreadRecord }) {
  const { t } = useTranslation()
  const idleWords = useIdleWords()
  const budgetWords = useBudgetEndWords()
  let icon: React.ReactNode
  let text: string
  switch (entry.event) {
    case 'daily_cap':
      icon = <Ban className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
      text = entry.until && !isMidnight(entry.until)
        ? t('threads.limits.dailyCapUntil', { time: new Date(entry.until).toLocaleString(shownLocale(), { weekday: 'short', hour: 'numeric', minute: '2-digit' }), cap: entry.count ?? 0 })
        : t('threads.limits.dailyCap', { cap: entry.count ?? 0 })
      break
    case 'cost_limit':
      icon = <Wallet className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
      text = t('threads.limits.costLimit')
      break
    case 'budget_end':
      icon = <Wallet className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      text = entry.budgetEnd ? t('threads.limits.budgetHolds', budgetWords(entry.budgetEnd)) : (entry.detail ?? '')
      break
    case 'idle_wake':
      icon = <Clock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      text = entry.tokens
        ? t('threads.limits.idleWake', { title: thread?.title ?? '', idle: idleWords(entry.minutes ?? 0), tokens: entry.tokens.toLocaleString(shownLocale()) })
        : t('threads.limits.idleWakeNoTokens', { title: thread?.title ?? '', idle: idleWords(entry.minutes ?? 0) })
      break
    case 'paused':
      icon = <Pause className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      text = t('threads.pause.pausedLine')
      break
    case 'resumed':
      icon = <Play className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      text = t('threads.pause.resumedLine')
      break
    case 'continued_from_chat':
      icon = <MessageSquareShare className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      text = t(entry.running ? 'threads.continueChat.fromChatRunning' : 'threads.continueChat.fromChat', { title: entry.title ?? '' })
      break
    default:
      return null
  }
  return (
    <li className={`flex items-start gap-2 px-1 py-1 text-label text-secondary ${entry.event === 'idle_wake' ? 'ml-4' : ''}`} data-chat-kind="limit-event" data-event={entry.event}>
      {icon}
      <span>{text}</span>
    </li>
  )
}
