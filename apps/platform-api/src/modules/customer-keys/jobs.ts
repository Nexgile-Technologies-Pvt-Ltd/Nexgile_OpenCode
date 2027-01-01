/**
 * The work in the background for customers' own keys (CTL-9):
 * - `customer_keys.watch`, each minute: asks every key that is in use, and takes up a change-over that nobody works on;
 * - `customer_keys.watch_again`: one key that refused, twenty seconds later;
 * - `customer_keys.move`: a change-over, in pieces of less than a minute, so a worker that ends does not hold it up.
 */
import type { Db } from '@nexgile/db'
import type { JobRegistry } from '../../jobs/registry.ts'
import { RetryJobAt } from '../../jobs/registry.ts'
import { isOwnKeyAway } from '../keys/provider.ts'
import { ObjectStoreUnavailableError } from '../storage/object-store.ts'
import { CustomerKeyError } from './cloud.ts'
import { moveData, type MoveEnv } from './move.ts'
import { MOVE_JOB } from './service.ts'
import { AGAIN_MS, WATCH_EVERY_SECONDS, WATCH_JOB, watchAll, watchKey } from './watch.ts'

export const WATCH_AGAIN_JOB = 'customer_keys.watch_again'
const PIECE_MS = 45_000
const WAIT_MS = 30_000
const SAMPLE = '0195d8a4-6c1e-7a00-8000-000000000001'

const idOf = (payload: Record<string, unknown>): string => {
  if (typeof payload.org_id !== 'string') throw new TypeError('payload.org_id is missing')
  return payload.org_id
}

/** A change-over whose work was lost, such as when it failed too often. */
const leftAlone = (db: Db) =>
  db.system('customer_keys.watch', (tx) => tx.named('customer_keys.left_alone')<{ org_id: string; started_at: string }>`
    select k.org_id::text as org_id, k.move ->> 'startedAt' as started_at from org_customer_keys k
    where k.state in ('moving_in', 'moving_out') and not exists (select 1 from jobs j where j.kind = ${MOVE_JOB} and j.org_id = k.org_id and j.status in ('queued', 'running', 'failed'))`, { name: 'customer_keys.left_alone' })

export function registerCustomerKeyJobs(registry: JobRegistry, env: () => MoveEnv): void {
  if (registry.has(WATCH_JOB)) return
  registry.register(WATCH_JOB, {
    samplePayload: {},
    schedule: { everySeconds: WATCH_EVERY_SECONDS },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      const until = Date.now() + PIECE_MS
      const again = (orgId: string) =>
        ctx.queue.enqueue({ kind: WATCH_AGAIN_JOB, payload: { org_id: orgId }, runAt: new Date(ctx.now().getTime() + AGAIN_MS), dedupeKey: `${WATCH_AGAIN_JOB}:${orgId}:${Math.floor(ctx.now().getTime() / 30_000)}` })
      const counts = await watchAll(env(), again, () => Date.now() > until || ctx.signal.aborted)
      for (const { org_id: orgId, started_at: startedAt } of await leftAlone(ctx.db))
        await ctx.queue.enqueue({ kind: MOVE_JOB, orgId, payload: { org_id: orgId, started_at: startedAt }, dedupeKey: `${MOVE_JOB}:${orgId}:${ctx.now().getTime()}` })
      if (Object.values(counts).some((n) => n > 0)) ctx.log.info('The own keys of organisations were asked', { event: 'customer_keys_watched', ...counts })
    },
  })
  registry.register(WATCH_AGAIN_JOB, {
    samplePayload: { org_id: SAMPLE },
    maxAttempts: 3,
    evenLocked: true,
    async handler(payload) {
      await watchKey(env(), idOf(payload))
    },
  })
  registry.register(MOVE_JOB, {
    samplePayload: { org_id: SAMPLE, started_at: '2026-12-03T09:00:00.000Z' },
    maxAttempts: 20,
    async handler(payload, ctx) {
      const until = Date.now() + PIECE_MS
      const later = (ms: number, why: string) => new RetryJobAt(new Date(ctx.now().getTime() + ms), why, true)
      try {
        const now = await moveData(env(), idOf(payload), String(payload.started_at), () => Date.now() > until || ctx.signal.aborted)
        if (now === 'more') throw later(0, 'there is more to do')
        if (now === 'later') throw later(WAIT_MS, 'files are on their way')
      } catch (error) {
        // it goes on by itself when the key or the storage answers again
        if (isOwnKeyAway(error) || error instanceof CustomerKeyError || error instanceof ObjectStoreUnavailableError) throw later(WAIT_MS, error.message)
        throw error
      }
    },
  })
}
