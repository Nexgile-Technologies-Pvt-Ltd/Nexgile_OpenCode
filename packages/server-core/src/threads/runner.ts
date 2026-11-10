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
 * stays Queued.
 *
 * THR-05: a thread whose isolation is `worktree` (the `threads.defaultIsolation` setting) and
 * that may change code works in a worktree and branch of its own (`ThreadWorktrees`), set up with
 * the project's setup command before its chat starts; a failed setup waits on Retry setup or
 * Start anyway. Max Worktrees (20 per repository) removes the worktrees of resolved, then idle,
 * threads to make room. Resolving a thread removes its worktree unless it must stay; Reopen brings
 * it back; Update from base merges the base into its branch.
 *
 * THR-15: a thread with a branch of its own is told how the project's work lands (its "How threads
 * land their work"). When it reports or its turn ends, the PR it opened from its branch is looked
 * up with the GitHub CLI and kept on its record; a PR seen for the first time gets a card under
 * the thread's card. The card's buttons (`prAction`) send the thread an instruction as the
 * person's message, or open a PR from its pushed branch (**Create PR**).
 *
 * THR-16: what the PR watcher reads on GitHub reaches the thread as GitHub's data
 * (`notifyFromGitHub`), never as the person's words; **Merge it** allows the thread's session one
 * `gh pr merge` of that PR for an hour (`setThreadMergeGrant`), the only way a thread merges.
 */

