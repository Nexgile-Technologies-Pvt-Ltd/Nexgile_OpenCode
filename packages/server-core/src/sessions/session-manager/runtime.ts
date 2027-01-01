/**
 * Module-level runtime wiring for SessionManager: the platform reference, the scoped session logger and the runtime hooks set by the host app.
 *
 * Split out of SessionManager.ts (issue #90); SessionManager.ts re-exports the public names.
 */

import { createScopedLogger, CONSOLE_LOGGER, type PlatformServices, type Logger } from '@nexgile/server-core/runtime'
import type { BackendHostRuntimeContext } from '@nexgile/shared/agent/backend'
import type { StampedStart, TaskStart } from '@nexgile/shared/threads/task-starts'

// Module-level platform ref — set once during init via setSessionPlatform()
export let _platform: PlatformServices | null = null

// Scoped logger — upgraded from console fallback when setSessionPlatform() is called.
// Named `sessionLog` so all ~30 existing call sites remain unchanged.
export let sessionLog: Logger = createScopedLogger(CONSOLE_LOGGER, 'session')

export function setSessionPlatform(platform: PlatformServices): void {
  _platform = platform
  sessionLog = createScopedLogger(platform.logger, 'session')
}

export interface SessionRuntimeHooks {
  updateBadgeCount: (count: number) => void
  captureException: (error: unknown, context?: { errorSource?: string; sessionId?: string }) => void
  onSessionStarted: () => void
  onSessionStopped: () => void
  /**
   * THR-21: keep the computer from sleeping while a thread of a project with **Keep the computer
   * awake while threads work** is working. Null where the host cannot (a headless server): the
   * setting then says "Not available on this computer."
   */
  keepThreadsAwake: ((on: boolean) => void) | null
  /**
   * THR-20: a project's scheduled run, when it came due, starts a thread instead of a session
   * while Threads is on. Returns the thread, or null to run it as a session (Threads off, no
   * project). Throws why the run could not start. Null where nothing runs threads.
   */
  startScheduledThread: ((input: ScheduledThreadInput) => Promise<ScheduledThreadStart | null>) | null
  /** AUT-1: the thread that a start from outside has already, or null */
  threadOfStart?: ((input: { workspaceId: string; projectId: string; taskId: string; start: StampedStart }) => Promise<Extract<ScheduledThreadStart, { threadId: string }> | null>) | null
  /** AUT-1: where a thread has the start, or null while it is on its way to the thread's chat; `chat` is the one to write to the disk */
  startKeptIn?: ((input: { workspaceId: string; projectId: string; threadId: string; start: StampedStart }) => { chat?: string } | null) | null
  /**
   * THR-23: shows a project's notification (Project settings > Notifications); a click opens the
   * project. Absent where the host shows none.
   */
  notifyThreads?: (notification: { workspaceId: string; projectId: string; projectSlug: string; kind: string; title: string; body: string; threadId?: string }) => void
  /** EVR-1: a thread that waited on the person does not any more (the cloud runner sends it as `thread.wait_over`; absent on the desktop). */
  threadWaitOver?: (over: import('../../threads/notifier').ThreadWaitOver) => void
  /** THR-23: whether the app is in front, and the RPC client of the window that has the focus. */
  threadsFocus?: () => { focused: boolean; clientId: string | null }
  /**
   * HND-02: a work item thread changed (its state, PR, branch or stop reason; at most one every 2 s per thread). The
   * cloud runner sends it to the platform as `work_item_thread.changed`; absent elsewhere (the desktop has none).
   */
  workItemThreadChanged?: (change: import('../../threads/work-item-events').WorkItemThreadChanged) => void
  /** CWK-2: the steps of a cloud run's thread changed: the cloud runner sends them as `work_item_thread.steps`. */
  workItemThreadStepsChanged?: (steps: import('../../threads/work-item-events').WorkItemThreadStepsChanged) => void
  /** CWK-4: how a cloud run's change was tried out in the running application: the cloud runner sends it as `work_item_thread.tried`. */
  workItemThreadTried?: (tried: import('../../threads/work-item-events').WorkItemThreadTried) => void
  /** AUT-1: how the run stands that something from outside started: the cloud runner sends it as `task_start.changed`; the desktop has none. */
  taskRunChanged?: (change: import('../../threads/task-run-events').TaskRunChanged) => void
  /** AUT-1: tells `taskRunChanged` how a thread's run stands, also when nothing changed since it was told last */
  tellThreadRun?: (input: { workspaceId: string; projectId: string; threadId: string; taskId: string; startId: string }) => void
  /** AUT-5: a message for the owner of a task: its limits skipped starts (once a day), or it switched itself off. */
  taskLimitReached?: (notice: import('@nexgile/shared/automations/task-limits').TaskLimitNotice & { workspaceId: string }) => void
  /** AUT-5: a person changed the limits of a task, or raised them for today: the cloud runner writes it to the audit log. */
  taskLimitsSet?: (change: { workspaceId: string; taskId: string; change: 'set' | 'raised' | 'raise_ended'; limits: import('@nexgile/shared/automations/task-limits').TaskLimits; by?: string }) => void
  /**
   * AUT-5: which tasks are full is different now: the cloud runner tells the platform, which then keeps back what comes in. `now`: a person changed
   * a limit and waits for the answer, which comes when the platform keeps to it.
   */
  taskFullChanged?: (workspaceId: string, now?: boolean) => void | Promise<void>
  /**
   * AUT-4: a task that looks at GitHub by itself saw something. True: something looks at it first (`cowork/task-checks` of platform-api), and it comes back as a start
   * from outside when it shall run. Only the cloud runner sets it: elsewhere a task has no check.
   */
  taskEventSeen?: (seen: { workspaceId: string; taskId: string; event: import('@nexgile/shared/threads/github-events').GitHubEvent }) => Promise<boolean>
  /** DOR-1: a thread that somebody started from outside the app changed (`threads/outside-events.ts`). Only the cloud runner sets it. */
  outsideThreadChanged?: (changed: import('../../threads/outside-events').OutsideThreadChanged) => void
  /** DOR-1: whether the platform switched work from outside the app off. */
  outsideThreadsOff?: () => boolean
  /** AUT-8: news of a workstream that lives in a channel of a chat program (the cloud runner sends it to the platform). */
  workstreamTold?: (told: import('../../threads/channel-workstreams').WorkstreamTold) => void
  /** AUT-7: whether workstreams have goals that are a number, who may work for them, and what a person did with one, for the audit log. Only the cloud runner sets it, before anything uses threads. */
  workstreamGoals?: Pick<NonNullable<import('../../threads/service').ThreadsServiceHost['goals']>, 'isOn' | 'may' | 'acted' | 'numbers'>
  /** WIS-7: whether the notes of a memory are looked through here, and for whom that may still be done. The cloud runner sets it; without it they are, as in the desktop app. */
  memoryTidy?: { isOn(): boolean; may(personId: string): boolean }
  /** PRQ-10: whether a large change can be a stack of pull requests here. The cloud runner sets it; without it there is, as in the desktop app. */
  stackedPullRequests?: { isOn(): boolean }
  /** WIS-6: whether there is a look back at chats here, for whom one may still be paid, and what a person did with a proposal, for the audit log. The cloud runner sets it; without it there is one, as in the desktop app. */
  lookBack?: {
    isOn(): boolean
    may(personId: string): boolean
    acted?(what: import('../../look-back/look-back').LookBackAct): void
    /** US dollars per million tokens of a model; null: nobody knows. */
    pricesOf?(connection: string, model: string): { input: number; output: number } | null
    /** Whether the folder of a workstream can say what its workspace needs (MCH-3). */
    hasEnvironments?(): boolean
    /** The databases beside the workspace; undefined: there are none. */
    services?(): import('@nexgile/shared/look-back/node').ServicesHere | undefined
  }
  /** DOR-3: the public address of the platform this runner belongs to, whose own MCP server hears which thread calls. Only the cloud runner sets it. */
  platformAddress?: () => string | null
  /**
   * Spec task runs (the Specs panel's Run all Tasks), for `spec_checkpoint`: whether a spec's tasks
   * are running, and starting a run (resolves with what started, throws why it did not).
   */
  specTasks?: {
    isRunning(workspaceId: string, workspaceRootPath: string, specName: string): boolean
    run(input: { workspaceId: string; workspaceRootPath: string; projectRoot: string; specName: string; includeOptional: boolean }): Promise<string>
  }
}

