/**
 * The project page's Scheduled tasks tab (PRJ-06): pure helpers for what each row
 * says — the schedule in words, the next run, the last run's result, a Once task's
 * Ran — plus the templates and the form's conversions. No React, no window.
 */

import { describeSchedule, type ScheduleDescription } from '@nexgile/shared/automations/schedule-describe'
import { currentZoneName } from '@nexgile/shared/utils/time-zone'
import { hostNow } from '@nexgile/ui/host-clock'
import type { ScheduledRunThread } from '@nexgile/shared/threads/scheduled-tasks'
import type { ScheduleRunEvent } from '@nexgile/shared/threads/github-events'

/** One run as `automations:getHistory` returns it (newest first). */
export interface ScheduleRun {
  id: string
  ts: number
  ok: boolean
  sessionId?: string
  prompt?: string
  error?: string
  skipped?: string
  /** THR-20: the thread the run started (a project that runs threads). */
  threadId?: string
  /** How the thread stood when this run went on in it: the result of the run before it in that thread. */
  before?: ScheduledRunThread
  /** THR-20: what started it when it was not its time: Run now, a script's wake link, a GitHub event. */
  trigger?: 'run_now' | 'wake_link' | 'github'
  /** THR-20: the GitHub event the run was for (or skipped for). */
  event?: ScheduleRunEvent
}

/** What a run's line says. */
export type RunResult =
  | { kind: 'queued' }
  | { kind: 'running' }
  | { kind: 'finished' }
  | { kind: 'nothing_new' }
  | { kind: 'waiting' }
  | { kind: 'stopped' }
  | { kind: 'failed'; error?: string }
  | { kind: 'skipped'; reason: string }

/**
 * THR-20: a run's thread, as far as the run's result goes. When each run continues one thread, the thread stands as its
 * latest run left it; an earlier run's result is what the next run found there (`before`), so that "Finished" of Monday
 * does not become Tuesday's "Nothing new". A run a script or an event sent while the one before still went on found no
 * result yet: both share the thread's.
 */
export function threadOfRun(
  runs: readonly ScheduleRun[],
  threadOf: (threadId: string) => ScheduledRunThread | undefined,
): (run: ScheduleRun) => ScheduledRunThread | undefined {
  return run => {
    if (!run.threadId) return undefined
    const later = runs.slice(0, runs.indexOf(run)).filter(r => r.threadId === run.threadId && r.before && !['queued', 'working'].includes(r.before.state)).at(-1)
    return later?.before ?? threadOf(run.threadId)
  }
}

/**
 * A run's result, read from what happened rather than from the fact it started: a run
 * whose session is still working is Running, one that started is Finished, one that
 * could not start is Failed, one a condition or the loop guard held back is Skipped.
 * THR-20: a run that started a thread reads its thread (the Coding Agent's results): Queued while
 * it waits for a place, Running, Finished, Waiting on you (it waits on an answer or was blocked),
 * Failed or Stopped. A resolved thread keeps what its last report said. A finished run whose report
 * found nothing new reads Nothing new.
 */
export function runResult(
  run: ScheduleRun,
  isSessionWorking: (sessionId: string) => boolean,
  threadOf: (run: ScheduleRun) => ScheduledRunThread | undefined = () => undefined,
): RunResult {
  if (run.skipped) return { kind: 'skipped', reason: run.skipped }
  if (!run.ok) return { kind: 'failed', ...(run.error ? { error: run.error } : {}) }
  if (run.threadId) {
    const thread = threadOf(run)
    if (!thread) return { kind: 'finished' }
    switch (thread.state) {
      case 'queued': return { kind: 'queued' }
      case 'working': return { kind: 'running' }
      case 'needs_you':
      case 'blocked': return { kind: 'waiting' }
      case 'failed': return { kind: 'failed' }
      case 'stopped': return { kind: 'stopped' }
      case 'finished': return thread.nothingNew ? { kind: 'nothing_new' } : { kind: 'finished' }
      case 'resolved':
        if (thread.outcome === 'failed') return { kind: 'failed' }
        if (thread.outcome === 'stopped') return { kind: 'stopped' }
        return thread.nothingNew ? { kind: 'nothing_new' } : { kind: 'finished' }
    }
  }
  if (run.sessionId && isSessionWorking(run.sessionId)) return { kind: 'running' }
  return { kind: 'finished' }
}

