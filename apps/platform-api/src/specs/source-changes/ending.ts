/**
 * TRC-4: the job `knowledge.validity` (the worker, every hour): who is told that something requirements rest on ends within 30
 * days, or ended yesterday. A day begins at another moment in each organisation's time zone, so the job looks every hour, and
 * people hear of it in the first hour of their day.
 *
 * - The list "Sources to check" does not wait for it: the days themselves say what is asked (validity.ts).
 * - `requirement_sources.valid_told_*` says of which end a source was told, and whether before or after it: each step is told
 *   once, however often the job runs. Another last day is told of again, when its turn comes.
 * - `specs.source.ending` and `specs.source.ended` in the project's activity, one for each document with how many of its
 *   sources are to be checked, and the notification of TRC-2 to the same people: one a person, step and day.
 * - An organisation whose kill switch is off is not told anything; what is due then is told once it is on.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { SOURCE_VALIDITY_STEPS, type SourceValidityStep } from '@nexgile/platform-client'
import type { JobContext, JobRegistry } from '../../jobs/registry.ts'
import { validityShown } from './switch.ts'
import { notifyPeople, recordTold, toldDocuments, type TellEnv, type Told } from './tell.ts'
import { asksOfValidity, lastDay, stepOf } from './validity.ts'

export const VALIDITY_JOB = 'knowledge.validity'
export const VALIDITY_EVERY_SECONDS = 3_600
/** A run ends after this long; the next one goes on. */
export const VALIDITY_RUN_MS = 60_000

async function tell(tx: OrgTx, env: TellEnv, step: SourceValidityStep): Promise<number> {
  const documents = await tx.named('specs.source_changes.tell_ending')<Told>`
    with sources as (
      update requirement_sources r set valid_told_to = ${lastDay(tx)}, valid_told_step = ${step} from knowledge_files f
      where f.id = r.file_id and f.org_id = r.org_id and r.org_id = ${tx.orgId} and r.activated_at is not null and r.removed_at is null and r.anchor_gone_at is null
        and ${stepOf(tx)} = ${step} and ${asksOfValidity(tx)} and (r.valid_told_to is distinct from ${lastDay(tx)} or r.valid_told_step is distinct from ${step})
      returning r.id, r.document_id, false as read_better
    )
    ${toldDocuments(tx)}`
  await recordTold(tx, env, step === 'ending' ? 'specs.source.ending' : 'specs.source.ended', documents, VALIDITY_JOB)
  await notifyPeople(tx, env, documents, { key: `source-${step}`, period: step })
  return documents.reduce((n, d) => n + d.count, 0)
}

/** The organisations with something that ends soon or ended, after `after` in the order of their ids. */
const waiting = (db: Pick<Db, 'system'>, after: string): Promise<Array<{ orgId: string }>> =>
  db.system(
    'knowledge.validity',
    (tx) => tx.named('knowledge.validity.ending')<{ orgId: string }>`
      select x.org_id as "orgId" from (
        select org_id from knowledge_files where valid_to is not null and org_id > ${after}::uuid
        union select org_id from requirement_sources where valid_to is not null and org_id > ${after}::uuid) x
      order by x.org_id limit 100`,
    { name: 'knowledge.validity.ending' },
  )

/** Tells of what ends; answers of how many sources. An organisation that fails is left for the next run. */
export async function runEnding(ctx: Pick<JobContext, 'db' | 'signal' | 'log'>, runMs = VALIDITY_RUN_MS, env: TellEnv = {}): Promise<Record<SourceValidityStep, number>> {
  const until = performance.now() + runMs
  const out = { ending: 0, ended: 0 }
  let after = '00000000-0000-0000-0000-000000000000'
  for (;;) {
    const orgs = await waiting(ctx.db, after)
    if (orgs.length === 0) return out
    for (const { orgId } of orgs) {
      if (ctx.signal.aborted || performance.now() >= until) return out
      after = orgId
      if (!validityShown(orgId)) continue
      try {
        for (const step of SOURCE_VALIDITY_STEPS) out[step] += await ctx.db.withOrg(orgId, (tx) => tell(tx, env, step), { name: 'knowledge.validity.tell', files: 'platform' })
      } catch (err) {
        ctx.log.warn('People could not be told of knowledge that ends: the next run tries it again', { event: 'knowledge.validity_failed', org_id: orgId, error: err instanceof Error ? err.name : 'error' })
      }
    }
  }
}

export function registerValidityJob(registry: JobRegistry, env: TellEnv = {}): void {
  if (registry.has(VALIDITY_JOB)) return
  registry.register(VALIDITY_JOB, {
    samplePayload: {},
    schedule: { everySeconds: VALIDITY_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const told = await runEnding(ctx, VALIDITY_RUN_MS, env)
      if (told.ending + told.ended > 0) ctx.log.info('People were told of knowledge that ends', { event: 'knowledge.validity_told', ...told })
    },
  })
}
