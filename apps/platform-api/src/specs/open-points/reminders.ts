/**
 * The worker's `specs.open_points.due` job (REG-1), every hour: two days before the date of an open point, the person who
 * is to decide it is reminded, once for each date (`due_soon_for`). REG-4: an assumption's owner is reminded on the date
 * itself, and five working days later, when it is still open, the project's Admins, once too (`overdue_for`). MAP-5: once the day until which an oddity stays as it is lies behind, who
 * looks after it is asked whether it still does.
 *
 * The points are found across organisations with the system role (`specs.open_points.due`, read only: point and
 * organisation ids, in batches). Each is then read again, marked and its person told inside its own organisation, where the
 * kill switch and the project are checked. An archived project and an organisation whose open points are switched off
 * wait: the first run after tells their people, also of a date that is over by then.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { OPEN_POINT_LIMITS } from '@nexgile/platform-client'
import { addWorkingDays } from '@nexgile/spec-model/urgent-fix'
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { createSpecsNotifier, type SpecsNotifier } from '../../notifications/producers.ts'
import type { Logger } from '../../observability/logger.ts'
import { readOnlyRow } from '../authz.ts'
import { deputiesNow, type DeputiesAt } from '../deputies/store.ts'
import { adminsOf } from '../urgent-fixes/pull-request.ts'
import { registerPointChangesKind } from './changes.ts'
import { notifyDue, notifyLookAgain, notifyOverdue } from './notify.ts'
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

/** The days a run looks at, as its clock has them. */
interface Days {
  /** Contradictions due until then are reminded of: two days ahead. */
  soon: string
  /** Assumptions due until then: today. */
  today: string
  /** Assumptions due until then are told to the Admins: today is five working days later. */
  over: string
}

function daysOf(now: number): Days {
  const today = dayOf(now)
  let over = now
  // the newest date that is so many working days ago
  while (addWorkingDays(dayOf(over), OPEN_POINT_LIMITS.overdueWorkingDays) > today) over -= DAY_MS
  return { soon: dayOf(now + OPEN_POINT_LIMITS.remindDaysBefore * DAY_MS), today, over: dayOf(over) }
}

/** Every point whose date comes, once, and every assumption long over its date, once. */
export async function runDuePoints(env: OpenPointRemindersEnv, opts: { batch?: number } = {}): Promise<{ reminded: number; overdue: number; failed: number }> {
  const batch = opts.batch ?? BATCH
  const days = daysOf(env.now())
  const out = { reminded: 0, overdue: 0, failed: 0 }
  let after: Due | null = null
  for (;;) {
    const from: Due | null = after
    const rows: Due[] = await env.db.system(
      'specs.open_points.due',
      (tx) => tx.named('specs.open_points.due')<Due>`
        select org_id::text as "orgId", id::text as id from open_points
        where ((state = 'open' and due_on is not null and due_on <= ${days.soon}::date
            and ((due_soon_for is distinct from due_on and (kind <> 'assumption' or due_on <= ${days.today}::date)) or (kind = 'assumption' and due_on <= ${days.over}::date and overdue_for is distinct from due_on)))
          or (state = 'decided' and verdict = 'keep' and kind = 'oddity' and due_on is not null and due_on < ${days.today}::date and due_soon_for is distinct from due_on))
          and (${from?.orgId ?? null}::uuid is null or (org_id, id) > (${from?.orgId ?? null}::uuid, ${from?.id ?? null}::uuid))
        order by org_id, id limit ${batch}`,
      { name: 'specs.open_points.due' },
    )
    for (const row of rows) {
      try {
        if (!env.flagEnabled(row.orgId)) continue
        const told = await env.db.withOrg(row.orgId, (tx) => remindOne(tx, env, row.id, days), { name: 'specs.open_points.due' })
        if (told.owner) out.reminded++
        if (told.admins) out.overdue++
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

async function remindOne(tx: OrgTx, env: OpenPointRemindersEnv, id: string, days: Days): Promise<{ owner: boolean; admins: boolean }> {
  const nobody = { owner: false, admins: false }
  const [due] = await tx.named('specs.open_points.remind_lock')<{ projectId: string; number: number; kept: boolean; owner: boolean; admins: boolean }>`
    select o.project_id as "projectId", o.number, o.state = 'decided' as kept,
      o.due_soon_for is distinct from o.due_on and (case when o.state = 'decided' then o.due_on < ${days.today}::date when o.kind = 'assumption' then o.due_on <= ${days.today}::date else o.due_on <= ${days.soon}::date end) as owner,
      o.state = 'open' and o.kind = 'assumption' and o.due_on <= ${days.over}::date and o.overdue_for is distinct from o.due_on as admins
    from open_points o join spec_projects p on p.org_id = o.org_id and p.id = o.project_id and p.archived_at is null and not ${readOnlyRow(tx)}
    where o.org_id = ${tx.orgId} and o.id = ${id} and (o.state = 'open' or (o.state = 'decided' and o.verdict = 'keep' and o.kind = 'oddity')) and o.due_on is not null for no key update of o`
  const point = due && (due.owner || due.admins) ? await readPoint(tx, due.projectId, due.number) : null
  if (!due || !point?.dueOn) return nobody
  await tx.named('specs.open_points.remind')`
    update open_points set due_soon_for = case when ${due.owner}::boolean then due_on else due_soon_for end, overdue_for = case when ${due.admins}::boolean then due_on else overdue_for end
    where org_id = ${tx.orgId} and id = ${id}`
  const told = { ...point, dueOn: point.dueOn }
  if (due.owner) await (due.kept ? notifyLookAgain(tx, env, told, { why: 'date_over', key: point.dueOn }) : notifyDue(tx, env, told))
  if (due.admins) await notifyOverdue(tx, env, told, await adminsOf(tx, due.projectId))
  return { owner: due.owner, admins: due.admins }
}

/** main.ts: the job of the worker role. */
export function registerOpenPointsJob(registry: JobRegistry, env: () => OpenPointRemindersEnv): void {
  // the worker runs the agent job a wrong assumption starts
  registerPointChangesKind()
  if (registry.has(OPEN_POINTS_JOB)) return
  registry.register(OPEN_POINTS_JOB, {
    samplePayload: {},
    schedule: { everySeconds: OPEN_POINTS_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const done = await runDuePoints({ ...env(), db: ctx.db, now: () => ctx.now().getTime() })
      ctx.log.info('Open points due', { event: 'specs.open_points.due', reminded: done.reminded, overdue: done.overdue, failed: done.failed })
    },
  })
}
