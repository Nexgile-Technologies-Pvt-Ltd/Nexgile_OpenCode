/**
 * DFT-5: the worker's job `drift.differences.remind`, every hour: a difference that nobody answers for some working days goes to others too
 * (asked-too.ts), and whoever could not be told on the day they were asked is told now (tell.ts). Only between 8 and 18 o'clock on a working
 * day in the time zone of the project.
 *
 * The projects with a difference that waits are found across organisations with the system role (`drift.differences`, read only:
 * the ids and the time zone, in batches); what is due is looked up, and written, inside each one's own organisation.
 */
import { DRIFT_SETTING_DEFAULTS } from '@nexgile/platform-client'
import { isWorkingHour } from '@nexgile/spec-model/working-hours'
import type { JobRegistry } from '../../jobs/registry.ts'
import { readDriftSettings } from '../settings.ts'
import { askOthers } from './asked-too.ts'
import type { DifferencesEnv } from './env.ts'
import { replaceWhoLeft, takeUpOlder } from './people.ts'
import { liveProject, lockAnswers, lockTelling, tellPeople } from './tell.ts'

export const DIFFERENCES_REMIND_JOB = 'drift.differences.remind'
export const DIFFERENCES_REMIND_EVERY_SECONDS = 3600
const BATCH = 500

export interface Reminded {
  projects: number
  /** People who were asked too, and people who got a message. */
  asked: number
  told: number
  failed: number
}

/** Every project with a difference that waits, once. */
export async function remindOfDifferences(env: DifferencesEnv, opts: { batch?: number } = {}): Promise<Reminded> {
  const batch = opts.batch ?? BATCH
  const out: Reminded = { projects: 0, asked: 0, told: 0, failed: 0 }
  const now = new Date(env.now())
  let after: string | null = null
  for (;;) {
    const from: string | null = after
    const rows: Array<{ orgId: string; id: string; timeZone: string }> = await env.db.system(
      'drift.differences',
      (tx) => tx.named('drift.differences.remind_due')<{ orgId: string; id: string; timeZone: string }>`
        select p.org_id::text as "orgId", p.id::text as id, coalesce(p.time_zone, ${DRIFT_SETTING_DEFAULTS.timeZone}) as "timeZone" from spec_projects p
        where p.archived_at is null and (${from}::uuid is null or p.id > ${from}::uuid)
          and exists (select 1 from drift_differences d where d.org_id = p.org_id and d.project_id = p.id and d.state in ('open', 'asked') and not d.before_merge)
        order by p.id limit ${batch}`,
      { name: 'drift.differences.remind_due' },
    )
    for (const row of rows) {
      if (!env.enabled(row.orgId) || !isWorkingHour(now.getTime(), row.timeZone)) continue
      out.projects++
      try {
        const done = await remindOfProject(env, row.orgId, row.id, now)
        out.asked += done.asked
        out.told += done.told
      } catch (err) {
        // one project never keeps the others from theirs; the next run reads it again
        out.failed++
        env.logger.warn('The reminders of the differences of a project failed', { event: 'drift.differences.remind_failed', org_id: row.orgId, project_id: row.id, err })
      }
    }
    if (rows.length < batch) return out
    after = rows[rows.length - 1]!.id
  }
}

/** One project, at whatever hour. */
export const remindOfProject = (env: DifferencesEnv, orgId: string, projectId: string, now: Date): Promise<{ asked: number; told: number }> =>
  env.db.withOrg(
    orgId,
    async (tx) => {
      const project = await liveProject(tx, projectId)
      const days = project && (await readDriftSettings(tx, projectId))
      if (!project || !days) return { asked: 0, told: 0 }
      await lockTelling(tx)
      await lockAnswers(tx, project.id)
      await replaceWhoLeft(tx, env, project, now)
      await takeUpOlder(tx, env, projectId, now)
      const asked = await askOthers(tx, env, projectId, days, now)
      return { asked, told: await tellPeople(tx, env, project, now) }
    },
    { name: 'drift.differences.remind' },
  )

export function registerDifferenceReminders(registry: JobRegistry, envOf: () => DifferencesEnv): void {
  if (registry.has(DIFFERENCES_REMIND_JOB)) return
  registry.register(DIFFERENCES_REMIND_JOB, {
    samplePayload: {},
    schedule: { everySeconds: DIFFERENCES_REMIND_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const done = await remindOfDifferences({ ...envOf(), db: ctx.db, now: () => ctx.now().getTime() })
      ctx.log.info('Differences that nobody answered were looked at', { event: 'drift.differences.reminded', ...done })
    },
  })
}
