/**
 * The worker's `specs.open_points.due` job (REG-1), every hour: two days before the date of an open point, the person who
 * is to decide it is reminded, once for each date (`due_soon_for`).
 *
 * The points are found across organisations with the system role (`specs.open_points.due`, read only: point and
 * organisation ids, in batches). Each is then read again, marked and its person told inside its own organisation, where the
 * kill switch and the project are checked. An archived project and an organisation whose open points are switched off
 * wait: the first run after tells their people, also of a date that is over by then.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { OPEN_POINT_LIMITS } from '@nexgile/platform-client'
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { createSpecsNotifier, type SpecsNotifier } from '../../notifications/producers.ts'
import type { Logger } from '../../observability/logger.ts'
import { deputiesNow, type DeputiesAt } from '../deputies/store.ts'
import { notifyDue } from './notify.ts'
import { dayOf, OPEN_POINTS_FLAG } from './service.ts'
import { readPoint } from './store.ts'

export const OPEN_POINTS_JOB = 'specs.open_points.due'
export const OPEN_POINTS_EVERY_SECONDS = 3600
const BATCH = 500
const DAY_MS = 86_400_000

export interface OpenPointRemindersEnv {
  db: Db
  now: () => number
  notifier: SpecsNotifier
  flagEnabled: (orgId: string) => boolean
  /** SGN-8: the moment at which deputies count; without it nobody stands in for anybody. */
  deputies?: (orgId: string) => DeputiesAt
  logger: Pick<Logger, 'warn'>
}

export function openPointRemindersEnv(deps: AppDeps): OpenPointRemindersEnv {
  return {
    db: deps.db,
    now: deps.now,
    notifier: createSpecsNotifier(deps.notifier),
    flagEnabled: (orgId) => deps.flags.isEnabled(OPEN_POINTS_FLAG, { orgId }),
    deputies: (orgId) => deputiesNow(deps, orgId),
    logger: deps.logger,
  }
}

type Due = { orgId: string; id: string }

/** Every point whose date comes, once. */
export async function runDuePoints(env: OpenPointRemindersEnv, opts: { batch?: number } = {}): Promise<{ reminded: number; failed: number }> {
  const batch = opts.batch ?? BATCH
  const until = dayOf(env.now() + OPEN_POINT_LIMITS.remindDaysBefore * DAY_MS)
  const out = { reminded: 0, failed: 0 }
  let after: Due | null = null
  for (;;) {
    const from: Due | null = after
    const rows: Due[] = await env.db.system(
      'specs.open_points.due',
      (tx) => tx.named('specs.open_points.due')<Due>`
        select org_id::text as "orgId", id::text as id from open_points
        where state = 'open' and due_on is not null and due_on <= ${until}::date and due_soon_for is distinct from due_on
          and (${from?.orgId ?? null}::uuid is null or (org_id, id) > (${from?.orgId ?? null}::uuid, ${from?.id ?? null}::uuid))
        order by org_id, id limit ${batch}`,
      { name: 'specs.open_points.due' },
    )
    for (const row of rows) {
      try {
        if (env.flagEnabled(row.orgId) && (await env.db.withOrg(row.orgId, (tx) => remindOne(tx, env, row.id, until), { name: 'specs.open_points.due' }))) out.reminded++
      } catch (err) {
        // one point never keeps the others waiting; the next run reads it again
        out.failed++
        env.logger.warn('The reminder of an open point failed', { event: 'specs.open_points.due_failed', org_id: row.orgId, point_id: row.id, err })
      }
    }
    if (rows.length < batch) return out
    after = rows[rows.length - 1]!
  }
}

async function remindOne(tx: OrgTx, env: OpenPointRemindersEnv, id: string, until: string): Promise<boolean> {
  const [marked] = await tx.named('specs.open_points.remind')<{ projectId: string; number: number }>`
    update open_points o set due_soon_for = o.due_on from spec_projects p
    where o.org_id = ${tx.orgId} and o.id = ${id} and o.state = 'open' and o.due_on <= ${until}::date and o.due_soon_for is distinct from o.due_on
      and p.org_id = o.org_id and p.id = o.project_id and p.archived_at is null
    returning o.project_id as "projectId", o.number`
  const point = marked ? await readPoint(tx, marked.projectId, marked.number) : null
  if (!point?.dueOn) return false
  await notifyDue(tx, env, { ...point, dueOn: point.dueOn })
  return true
}

/** main.ts: the job of the worker role. */
export function registerOpenPointsJob(registry: JobRegistry, env: () => OpenPointRemindersEnv): void {
  if (registry.has(OPEN_POINTS_JOB)) return
  registry.register(OPEN_POINTS_JOB, {
    samplePayload: {},
    schedule: { everySeconds: OPEN_POINTS_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const done = await runDuePoints({ ...env(), db: ctx.db, now: () => ctx.now().getTime() })
      ctx.log.info('Open points due', { event: 'specs.open_points.due', reminded: done.reminded, failed: done.failed })
    },
  })
}
