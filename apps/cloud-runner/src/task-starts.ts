/**
 * AUT-1, the runner's half: what the platform knows of the workspace's tasks, and how the runs stand that something from outside
 * started. The runs themselves are server-core's (`automations:startTasks`, called by platform-api's `task-starts` service).
 *
 * - **The tasks** (`POST /internal/v1/runner/tasks`): all of them, when the runner starts, a second after the automations changed, and
 *   every five minutes, which also picks up a project that was renamed or archived. Not while the switch `cloud.task_starts` is off, and
 *   not when the automations cannot be read. A platform from before AUT-1 answers 404: it is asked again after an hour.
 * - **The runs**: server-core hands at most one change of a thread every two seconds; it goes as the runner event `task_start.changed`
 *   through the events outbox, which keeps it over a restart. The answer about the tasks names runs that the platform has heard nothing
 *   of for a while, and each is told again.
 * - **The limits** (AUT-5): with each task goes whether a limit holds it back now, at once when that changes, so that the platform keeps back
 *   what comes in and wakes no workspace for it. It answers how many messages it skipped by itself; while that number grows it is asked every
 *   15 seconds. That a task reached a limit or switched itself off goes as the event `task_limits.reached`, and what a person changed about
 *   its limits as `task_limits.changed`.
 * - **The checks** (AUT-4): the answer names the tasks that look at what comes in before it starts a run (`checked`). What such a task sees at GitHub by itself goes to
 *   the platform as the event `task_event.seen`, through the same outbox, and starts nothing here. Until the first answer after a start of the runner such an event waits.
 */
import { randomUUID } from 'node:crypto'
import { RUNNER_EVENT_TYPES, RUNNER_MAX_BODY_BYTES, RUNNER_TASKS_ROUTE, RunnerTasksResponse, type RunnerTask } from '@nexgile/platform-client/internal'
import { withoutBidiControls } from '@nexgile/platform-client/schemas/common'
import { TASK_START_LIMITS } from '@nexgile/platform-client/schemas/task-starts'
import type { FullTask, TaskLimitNotice, TaskLimits } from '@nexgile/shared/automations/task-limits'
import { githubEventFields, markOfGitHubEvent, type GitHubEvent } from '@nexgile/shared/threads/github-events'
import type { StartableTask, TaskRunChange } from '@nexgile/shared/threads/task-starts'
import { isFeatureDisabled, onDisabledFeaturesChanged } from './disabled-features.ts'
import type { RunnerEventEntry } from './events-outbox.ts'
import { logEvent } from './log.ts'
import { PlatformApiError, type PlatformApi } from './platform-api.ts'

/** The switch of starts from outside. */
export const TASK_STARTS_FEATURE = 'cloud.task_starts'
export const TASK_START_EVENT = 'task_start.changed'
export const TASK_LIMITS_REACHED_EVENT = 'task_limits.reached'
export const TASK_LIMITS_CHANGED_EVENT = 'task_limits.changed'
export const TASK_EVENT_SEEN = 'task_event.seen'

const EVERY_MS = 5 * 60_000
const AFTER_CHANGE_MS = 200
/** While the platform skips messages: its number is asked for this often. */
const WHILE_SKIPPED_MS = 15_000
/** After an answer that did not come. */
const AGAIN_MS = 30_000
/** A platform that does not know the route yet. */
const OLD_PLATFORM_MS = 60 * 60_000
/** So long an event waits for the first answer after a start. */
const FIRST_ANSWER_MS = 60_000

export type OpenTaskRun = RunnerTasksResponse['open'][number]

export interface ToldOfTasks {
  addresses: string[]
  skipped: NonNullable<RunnerTasksResponse['skipped']>
}

export interface TaskStartsOptions {
  api: PlatformApi
  /** The runner's session token now. */
  token: () => string
  /** The workspace's tasks; null when they cannot be read. */
  tasks: () => StartableTask[] | null
  /** Has the runs told again that the platform asks about. */
  tellRuns: (open: OpenTaskRun[]) => Promise<void>
  /** The tasks that a limit holds back now; null while that is not known. */
  full?: () => FullTask[] | null
  /** Takes what the platform says of the tasks: which have an address, and how many messages it skipped. */
  heard?: (told: ToldOfTasks) => Promise<void>
  /** Shorter times for tests. */
  timeScale?: number
}

export interface TaskStarts {
  start(): void
  /** The automations changed. */
  changed(): void
  /** The same at once; resolves when the platform has heard it, or cannot now. */
  tell(): Promise<void>
  /** Whether something looks at what comes in for this task before it starts a run. While the platform never said so, it is asked all the same: it knows. */
  hasCheck(taskId: string): Promise<boolean>
  stop(): void
}

const NAME_CHARS = 300

