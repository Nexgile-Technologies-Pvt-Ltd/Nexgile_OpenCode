/**
 * What is done about the connected Runtimes while nobody looks, every five minutes (`studio.runtimes.watch`, STU-12):
 *
 * - An order that no Runtime took in its time, or that three programs took and none answered, failed, and whoever waits hears so.
 * - A try in the test Runtime of ours ends after an hour, so that somebody else has its place.
 * - What a person typed into a try, and what came of it, is deleted after 30 days. How many tries there were on a day stays (`studio_try_days`, SEE-4).
 *   A text that somebody tried with the content rules is deleted with the request that waits for it (SAF-2), and here when that server ended before.
 * - A pinned answer that no try had for 90 days is deleted (FLW-10).
 * - What the last tests of a project gave, and the tries of a judge that is a program (EVA-5), are deleted after 30 days.
 * - The words of old requests, and the numbers of days that no page shows any more, are deleted.
 */
import type { Db } from '@nexgile/db'
import { STUDIO_ANSWER_LIMITS, STUDIO_JUDGE_PROGRAM_LIMITS, STUDIO_RUNTIME_LIMITS, STUDIO_TRY_PIN_LIMITS } from '@nexgile/platform-client'
import type { JobRegistry } from '../../jobs/registry.ts'
import { endLent } from './ours.ts'
import { ORDER_DAYS, STUDIO_ORDERS_CHANNEL, TRIES } from './orders.ts'

export const STUDIO_RUNTIMES_JOB = 'studio.runtimes.watch'
const EVERY_SECONDS = 300
const DAY_MS = 86_400_000
/** Nobody waits longer than a minute for a text. */
const TEXT_MS = 15 * 60_000
/** Longer than the longest time for which there is a limit, a month. */
const SHARE_DAYS = 32

export async function watchRuntimes(db: Db, now: number): Promise<{ ended: number; deleted: number }> {
  const at = new Date(now)
  return db.system(
    'studio.runtimes',
    async (tx) => {
      const ended = await tx.named('studio.runtimes.end_orders')`
        with late as (
          update studio_runtime_orders set state = 'failed', failed = case state when 'waiting' then 'not_taken' else 'lost' end, taken_until = null, ended_at = ${at}
          where (state = 'waiting' and expires_at < ${at}) or (state = 'taken' and taken_until < ${at} and tries >= ${TRIES}) returning id)
        select pg_notify(${STUDIO_ORDERS_CHANNEL}, id::text) from late`
      const lent = await endLent(tx, at)
      // its number stays for the report of who builds: in one statement, so that each try is either still here or counted there (SEE-4)
      const [old] = await tx.named('studio.runtimes.old_orders')<{ deleted: number }>`
        with old as (
          delete from studio_runtime_orders where created_at < ${new Date(now - ORDER_DAYS * DAY_MS)} or (kind = 'text' and created_at < ${new Date(now - TEXT_MS)})
          returning org_id, id, project_id, kind, created_by, created_at, by_runtime
        ), counted as (
          insert into studio_try_days (org_id, project_id, person_id, day, kind, number, cost_usd)
          select o.org_id, o.project_id, o.created_by, (o.created_at at time zone coalesce(g.settings->>'timeZone', 'UTC'))::date, o.kind, count(*), coalesce(sum(t.cost_usd), 0)
          from old o join organizations g on g.id = o.org_id left join studio_tries t on t.org_id = o.org_id and t.id = o.id
          where o.kind in ('try', 'tests') and not o.by_runtime group by 1, 2, 3, 4, 5)
        select count(*)::int as deleted from old`
      await tx.named('studio.runtimes.old_pins')`delete from studio_try_pins where used_at < ${new Date(now - STUDIO_TRY_PIN_LIMITS.days * DAY_MS)}`
      const [looked, open] = [STUDIO_ANSWER_LIMITS.days, STUDIO_ANSWER_LIMITS.openDays].map((days) => new Date(now - days * DAY_MS))
      await tx.named('studio.runtimes.old_answer_marks')`delete from studio_answer_marks where at < ${looked!} and (is_right or done_at < ${looked!} or at < ${open!})`
      // what judges could look at, and what a program said to it (EVA-5)
      const judged = new Date(now - STUDIO_JUDGE_PROGRAM_LIMITS.days * DAY_MS)
      await tx.named('studio.runtimes.old_judge_tries')`delete from studio_judge_tries where created_at < ${judged}`
      await tx.named('studio.runtimes.old_judged_runs')`delete from studio_judged_runs where at < ${judged}`
      await tx.named('studio.runtimes.old_words')`delete from studio_runtime_nonces where until < ${at}`
      const [oldest, oldestProof] = [STUDIO_RUNTIME_LIMITS.numberDays, STUDIO_RUNTIME_LIMITS.proofDays].map((days) => new Date(now - days * DAY_MS).toISOString().slice(0, 10))
      await tx.named('studio.runtimes.old_numbers')`delete from studio_runtime_numbers where day < ${oldest!}::date`
      await tx.named('studio.runtimes.old_agent_numbers')`delete from studio_runtime_agent_numbers where day < ${oldest!}::date`
      await tx.named('studio.runtimes.old_use')`delete from studio_runtime_use where day < ${oldest!}::date`
      await tx.named('studio.runtimes.old_try_days')`delete from studio_try_days where day < ${oldest!}::date`
      await tx.named('studio.runtimes.old_proof_days')`delete from studio_proof_days where day < ${oldestProof!}::date`
      // of a limit of a month nothing counts any more after so long, whether the Runtime was removed or only never came back (BLD-10)
      await tx.named('studio.runtimes.old_shares')`delete from studio_limit_shares where told_at < ${new Date(now - SHARE_DAYS * DAY_MS)}`
      return { ended: ended.length + lent, deleted: old!.deleted }
    },
    { name: 'studio.runtimes.watch' },
  )
}

export function registerStudioRuntimeJobs(registry: JobRegistry): void {
  if (registry.has(STUDIO_RUNTIMES_JOB)) return
  registry.register(STUDIO_RUNTIMES_JOB, {
    samplePayload: {},
    schedule: { everySeconds: EVERY_SECONDS },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      const { ended, deleted } = await watchRuntimes(ctx.db, ctx.now().getTime())
      if (ended + deleted > 0) ctx.log.info('Orders for connected Runtimes looked after', { event: STUDIO_RUNTIMES_JOB, ended, deleted })
    },
  })
}
