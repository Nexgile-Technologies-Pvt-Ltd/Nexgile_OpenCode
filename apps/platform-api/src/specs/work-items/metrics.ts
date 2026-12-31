/**
 * `specs_work_items{status}` (SPC-10, Production readiness; the issue's `specs_work_items_total`, named without
 * `_total` because only counters end so here): the number of work items of each status, summed
 * over every organisation and project (no project label), counted by the worker now and then every minute. It reads
 * through `db.system('specs.work_items.count')` (apps/platform-api/src/SYSTEM_DB_USES.md): counts only. A failed count
 * keeps the last values and logs `specs.work_items.count_failed`; it never stops the worker.
 */
import type { Db } from '@nexgile/db'
import { WORK_ITEM_STATUSES, type WorkItemStatus } from '@nexgile/platform-client'
import type { Lifecycle } from '../../lifecycle.ts'
import type { Logger } from '../../observability/logger.ts'
import type { Gauge } from '../../observability/metrics.ts'
import { ofToday } from '../past-work/today.ts'

export const WORK_ITEMS_SAMPLE_MS = 60_000

/** Work items of each status in every organisation (a status with none is 0). */
export async function countWorkItems(db: Pick<Db, 'system'>): Promise<Record<WorkItemStatus, number>> {
  const rows = await db.system('specs.work_items.count', (tx) => tx.named('specs.work_items.count_by_status')<{ status: WorkItemStatus; n: number }>`
    select status, count(*)::int as n from work_items where ${ofToday(tx, 'work_items')} group by status`)
  const out = Object.fromEntries(WORK_ITEM_STATUSES.map((s) => [s, 0])) as Record<WorkItemStatus, number>
  for (const r of rows) if (r.status in out) out[r.status] = r.n
  return out
}

export function startWorkItemsGauge(input: { db: Pick<Db, 'system'>; gauge: Pick<Gauge, 'set'>; lifecycle: Pick<Lifecycle, 'onShutdown'>; logger: Pick<Logger, 'warn'>; intervalMs?: number }): { sample(): Promise<void>; stop(): void } {
  let running: Promise<void> | null = null
  const sample = (): Promise<void> =>
    (running ??= (async () => {
      try {
        const counts = await countWorkItems(input.db)
        for (const status of WORK_ITEM_STATUSES) input.gauge.set(counts[status], { status })
      } catch (err) {
        input.logger.warn('Work items could not be counted', { event: 'specs.work_items.count_failed', err })
      } finally {
        running = null
      }
    })())
  const timer = setInterval(() => void sample(), input.intervalMs ?? WORK_ITEMS_SAMPLE_MS)
  ;(timer as { unref?: () => void }).unref?.()
  void sample()
  const stop = () => clearInterval(timer)
  input.lifecycle.onShutdown('specs_work_items sampler', async () => stop())
  return { sample, stop }
}
