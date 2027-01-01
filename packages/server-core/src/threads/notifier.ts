/**
 * THR-23 (issue #164): a project's notifications, by its Project settings > Notifications. After
 * each change to a project the notifier looks at it again (a moment later, so a burst of changes
 * is one look) and compares it with its last look (`projectNotices`): a thread that needs the
 * person or hit an error, the coordinator's new posts, a thread's finished turn or task. A thread
 * that has waited on the person for **Raise a waiting thread again after** is raised once more. What was raised is kept
 * with the project's threads, so an app or a cloud workspace that starts again does not raise the same wait again.
 *
 * Nothing is told about a project whose page is on screen in a focused window (a finished task
 * with Always aside), nor about an archived project. The host shows the notification (the desktop
 * app: a native notification that opens the project).
 */

import { i18n } from '@nexgile/shared/i18n/instance'
import type { LoadedProject } from '@nexgile/shared/projects/types'
import { readProjectChat, readRemindedWaits, readThreadsIndex, writeRemindedWaits } from '@nexgile/shared/threads'
import { noticeSnapshot, projectNotices, reminderNotice, waitsOver, type NoticeSnapshot, type NoticeView, type ThreadNotice } from '@nexgile/shared/threads/lifecycle'
import { isWaiting, needsYouKeys } from '@nexgile/shared/threads/overview'
import { projectThreadSettings } from '@nexgile/shared/threads/project-settings'
import { threadState } from '@nexgile/shared/threads/state'

/** One notification for the host to show. */
export interface ThreadNotification {
  workspaceId: string
  projectId: string
  projectSlug: string
  kind: ThreadNotice['kind']
  /** The project's name. */
  title: string
  body: string
  threadId?: string
}

/** EVR-1: a thread that waited on the person and does not any more. */
export interface ThreadWaitOver {
  workspaceId: string
  projectId: string
  /** Absent when its project was deleted. */
  projectSlug?: string
  threadId: string
}

