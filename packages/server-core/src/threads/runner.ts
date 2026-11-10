/**
 * Runs a project's threads (THR-04, issue #145).
 *
 * A started thread is Queued until it gets one of the project's places (`threads.maxAtOnce`,
 * "Threads at once"). Only a Working thread takes a place: one that waits on the person (Needs
 * you) does not. When a place is free the oldest Queued thread starts as a session of the project
 * in its mode (Code unless the coordinator asked for another, such as Chat), in the project's
 * folder, with its first message (`buildThreadFirstMessage`).
 *
 * A thread reports with `report_to_project` (finished, blocked or failed); a turn that ends
 * without one reports "finished" with its last message, one the person stops reports "stopped",
 * one that fails reports "failed". The report is written under the thread's card, and the next
 * Queued thread starts.
 *
 * A thread runs only in a trusted folder (#15): while the folder is missing or not trusted it
 * stays Queued. It works in the folder itself; a worktree per thread is THR-05.
 */

import { expandPath } from '@nexgile/shared/utils'
import { setThreadReportCallbacks } from '@nexgile/shared/agent'
import { getModeBySlug, COORDINATOR_MODE_SLUG } from '@nexgile/shared/modes'
import type { LoadedProject } from '@nexgile/shared/projects/types'
import {
  appendProjectChatEntry,
  buildThreadFirstMessage,
  cutText,
  newThreadsId,
  readProjectChat,
  readThreadsIndex,
  updateThreads,
  type ThreadRecord,
  type ThreadReport,
  type ThreadStopReason,
} from '@nexgile/shared/threads'
import { takesPlace, threadState } from '@nexgile/shared/threads/state'
import type { ThreadsSettings } from '@nexgile/shared/threads/settings'
import type { ReportToProjectToolInput } from '@nexgile/session-tools-core'
import type { ISessionManager } from '../handlers/session-manager-interface'
import type { SessionCompletionEvent } from '../sessions/SessionManager'

/** What the runner needs of the session manager. */
export type ThreadRunnerSessions = Pick<
  ISessionManager,
  'createSession' | 'sendMessage' | 'onSessionComplete' | 'onSessionActivity' | 'cancelProcessing' | 'isWaitingForPerson'
>

export interface ThreadRunnerHost {
  sessions: ThreadRunnerSessions
  settings(): ThreadsSettings
  changed(workspaceId: string, projectId: string): void
  isFolderTrusted(folder: string): boolean
  /** A thread reported: the coordinator is told. */
  onReport?(workspaceId: string, project: LoadedProject, thread: ThreadRecord, report: ThreadReport): void
  log?: { info(message: string): void; warn(message: string): void }
}

/** A session that runs one of a project's threads. */
interface ThreadSession {
  workspaceId: string
  projectId: string
  threadId: string
  /** What `report_to_project` said during the current turn. */
  report?: ThreadReport
  /** The person asked it to stop. */
  stopping?: boolean
  offActivity?: () => void
  activityCheck?: ReturnType<typeof setTimeout>
}

/** How long after a step the runner checks whether the thread waits on the person. */
const ACTIVITY_CHECK_MS = 150

/** How long a report's summary made from a turn's last message may be. */
const SUMMARY_MAX = 600

/** The mode a thread runs in: its own when the app has it (never Coordinator), else Code. */
export function threadModeSlug(mode: string | undefined): string {
  if (!mode || mode === COORDINATOR_MODE_SLUG || !getModeBySlug(mode)) return 'code'
  return mode
}

/** The report a turn that ended without `report_to_project` leaves. */
export function fallbackReport(thread: Pick<ThreadRecord, 'task'>, evt: Pick<SessionCompletionEvent, 'reason' | 'finalText'>, stoppedByPerson: boolean): ThreadReport {
  const text = evt.finalText?.trim() ?? ''
  const base = { asked: cutText(thread.task, 300), assumed: [], couldNotReach: [], doneWhen: [] }
  if (evt.reason === 'interrupted' || stoppedByPerson) {
    return { ...base, outcome: 'stopped', summary: 'Stopped before it reported.', did: text ? cutText(text, SUMMARY_MAX) : '' }
  }
  if (evt.reason === 'error' || evt.reason === 'timeout') {
    return { ...base, outcome: 'failed', summary: evt.reason === 'timeout' ? 'Its turn timed out before it reported.' : 'Its turn failed before it reported.', did: text ? cutText(text, SUMMARY_MAX) : '' }
  }
  return { ...base, outcome: 'finished', summary: text ? cutText(text, SUMMARY_MAX) : 'Finished without a summary.', did: '' }
}

