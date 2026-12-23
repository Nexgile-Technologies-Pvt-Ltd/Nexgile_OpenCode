/**
 * IMP-11: the worker's `specs.retirement.due` job, every hour: a feature whose end was approved is retired on its day (UTC).
 *
 * The plans are found across organisations with the system role (`specs.retirement.due`, read only: ids, in batches). Each is
 * read again and carried out inside its own organisation. An archived project and an organisation where retiring is switched
 * off wait: the first run after carries it out.
 */
import type { Db } from '@nexgile/db'
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { Logger } from '../../observability/logger.ts'
import type { SpecsEventContext } from '../activity.ts'
import { retirementTelling } from './routes.ts'
import { dayOf, retireDue, type RetirementTelling } from './service.ts'
import { retirementOn } from './switch.ts'

export const RETIREMENT_JOB = 'specs.retirement.due'
export const RETIREMENT_EVERY_SECONDS = 3600
const BATCH = 500

export interface RetirementJobEnv {
  db: Db
  now: () => number
  telling: RetirementTelling
  events: SpecsEventContext
  flagEnabled: (orgId: string) => boolean
  logger: Pick<Logger, 'info' | 'warn'>
}

export const retirementJobEnv = (deps: AppDeps): RetirementJobEnv => ({
  db: deps.db,
  now: deps.now,
  telling: retirementTelling(deps),
  events: { audit: deps.auditSink, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) },
  flagEnabled: (orgId) => retirementOn(deps.flags, orgId),
  logger: deps.logger,
})

type Due = { orgId: string; id: string }

/** Retires every feature whose day has come. */
export async function runDueRetirements(env: RetirementJobEnv, opts: { batch?: number } = {}): Promise<{ retired: number; failed: number }> {
  const batch = opts.batch ?? BATCH
  const at = new Date(env.now())
  const out = { retired: 0, failed: 0 }
  let after: Due | null = null
  for (;;) {
    const from: Due | null = after
    const rows: Due[] = await env.db.system(
      'specs.retirement.due',
      (tx) => tx.named('specs.retirement.due')<Due>`
        select org_id::text as "orgId", id::text as id from feature_retirements
        where state = 'approved' and retire_on <= ${dayOf(at)}::date and (${from?.orgId ?? null}::uuid is null or (org_id, id) > (${from?.orgId ?? null}::uuid, ${from?.id ?? null}::uuid))
        order by org_id, id limit ${batch}`,
      { name: RETIREMENT_JOB },
    )
    for (const row of rows) {
      if (!env.flagEnabled(row.orgId)) continue
      try {
        if (await env.db.withOrg(row.orgId, (tx) => retireDue(tx, env.events, env.telling, row.id, at), { name: RETIREMENT_JOB })) out.retired++
      } catch (err) {
        // one feature never keeps the others waiting; the next run tries it again
        out.failed++
        env.logger.warn('A feature could not be retired on its day', { event: 'specs.retirement.due_failed', org_id: row.orgId, retirement_id: row.id, err })
      }
    }
    if (rows.length < batch) return out
    after = rows[rows.length - 1]!
  }
}

/** main.ts: the job of the worker role. */
export function registerRetirementJob(registry: JobRegistry, env: () => RetirementJobEnv): void {
  if (registry.has(RETIREMENT_JOB)) return
  registry.register(RETIREMENT_JOB, {
    samplePayload: {},
    schedule: { everySeconds: RETIREMENT_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const done = await runDueRetirements({ ...env(), db: ctx.db, now: () => ctx.now().getTime() })
      ctx.log.info('Features retired on their day', { event: 'specs.retirement.due', retired: done.retired, failed: done.failed })
    },
  })
}