/** THR-20: a scheduled run of a project's task, for `startScheduledThread`. */
export interface ScheduledThreadInput {
  workspaceId: string
  workspaceRootPath: string
  projectId: string
  taskId: string
  name: string
  prompt: string
  /** What started the run (absent: its time came). */
  trigger?: 'schedule' | 'run_now' | 'wake_link' | 'github' | 'start'
  /** A wake link's text from the script. */
  scriptText?: string
  /** The GitHub event a `github` run is for. */
  event?: import('@nexgile/shared/threads/github-events').GitHubEvent
  /** AUT-1: what came in from outside, for a `start` run */
  start?: TaskStart
  /** Each run continues the task's own thread (`inside_thread`) or starts a new one. */
  runMode?: 'inside_thread' | 'new_thread'
  /** AUT-5: what the run may cost, in US dollars; null for no limit. */
  runUsd?: number | null
  /** AUT-5: the id of a start that waited for the task's limits. */
  waited?: string
}

/**
 * THR-20: what a scheduled run did: started (or continued) a thread, or was skipped and why
 * (the previous run still going, the project paused, the Daily cap).
 */
export type ScheduledThreadStart =
  | { threadId: string; continued?: undefined; before?: undefined; repeated?: true }
  /** `before`: how the thread stood when the run went to it, which is the result of the run before */
  | { threadId: string; continued: true; before: import('@nexgile/shared/threads/scheduled-tasks').ScheduledRunThread; repeated?: true }
  | { skipped: string }

