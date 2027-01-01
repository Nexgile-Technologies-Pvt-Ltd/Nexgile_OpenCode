/**
 * OBS-5: the email of each Monday about all Runtimes (`studio.all_runtimes.weekly`, the worker, hourly from 06:00 UTC), for those who turned it on
 * (docs/agents/all-runtimes.md). It holds the sums of the seven days until yesterday, as this person may see them: the page is read as them, so
 * somebody of a unit gets the sums of their unit. One a week for each person and organisation, whatever becomes of the worker.
 *
 * Who wants it is found across organisations with the system role (ids and roles only). Each email is made inside its own organisation.
 */
import type { Db } from '@nexgile/db'
import { standingIn } from '../../authz/own-roles.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { Notifier } from '../../notifications/notify.ts'
import type { Logger } from '../../observability/logger.ts'
import type { PackagePlaces } from '../reading/places.ts'
import { wholePage } from './routes.ts'

export const WEEKLY_JOB = 'studio.all_runtimes.weekly'
export const WEEKLY_EVERY_SECONDS = 3600
/** The hour (UTC) from which on a Monday the emails go. */
export const WEEKLY_FROM_HOUR = 6
const TYPE = 'studio.all_runtimes.weekly'

export interface WeeklyEnv {
  db: Db
  now: () => number
  notifier: Pick<Notifier, 'notify'>
  logger: Pick<Logger, 'warn'>
  /** The page reads what agents are in the packages. */
  places: Pick<PackagePlaces, 'hold'>
  /** `studio.enabled` and `studio.gaps.obs` for the organisation. */
  enabled: (orgId: string) => boolean
}

interface Reader {
  orgId: string
  userId: string
}

const keyOf = (monday: string): string => `studio:all-runtimes:${monday}`

/** Members who turned the email on, for this organisation or for all, where a Runtime was connected once, and who did not get the one of this Monday. */
const whoWantsIt = (env: WeeklyEnv, monday: string): Promise<Reader[]> =>
  env.db.system(
    'studio.all_runtimes',
    (tx) => tx.named('studio.all_runtimes.who_wants_it')<Reader>`
      select m.org_id as "orgId", m.user_id as "userId" from memberships m join organizations o on o.id = m.org_id and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null
      where coalesce((select p.enabled from notification_preferences p where p.user_id = m.user_id and p.type = ${TYPE} and p.channel = 'email' and (p.org_id = m.org_id or p.org_id is null) order by p.org_id nulls last limit 1), false)
        and exists (select 1 from studio_runtimes r where r.org_id = m.org_id and r.said <> '{}')
        and not exists (select 1 from email_outbox e where e.org_id = m.org_id and e.user_id = m.user_id and e.template = ${TYPE} and e.dedupe_key = ${keyOf(monday)})
      order by 1, 2`,
    { name: 'studio.all_runtimes.who_wants_it' },
  )

async function tell(env: WeeklyEnv, { orgId, userId }: Reader, now: number, monday: string): Promise<number> {
  return env.places.hold({ orgId, userId: null }, () => env.db.withOrg(orgId, async (tx) => {
    const who = await standingIn(tx, userId)
    if (!who || !memberAllows(who, 'studio.project.view')) return 0
    const { sums, behind, moreBehind, nobody, moreNobody, rulesBehind } = await wholePage(tx, who, { days: 7, now })
    // somebody of a unit without a Runtime: there is nothing to say
    if (sums.runtimes === 0) return 0
    const { now: week, before } = sums.compared
    const of = <T>(sum: { value: unknown }, value: T): T | null => (sum.value === null ? null : value)
    const { queuedEmails } = await env.notifier.notify(tx, {
      type: TYPE, orgId, recipients: [userId], actorId: null, dedupeKey: keyOf(monday),
      payload: {
        from: week.from, to: week.to, runtimes: sums.runtimes, notReached: sums.notReached,
        runs: of(sums.runs, week.runs), runsBefore: of(sums.runs, before?.runs ?? null), failed: of(sums.failed, week.failed),
        costUsd: of(sums.costUsd, week.costUsd), costBefore: of(sums.costUsd, before?.costUsd ?? null),
        without: Math.max(sums.runs.without, sums.failed.without, sums.costUsd.without), nobody: nobody.length + moreNobody, behind: behind.length + moreBehind + (rulesBehind ? 1 : 0),
      },
    })
    return queuedEmails
  }, { userId, name: 'studio.all_runtimes.weekly' }))
}

/** Every email that is due now, once. Nothing on another day than Monday, and nothing before `WEEKLY_FROM_HOUR`. */
export async function tellOfAllRuntimes(env: WeeklyEnv): Promise<{ sent: number; failed: number }> {
  const out = { sent: 0, failed: 0 }
  const at = new Date(env.now())
  if (at.getUTCDay() !== 1 || at.getUTCHours() < WEEKLY_FROM_HOUR) return out
  const monday = at.toISOString().slice(0, 10)
  for (const reader of await whoWantsIt(env, monday)) {
    if (!env.enabled(reader.orgId)) continue
    try {
      out.sent += await tell(env, reader, at.getTime(), monday)
    } catch (err) {
      // one person never keeps the others from their email; the next hour tries it again
      out.failed++
      env.logger.warn('The email about all Runtimes failed', { event: 'studio.all_runtimes.weekly_failed', org_id: reader.orgId, user_id: reader.userId, err })
    }
  }
  return out
}

export function registerAllRuntimesWeekly(registry: JobRegistry, envOf: () => WeeklyEnv): void {
  if (registry.has(WEEKLY_JOB)) return
  registry.register(WEEKLY_JOB, {
    samplePayload: {},
    schedule: { everySeconds: WEEKLY_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const sent = await tellOfAllRuntimes({ ...envOf(), db: ctx.db, now: () => ctx.now().getTime() })
      ctx.log.info('Emails about all Runtimes were made', { event: 'studio.all_runtimes.told', ...sent })
    },
  })
}
