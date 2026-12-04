/**
 * SAG-04's schedule and once triggers (step 4). Every automation that waits for a time has one pending
 * `automations.schedule` job at its `next_run_at` (queue.ts: enqueued on create, edit, turn on, Take over and by each
 * run). The handler, in one transaction of the organisation, starts the run, works out the next time with croner from
 * the later of the due time and now, saves it and enqueues its job. A handler whose `dueAt` is no longer the
 * automation's `next_run_at` (it was edited, turned off or paused since) does nothing.
 *
 * A time missed while nothing ran (platform-api down) runs once when the job is claimed, never once per missed time;
 * the next time is then counted from now. A once trigger runs once and has no next time.
 *
 * Each handled time is observed in `automation_scheduler_lag_seconds` (now minus the due time); above a minute it is
 * logged as `automations.scheduler_lag`, at most once a minute per process.
 */
import type { Db } from '@nexgile/db'
import { nextRunTime } from '../rules.ts'
import { startRun, type AutomationsEnv } from '../service.ts'
import { readAutomation, saveAutomation } from '../store.ts'
import { enqueueSchedule, waitsForTime } from './queue.ts'

/** When this process last logged a lag (once a minute at most). */
let lagLoggedAt = Number.NEGATIVE_INFINITY

function observeLag(env: AutomationsEnv, due: Date, now: Date): void {
  const seconds = Math.max(0, (now.getTime() - due.getTime()) / 1000)
  env.metrics?.schedulerLag.observe(undefined, seconds)
  if (seconds > 60 && now.getTime() - lagLoggedAt >= 60_000) {
    lagLoggedAt = now.getTime()
    env.log.warn('Automation schedules run late', { event: 'automations.scheduler_lag', seconds: Math.round(seconds) })
  }
}

export async function runScheduleJob(env: AutomationsEnv, db: Db, orgId: string, payload: { automationId: string; dueAt: string }): Promise<'started' | 'stale'> {
  const due = new Date(payload.dueAt)
  if (Number.isNaN(due.getTime())) return 'stale'
  return db.withOrg(
    orgId,
    async (tx) => {
      const row = await readAutomation(tx, payload.automationId, { forUpdate: true })
      if (!row || !waitsForTime(row) || row.nextRunAt?.getTime() !== due.getTime()) return 'stale'
      const now = new Date(env.now())
      observeLag(env, due, now)
      const { automation } = await startRun(tx, env, row, { summary: { type: row.trigger.type, dueAt: due.toISOString() }, chainDepth: 0 })
      // the run may have paused it (its run-as person has no access any more): then it waits for no time
      const next = automation.enabled && automation.pausedReason === null ? nextRunTime(row.trigger, now.getTime() > due.getTime() ? now : due) : null
      const saved = await saveAutomation(tx, automation, { nextRunAt: next })
      await enqueueSchedule(tx, saved)
      return 'started'
    },
    { name: 'automations.schedule' },
  )
}