/** A Once task: still to come, Ran (its time came and it ran), or Did not run. */
/**
 * What Run now says it did with the thread it answers: a task that continues one thread
 * goes on in the thread of an earlier run, so it did not start a new one.
 */
export function runNowNoticeKey(threadId: string, before: readonly ScheduleRun[]): 'projectSchedules.runContinuedThread' | 'projectSchedules.runStartedThread' {
  return before.some(run => run.threadId === threadId) ? 'projectSchedules.runContinuedThread' : 'projectSchedules.runStartedThread'
}

export type OnceState = 'pending' | 'ran' | 'missed'

export function onceState(task: { runAt?: string; enabled: boolean }, runs: readonly ScheduleRun[], now: number = hostNow()): OnceState | null {
  if (!task.runAt) return null
  const at = Date.parse(task.runAt)
  if (Number.isNaN(at)) return 'missed'
  const minute = Math.floor(at / 60_000)
  if (Math.floor(now / 60_000) < minute) return 'pending'
  if (runs.some(r => !r.skipped && Math.floor(r.ts / 60_000) >= minute)) return 'ran'
  // Still inside its minute: the run may not be in the history yet.
  return Math.floor(now / 60_000) === minute ? 'pending' : 'missed'
}

/**
 * The zone a repeating task is saved with: its own when it has one. In a workspace several people share, whoever changes
 * its words may sit in another zone than who made it, and 09:00 in Kolkata must not become 09:00 in New York.
 */
export function zoneToKeep(task: { cron?: string; timezone?: string } | null, local: string | undefined): string | undefined {
  return (task?.cron && task.timezone) || local
}

/** The zone to name beside a repeating task's times: only one that is not this computer's. */
export function foreignZone(task: { cron?: string; timezone?: string; runAt?: string }, local: string | undefined): string | null {
  if (!task.cron || task.runAt || !task.timezone) return null
  const zone = currentZoneName(task.timezone)
  return zone === local ? null : zone
}

/** When the task runs next, or null (off, a Once task whose time passed, or no next run). */
export function nextRunAt(
  task: { cron?: string; timezone?: string; runAt?: string; enabled: boolean },
  computeNextRuns: (cron: string, count: number, timezone?: string) => Date[],
  now: number = hostNow(),
): number | null {
  if (!task.enabled) return null
  if (task.runAt) {
    const at = Date.parse(task.runAt)
    return !Number.isNaN(at) && at > now ? at : null
  }
  if (!task.cron) return null
  const [next] = computeNextRuns(task.cron, 1, task.timezone)
  return next ? next.getTime() : null
}

export { describeSchedule, type ScheduleDescription }

/** Ready starting points for a scheduled task (PRJ-06 "Starting from a template"). */
export interface ScheduleTemplate {
  id: 'nightlyTests' | 'weeklyDependencies' | 'weekdayPullRequests'
  cron: string
}

export const SCHEDULE_TEMPLATES: readonly ScheduleTemplate[] = [
  { id: 'nightlyTests', cron: '0 2 * * *' },
  { id: 'weeklyDependencies', cron: '0 9 * * 1' },
  { id: 'weekdayPullRequests', cron: '0 9 * * 1-5' },
]

/** ISO time → the value of an `<input type="datetime-local">` in this computer's time. */
export function toLocalInputValue(iso: string | number): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** `<input type="datetime-local">` value (this computer's time) → ISO, or null. */
export function fromLocalInputValue(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null
  const d = new Date(`${value}:00`)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

/** Default Once time: tomorrow at 09:00 on this computer. */
export function defaultOnceValue(now: Date = new Date(hostNow())): string {
  const d = new Date(now)
  d.setDate(d.getDate() + 1)
  d.setHours(9, 0, 0, 0)
  return toLocalInputValue(d.getTime())
}
