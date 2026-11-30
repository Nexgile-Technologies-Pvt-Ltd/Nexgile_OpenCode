/**
 * Background work at runner start (RUN-08 steps 4, 6 and 7), with no browser connected.
 *
 * 1. Every project of the workspace gets what `threads:openProject` does without a client id: its PRs and GitHub
 *    event triggers are watched, its Queued threads start (a thread a stop cut off is marked `app_closed` first) and
 *    its coordinator goes on (server-core `startProjectsInBackground`). Skipped while Settings → Workstreams has
 *    Threads off. The scheduler started with the engine (each workspace's automations).
 * 2. Scheduled times that passed while the runner was stopped are counted, never run late (schedules.ts).
 * 3. Every watched PR is read once now, not at its next poll (in the background).
 * 4. Threads the stop cut off are resumed (auto-resume.ts, in the background, held while `cloud.tasks.start` is off
 *    or the runner drains).
 *
 * Steps 1 and 2 run before `/ready` turns 200; 3 and 4 do not hold it up.
 */
import type { AutoResume, AutoResumeResult } from './auto-resume.ts'
import { logEvent } from './log.ts'
import type { MissedRun, ScheduleWatch } from './schedules.ts'

export interface BackgroundStartDeps {
  /** Settings → Workstreams' Threads switch. */
  threadsEnabled: () => boolean
  startProjects: () => Promise<{ projects: Array<{ projectId: string }>; failed: Array<{ projectId: string; error: string }> }>
  readWatchedPullRequestsNow: () => Promise<void>
  scheduleWatch: Pick<ScheduleWatch, 'start'>
  autoResume: Pick<AutoResume, 'run'>
}

export interface BackgroundStartResult {
  projects: number
  failed: Array<{ projectId: string; error: string }>
  missed: MissedRun[]
  /** Settles once the PR reads and the automatic resumes are over. */
  settled: Promise<{ resumes: AutoResumeResult | null }>
}

const short = (error: unknown): string => (error instanceof Error ? error.message : String(error)).slice(0, 200)

export async function startBackgroundWork(deps: BackgroundStartDeps): Promise<BackgroundStartResult> {
  const startedAt = Date.now()
  let projects = 0
  let failed: Array<{ projectId: string; error: string }> = []
  const threadsOn = (() => {
    try {
      return deps.threadsEnabled()
    } catch {
      return true
    }
  })()
  if (threadsOn) {
    try {
      const started = await deps.startProjects()
      projects = started.projects.length
      failed = started.failed
    } catch (error) {
      failed = [{ projectId: '*', error: short(error) }]
    }
  }
  for (const f of failed) logEvent('runner.background_start', { result: 'project_failed', projectId: f.projectId, error: f.error }, 'warn')
  let missed: MissedRun[] = []
  try {
    missed = deps.scheduleWatch.start()
  } catch (error) {
    logEvent('schedule.missed', { result: 'unreadable', error: short(error) }, 'warn')
  }
  logEvent('runner.background_start', {
    result: 'started',
    threads: threadsOn ? 'on' : 'off',
    projects,
    failed: failed.length,
    missedSchedules: missed.reduce((n, m) => n + m.count, 0),
    ms: Date.now() - startedAt,
  })
  const prs = threadsOn
    ? deps.readWatchedPullRequestsNow().catch(error => logEvent('runner.background_start', { result: 'pr_read_failed', error: short(error) }, 'warn'))
    : Promise.resolve()
  const resumes = threadsOn
    ? deps.autoResume.run().catch((error) => {
      logEvent('thread.auto_resumed', { result: 'failed', error: short(error) }, 'warn')
      return null
    })
    : Promise.resolve(null)
  const settled = Promise.all([prs, resumes]).then(([, r]) => ({ resumes: r }))
  return { projects, failed, missed, settled }
}