/** A `report_to_project` call as a thread report. */
export function reportFromTool(thread: Pick<ThreadRecord, 'task'>, input: ReportToProjectToolInput): ThreadReport {
  if (!['finished', 'blocked', 'failed'].includes(input.outcome)) throw new Error('outcome must be finished, blocked or failed')
  const summary = input.summary?.trim()
  if (!summary) throw new Error('A report needs a summary')
  const list = (items: unknown) => (Array.isArray(items) ? items.filter((s): s is string => typeof s === 'string' && !!s.trim()).map(s => s.trim()) : [])
  return {
    outcome: input.outcome,
    summary,
    asked: input.asked?.trim() || cutText(thread.task, 300),
    did: input.did?.trim() ?? '',
    assumed: list(input.assumed),
    couldNotReach: list(input.could_not_reach),
    ...(input.waits_on?.trim() ? { waitsOn: input.waits_on.trim() } : {}),
    doneWhen: (input.done_when ?? []).filter(d => d && typeof d.line === 'string' && d.line.trim()).map(d => ({ line: d.line.trim(), met: !!d.met, how: String(d.how ?? '') })),
  }
}

export class ThreadRunner {
  private readonly bySession = new Map<string, ThreadSession>()
  private readonly scheduling = new Map<string, Promise<void>>()
  private offComplete: (() => void) | null = null

  constructor(
    private readonly host: ThreadRunnerHost,
    private readonly resolve: (workspaceId: string, projectIdOrSlug: string) => LoadedProject,
  ) {}

  /** Whether a session runs a thread this process started. */
  isThreadSession(sessionId: string): boolean {
    return this.bySession.has(sessionId)
  }

  /**
   * Starts the project's Queued threads while it has free places. Calls for one project run one
   * after another, so two never take the same place.
   */
  schedule(workspaceId: string, projectIdOrSlug: string): Promise<void> {
    const key = `${workspaceId}:${projectIdOrSlug}`
    const previous = this.scheduling.get(key) ?? Promise.resolve()
    const next = previous.then(() => this.fill(workspaceId, projectIdOrSlug)).catch((error: unknown) => {
      this.host.log?.warn(`[threads] could not start threads: ${error instanceof Error ? error.message : String(error)}`)
    })
    this.scheduling.set(key, next)
    void next.finally(() => { if (this.scheduling.get(key) === next) this.scheduling.delete(key) })
    return next
  }

  /**
   * Stops a thread: a Working one is interrupted (its report says Stopped when its turn ends), a
   * Queued one is taken out of the queue with a Stopped report.
   */
  async stop(workspaceId: string, projectIdOrSlug: string, threadId: string): Promise<void> {
    const project = this.resolve(workspaceId, projectIdOrSlug)
    const { workspaceRootPath: root, config } = project
    const thread = readThreadsIndex(root, config.slug).threads.find(th => th.id === threadId)
    if (!thread) throw new Error(`Thread not found: ${threadId}`)
    const state = threadState(thread)
    const live = thread.sessionId ? this.bySession.get(thread.sessionId) : undefined
    if (live && thread.running) {
      live.stopping = true
      await this.host.sessions.cancelProcessing(thread.sessionId!)
      return
    }
    if (state === 'queued' || state === 'working' || state === 'needs_you') {
      const report = fallbackReport(thread, { reason: 'interrupted' }, true)
      this.finish(workspaceId, project, threadId, report, 'person')
      if (live && thread.sessionId) await this.host.sessions.cancelProcessing(thread.sessionId).catch(() => {})
      void this.schedule(workspaceId, config.id)
    }
  }

  // ─── Starting ─────────────────────────────────────────────────────────────

