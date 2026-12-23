/**
 * RPL-6: the differences of a run are kept for 90 days after they came (`specs.parity_runs.sweep`, daily). The run, its
 * numbers, and what people decided stay.
 */
import type { Db } from '@nexgile/db'
import { PARITY_RUN_LIMITS } from '@nexgile/platform-client'
import type { JobRegistry } from '../../../jobs/registry.ts'

export const PARITY_RUNS_SWEEP_JOB = 'specs.parity_runs.sweep'
const DAY_SECONDS = 86_400

/** Deletes the rows of the runs whose time is over, one run after another; answers how many runs that were. */
export async function sweepRunRows(db: Db, now: Date, batch = 200): Promise<number> {
  const before = new Date(now.getTime() - PARITY_RUN_LIMITS.keepDays * DAY_SECONDS * 1000)
  let swept = 0
  for (;;) {
    const due = await db.system(
      'retention.sweep',
      (tx) => tx.named('specs.parity_runs.due')<{ id: string; orgId: string }>`select id, org_id as "orgId" from parity_runs where rows_gone_at is null and imported_at < ${before} order by imported_at limit ${batch}`,
      { name: 'specs.parity_runs.due' },
    )
    for (const { id, orgId } of due) {
      await db.withOrg(
        orgId,
        async (tx) => {
          const [run] = await tx.named('specs.parity_runs.rows_over')<{ id: string }>`update parity_runs set rows_gone_at = ${now} where org_id = ${orgId} and id = ${id} and rows_gone_at is null and imported_at < ${before} returning id`
          if (run) await tx.named('specs.parity_runs.rows_delete')`delete from parity_run_rows where org_id = ${orgId} and run_id = ${id}`
        },
        { name: 'specs.parity_runs.sweep' },
      )
    }
    swept += due.length
    if (due.length < batch) return swept
  }
}

export function registerParityRunJobs(registry: JobRegistry): void {
  if (registry.has(PARITY_RUNS_SWEEP_JOB)) return
  registry.register(PARITY_RUNS_SWEEP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: DAY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const runs = await sweepRunRows(ctx.db, ctx.now())
      ctx.log.info('Rows of old compared runs deleted', { event: PARITY_RUNS_SWEEP_JOB, runs })
    },
  })
}