import { existsSync } from 'node:fs'
import { expandPath } from '@nexgile/shared/utils'
import { setThreadCommandEnv, setThreadMergeGrant, setThreadReportCallbacks } from '@nexgile/shared/agent'
import { getModeBySlug, COORDINATOR_MODE_SLUG } from '@nexgile/shared/modes'
import type { LoadedProject } from '@nexgile/shared/projects/types'
import {
  appendProjectChatEntry,
  buildThreadFirstMessage,
  personMessageText,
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
import { setupBlocksStart, threadTrailer, wantsWorktree } from '@nexgile/shared/threads/worktrees'
import {
  nextVerification,
  secondOpinionMessage,
  verifyRoundsLeft,
  verifySentBackMessage,
} from '@nexgile/shared/threads/verify'
import { THREAD_VERIFY_ROUNDS, type ThreadPr } from '@nexgile/shared/threads/types'
import {
  isPrAddress,
  prBaseBranch,
  projectLanding,
  THREAD_PR_INSTRUCTIONS,
  threadPrBody,
  threadPrButtons,
  threadPrInstruction,
  type ThreadPrButton,
} from '@nexgile/shared/threads/pull-requests'
import { insightsReason } from '@nexgile/shared/threads/pane'
import { THREAD_MERGE_GRANT_MS } from '@nexgile/shared/threads/pr-watch'
import { countAddressed, fileStamps, folderChanges, runSecondOpinion, runVerifyCheck, type ThreadCheckAsk } from './verify'
import type { ThreadsSettings } from '@nexgile/shared/threads/settings'
import { projectThreadSettings, projectThreadsAtOnce, threadsRunInAutoMode } from '@nexgile/shared/threads/project-settings'
import type { ReportToProjectToolInput } from '@nexgile/session-tools-core'
import type { ISessionManager } from '../handlers/session-manager-interface'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import { ThreadWorktrees, type UpdateFromBaseResult } from './worktrees'
import { ThreadGitHub } from './github'

/** What the runner needs of the session manager. */
export type ThreadRunnerSessions = Pick<
  ISessionManager,
  'createSession' | 'sendMessage' | 'onSessionComplete' | 'onSessionActivity' | 'cancelProcessing' | 'isWaitingForPerson'
> & Partial<Pick<ISessionManager, 'askSessionModel'>>

/** THR-06: the project's checks of a finishing thread (Project settings > General). */
export interface ThreadChecks {
  /** **Verify threads before review**. */
  verify: boolean
  /** **Second opinion before review**. */
  secondOpinion: boolean
}

/**
 * THR-06: where a thread's own changes are, for Second opinion: its folder and what it left from.
 * A thread in a worktree of its own (THR-05) is reviewed against its base; one that works in the
 * project's folder itself has no branch of its own and is not reviewed, as in the reference.
 */
export type ThreadWorkBase = (thread: ThreadRecord) => { folder: string; base: string } | undefined

/** A thread's worktree and the branch it started from, while the worktree is there. */
export const threadWorkBase: ThreadWorkBase = thread =>
  thread.worktree && thread.base && !thread.worktreeRemovedAt ? { folder: thread.workDir ?? thread.worktree, base: thread.base } : undefined

export interface ThreadRunnerHost {
  sessions: ThreadRunnerSessions
  settings(): ThreadsSettings
  changed(workspaceId: string, projectId: string): void
  isFolderTrusted(folder: string): boolean
  /** A thread reported: the coordinator is told. */
  onReport?(workspaceId: string, project: LoadedProject, thread: ThreadRecord, report: ThreadReport): void
  /**
   * THR-21: whether a thread of a project with **Keep the computer awake while threads work** on
   * is working. The host keeps the computer from sleeping while it is true.
   */
  keepAwake?(on: boolean): void
  /**
   * THR-21: a thread's session keeps the project's Tools as they were when it started (a change
   * reaches new threads only); undefined forgets it once the thread is done.
   */
  setSessionTools?(sessionId: string, tools: LoadedProject['config']['tools'] | null | undefined): void
  /** THR-06: the project's Verify / Second opinion settings (absent: both off). */
  checks?(project: LoadedProject): ThreadChecks
  /** THR-06: where a thread's own changes are, for Second opinion (absent: its worktree and base, `threadWorkBase`). */
  workBase?: ThreadWorkBase
  /** THR-06: the model a check asks, for a thread's session (absent: the session's prompt-hook model). */
  ask?(sessionId: string): ThreadCheckAsk | undefined
  log?: { info(message: string): void; warn(message: string): void }
  /** THR-05: thread worktrees (default: under `~/.nexgile/worktrees`). */
  worktrees?: ThreadWorktrees
  /** THR-05: the variables and secrets (and PORT) a worktree's setup command runs with. */
  setupEnv?(workspaceId: string, project: LoadedProject): Promise<Record<string, string>>
  /** THR-15: the GitHub CLI, for a thread's pull request (default: `gh` on the PATH). */
  github?: ThreadGitHub
  /** THR-16: a thread has a pull request new to it: the PR watcher reads it soon. */
  prFound?(workspaceId: string, project: LoadedProject, threadId: string): void
}

/** THR-15: what a PR button did: **Review PR** gives the address the page opens. */
export interface ThreadPrActionResult {
  openUrl?: string
  pr?: ThreadPr
}

/** What `pinned` (THR-18) says, when the record has it. */
function isPinned(thread: ThreadRecord): boolean {
  return (thread as ThreadRecord & { pinned?: boolean }).pinned === true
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
  /** THR-06: its finish is being checked (Verify threads, Second opinion). */
  checking?: boolean
  /** The folder it works in. */
  folder?: string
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

/**
 * THR-08: whether each thread a Queued thread waits for has finished (a plan's waits). One that
 * waits for a thread that failed or was stopped stays Queued.
 */
export function waitsMet(thread: Pick<ThreadRecord, 'waitsFor'>, threads: readonly ThreadRecord[]): boolean {
  return thread.waitsFor.every(id => {
    const other = threads.find(th => th.id === id)
    return !other || other.lastReport?.report.outcome === 'finished'
  })
}

export class ThreadRunner {
  private readonly bySession = new Map<string, ThreadSession>()
  /** THR-21: the working thread sessions of projects that keep the computer awake. */
  private readonly awake = new Set<string>()
  private readonly scheduling = new Map<string, Promise<void>>()
  private offComplete: (() => void) | null = null
  /** THR-05: threads whose worktree's setup command runs now (`<projectId>/<threadId>`): each takes a place. */
  private readonly settingUp = new Map<string, Promise<void>>()
  readonly worktrees: ThreadWorktrees
  private readonly github: ThreadGitHub
  /** THR-15: a thread's PR lookups, one after another (`<projectId>/<threadId>`). */
  private readonly prRefresh = new Map<string, Promise<ThreadRecord | undefined>>()

  constructor(
    private readonly host: ThreadRunnerHost,
    private readonly resolve: (workspaceId: string, projectIdOrSlug: string) => LoadedProject,
  ) {
    this.worktrees = host.worktrees ?? new ThreadWorktrees({ log: line => host.log?.info(line) })
    this.github = host.github ?? new ThreadGitHub()
  }

  /** Tests: waits until no setup command runs. */
  async settled(): Promise<void> {
    while (this.settingUp.size > 0 || this.prRefresh.size > 0) {
      await Promise.all([...this.settingUp.values(), ...this.prRefresh.values()])
    }
  }

  private settingUpIn(projectId: string): number {
    let n = 0
    for (const key of this.settingUp.keys()) if (key.startsWith(`${projectId}/`)) n++
    return n
  }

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
    if (live?.checking) {
      // Its finish is being checked: it stops once the check returns.
      live.stopping = true
      return
    }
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

  // ─── Worktrees (THR-05) ───────────────────────────────────────────────────

  private threadOf(project: LoadedProject, threadId: string): ThreadRecord {
    const thread = readThreadsIndex(project.workspaceRootPath, project.config.slug).threads.find(th => th.id === threadId)
    if (!thread) throw new Error(`Thread not found: ${threadId}`)
    return thread
  }

  private patch(project: LoadedProject, threadId: string, change: (th: ThreadRecord) => void): ThreadRecord | undefined {
    updateThreads(project.workspaceRootPath, project.config.slug, threads => {
      const th = threads.find(t => t.id === threadId)
      if (th) change(th)
    })
    return readThreadsIndex(project.workspaceRootPath, project.config.slug).threads.find(t => t.id === threadId)
  }

  /**
   * Resolves a thread (the person, from its row): its worktree is removed, its uncommitted changes
   * saved for Reopen, unless it is working or pinned, a merge is in progress there, its branch has
   * commits no remote has, or its untracked files weigh more than 100 MB: then `worktreeKept`
   * says why. Its branch is never deleted.
   */
  async resolveThread(workspaceId: string, projectIdOrSlug: string, threadId: string, by: 'person' | 'coordinator' = 'person'): Promise<ThreadRecord> {
    const project = this.resolve(workspaceId, projectIdOrSlug)
    const thread = this.threadOf(project, threadId)
    if (thread.resolvedAt) return thread
    const at = new Date().toISOString()
    let current = this.patch(project, threadId, th => {
      th.resolvedAt = at
      th.resolvedBy = by
      th.worktreeKept = undefined
    }) ?? thread
    this.host.changed(workspaceId, project.config.id)
    if (current.worktree && !current.worktreeRemovedAt) current = (await this.releaseWorktree(workspaceId, project, current)) ?? current
    void this.schedule(workspaceId, project.config.id)
    return current
  }

  /** Removes a thread's worktree, or records why it stayed. */
  private async releaseWorktree(workspaceId: string, project: LoadedProject, thread: ThreadRecord): Promise<ThreadRecord | undefined> {
    const { config } = project
    const repoRoot = (await this.worktrees.repoRootOf(expandPath(thread.folder || config.workingDirectory || ''))) ?? undefined
    const result = await this.worktrees.remove({ projectId: config.id, thread: { ...thread, pinned: isPinned(thread) }, why: 'resolved', repoRoot })
    const at = new Date().toISOString()
    const next = this.patch(project, thread.id, th => {
      if (result.outcome === 'removed') {
        th.worktreeRemovedAt = at
        th.snapshotRef = result.snapshotRef
        th.worktreeKept = undefined
      } else {
        th.worktreeKept = { ...result.kept, at }
      }
    })
    this.host.log?.info(`[threads] ${config.slug}: thread ${thread.id} worktree ${result.outcome === 'removed' ? 'removed' : `kept (${result.kept.reason})`}`)
    this.host.changed(workspaceId, config.id)
    return next
  }

  /**
   * **Reopen**: a resolved thread is open again; a removed worktree comes back on its branch with
   * the changes saved when it went, and the setup command runs again.
   */
  async reopenThread(workspaceId: string, projectIdOrSlug: string, threadId: string): Promise<ThreadRecord> {
    const project = this.resolve(workspaceId, projectIdOrSlug)
    const { config } = project
    const thread = this.threadOf(project, threadId)
    let current = this.patch(project, threadId, th => {
      th.resolvedAt = undefined
      th.resolvedBy = undefined
      th.worktreeKept = undefined
      th.lastActivityAt = new Date().toISOString()
    }) ?? thread
    if (current.worktree && current.worktreeRemovedAt) {
      await this.worktrees.reopen({ projectId: config.id, thread: current })
      current = this.patch(project, threadId, th => {
        th.worktreeRemovedAt = undefined
        th.snapshotRef = undefined
        th.setup = undefined
      }) ?? current
      const command = config.environment?.setupCommand?.trim()
      if (command) this.startSetup(workspaceId, project, current, command, !current.sessionId)
    }
    this.host.changed(workspaceId, config.id)
    if (!current.sessionId) void this.schedule(workspaceId, config.id)
    return current
  }

  /** **Retry setup**: the failed setup command runs again; the thread starts once it passes. */
  async retrySetup(workspaceId: string, projectIdOrSlug: string, threadId: string): Promise<void> {
    const project = this.resolve(workspaceId, projectIdOrSlug)
    const thread = this.threadOf(project, threadId)
    if (!setupBlocksStart(thread.setup)) return
    const command = project.config.environment?.setupCommand?.trim()
    if (!command || !thread.worktree) {
      await this.startAnyway(workspaceId, projectIdOrSlug, threadId)
      return
    }
    this.startSetup(workspaceId, project, thread, command, !thread.sessionId)
  }

  /** **Start anyway**: the thread starts without its setup; the failed output stays on its card. */
  async startAnyway(workspaceId: string, projectIdOrSlug: string, threadId: string): Promise<void> {
    const project = this.resolve(workspaceId, projectIdOrSlug)
    const thread = this.threadOf(project, threadId)
    if (!setupBlocksStart(thread.setup)) return
    this.patch(project, threadId, th => {
      th.setup = { state: 'skipped', ...(th.setup?.output ? { output: th.setup.output } : {}), at: new Date().toISOString() }
    })
    this.host.changed(workspaceId, project.config.id)
    void this.schedule(workspaceId, project.config.id)
  }

  /**
   * **Update from base**: merges the thread's fetched base into its branch in its worktree (never
   * a rebase). The project chat says how it went; on a conflict, a thread whose chat this app runs
   * is told to resolve it, otherwise the conflict stays in the worktree for the person.
   */
  async updateFromBase(workspaceId: string, projectIdOrSlug: string, threadId: string): Promise<UpdateFromBaseResult> {
    const project = this.resolve(workspaceId, projectIdOrSlug)
    const { workspaceRootPath: root, config } = project
    const thread = this.threadOf(project, threadId)
    if (!thread.worktree || thread.worktreeRemovedAt) throw new Error('This thread has no worktree: Reopen it first')
    const result = await this.worktrees.updateFromBase(thread, this.worktrees.commandEnv(config.id, thread.id))
    appendProjectChatEntry(root, config.slug, {
      id: newThreadsId('msg'),
      at: new Date().toISOString(),
      kind: 'event',
      event: 'update_from_base',
      threadId,
      outcome: result.outcome,
      ...(result.detail ? { detail: result.detail } : {}),
    })
    this.host.log?.info(`[threads] ${config.slug}: update from base of ${threadId}: ${result.outcome}`)
    if (result.outcome === 'conflict' && thread.sessionId && this.bySession.has(thread.sessionId)) {
      this.wake(workspaceId, project, thread, [
        `Update from base merged \`${thread.base}\` into your branch \`${thread.branch}\`, and it conflicts in: ${result.detail || 'some files'}.`,
        'Resolve each conflict, keeping what both sides meant, run the checks that apply, and commit the merge. Then report as before.',
      ].join('\n'))
    }
    this.host.changed(workspaceId, config.id)
    return result
  }

  /**
   * THR-08: the person's choice on a Decision card a thread asked for goes to that thread. A thread
   * whose turn runs reads it at its next step; one that waits runs again with it; a Queued one
   * that never started finds it at the end of its task.
   */
  messageThread(workspaceId: string, projectIdOrSlug: string, threadId: string, text: string): void {
    const project = this.resolve(workspaceId, projectIdOrSlug)
    const thread = this.threadOf(project, threadId)
    if (!thread.sessionId) {
      this.patch(project, threadId, th => { th.task = `${th.task}\n\n${text}` })
      this.host.changed(workspaceId, project.config.id)
      return
    }
    const sessionId = thread.sessionId
    if (thread.running) {
      void Promise.resolve().then(() => this.host.sessions.sendMessage(sessionId, text)).catch((error: unknown) => {
        this.host.log?.warn(`[threads] could not message thread ${threadId}: ${error instanceof Error ? error.message : String(error)}`)
      })
      return
    }
    this.track(workspaceId, project, thread, sessionId)
    this.wake(workspaceId, project, thread, text)
  }

  /** A thread's session this process did not start (it ran before a restart): its turns report again. */
  private track(workspaceId: string, project: LoadedProject, thread: ThreadRecord, sessionId: string): void {
    if (this.bySession.has(sessionId)) return
    this.ensureListening()
    const live: ThreadSession = { workspaceId, projectId: project.config.id, threadId: thread.id }
    this.bySession.set(sessionId, live)
    setThreadReportCallbacks(sessionId, {
      report: async (input) => {
        live.report = reportFromTool(thread, input)
        return { message: `Report recorded (${live.report.outcome}). It shows under your thread's card when your turn ends. End your turn now.` }
      },
    })
    live.offActivity = this.host.sessions.onSessionActivity(sessionId, () => this.activity(sessionId))
  }

  /**
   * Sends a thread's own chat a message: it works again and reports when the turn ends. THR-05: a
   * worktree Max Worktrees took away comes back first (set up again), at the same path its
   * chat works in, so the message never runs in a folder that is gone.
   */
  private wake(workspaceId: string, project: LoadedProject, thread: ThreadRecord, message: string): void {
    const sessionId = thread.sessionId!
    // A thread this process did not start (the app was restarted) is taken up again.
    if (!this.bySession.has(sessionId)) {
      this.attach(workspaceId, project, thread, sessionId, thread.worktree ? (thread.workDir ?? thread.worktree) : this.prPlace(project, thread))
    }
    this.patch(project, thread.id, th => {
      th.running = true
      th.stopped = undefined
      th.lastActivityAt = new Date().toISOString()
    })
    this.host.changed(workspaceId, project.config.id)
    void this.worktreeBack(workspaceId, project, thread.id)
      .then(() => this.host.sessions.sendMessage(sessionId, message))
      .catch((error: unknown) => this.ended({ sessionId, workspaceId, reason: 'error', finalText: error instanceof Error ? error.message : String(error) }))
  }

  /**
   * THR-05: a thread whose worktree was removed to make room (Max Worktrees) while it was still
   * open gets it back before it works again: room is made, it is reopened on its branch with the
   * changes saved when it went, and the setup command runs (awaited). Throws when it cannot.
   */
  private async worktreeBack(workspaceId: string, project: LoadedProject, threadId: string): Promise<void> {
    const { config } = project
    const thread = this.threadOf(project, threadId)
    if (!thread.worktree || !thread.worktreeRemovedAt) return
    const folder = (thread.folder || config.workingDirectory || '').trim()
    const repoRoot = folder ? await this.worktrees.repoRootOf(expandPath(folder)) : null
    if (repoRoot && !(await this.makeWorktreeRoom(workspaceId, project, thread, repoRoot))) {
      throw new Error('Its worktree was removed to make room, and Max Worktrees is reached for this repository with no other worktree that can go. Resolve a thread, then write to it again.')
    }
    await this.worktrees.reopen({ projectId: config.id, thread })
    const current = this.patch(project, threadId, th => {
      th.worktreeRemovedAt = undefined
      th.snapshotRef = undefined
      th.setup = undefined
    }) ?? thread
    this.host.log?.info(`[threads] ${config.slug}: thread ${threadId} got its worktree back before working again`)
    this.host.changed(workspaceId, config.id)
    const command = config.environment?.setupCommand?.trim()
    if (command) {
      this.startSetup(workspaceId, project, current, command, false)
      await this.settingUp.get(`${config.id}/${threadId}`)
    }
  }

  /** Max Worktrees: the worktrees of resolved, then idle, threads of this project go first. False: no room. */
  private async makeWorktreeRoom(workspaceId: string, project: LoadedProject, thread: ThreadRecord, repoRoot: string): Promise<boolean> {
    const { workspaceRootPath: root, config } = project
    const others = readThreadsIndex(root, config.slug).threads
      .filter(th => th.id !== thread.id && th.worktree && !th.worktreeRemovedAt)
      .map(th => ({ ...th, pinned: isPinned(th) }))
    const room = await this.worktrees.makeRoom(repoRoot, config.id, others)
    if (room.removed.length) {
      const at = new Date().toISOString()
      updateThreads(root, config.slug, threads => {
        for (const { thread: gone, snapshotRef } of room.removed) {
          const th = threads.find(t => t.id === gone.id)
          if (!th) continue
          th.worktreeRemovedAt = at
          th.snapshotRef = snapshotRef
        }
      })
      this.host.changed(workspaceId, config.id)
    }
    return room.room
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

    // THR-21: the project's own Threads at once, else Settings → Threads'.
    const max = projectThreadsAtOnce(config, this.host.settings().maxAtOnce)
    for (;;) {
      const threads = readThreadsIndex(root, config.slug).threads
      if (threads.filter(takesPlace).length + this.settingUpIn(config.id) >= max) return
      const next = threads
        // THR-08: a thread of a plan starts once each thread it waits for has finished.
        .filter(th => threadState(th) === 'queued' && !this.settingUp.has(`${config.id}/${th.id}`) && waitsMet(th, threads))
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0]
      if (!next) return
      const folder = this.workFolder(project, next)
      if (folder === null) return // no folder or not trusted: everything stays Queued
      if (!(await this.launch(workspaceId, project, next, folder))) return
    }
  }

  /** Where a thread works: the project's trusted folder; 'none' only for a Chat thread of a project with none. Null: it cannot start. */
  private workFolder(project: LoadedProject, thread: ThreadRecord): string | null {
    const raw = (thread.folder || project.config.workingDirectory || '').trim()
    if (!raw) return threadModeSlug(thread.mode) === 'chat' ? 'none' : null
    const folder = expandPath(raw)
    return this.host.isFolderTrusted(folder) ? folder : null
  }

  /**
   * THR-05: where a thread works: its worktree (made now, after Max Worktrees made room for it),
   * or the folder itself (a Chat thread, `folder` isolation, or a folder outside git). Null: it
   * cannot start now (no room for a worktree, or its setup command runs or failed).
   */
  private async workplace(workspaceId: string, project: LoadedProject, thread: ThreadRecord, folder: string): Promise<
    | { kind: 'folder'; dir: string; git: boolean; plain: boolean }
    | { kind: 'worktree'; dir: string; branch: string; base: string }
    | { kind: 'wait' }
    | { kind: 'failed'; detail: string }
  > {
    const { workspaceRootPath: root, config } = project
    if (folder === 'none') return { kind: 'folder', dir: folder, git: false, plain: false }
    const repoRoot = await this.worktrees.repoRootOf(folder)
    if (!wantsWorktree(thread) || !repoRoot) {
      return { kind: 'folder', dir: folder, git: !!repoRoot, plain: !repoRoot && wantsWorktree(thread) }
    }
    // A repository without a commit yet has nothing to branch from: the thread works in the folder.
    if (!thread.worktree && !(await this.worktrees.hasCommits(repoRoot))) {
      this.host.log?.info(`[threads] ${config.slug}: ${repoRoot} has no commit yet, so thread ${thread.id} works in the folder itself`)
      return { kind: 'folder', dir: folder, git: true, plain: false }
    }
    let current = thread
    if (!current.worktree || !existsSync(current.worktree)) {
      // Max Worktrees: the worktrees of resolved, then idle, threads of this project go first.
      if (!(await this.makeWorktreeRoom(workspaceId, project, thread, repoRoot))) {
        this.host.log?.warn(`[threads] ${config.slug}: thread ${thread.id} waits: Max Worktrees reached for ${repoRoot} and no worktree can go`)
        return { kind: 'wait' }
      }
      let made
      try {
        if (current.worktree && current.branch && current.worktreeRemovedAt) {
          // Its worktree went to make room before it started: it comes back as it was.
          await this.worktrees.reopen({ projectId: config.id, thread: current })
          updateThreads(root, config.slug, threads => {
            const th = threads.find(t => t.id === thread.id)
            if (!th) return
            th.worktreeRemovedAt = undefined
            th.snapshotRef = undefined
            th.setup = undefined
          })
          made = null
        } else {
          made = await this.worktrees.prepare({ projectId: config.id, threadId: thread.id, title: thread.title, folder, baseBranch: projectThreadSettings(config).baseBranch })
        }
      } catch (error) {
        return { kind: 'failed', detail: error instanceof Error ? error.message : String(error) }
      }
      if (made && made.kind === 'worktree') {
        updateThreads(root, config.slug, threads => {
          const th = threads.find(t => t.id === thread.id)
          if (!th) return
          th.worktree = made.worktree
          th.workDir = made.workDir
          th.branch = made.branch
          th.base = made.base
          th.setup = undefined
        })
        this.host.log?.info(`[threads] ${config.slug}: thread ${thread.id} works in ${made.worktree} on ${made.branch} (from ${made.base})`)
        this.host.changed(workspaceId, config.id)
      }
      current = readThreadsIndex(root, config.slug).threads.find(t => t.id === thread.id) ?? current
    }
    if (!current.worktree || !current.branch || !current.base) return { kind: 'failed', detail: 'Its worktree could not be made' }
    const setupCommand = config.environment?.setupCommand?.trim()
    if (setupCommand && (!current.setup || current.setup.state === 'running')) {
      this.startSetup(workspaceId, project, current, setupCommand, true)
      return { kind: 'wait' }
    }
    if (setupBlocksStart(current.setup)) return { kind: 'wait' }
    return { kind: 'worktree', dir: current.workDir ?? current.worktree, branch: current.branch, base: current.base }
  }

  /**
   * Runs the project's setup command in a thread's worktree, in the background; the thread takes a
   * place meanwhile. Done: the thread starts (`thenStart`); failed or too long: it waits on the
   * person with Retry setup and Start anyway.
   */
  private startSetup(workspaceId: string, project: LoadedProject, thread: ThreadRecord, command: string, thenStart: boolean): void {
    const { workspaceRootPath: root, config } = project
    const key = `${config.id}/${thread.id}`
    if (this.settingUp.has(key)) return
    const at = new Date().toISOString()
    updateThreads(root, config.slug, threads => {
      const th = threads.find(t => t.id === thread.id)
      if (th) th.setup = { state: 'running', at }
    })
    this.host.changed(workspaceId, config.id)
    const run = (async () => {
      const env = await this.host.setupEnv?.(workspaceId, project).catch(() => ({})) ?? {}
      const cwd = thread.workDir ?? thread.worktree!
      this.host.log?.info(`[threads] ${config.slug}: thread ${thread.id} runs its setup command in ${cwd}`)
      const setup = await this.worktrees.runSetup(command, cwd, { ...env, ...this.worktrees.commandEnv(config.id, thread.id) })
      updateThreads(root, config.slug, threads => {
        const th = threads.find(t => t.id === thread.id)
        if (th) th.setup = setup
      })
      this.host.log?.info(`[threads] ${config.slug}: thread ${thread.id} setup ${setup.state}`)
    })().catch((error: unknown) => {
      this.host.log?.warn(`[threads] setup of ${thread.id} failed: ${error instanceof Error ? error.message : String(error)}`)
    }).finally(() => {
      this.settingUp.delete(key)
      this.host.changed(workspaceId, config.id)
      if (thenStart) void this.schedule(workspaceId, config.id)
    })
    this.settingUp.set(key, run)
  }

  /** Starts a thread. False: it cannot start now, and nothing after it should either. */
  private async launch(workspaceId: string, project: LoadedProject, thread: ThreadRecord, folder: string): Promise<boolean> {
    const { workspaceRootPath: root, config } = project
    const modeSlug = threadModeSlug(thread.mode)
    const place = await this.workplace(workspaceId, project, thread, folder)
    if (place.kind === 'wait') return this.settingUp.has(`${config.id}/${thread.id}`)
    if (place.kind === 'failed') {
      this.host.log?.warn(`[threads] ${config.slug}: thread ${thread.id} could not get a worktree: ${place.detail}`)
      this.finish(workspaceId, project, thread.id, {
        outcome: 'failed', summary: `It could not get a worktree: ${place.detail}`, asked: cutText(thread.task, 300), did: '', assumed: [], couldNotReach: [], doneWhen: [],
      })
      return true
    }
    // THR-21: Thread profile and effort, and Threads run in auto mode, as they are when it starts.
    const settings = projectThreadSettings(config)
    let sessionId: string
    try {
      const session = await this.host.sessions.createSession(workspaceId, {
        name: thread.title,
        modeSlug,
        projectId: config.id,
        workingDirectory: place.dir,
        // THR-07: its own profile and effort (Profile of this thread), else the project's.
        ...((thread.profile?.connection ?? settings.threads.connection) ? { llmConnection: thread.profile?.connection ?? settings.threads.connection } : {}),
        ...((thread.profile?.effort ?? settings.threads.effort) ? { thinkingLevel: thread.profile?.effort ?? settings.threads.effort } : {}),
        // Auto mode: each action that would ask is screened instead (Guarded); off: the person's own default.
        ...(threadsRunInAutoMode(settings.approvals) ? { permissionMode: 'guarded' as const } : {}),
      })
      sessionId = session.id
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      this.host.log?.warn(`[threads] ${config.slug}: thread ${thread.id} could not start: ${detail}`)
      this.finish(workspaceId, project, thread.id, {
        outcome: 'failed', summary: `It could not start: ${detail}`, asked: cutText(thread.task, 300), did: '', assumed: [], couldNotReach: [], doneWhen: [],
      })
      return true
    }
    // THR-05: in git, every commit it makes carries its trailer.
    if (place.kind === 'worktree' || place.git) setThreadCommandEnv(sessionId, this.worktrees.commandEnv(config.id, thread.id))

    this.attach(workspaceId, project, thread, sessionId, place.dir === 'none' ? undefined : place.dir)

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
      personMessage: personMessage?.kind === 'user_message' ? personMessageText(personMessage) : undefined,
      instructions: config.details,
      folder: place.dir === 'none' ? '' : place.dir,
      mode: modeSlug,
      doneWhen: thread.doneWhen,
      ...(place.kind === 'worktree'
        ? { worktree: { branch: place.branch, base: place.base, trailer: threadTrailer(config.id, thread.id) }, landing: projectLanding(config) }
        : { plainFolder: place.plain }),
      verify: (this.host.checks?.(project).verify ?? false) && thread.doneWhen.length > 0,
    })
    void Promise.resolve()
      .then(() => this.host.sessions.sendMessage(sessionId, message))
      .catch((error: unknown) => {
        if (!this.bySession.has(sessionId)) return
        this.ended({ sessionId, workspaceId, reason: 'error', finalText: error instanceof Error ? error.message : String(error) })
      })
    return true
  }

  /** Listens to a thread's session: its report, its activity, its end. */
  private attach(workspaceId: string, project: LoadedProject, thread: ThreadRecord, sessionId: string, folder: string | undefined): ThreadSession {
    const { config } = project
    this.ensureListening()
    this.bySession.get(sessionId)?.offActivity?.()
    const live: ThreadSession = { workspaceId, projectId: config.id, threadId: thread.id, folder }
    this.bySession.set(sessionId, live)
    // THR-15: a thread with a branch, taken up again, still signs its commits.
    if (thread.branch) setThreadCommandEnv(sessionId, this.worktrees.commandEnv(config.id, thread.id))
    this.host.setSessionTools?.(sessionId, config.tools ?? null)
    if (projectThreadSettings(config).keepAwake) this.setAwake(sessionId, true)
    setThreadReportCallbacks(sessionId, {
      report: async (input) => {
        live.report = reportFromTool(thread, input)
        return { message: `Report recorded (${live.report.outcome}). It shows under your thread's card when your turn ends. End your turn now.` }
      },
    })
    live.offActivity = this.host.sessions.onSessionActivity(sessionId, () => this.activity(sessionId))
    return live
  }

  /**
   * THR-07: the person's words from a thread's pane. A Working thread (or one that waits on the
   * person) reads them at its next step, as any message sent mid-turn; one that reported or
   * stopped carries on with them, Working again; one that has not started has them added to its
   * task. New work clears what Verify threads and a second opinion found. A resolved thread takes
   * none (Reopen it first).
   */
  async sendFromPerson(workspaceId: string, projectIdOrSlug: string, threadId: string, text: string): Promise<'steered' | 'resumed' | 'added'> {
    const project = this.resolve(workspaceId, projectIdOrSlug)
    const { workspaceRootPath: root, config } = project
    const thread = readThreadsIndex(root, config.slug).threads.find(t => t.id === threadId)
    if (!thread) throw new Error(`Thread not found: ${threadId}`)
    if (thread.resolvedAt) throw new Error('Reopen this thread to write to it.')
    const words = text.trim()
    if (!words) throw new Error('A message needs words.')
    const at = new Date().toISOString()
    if (!thread.sessionId) {
      updateThreads(root, config.slug, threads => {
        const th = threads.find(t => t.id === threadId)
        if (th) th.task = `${th.task.trimEnd()}\n\nThe person added:\n${words}`
      })
      this.host.changed(workspaceId, config.id)
      return 'added'
    }
    const sessionId = thread.sessionId
    const working = !!thread.running && this.bySession.has(sessionId)
    updateThreads(root, config.slug, threads => {
      const th = threads.find(t => t.id === threadId)
      if (!th) return
      th.verification = undefined
      th.secondOpinion = undefined
      th.lastActivityAt = at
      if (!working) {
        th.running = true
        th.needsYou = undefined
        th.stopped = undefined
      }
    })
    if (!working) {
      // Its worktree's path (THR-05: brought back first when Max Worktrees took it), never the
      // person's own checkout.
      const live = this.attach(workspaceId, project, thread, sessionId, thread.worktree ? (thread.workDir ?? thread.worktree) : thread.folder || undefined)
      live.report = undefined
      this.host.log?.info(`[threads] ${config.slug}: thread ${threadId} carries on with the person's words`)
    }
    this.host.changed(workspaceId, config.id)
    // A send resolves once the turn it starts ends: not awaited.
    void (working ? Promise.resolve() : this.worktreeBack(workspaceId, project, threadId)).then(() => this.sendToThread(root, config.slug, threadId, sessionId, words)).catch((error: unknown) => {
      if (working || !this.bySession.has(sessionId)) return
      this.ended({ sessionId, workspaceId, reason: 'error', finalText: error instanceof Error ? error.message : String(error) })
    })
    return working ? 'steered' : 'resumed'
  }

  // ─── Pull requests (THR-15) ───────────────────────────────────────────────

  /** Where `gh` runs for a thread: its worktree, else its project's folder (another checkout of the repository). */
  prPlaceOf(project: LoadedProject, thread: ThreadRecord): string | undefined {
    return this.prPlace(project, thread)
  }

  private prPlace(project: LoadedProject, thread: ThreadRecord): string | undefined {
    if (thread.worktree && !thread.worktreeRemovedAt && existsSync(thread.worktree)) return thread.worktree
    const folder = (thread.folder || project.config.workingDirectory || '').trim()
    return folder ? expandPath(folder) : undefined
  }

  /**
   * Looks for the PR the thread opened from its branch, and whether its branch is on `origin`. A
   * PR seen for the first time gets its card under the thread's card. Called when a thread reports
   * or its turn ends; lookups for one thread run one after another. A repository whose `origin` is
   * not on a host (none, or a folder) has no PR to find, so `gh` is not asked.
   */
  refreshPr(workspaceId: string, projectIdOrSlug: string, threadId: string): Promise<ThreadRecord | undefined> {
    let project: LoadedProject
    try {
      project = this.resolve(workspaceId, projectIdOrSlug)
    } catch {
      return Promise.resolve(undefined)
    }
    const key = `${project.config.id}/${threadId}`
    const previous = this.prRefresh.get(key) ?? Promise.resolve(undefined)
    const next = previous.catch(() => undefined).then(() => this.lookUpPr(workspaceId, project, threadId))
    this.prRefresh.set(key, next)
    void next.catch(() => undefined).finally(() => { if (this.prRefresh.get(key) === next) this.prRefresh.delete(key) })
    return next
  }

  private async lookUpPr(workspaceId: string, project: LoadedProject, threadId: string): Promise<ThreadRecord | undefined> {
    const { config } = project
    const thread = readThreadsIndex(project.workspaceRootPath, config.slug).threads.find(th => th.id === threadId)
    if (!thread?.branch) return thread
    const cwd = this.prPlace(project, thread)
    if (!cwd || !existsSync(cwd) || !(await this.worktrees.hasHostedRemote(cwd))) return thread
    try {
      const found = await this.github.prForBranch(cwd, thread.branch)
      if (found) return this.adoptPr(workspaceId, project, threadId, found)
      const pushed = await this.github.branchOnRemote(cwd, thread.branch)
      if (pushed === (thread.pushed ?? false)) return thread
      const saved = this.patch(project, threadId, th => { th.pushed = pushed || undefined })
      this.host.changed(workspaceId, config.id)
      return saved
    } catch (error) {
      this.host.log?.warn(`[threads] ${config.slug}: could not look up the pull request of ${thread.branch}: ${error instanceof Error ? error.message : String(error)}`)
      return thread
    }
  }

  /** Puts `found` on the thread's record; a PR new to the thread gets its card (`by`: the person's Create PR opened it). */
  private adoptPr(workspaceId: string, project: LoadedProject, threadId: string, found: ThreadPr, by?: 'person'): ThreadRecord | undefined {
    const { workspaceRootPath: root, config } = project
    let isNew = false
    let changesRequested = false
    const saved = this.patch(project, threadId, th => {
      isNew = th.pr?.number !== found.number
      // THR-07: a review that now asks for changes (it did not before) is trouble worth a look.
      changesRequested = found.review === 'changes_requested' && (isNew || th.pr?.review !== 'changes_requested')
      // THR-16: the person's switches on the PR card stay while it is the same PR.
      const kept = !isNew && th.pr ? { ...(th.pr.watch === false ? { watch: false as const } : {}), ...(th.pr.mergeWhenReady ? { mergeWhenReady: true as const } : {}) } : {}
      th.pr = { ...found, title: found.title ?? th.pr?.title ?? th.title, ...kept }
      th.pushed = true
    })
    if (changesRequested && projectThreadSettings(config).offerInsights) {
      appendProjectChatEntry(root, config.slug, { id: newThreadsId('msg'), at: new Date().toISOString(), kind: 'event', event: 'insights_offer', threadId, reason: 'changes_requested' })
    }
    if (isNew) {
      appendProjectChatEntry(root, config.slug, {
        id: newThreadsId('msg'),
        at: new Date().toISOString(),
        kind: 'pr_card',
        threadId,
        number: found.number,
        url: found.url,
        ...(by ? { by } : {}),
      })
      this.host.log?.info(`[threads] ${config.slug}: thread ${threadId} has pull request #${found.number}`)
      this.host.prFound?.(workspaceId, project, threadId)
    }
    this.host.changed(workspaceId, config.id)
    return saved
  }

  /**
   * The person's click on one of a thread's PR buttons. A button the thread does not show now (a
   * stale card) is refused. **Review PR** gives the address to open; **Create PR** opens the PR
   * from the thread's pushed branch with its last report as the body; the others send the thread
   * that instruction as the person's message.
   */
  async prAction(workspaceId: string, projectIdOrSlug: string, threadId: string, action: ThreadPrButton): Promise<ThreadPrActionResult> {
    const project = this.resolve(workspaceId, projectIdOrSlug)
    const thread = this.threadOf(project, threadId)
    const shown = threadPrButtons({ state: threadState(thread), pr: thread.pr, branch: thread.branch, pushed: thread.pushed })
    if (!shown.includes(action)) throw new Error('That button is no longer on the thread\'s card: its pull request changed. Look at the card again.')
    const pr = thread.pr
    if (action === 'review_pr') {
      if (!isPrAddress(pr!.url)) throw new Error(`${pr!.url} is not the address of a pull request, so it was not opened.`)
      return { openUrl: pr!.url }
    }
    if (action === 'create_pr') {
      const cwd = this.prPlace(project, thread)
      if (!cwd) throw new Error('This thread has no folder to open a pull request from.')
      const created = await this.github.prCreate(cwd, {
        head: thread.branch!,
        ...(thread.base ? { base: prBaseBranch(thread.base) } : {}),
        title: thread.title,
        body: threadPrBody(thread),
      })
      this.adoptPr(workspaceId, project, threadId, created, 'person')
      return { pr: created }
    }
    if (!THREAD_PR_INSTRUCTIONS.includes(action) || !pr) return {}
    if (!thread.sessionId) throw new Error('This thread has no chat to send the instruction to.')
    const instruction = threadPrInstruction(action, pr, thread.base)!
    // THR-16: Merge it allows this one merge, of this PR, for an hour.
    if (action === 'merge_it') setThreadMergeGrant(thread.sessionId, { pr: pr.number, until: Date.now() + THREAD_MERGE_GRANT_MS })
    this.wake(workspaceId, project, thread, instruction)
    this.host.log?.info(`[threads] ${project.config.slug}: ${action} sent to thread ${threadId} for #${pr.number}`)
    return {}
  }

  /**
   * THR-16: GitHub's news about a thread's PR (a failing check, a review comment, a conflict under
   * Merge when ready), from the PR watcher. The words start "GitHub:" and say they are GitHub's
   * data, not the person's. A Working thread reads them at its next step; an idle one runs again
   * with them. A resolved thread, or one with no chat, is told nothing. True when it was told.
   */
  notifyFromGitHub(workspaceId: string, projectIdOrSlug: string, threadId: string, text: string): boolean {
    const project = this.resolve(workspaceId, projectIdOrSlug)
    const thread = this.threadOf(project, threadId)
    if (thread.resolvedAt || !thread.sessionId) return false
    const sessionId = thread.sessionId
    if (thread.running && this.bySession.has(sessionId)) {
      void Promise.resolve().then(() => this.host.sessions.sendMessage(sessionId, text)).catch((error: unknown) => {
        this.host.log?.warn(`[threads] could not tell thread ${threadId} GitHub's news: ${error instanceof Error ? error.message : String(error)}`)
      })
      return true
    }
    const live = this.bySession.get(sessionId)
    if (live) live.report = undefined
    this.patch(project, threadId, th => {
      th.verification = undefined
      th.secondOpinion = undefined
      th.needsYou = undefined
    })
    this.wake(workspaceId, project, thread, text)
    this.host.log?.info(`[threads] ${project.config.slug}: thread ${threadId} runs again with GitHub's news`)
    return true
  }

  /** THR-16: a thread's PR was merged or closed: a Merge it grant for it ends early. */
  endMergeGrant(sessionId: string | undefined): void {
    if (sessionId) setThreadMergeGrant(sessionId, undefined)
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
    if (live.checking) return
    const stoppedByPerson = !!live.stopping || evt.reason === 'interrupted'
    const report = live.report && !stoppedByPerson ? live.report : fallbackReport(thread, evt, stoppedByPerson)
    live.report = undefined
    live.stopping = undefined
    // THR-06: a finish is checked first (Verify threads, Second opinion) when the project asks.
    if (report.outcome === 'finished' && this.checksDue(project, thread)) {
      live.checking = true
      void this.checkThenFinish(evt.sessionId, live, project, thread, report, evt.finalText ?? '')
        .catch((error: unknown) => {
          this.host.log?.warn(`[threads] the check of ${thread.id} failed: ${error instanceof Error ? error.message : String(error)}`)
          this.finish(live.workspaceId, project, thread.id, report)
          return undefined
        })
        .then(sendBack => {
          live.checking = undefined
          // Sent back: the thread works on (its turn ends here again). A send resolves only when
          // that turn ends, so it is not awaited while the check holds the thread.
          if (sendBack) {
            void this.sendToThread(project.workspaceRootPath, project.config.slug, thread.id, evt.sessionId, sendBack).catch((error: unknown) => {
              if (!this.bySession.has(evt.sessionId)) return
              this.ended({ sessionId: evt.sessionId, workspaceId: live.workspaceId, reason: 'error', finalText: error instanceof Error ? error.message : String(error) })
            })
          }
          void this.schedule(live.workspaceId, project.config.id)
        })
      return
    }
    this.finish(live.workspaceId, project, thread.id, report, report.outcome === 'stopped' ? 'person' : undefined)
    void this.schedule(live.workspaceId, project.config.id)
  }

  // ─── Checks (THR-06) ──────────────────────────────────────────────────────

  /** Whether a finishing thread is checked: Verify with lines and rounds left, or Second opinion. */
  private checksDue(project: LoadedProject, thread: ThreadRecord): boolean {
    const checks = this.host.checks?.(project)
    if (!checks) return false
    const verify = checks.verify && thread.doneWhen.length > 0 && verifyRoundsLeft(thread.verification)
    const review = checks.secondOpinion && !!this.workBaseOf(thread)
    return verify || review
  }

  private workBaseOf(thread: ThreadRecord): { folder: string; base: string } | undefined {
    return this.host.workBase ? this.host.workBase(thread) : threadWorkBase(thread)
  }

  private askFor(sessionId: string): ThreadCheckAsk | undefined {
    const own = this.host.ask?.(sessionId)
    if (own) return own
    const ask = this.host.sessions.askSessionModel
    if (!ask) return undefined
    return ({ systemPrompt, prompt, signal }) => ask.call(this.host.sessions, sessionId, { systemPrompt, prompt, signal, purpose: 'thread-check' })
  }

  /** A message from the app to a thread: its waiting notes first (THR-06), then `text`. */
  private sendToThread(root: string, slug: string, threadId: string, sessionId: string, text: string): Promise<void> {
    let notes: string[] = []
    updateThreads(root, slug, threads => {
      const th = threads.find(t => t.id === threadId)
      if (!th?.pendingNotes?.length) return
      notes = th.pendingNotes
      th.pendingNotes = undefined
    })
    return this.host.sessions.sendMessage(sessionId, [...notes, text].join('\n\n'))
  }

  /**
   * Verify threads, then Second opinion, at a thread's finish. A "no" from the check sends it back
   * (at most `THREAD_VERIFY_ROUNDS` times); findings from the review go back once. Otherwise its
   * report is recorded. While this runs the thread stays Working. Returns what the thread is sent
   * back with, if anything; the caller sends it once the check let go of the thread.
   */
  private async checkThenFinish(sessionId: string, live: ThreadSession, project: LoadedProject, thread: ThreadRecord, report: ThreadReport, finalText: string): Promise<string | undefined> {
    const { workspaceRootPath: root, config } = project
    const checks = this.host.checks?.(project) ?? { verify: false, secondOpinion: false }
    const ask = this.askFor(sessionId)
    const folder = live.folder
    const stoppedNow = () => {
      if (!live.stopping) return false
      live.stopping = undefined
      this.finish(live.workspaceId, project, thread.id, fallbackReport(thread, { reason: 'interrupted' }, true), 'person')
      return true
    }
    const record = (change: (th: ThreadRecord) => void) => {
      updateThreads(root, config.slug, threads => {
        const th = threads.find(t => t.id === thread.id)
        if (th) change(th)
      })
      this.host.changed(live.workspaceId, config.id)
    }
    const account = [report.summary, report.did, finalText].filter(s => s && s.trim()).join('\n\n')

    // Verify threads before review.
    if (checks.verify && thread.doneWhen.length > 0 && verifyRoundsLeft(thread.verification)) {
      const found = ask && folder
        ? await runVerifyCheck(ask, { asked: thread.task, doneWhen: thread.doneWhen, files: (await folderChanges(folder, threadWorkBase(thread)?.base))?.files, lastMessage: account }, folder)
        : { state: 'unchecked' as const, note: 'the check could not be set up.' }
      if (stoppedNow()) return undefined
      const next = nextVerification(thread.verification, found, new Date().toISOString())
      record(th => { th.verification = next })
      this.host.log?.info(`[threads] ${config.slug}: thread ${thread.id} verify ${found.state}${found.state === 'failed' ? ` (round ${next.rounds})` : ''}`)
      if (found.state === 'failed' && next.rounds <= THREAD_VERIFY_ROUNDS) {
        record(th => { th.lastActivityAt = new Date().toISOString() })
        return verifySentBackMessage(found.note, next.rounds)
      }
    }

    // Second opinion before review: once per round of work; its second finish is not reviewed again.
    const base = checks.secondOpinion ? this.workBaseOf(thread) : undefined
    const current = readThreadsIndex(root, config.slug).threads.find(t => t.id === thread.id)
    if (base && ask && current) {
      const previous = current.secondOpinion
      if (previous?.state === 'sent') {
        record(th => {
          th.secondOpinion = { ...previous, state: 'settled', addressed: countAddressed(base.folder, previous.findings, previous.fileStamps), at: new Date().toISOString() }
        })
      } else if (!previous) {
        const changes = await folderChanges(base.folder, base.base)
        if (changes && changes.files.length > 0) {
          const person = thread.fromEntryId ? readProjectChat(root, config.slug).find(e => e.id === thread.fromEntryId) : undefined
          const found = await runSecondOpinion(ask, {
            asked: thread.task,
            doneWhen: thread.doneWhen,
            ...(person?.kind === 'user_message' ? { personMessage: personMessageText(person) } : {}),
            files: changes.files,
            diff: changes.diff,
          }, base.folder)
          if (stoppedNow()) return undefined
          const at = new Date().toISOString()
          if (!found.ok) {
            record(th => { th.secondOpinion = { state: 'unreviewed', findings: [], note: found.note, at } })
          } else if (found.findings.length === 0) {
            record(th => { th.secondOpinion = { state: 'none', findings: [], at } })
          } else {
            const stamps = fileStamps(base.folder, found.findings.flatMap(f => (f.file ? [f.file] : [])))
            record(th => { th.secondOpinion = { state: 'sent', findings: found.findings, at, fileStamps: stamps } })
            return secondOpinionMessage(found.findings)
          }
        }
      }
    }
    if (stoppedNow()) return undefined
    this.finish(live.workspaceId, project, thread.id, report)
    return undefined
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
    const sessionId = readThreadsIndex(root, config.slug).threads.find(t => t.id === threadId)?.sessionId
    if (sessionId) {
      this.setAwake(sessionId, false)
      this.host.setSessionTools?.(sessionId, undefined)
    }
    appendProjectChatEntry(root, config.slug, { id: newThreadsId('msg'), at, kind: 'thread_report', threadId, report })
    // THR-07: with Offer insights when a thread had trouble on, What went wrong? is offered, once per report.
    const reported = readThreadsIndex(root, config.slug).threads.find(t => t.id === threadId)
    const reason = reported && projectThreadSettings(config).offerInsights ? insightsReason(reported) : undefined
    if (reason) appendProjectChatEntry(root, config.slug, { id: newThreadsId('msg'), at, kind: 'event', event: 'insights_offer', threadId, reason })
    this.host.log?.info(`[threads] ${config.slug}: thread ${threadId} reported ${report.outcome}`)
    this.host.changed(workspaceId, config.id)
    const thread = readThreadsIndex(root, config.slug).threads.find(t => t.id === threadId)
    if (thread) this.host.onReport?.(workspaceId, project, thread, report)
    // THR-15: the PR it may have opened from its branch, or its branch pushed.
    if (thread?.branch) void this.refreshPr(workspaceId, config.id, threadId)
  }

  private forget(sessionId: string): void {
    const live = this.bySession.get(sessionId)
    live?.offActivity?.()
    this.bySession.delete(sessionId)
    this.setAwake(sessionId, false)
    this.host.setSessionTools?.(sessionId, undefined)
  }

  /** Whether a thread keeps the computer awake now (tests). */
  isKeepingAwake(): boolean {
    return this.awake.size > 0
  }

  private setAwake(sessionId: string, on: boolean): void {
    const before = this.awake.size > 0
    if (on) this.awake.add(sessionId)
    else this.awake.delete(sessionId)
    const after = this.awake.size > 0
    if (before !== after) this.host.keepAwake?.(after)
  }
}
