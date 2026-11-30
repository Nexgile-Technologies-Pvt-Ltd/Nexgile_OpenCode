/**
 * `usage.record(tx, input)` (PLT-11 step 3): one measured fact, in the producer's organisation transaction.
 *
 * `insert … on conflict (org_id, idempotency_key) do nothing`: a retried producer (a runner sending an event twice, a
 * job run again for the same hour) counts once. Only when the row is new does the same transaction add the quantity
 * to `usage_daily`, under the total and under each rollup dimension of the meter (meters.ts). A value over the
 * meter's cap, a fraction, a negative number or an unknown meter is refused: nothing is stored, a `usage_event_rejected`
 * line is logged and `usage_events_rejected_total` counts it. The organisation is always the transaction's: usage a
 * runner reports belongs to the organisation and workspace of its credential (PLT-15), never to ids in its body.
 */
import type { OrgTx } from '@nexgile/db'
import type { Logger } from '../../observability/logger.ts'
import { isMeter, quantityProblem, rollupKeys, type Dimensions, type Meter } from './meters.ts'
import type { UsageMetrics } from './metrics.ts'

export interface UsageInput {
  meter: Meter
  quantity: number
  occurredAt: Date
  workspaceId?: string | null
  userId?: string | null
  /** Rollup dimensions besides workspaceId and userId (`resourceClass`, `model`, `class`, …). */
  dimensions?: Dimensions
  /** Who measured it (`runner_seconds`, `runner_event`, `storage_usage`, `members`). */
  source: string
  idempotencyKey: string
}

export type RecordResult = { recorded: true } | { recorded: false; reason: 'duplicate' } | { recorded: false; reason: 'rejected'; problem: string }

export interface UsageRecorder {
  record(tx: OrgTx, input: UsageInput): Promise<RecordResult>
}

/** The rollup rows of one key a day (see the migration). */
export const ROLLUP_SLOTS = 16

/** UTC day of a moment, `YYYY-MM-DD`. */
export const dayOf = (d: Date): string => d.toISOString().slice(0, 10)

export function createUsageRecorder(deps: { log: Logger; metrics?: UsageMetrics }): UsageRecorder {
  return {
    async record(tx, input) {
      if (!isMeter(input.meter)) {
        deps.metrics?.rejected.inc({ meter: 'unknown', reason: 'unknown_meter' })
        deps.log.warn('Usage refused: unknown meter', { event: 'usage_event_rejected', org_id: tx.orgId, reason: 'unknown_meter' })
        return { recorded: false, reason: 'rejected', problem: 'unknown_meter' }
      }
      const problem = quantityProblem(input.meter, input.quantity)
      const keyOk = typeof input.idempotencyKey === 'string' && input.idempotencyKey.length > 0 && input.idempotencyKey.length <= 300
      const atOk = input.occurredAt instanceof Date && !Number.isNaN(input.occurredAt.getTime())
      if (problem || !keyOk || !atOk) {
        const reason = problem ?? (keyOk ? 'bad_time' : 'bad_key')
        deps.metrics?.rejected.inc({ meter: input.meter, reason })
        deps.log.warn('Usage refused', { event: 'usage_event_rejected', org_id: tx.orgId, meter: input.meter, reason, source: input.source })
        return { recorded: false, reason: 'rejected', problem: reason }
      }
      const dims: Dimensions = { ...input.dimensions }
      if (input.workspaceId) dims.workspaceId = input.workspaceId
      if (input.userId) dims.userId = input.userId
      const keys = rollupKeys(input.meter, dims)
      const id = Bun.randomUUIDv7()
      const inserted = await tx.named('usage.record')`
        insert into usage_events (id, org_id, meter, quantity, occurred_at, workspace_id, user_id, dimensions, rollup_keys, source, idempotency_key)
        values (${id}, ${tx.orgId}, ${input.meter}, ${input.quantity}, ${input.occurredAt}, ${input.workspaceId ?? null}, ${input.userId ?? null},
          ${dims}::jsonb, ${pgTextArray(keys)}::text[], ${input.source}, ${input.idempotencyKey})
        on conflict (org_id, idempotency_key) do nothing returning id`
      if (inserted.length === 0) {
        deps.metrics?.duplicate.inc({ meter: input.meter })
        return { recorded: false, reason: 'duplicate' }
      }
      if (input.quantity > 0) {
        const day = dayOf(input.occurredAt)
        // One of 16 slots: concurrent writers of one organisation rarely wait for the same row (readers sum them).
        const slot = Math.floor(Math.random() * ROLLUP_SLOTS)
        for (const key of keys) {
          await tx.named('usage.rollup')`
            insert into usage_daily (org_id, day, meter, dimension_key, slot, quantity, updated_at)
            values (${tx.orgId}, ${day}::date, ${input.meter}, ${key}, ${slot}, ${input.quantity}, now())
            on conflict (org_id, day, meter, dimension_key, slot) do update set quantity = usage_daily.quantity + excluded.quantity, updated_at = now()`
        }
      }
      deps.metrics?.recorded.inc({ meter: input.meter, source: input.source })
      return { recorded: true }
    },
  }
}

/** A Postgres text[] literal of rollup keys (`''`, `name=value`), each quoted. */
export function pgTextArray(values: readonly string[]): string {
  return `{${values.map((v) => `"${v.replace(/["\\]/g, (c) => `\\${c}`)}"`).join(',')}}`
}
