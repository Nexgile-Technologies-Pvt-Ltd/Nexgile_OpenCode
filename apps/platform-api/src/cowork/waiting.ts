/**
 * Work from outside that lies still (LST-4): `cowork_waiting_seconds{what}`, the age of the oldest piece that waits although nothing is known to hold it.
 * What waits for a place, a budget, a right, a person or its workspace's update says so to whoever asked for it, and does not count here. All else is
 * on its way within seconds, or a few minutes where a workspace starts or a repository is cloned. So a number that grows means that something was
 * forgotten, and nobody else would hear of it: a caller sees "waiting", and no error anywhere.
 *
 * The worker counts at its start and then every minute through `db.system('cowork.waiting')` (SYSTEM_DB_USES.md). A failed count keeps the last
 * numbers and logs `cowork.waiting_not_counted`; it never stops the worker. The time is the database's: this machine's own clock may be wrong.
 */
import type { Db } from '@nexgile/db'
import type { Lifecycle } from '../lifecycle.ts'
import type { Logger } from '../observability/logger.ts'
import type { Gauge } from '../observability/metrics.ts'

export const WAITING_SAMPLE_MS = 60_000

/** `task`: messages to tasks, by workspace. `thread`: threads that did not begin. `message`: messages to threads. `review`: reviews of pull requests. */
export const WAITING = ['task', 'thread', 'message', 'review'] as const
export type Waiting = Record<(typeof WAITING)[number], number>

/** Seconds; 0 where nothing waits. */
export async function oldestWaiting(db: Pick<Db, 'system'>): Promise<Waiting> {
  const [row] = await db.system(
    'cowork.waiting',
    (tx) => tx.named('cowork.waiting')<Record<keyof Waiting, number | null>>`
      select extract(epoch from now() - (select min(reason_since) from cowork_task_queues where reason in ('waking', 'unreachable')))::float8 as task,
        extract(epoch from now() - (select min(state_at) from cowork_threads where state in ('queued', 'starting') and waits_for is null))::float8 as thread,
        extract(epoch from now() - (select min(m.created_at) from cowork_thread_messages m join cowork_threads t on t.org_id = m.org_id and t.id = m.thread_id
          where m.state = 'waiting' and t.waits_for is null and coalesce(t.question ->> 'needs', '') <> 'trust'))::float8 as message,
        extract(epoch from now() - (select min(greatest(updated_at, held_until, waits_until)) from pull_request_reviews where finished_at is null))::float8 as review`,
  )
  return Object.fromEntries(WAITING.map((what) => [what, Math.max(0, Math.round(row?.[what] ?? 0))])) as Waiting
}

export function startWaitingGauge(input: { db: Pick<Db, 'system'>; gauge: Pick<Gauge, 'set'>; lifecycle: Pick<Lifecycle, 'onShutdown'>; logger: Pick<Logger, 'warn'>; intervalMs?: number }): { sample: () => Promise<void>; stop: () => void } {
  let running: Promise<void> | null = null
  const sample = (): Promise<void> =>
    (running ??= (async () => {
      try {
        const waiting = await oldestWaiting(input.db)
        for (const what of WAITING) input.gauge.set(waiting[what], { what })
      } catch (err) {
        input.logger.warn('Work from outside that waits could not be counted', { event: 'cowork.waiting_not_counted', err })
      } finally {
        running = null
      }
    })())
  const timer = setInterval(() => void sample(), input.intervalMs ?? WAITING_SAMPLE_MS)
  timer.unref?.()
  void sample()
  const stop = () => clearInterval(timer)
  input.lifecycle.onShutdown('cowork_waiting sampler', async () => stop())
  return { sample, stop }
}
