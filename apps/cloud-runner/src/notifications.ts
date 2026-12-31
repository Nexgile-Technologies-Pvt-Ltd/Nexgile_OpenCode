/**
 * Thread notifications to the platform (RUN-08 step 8): server-core's `notifyThreads` hook, installed by the runner,
 * sends one runner event per notice through RUN-01's events outbox (kept across restarts, sent in order, retried).
 * PLT-15 forwards them to PLT-12, which delivers them; WEB-15 shows them.
 *
 * The event's envelope carries the project (`projectSlug`: the notification opens it), the thread (`threadId`) and its
 * title (plain text, cut at 200 characters); `data` is
 * what PLT-15's schema for the type takes: counts and codes only (`thread.needs_you` says why: `permission`,
 * `question` or `other`), never the notice's text, since PLT-15 events carry no message content.
 * `threadsFocus` answers `{ focused: false }` (hosts.ts), so no notice is dropped for a tab nobody sees; the web app
 * leaves out the alert of a project that is on its screen (`apps/web/src/notifications/alerts.ts`).
 */
import { randomUUID } from 'node:crypto'
import { RunnerProjectSlug, THREAD_NOTICE_EVENT_TYPES } from '@nexgile/platform-client/internal'
import type { RunnerEventEntry } from './events-outbox.ts'
import { logEvent } from './log.ts'

export interface ThreadNotification {
  workspaceId: string
  projectId: string
  projectSlug: string
  kind: string
  title: string
  body: string
  threadId?: string
}

export interface NotificationDeps {
  emit: (events: RunnerEventEntry[]) => void
  /** The thread's title, when the notice names a thread. */
  threadTitle?: (workspaceId: string, projectSlug: string, threadId: string) => string | undefined
  /** Why a thread needs the person (`thread.needs_you`'s `reason`). */
  needsYouReason?: (workspaceId: string, projectSlug: string, threadId: string) => 'permission' | 'question' | 'plan' | 'other' | undefined
  now?: () => number
}

/** The event a notice is sent as, or null for a kind the platform does not know. */
export function notificationEvent(n: ThreadNotification, deps: Pick<NotificationDeps, 'threadTitle' | 'needsYouReason' | 'now'> = {}): RunnerEventEntry | null {
  const type = (THREAD_NOTICE_EVENT_TYPES as Record<string, string>)[n.kind]
  if (!type || !n.projectId || !n.projectSlug) return null
  let title: string | undefined
  try {
    title = n.threadId ? deps.threadTitle?.(n.workspaceId, n.projectSlug, n.threadId) : undefined
  } catch {
    title = undefined
  }
  // Without a thread, the project's name (what the desktop shows as the notification's title)
  title = (title ?? n.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 200)
  let data: Record<string, unknown> = {}
  if (type === 'thread.needs_you' && n.threadId) {
    let reason: string | undefined
    try {
      reason = deps.needsYouReason?.(n.workspaceId, n.projectSlug, n.threadId)
    } catch {
      reason = undefined
    }
    if (reason) data = { reason }
  }
  return {
    id: randomUUID(),
    type,
    at: new Date((deps.now ?? Date.now)()).toISOString(),
    ...(n.threadId ? { threadId: n.threadId.slice(0, 200) } : {}),
    ...(RunnerProjectSlug.safeParse(n.projectSlug).success ? { projectSlug: n.projectSlug } : {}),
    ...(title ? { title } : {}),
    data,
  }
}

/** The `notifyThreads` hook. */
export function threadNotifier(deps: NotificationDeps): (n: ThreadNotification) => void {
  return (n) => {
    const event = notificationEvent(n, deps)
    if (!event) {
      logEvent('runner.events_outbox', { result: 'notice_not_sent', kind: String(n.kind).slice(0, 40) }, 'warn')
      return
    }
    deps.emit([event])
  }
}

/** EVR-1: the `threadWaitOver` hook: which thread, and no more. */
export function threadWaitOverNotifier(emit: NotificationDeps['emit'], now: () => number = Date.now): (over: { projectSlug?: string; threadId: string }) => void {
  return ({ projectSlug, threadId }) =>
    emit([
      {
        id: randomUUID(),
        type: 'thread.wait_over',
        at: new Date(now()).toISOString(),
        threadId: threadId.slice(0, 200),
        ...(RunnerProjectSlug.safeParse(projectSlug).success ? { projectSlug } : {}),
        data: {},
      },
    ])
}