/** A name as the platform takes it: one line, without the signs that make it read differently than it is. */
const nameOf = (name: string, otherwise: string): string => {
  const line = withoutBidiControls(name).replace(/[\u0000-\u001f\u007f-\u009f\s]+/g, ' ').trim()
  return (line.length > NAME_CHARS ? `${line.slice(0, NAME_CHARS - 1).toWellFormed()}…` : line) || otherwise
}

const limitOf = ({ taskId: _taskId, ...limit }: FullTask): NonNullable<RunnerTask['limit']> => limit

/** What one call sends: at most as many tasks as the platform keeps, and as many bytes as the route takes. `full`: null when it says nothing of limits. */
export function tasksBody(tasks: readonly StartableTask[], full: readonly FullTask[] | null = null): { tasks: RunnerTask[] } {
  const limits = full && new Map(full.map(task => [task.taskId, limitOf(task)]))
  const body = {
    tasks: tasks.slice(0, TASK_START_LIMITS.tasks).map((task): RunnerTask => ({
      ...task,
      name: nameOf(task.name, task.id),
      ...(task.project ? { project: { ...task.project, name: nameOf(task.project.name, task.project.slug) } } : {}),
      uses: task.uses.slice(0, 200),
      ...(limits ? { limit: limits.get(task.id) ?? null } : {}),
    })),
  }
  // Names of fields are the only thing here that can be long: without them a message still starts its task
  return Buffer.byteLength(JSON.stringify(body)) < RUNNER_MAX_BODY_BYTES ? body : { tasks: body.tasks.map(task => ({ ...task, uses: [] })) }
}

export function createTaskStarts(options: TaskStartsOptions): TaskStarts {
  const scale = options.timeScale ?? 1
  let timer: ReturnType<typeof setTimeout> | undefined
  let sending = false
  /** The call that is under way. */
  let call: Promise<void> = Promise.resolve()
  /** Something changed while a call was under way. */
  let again = false
  let stopped = true
  let ended = false
  /** The platform said that it takes limits. */
  let takesLimits = false
  /** How many messages it skipped until now, all tasks together. */
  let skipped: number | null = null
  /** The tasks with a check, as the platform said last; null until it said so. */
  let checked: ReadonlySet<string> | null = null
  let saidFirst!: () => void
  const firstSaid = new Promise<void>(resolve => { saidFirst = resolve })

  const later = (ms: number): void => {
    clearTimeout(timer)
    if (stopped) return
    timer = setTimeout(() => { call = send() }, ms * scale)
    timer.unref?.()
  }

  async function send(): Promise<void> {
    if (stopped) return
    if (sending) {
      again = true
      return
    }
    if (isFeatureDisabled(TASK_STARTS_FEATURE)) return
    const tasks = options.tasks()
    if (!tasks) {
      logEvent('runner.tasks', { result: 'not_read' }, 'warn')
      return later(EVERY_MS)
    }
    sending = true
    again = false
    let next = EVERY_MS
    try {
      const full = takesLimits ? options.full?.() ?? null : null
      const answer = await options.api.call({ method: 'POST', route: RUNNER_TASKS_ROUTE, token: options.token(), body: tasksBody(tasks, full), schema: RunnerTasksResponse })
      checked = new Set(answer.checked ?? [])
      saidFirst()
      if (answer.open.length > 0) await options.tellRuns(answer.open)
      const tookLimits = takesLimits
      takesLimits = answer.limits === true
      if (takesLimits) {
        const told = { addresses: answer.addresses ?? [], skipped: answer.skipped ?? [] }
        const total = told.skipped.reduce((sum, one) => sum + one.total, 0)
        if (skipped !== null && total > skipped) next = WHILE_SKIPPED_MS
        skipped = total
        await options.heard?.(told)
        if (!tookLimits && (options.full?.() ?? []).length > 0) again = true
      }
    } catch (error) {
      // createPlatformApi logged the attempt
      const status = error instanceof PlatformApiError ? error.status : undefined
      next = status === 404 ? OLD_PLATFORM_MS : AGAIN_MS
      // it has no checks either
      if (status === 404) {
        checked = new Set()
        saidFirst()
      }
      // one from before the limits, after a step back: it refuses what it does not know
      if (status === 400 || status === 422) takesLimits = false
    } finally {
      sending = false
    }
    later(again ? AFTER_CHANGE_MS : next)
  }

  let off = isFeatureDisabled(TASK_STARTS_FEATURE)
  const stopListening = onDisabledFeaturesChanged(() => {
    const now = isFeatureDisabled(TASK_STARTS_FEATURE)
    if (now === off) return
    off = now
    if (off) clearTimeout(timer)
    else later(0)
  })

  return {
    start() {
      stopped = false
      call = send()
    },
    changed() {
      if (sending) again = true
      else later(AFTER_CHANGE_MS)
    },
    async tell() {
      // one that began before does not say it yet
      while (sending) await call
      if (stopped || off) return
      clearTimeout(timer)
      await (call = send())
    },
    async hasCheck(taskId) {
      if (ended) return false
      // switched off, the platform looks at nothing: a task that is known to have a check starts from nothing that it sees then
      if (isFeatureDisabled(TASK_STARTS_FEATURE)) return checked?.has(taskId) ?? false
      if (!checked) await Promise.race([firstSaid, new Promise(resolve => { setTimeout(resolve, FIRST_ANSWER_MS * scale).unref?.() })])
      return checked === null || checked.has(taskId)
    },
    stop() {
      stopped = ended = true
      stopListening()
      clearTimeout(timer)
    },
  }
}