export const defaultSessionRuntimeHooks: SessionRuntimeHooks = {
  updateBadgeCount: () => {},
  onSessionStarted: () => {},
  onSessionStopped: () => {},
  keepThreadsAwake: null,
  startScheduledThread: null,
  captureException: (error, context) => {
    const err = error instanceof Error ? error : new Error(String(error))
    if (_platform?.captureError) {
      _platform.captureError(err)
      return
    }
    sessionLog.error('[runtime-hooks] captureException fallback:', {
      errorSource: context?.errorSource,
      sessionId: context?.sessionId,
      message: err.message,
      stack: err.stack,
    })
  },
}

export let sessionRuntimeHooks: SessionRuntimeHooks = defaultSessionRuntimeHooks

export function setSessionRuntimeHooks(hooks: Partial<SessionRuntimeHooks>): void {
  sessionRuntimeHooks = {
    ...sessionRuntimeHooks,
    ...hooks,
  }
}

/**
 * OPS-13 step 4: the longest one turn of a session may run, in ms; null (the default, the desktop app) for no limit.
 * The cloud runner sets it from `NEXGILE_RUNNER_MAX_TURN_MINUTES`. A turn that runs longer is stopped as the
 * person's Stop would stop it, after the `cloud.task.durationLimit` notice (turn-lifecycle.ts).
 */
export let turnTimeLimitMs: number | null = null

export function setTurnTimeLimit(ms: number | null): void {
  if (ms !== null && (!Number.isFinite(ms) || ms <= 0)) throw new Error(`turn time limit must be a positive number of ms or null, not ${ms}`)
  turnTimeLimitMs = ms
}

export function buildBackendHostRuntimeContext(): BackendHostRuntimeContext {
  if (!_platform) throw new Error('setSessionPlatform() must be called before session creation')
  return {
    appRootPath: _platform.appRootPath,
    resourcesPath: _platform.resourcesPath,
    isPackaged: _platform.isPackaged,
  }
}