  private async fill(workspaceId: string, projectIdOrSlug: string): Promise<void> {
    let project: LoadedProject
    try {
      project = this.resolve(workspaceId, projectIdOrSlug)
    } catch {
      return // deleted meanwhile
    }
    const { workspaceRootPath: root, config } = project
    this.ensureListening()

    // A thread marked running that no session of this process runs was cut off (the app closed).
    const stale = readThreadsIndex(root, config.slug).threads.filter(th => th.running && (!th.sessionId || !this.bySession.has(th.sessionId)))
    for (const th of stale) {
      this.finish(workspaceId, project, th.id, {
        ...fallbackReport(th, { reason: 'interrupted' }, true),
        summary: 'Stopped when the app closed, before it reported.',
      }, 'app_closed')
    }

    const max = Math.max(1, this.host.settings().maxAtOnce)
    for (;;) {
      const threads = readThreadsIndex(root, config.slug).threads
      if (threads.filter(takesPlace).length >= max) return
      const next = threads
        .filter(th => threadState(th) === 'queued')
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0]
      if (!next) return
      const folder = this.workFolder(project, next)
      if (folder === null) return // no folder or not trusted: everything stays Queued
      await this.launch(workspaceId, project, next, folder)
    }
  }

  /** Where a thread works: the project's trusted folder; 'none' only for a Chat thread of a project with none. Null: it cannot start. */
  private workFolder(project: LoadedProject, thread: ThreadRecord): string | null {
    const raw = (thread.folder || project.config.workingDirectory || '').trim()
    if (!raw) return threadModeSlug(thread.mode) === 'chat' ? 'none' : null
    const folder = expandPath(raw)
    return this.host.isFolderTrusted(folder) ? folder : null
  }

  private async launch(workspaceId: string, project: LoadedProject, thread: ThreadRecord, folder: string): Promise<void> {
    const { workspaceRootPath: root, config } = project
    const modeSlug = threadModeSlug(thread.mode)
    let sessionId: string
    try {
      const session = await this.host.sessions.createSession(workspaceId, {
        name: thread.title,
        modeSlug,
        projectId: config.id,
        workingDirectory: folder,
      })
      sessionId = session.id
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      this.host.log?.warn(`[threads] ${config.slug}: thread ${thread.id} could not start: ${detail}`)
      this.finish(workspaceId, project, thread.id, {
        outcome: 'failed', summary: `It could not start: ${detail}`, asked: cutText(thread.task, 300), did: '', assumed: [], couldNotReach: [], doneWhen: [],
      })
      return
    }

    const live: ThreadSession = { workspaceId, projectId: config.id, threadId: thread.id }
    this.bySession.set(sessionId, live)
    setThreadReportCallbacks(sessionId, {
      report: async (input) => {
        live.report = reportFromTool(thread, input)
        return { message: `Report recorded (${live.report.outcome}). It shows under your thread's card when your turn ends. End your turn now.` }
      },
    })
    live.offActivity = this.host.sessions.onSessionActivity(sessionId, () => this.activity(sessionId))

    const at = new Date().toISOString()
    updateThreads(root, config.slug, threads => {
      const th = threads.find(t => t.id === thread.id)
      if (!th) return
      th.sessionId = sessionId
      th.running = true
      th.needsYou = undefined
      th.stopped = undefined
      th.lastActivityAt = at
    })
    this.host.log?.info(`[threads] ${config.slug}: thread ${thread.id} "${thread.title}" started in ${modeSlug} mode (session ${sessionId})`)
    this.host.changed(workspaceId, config.id)

    const personMessage = thread.fromEntryId
      ? readProjectChat(root, config.slug).find(e => e.id === thread.fromEntryId && e.kind === 'user_message')
      : undefined
    const message = buildThreadFirstMessage({
      projectName: config.name,
      title: thread.title,
      task: thread.task,
      personMessage: personMessage?.kind === 'user_message' ? personMessage.text : undefined,
      instructions: config.details,
      folder: folder === 'none' ? '' : folder,
      mode: modeSlug,
      doneWhen: thread.doneWhen,
    })
    void Promise.resolve()
      .then(() => this.host.sessions.sendMessage(sessionId, message))
      .catch((error: unknown) => {
        if (!this.bySession.has(sessionId)) return
        this.ended({ sessionId, workspaceId, reason: 'error', finalText: error instanceof Error ? error.message : String(error) })
      })
  }

  // ─── Running ──────────────────────────────────────────────────────────────

  private ensureListening(): void {
    if (this.offComplete) return
    this.offComplete = this.host.sessions.onSessionComplete(evt => this.ended(evt))
  }

  /**
   * The thread asks the person something (a permission) or stopped asking: Needs you, which frees
   * its place. Activity is announced before the event that brings a prompt is handled, so the
   * check runs a moment later.
   */
  private activity(sessionId: string): void {
    const live = this.bySession.get(sessionId)
    if (!live || live.activityCheck) return
    live.activityCheck = setTimeout(() => {
      live.activityCheck = undefined
      this.checkWaiting(sessionId)
    }, ACTIVITY_CHECK_MS)
  }

  private checkWaiting(sessionId: string): void {
    const live = this.bySession.get(sessionId)
    if (!live) return
    const waiting = this.host.sessions.isWaitingForPerson(sessionId)
    let project: LoadedProject
    try {
      project = this.resolve(live.workspaceId, live.projectId)
    } catch {
      return
    }
    const { workspaceRootPath: root, config } = project
    const thread = readThreadsIndex(root, config.slug).threads.find(th => th.id === live.threadId)
    if (!thread || !thread.running || !!thread.needsYou === waiting) return
    updateThreads(root, config.slug, threads => {
      const th = threads.find(t => t.id === live.threadId)
      if (th) {
        th.needsYou = waiting || undefined
        th.lastActivityAt = new Date().toISOString()
      }
    })
    this.host.changed(live.workspaceId, config.id)
    if (waiting) void this.schedule(live.workspaceId, config.id)
  }

  private ended(evt: Pick<SessionCompletionEvent, 'sessionId' | 'workspaceId' | 'reason' | 'finalText' | 'backgroundWorkRunning'>): void {
    const live = this.bySession.get(evt.sessionId)
    if (!live) return
    // Background agents still running wake the session for another turn: not done yet.
    if (evt.reason === 'complete' && (evt.backgroundWorkRunning ?? 0) > 0 && !live.report) return
    let project: LoadedProject
    try {
      project = this.resolve(live.workspaceId, live.projectId)
    } catch {
      this.forget(evt.sessionId)
      return
    }
    const thread = readThreadsIndex(project.workspaceRootPath, project.config.slug).threads.find(th => th.id === live.threadId)
    if (!thread) {
      this.forget(evt.sessionId)
      return
    }
    const stoppedByPerson = !!live.stopping || evt.reason === 'interrupted'
    const report = live.report && !stoppedByPerson ? live.report : fallbackReport(thread, evt, stoppedByPerson)
    live.report = undefined
    live.stopping = undefined
    this.finish(live.workspaceId, project, thread.id, report, report.outcome === 'stopped' ? 'person' : undefined)
    void this.schedule(live.workspaceId, project.config.id)
  }

  /** Records a thread's report: on the thread, and under its card in the chat. */
  private finish(workspaceId: string, project: LoadedProject, threadId: string, report: ThreadReport, stopped?: ThreadStopReason): void {
    const { workspaceRootPath: root, config } = project
    const at = new Date().toISOString()
    updateThreads(root, config.slug, threads => {
      const th = threads.find(t => t.id === threadId)
      if (!th) return
      th.running = undefined
      th.needsYou = undefined
      th.lastActivityAt = at
      th.lastReport = { at, report }
      th.stopped = stopped ? { reason: stopped, at } : undefined
      // THR-18: reported since the person last opened it (a dot on its Overview row).
      th.unread = true
    })
    appendProjectChatEntry(root, config.slug, { id: newThreadsId('msg'), at, kind: 'thread_report', threadId, report })
    this.host.log?.info(`[threads] ${config.slug}: thread ${threadId} reported ${report.outcome}`)
    this.host.changed(workspaceId, config.id)
    const thread = readThreadsIndex(root, config.slug).threads.find(t => t.id === threadId)
    if (thread) this.host.onReport?.(workspaceId, project, thread, report)
  }

  private forget(sessionId: string): void {
    const live = this.bySession.get(sessionId)
    live?.offActivity?.()
    this.bySession.delete(sessionId)
  }
}
