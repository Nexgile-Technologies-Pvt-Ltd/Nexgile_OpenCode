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
 */
import { randomUUID } from 'node:crypto'
import { RUNNER_EVENT_TYPES, RUNNER_MAX_BODY_BYTES, RUNNER_TASKS_ROUTE, RunnerTasksResponse, type RunnerTask } from '@nexgile/platform-client/internal'
import { TASK_START_LIMITS, withoutBidiControls } from '@nexgile/platform-client'
import type { StartableTask, TaskRunChange } from '@nexgile/shared/threads/task-starts'
import { isFeatureDisabled, onDisabledFeaturesChanged } from './disabled-features.ts'
import type { RunnerEventEntry } from './events-outbox.ts'
import { logEvent } from './log.ts'
import { PlatformApiError, type PlatformApi } from './platform-api.ts'

/** The switch of starts from outside. */
export const TASK_STARTS_FEATURE = 'cloud.task_starts'
export const TASK_START_EVENT = 'task_start.changed'

const EVERY_MS = 5 * 60_000
const AFTER_CHANGE_MS = 1_000
/** After an answer that did not come. */
const AGAIN_MS = 30_000
/** A platform that does not know the route yet. */
const OLD_PLATFORM_MS = 60 * 60_000

export type OpenTaskRun = RunnerTasksResponse['open'][number]

export interface TaskStartsOptions {
  api: PlatformApi
  /** The runner's session token now. */
  token: () => string
  /** The workspace's tasks; null when they cannot be read. */
  tasks: () => StartableTask[] | null
  /** Has the runs told again that the platform asks about. */
  tellRuns: (open: OpenTaskRun[]) => Promise<void>
  /** Shorter times for tests. */
  timeScale?: number
}

export interface TaskStarts {
  start(): void
  /** The automations changed. */
  changed(): void
  stop(): void
}

const NAME_CHARS = 300

/** A name as the platform takes it: one line, without the signs that make it read differently than it is. */
const nameOf = (name: string, otherwise: string): string => {
  const line = withoutBidiControls(name).replace(/[\u0000-\u001f\u007f-\u009f\s]+/g, ' ').trim()
  return (line.length > NAME_CHARS ? `${line.slice(0, NAME_CHARS - 1).toWellFormed()}…` : line) || otherwise
}

/** What one call sends: at most as many tasks as the platform keeps, and as many bytes as the route takes. */
export function tasksBody(tasks: readonly StartableTask[]): { tasks: RunnerTask[] } {
  const body = {
    tasks: tasks.slice(0, TASK_START_LIMITS.tasks).map((task): RunnerTask => ({
      ...task,
      name: nameOf(task.name, task.id),
      ...(task.project ? { project: { ...task.project, name: nameOf(task.project.name, task.project.slug) } } : {}),
      uses: task.uses.slice(0, 200),
    })),
  }
  // Names of fields are the only thing here that can be long: without them a message still starts its task
  return Buffer.byteLength(JSON.stringify(body)) < RUNNER_MAX_BODY_BYTES ? body : { tasks: body.tasks.map(task => ({ ...task, uses: [] })) }
}

export function createTaskStarts(options: TaskStartsOptions): TaskStarts {
  const scale = options.timeScale ?? 1
  let timer: ReturnType<typeof setTimeout> | undefined
  let sending = false
  /** Something changed while a call was under way. */
  let again = false
  let stopped = true

  const later = (ms: number): void => {
    clearTimeout(timer)
    if (stopped) return
    timer = setTimeout(() => { void send() }, ms * scale)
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
      const answer = await options.api.call({ method: 'POST', route: RUNNER_TASKS_ROUTE, token: options.token(), body: tasksBody(tasks), schema: RunnerTasksResponse })
      if (answer.open.length > 0) await options.tellRuns(answer.open)
    } catch (error) {
      // createPlatformApi logged the attempt
      next = error instanceof PlatformApiError && error.status === 404 ? OLD_PLATFORM_MS : AGAIN_MS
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
      void send()
    },
    changed() {
      if (sending) again = true
      else later(AFTER_CHANGE_MS)
    },
    stop() {
      stopped = true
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
