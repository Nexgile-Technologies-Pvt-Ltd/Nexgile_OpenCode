/**
 * Requests nobody answers (SGN-5): five working days after it was sent, the asking side hears once that a request has no
 * answer (`specs.project_requests.remind`, the worker, hourly, from 06:00 UTC on). A request to a project that is
 * archived, gone or can only be read is left out: its page says so.
 *
 * The requests are found across organisations with the system role (ids only); each is then locked, looked at again and
 * told of inside its own organisation.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { createSpecsNotifier, type SpecsNotifier } from '../../notifications/producers.ts'
import type { Logger } from '../../observability/logger.ts'
import { readOnlyRow } from '../authz.ts'
import { tellAskers } from './people.ts'
import { dayOf, PROJECT_REQUESTS_FLAG, requestsOf, unansweredFrom } from './store.ts'

export const REQUEST_REMINDERS_JOB = 'specs.project_requests.remind'
const EVERY_SECONDS = 3600
/** The hour (UTC) the notices of a day start at. */
export const FROM_HOUR = 6
/** Five working days are more than this many times 24 hours (sent late on a Sunday, due early on Friday); the exact day is `unansweredFrom`'s. */
const SENT_DAYS_AGO = 4
const BATCH = 500

export interface RequestRemindersEnv {
  db: Db
  now: () => number
  notifier: SpecsNotifier
  logger: Pick<Logger, 'info' | 'warn'>
  flagEnabled: AppDeps['flags']['isEnabled']
}

export function requestRemindersEnv(deps: AppDeps): RequestRemindersEnv {
  return { db: deps.db, now: deps.now, notifier: createSpecsNotifier(deps.notifier), logger: deps.logger, flagEnabled: (key, ctx) => deps.flags.isEnabled(key, ctx) }
}

type Found = { orgId: string; id: string }

function waiting(env: RequestRemindersEnv, now: Date, after: Found | null): Promise<Found[]> {
  return env.db.system(
    'specs.project_requests',
    (tx) => tx.named('specs.project_requests.remind_due')<Found>`
      select r.org_id as "orgId", r.id from project_requests r
      join spec_projects a on a.org_id = r.org_id and a.id = r.project_id and a.archived_at is null and not ${readOnlyRow(tx, tx.fragment`a`)}
      join spec_projects t on t.org_id = r.org_id and t.id = r.to_project_id and t.archived_at is null and not ${readOnlyRow(tx, tx.fragment`t`)}
      where r.state = 'sent' and r.unanswered_noticed_at is null and r.sent_at < ${now}::timestamptz - make_interval(days => ${SENT_DAYS_AGO})
        and (${after?.orgId ?? null}::uuid is null or (r.org_id, r.id) > (${after?.orgId ?? null}::uuid, ${after?.id ?? null}::uuid))
      order by r.org_id, r.id limit ${BATCH}`,
    { name: 'specs.project_requests.remind_due' },
  )
}

/** Whether the asking side was told of this request now. */
async function remindOne(env: RequestRemindersEnv, tx: OrgTx, id: string, now: Date): Promise<boolean> {
  const [locked] = await tx.named('specs.project_requests.remind_lock')<{ id: string }>`
    select id from project_requests where org_id = ${tx.orgId} and id = ${id} and state = 'sent' and unanswered_noticed_at is null for update`
  const [row] = locked ? await requestsOf(tx, tx.fragment`r.id = ${id}::uuid`) : []
  if (!row || dayOf(now.getTime()) < unansweredFrom(row.sentAt)) return false
  await tx.named('specs.project_requests.reminded')`update project_requests set unanswered_noticed_at = ${now} where org_id = ${tx.orgId} and id = ${id}`
  await tellAskers(tx, env.notifier, row, 'unanswered', null)
  return true
}

/** Every notice that is due now, once. Nothing before `FROM_HOUR`. */
export async function remindUnanswered(env: RequestRemindersEnv): Promise<{ told: number; failed: number }> {
  const out = { told: 0, failed: 0 }
  const now = new Date(env.now())
  if (now.getUTCHours() < FROM_HOUR) return out
  let after: Found | null = null
  for (;;) {
    const rows: Found[] = await waiting(env, now, after)
    for (const row of rows) {
      if (!env.flagEnabled(PROJECT_REQUESTS_FLAG, { orgId: row.orgId })) continue
      try {
        if (await env.db.withOrg(row.orgId, (tx) => remindOne(env, tx, row.id, now), { name: 'specs.project_requests.remind' })) out.told++
      } catch (err) {
        // one request never keeps the others from their notice; the next hour reads it again
        out.failed++
        env.logger.warn('The notice of a request without an answer failed', { event: 'specs.project_requests.remind_failed', org_id: row.orgId, project_request_id: row.id, err })
      }
    }
    if (rows.length < BATCH) return out
    after = rows[rows.length - 1]!
  }
}

export function registerRequestReminders(registry: JobRegistry, envOf: () => RequestRemindersEnv): void {
  if (registry.has(REQUEST_REMINDERS_JOB)) return
  registry.register(REQUEST_REMINDERS_JOB, {
    samplePayload: {},
    schedule: { everySeconds: EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const sent = await remindUnanswered({ ...envOf(), db: ctx.db, now: () => ctx.now().getTime() })
      ctx.log.info('Notices of requests without an answer were sent', { event: 'specs.project_requests.reminded', ...sent })
    },
  })
}