export interface NotifierTimers {
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

export interface ThreadNotifierHost {
  resolve(workspaceId: string, projectIdOrSlug: string): LoadedProject
  /** Where the person is now, for this project. */
  view(workspaceId: string, projectId: string): NoticeView
  notify(notification: ThreadNotification): void
  /** EVR-1: a thread that waited on the person does not any more, however that came. */
  waitOver?(over: ThreadWaitOver): void
  timers?: NotifierTimers
  /** How long a burst of changes is gathered before one look (default 300 ms). */
  settleMs?: number
  log?: { info(message: string): void; warn(message: string): void }
}

const realTimers: NotifierTimers = {
  setTimeout: (fn, ms) => {
    const handle = setTimeout(fn, ms)
    ;(handle as { unref?: () => void }).unref?.()
    return handle
  },
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

/** A notice's line in the app's language (English where no translations are loaded). */
function line(notice: ThreadNotice): string {
  const text = i18n.isInitialized ? i18n.t(notice.key, { ...notice.values, defaultValue: notice.english }) : notice.english
  return notice.detail ? `${text}: ${notice.detail}` : text
}

export class ThreadNotifier {
  private readonly last = new Map<string, NoticeSnapshot>()
  private readonly settling = new Map<string, unknown>()
  /** A thread waiting on the person: what it waits on, and the timer that raises it again (none: it was raised before). */
  private readonly waits = new Map<string, { what: string; timer?: unknown }>()

  constructor(private readonly host: ThreadNotifierHost) {}

  private get timers(): NotifierTimers {
    return this.host.timers ?? realTimers
  }

  /** The project changed: looked at again once the burst settles. */
  changed(workspaceId: string, projectId: string): void {
    const key = `${workspaceId}/${projectId}`
    if (this.settling.has(key)) return
    this.settling.set(key, this.timers.setTimeout(() => {
      this.settling.delete(key)
      this.look(workspaceId, projectId)
    }, this.host.settleMs ?? 300))
  }

  /** The first look at a project: what later looks compare with. */
  baseline(workspaceId: string, projectId: string): void {
    if (!this.last.has(`${workspaceId}/${projectId}`)) this.look(workspaceId, projectId)
  }

  /** Compares the project with the last look, and tells what is new. */
  look(workspaceId: string, projectId: string): void {
    let project: LoadedProject
    try {
      project = this.host.resolve(workspaceId, projectId)
    } catch {
      this.forget(workspaceId, projectId)
      return
    }
    const { workspaceRootPath: root, config } = project
    const key = `${workspaceId}/${config.id}`
    let threads, chat
    try {
      threads = readThreadsIndex(root, config.slug).threads
      chat = readProjectChat(root, config.slug)
    } catch (error) {
      this.host.log?.warn(`[threads] ${config.slug}: notifications could not read the project: ${error instanceof Error ? error.message : String(error)}`)
      return
    }
    const after = noticeSnapshot(threads, chat)
    const before = this.last.get(key)
    this.last.set(key, after)
    for (const threadId of waitsOver(before, after)) this.host.waitOver?.({ workspaceId, projectId: config.id, projectSlug: config.slug, threadId })
    if (config.archivedAt) return
    const settings = projectThreadSettings(config).notifications
    const view = this.host.view(workspaceId, config.id)
    for (const notice of projectNotices(before, after, chat, settings, view)) this.emit(workspaceId, project, notice)

    // Raise a waiting thread again, once per wait.
    const waiting = new Set<string>()
    const reminded = readRemindedWaits(root, config.slug)
    const still = new Map<string, string>()
    for (const thread of threads) {
      if (!isWaiting(thread, threads)) continue
      const waitKey = `${key}/${thread.id}`
      waiting.add(waitKey)
      const what = [threadState(thread), ...needsYouKeys(thread)].join('|')
      if (reminded.get(thread.id) === what) still.set(thread.id, what)
      const known = this.waits.get(waitKey)
      if (known?.what === what) continue
      if (known) this.timers.clearTimeout(known.timer)
      if (still.has(thread.id)) {
        this.waits.set(waitKey, { what })
        continue
      }
      const minutes = settings.remindAfterMinutes
      const timer = this.timers.setTimeout(() => this.raise(workspaceId, config.id, thread.id, what, minutes), minutes * 60_000)
      this.waits.set(waitKey, { what, timer })
    }
    for (const [waitKey, wait] of this.waits) {
      if (!waitKey.startsWith(`${key}/`) || waiting.has(waitKey)) continue
      this.timers.clearTimeout(wait.timer)
      this.waits.delete(waitKey)
    }
    if (still.size < reminded.size) writeRemindedWaits(root, config.slug, still)
  }

  private raise(workspaceId: string, projectId: string, threadId: string, what: string, minutes: number): void {
    let project: LoadedProject
    try {
      project = this.host.resolve(workspaceId, projectId)
    } catch {
      return
    }
    const { workspaceRootPath: root, config } = project
    const thread = readThreadsIndex(root, config.slug).threads.find(th => th.id === threadId)
    if (!thread || thread.resolvedAt || config.archivedAt) return
    // Still waiting on the same thing (a timer of an older wait never fires a second time: the wait keeps it).
    if ([threadState(thread), ...needsYouKeys(thread)].join('|') !== what) return
    const settings = projectThreadSettings(config).notifications
    if (!settings.needsYou || this.host.view(workspaceId, config.id).onScreen) return
    writeRemindedWaits(root, config.slug, readRemindedWaits(root, config.slug).set(threadId, what))
    this.emit(workspaceId, project, reminderNotice(threadId, thread.title, minutes))
  }

  private emit(workspaceId: string, project: LoadedProject, notice: ThreadNotice): void {
    const { config } = project
    this.host.log?.info(`[threads] ${config.slug}: notification (${notice.kind}${notice.threadId ? `, thread ${notice.threadId}` : ''})`)
    this.host.notify({
      workspaceId,
      projectId: config.id,
      projectSlug: config.slug,
      kind: notice.kind,
      title: config.name,
      body: line(notice),
      ...(notice.threadId ? { threadId: notice.threadId } : {}),
    })
  }

  private forget(workspaceId: string, projectId: string): void {
    const key = `${workspaceId}/${projectId}`
    for (const threadId of waitsOver(this.last.get(key), { threads: {}, posts: [] })) this.host.waitOver?.({ workspaceId, projectId, threadId })
    this.last.delete(key)
    for (const [waitKey, wait] of this.waits) {
      if (!waitKey.startsWith(`${key}/`)) continue
      this.timers.clearTimeout(wait.timer)
      this.waits.delete(waitKey)
    }
  }
}