/** The event a change is sent as, or null (logged) when the platform's schema would refuse it. */
export function taskRunEvent(change: TaskRunChange, now: () => number = Date.now): RunnerEventEntry | null {
  const { startId, taskId, threadId, projectId, sessionId, state, nothingNew, spentUsd, at } = change
  const data = {
    startId,
    taskId,
    ...(threadId ? { threadId } : {}),
    ...(projectId ? { projectId } : {}),
    ...(sessionId ? { sessionId } : {}),
    state,
    ...(nothingNew ? { nothingNew: true as const } : {}),
    spentUsd,
    at,
  }
  if (!RUNNER_EVENT_TYPES[TASK_START_EVENT].safeParse(data).success) {
    logEvent('runner.events_outbox', { result: 'task_run_not_sent', state: String(state).slice(0, 20) }, 'warn')
    return null
  }
  return { id: randomUUID(), type: TASK_START_EVENT, at: new Date(now()).toISOString(), ...(threadId ? { threadId } : {}), ...(sessionId ? { sessionId } : {}), data }
}

/** The `taskRunChanged` hook. */
export function taskRunNotifier(deps: { emit: (events: RunnerEventEntry[]) => void; now?: () => number }): (change: TaskRunChange) => void {
  return change => {
    if (isFeatureDisabled(TASK_STARTS_FEATURE)) return
    const event = taskRunEvent(change, deps.now)
    if (event) deps.emit([event])
  }
}

/** The `taskEventSeen` hook: true when the platform looks at the event now, and starts the task or not. */
export function taskEventNotifier(deps: LimitDeps & { hasCheck: (taskId: string) => Promise<boolean> }): (seen: { taskId: string; event: GitHubEvent }) => Promise<boolean> {
  return async ({ taskId, event }) => {
    if (!await deps.hasCheck(taskId)) return false
    const mark = markOfGitHubEvent(event)
    const data = { taskId, kind: event.kind, key: event.key.slice(0, 500), ...(mark ? { mark } : {}), title: nameOf(event.title, event.ref).slice(0, 300), fields: githubEventFields(event) }
    const events = checkedEvent(TASK_EVENT_SEEN, data, {}, deps.now ?? Date.now)
    // one that the platform would not take runs neither with nor without its check: the log says so
    deps.emit(events)
    return true
  }
}

interface LimitDeps {
  emit: (events: RunnerEventEntry[]) => void
  now?: () => number
}

/** An event about a task, or none (logged) when the platform's schema would refuse it. */
function checkedEvent(type: typeof TASK_LIMITS_REACHED_EVENT | typeof TASK_LIMITS_CHANGED_EVENT | typeof TASK_EVENT_SEEN, data: Record<string, unknown>, more: Partial<RunnerEventEntry>, now: () => number): RunnerEventEntry[] {
  if (!RUNNER_EVENT_TYPES[type].safeParse(data).success) {
    logEvent('runner.events_outbox', { result: 'task_event_not_sent', type }, 'warn')
    return []
  }
  return [{ id: randomUUID(), type, at: new Date(now()).toISOString(), ...more, data }]
}

/** The `taskLimitReached` hook: the message for the owners of the workspace. */
export function taskLimitNotifier(deps: LimitDeps): (notice: TaskLimitNotice) => void {
  return ({ taskId, taskName, projectSlug, kind, why, by, count, until }) => {
    const title = nameOf(taskName, taskId).slice(0, 200).toWellFormed()
    deps.emit(checkedEvent(TASK_LIMITS_REACHED_EVENT, { taskId, kind, why, ...(by ? { by } : {}), count, ...(until ? { until } : {}) }, { title, ...(projectSlug ? { projectSlug } : {}) }, deps.now ?? Date.now))
  }
}

/** The `taskLimitsSet` hook: what a person changed, for the audit log. */
export function taskLimitsSetNotifier(deps: LimitDeps): (change: { taskId: string; change: 'set' | 'raised' | 'raise_ended'; limits: TaskLimits; by?: string }) => void {
  return ({ taskId, change, limits, by }) => {
    const { runUsd, perHour, perDay, monthUsd, atOnce, offAfter, whenFull } = limits
    deps.emit(checkedEvent(TASK_LIMITS_CHANGED_EVENT, { taskId, change, limits: { runUsd, perHour, perDay, monthUsd, atOnce, offAfter, whenFull } }, by ? { userId: by } : {}, deps.now ?? Date.now))
  }
}
