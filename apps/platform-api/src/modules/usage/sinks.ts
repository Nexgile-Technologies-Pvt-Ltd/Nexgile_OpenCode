/**
 * The producers of the usage meters that come from other modules (PLT-11 steps 1 and 5):
 *
 * - `usageRunnerEventSink`: PLT-15's `usage.ai_tokens` runner events → one usage event per non-zero meter
 *   (`ai.tokens.input|output|cache_read|cache_creation`, and `ai.cost_estimate_microusd` = round(costUsd × 10⁶)),
 *   idempotency key `runner-event:<event id>:<meter>`, attributed to the organisation and workspace of the runner's
 *   credential (the sink's context) and the event's person. A value over a meter's cap is refused and logged; the
 *   runner event itself is kept (PLT-15 stores it either way);
 * - `storageUsageSink`: PLT-17's daily `storage.usage` → one `storage.bytes` gauge per organisation, day and class
 *   that counts toward the quota;
 * - `recordMembers`: the daily `usage.members` job → one `members` gauge per organisation and day.
 */
import type { Db } from '@nexgile/db'
import { UsageAiTokensData } from '@nexgile/platform-client/internal'
import type { RunnerEventSink } from '../runners/event-sinks.ts'
import type { ObjectClassRegistry } from '../storage/classes.ts'
import type { StorageUsageSink } from '../storage/lifecycle.ts'
import { dayOf, type UsageRecorder } from './record.ts'
import type { Meter } from './meters.ts'

export const USAGE_RUNNER_EVENT_TYPES = ['usage.ai_tokens'] as const

/** Called after the AI meters of an event were recorded (the quota check of `ai.cost_estimate_microusd.monthly`). */
export type AfterAiUsage = (tx: Parameters<RunnerEventSink>[1]['tx'], connectionKind: 'byok' | 'platform') => Promise<void>

export function usageRunnerEventSink(recorder: UsageRecorder, afterRecord?: AfterAiUsage): RunnerEventSink {
  return async (event, ctx) => {
    if (event.type !== 'usage.ai_tokens') return
    const parsed = UsageAiTokensData.safeParse(event.data)
    if (!parsed.success) return
    const d = parsed.data
    const values: Array<[Meter, number]> = [
      ['ai.tokens.input', d.inputTokens],
      ['ai.tokens.output', d.outputTokens],
      ['ai.tokens.cache_read', d.cacheReadTokens],
      ['ai.tokens.cache_creation', d.cacheCreationTokens],
      ['ai.cost_estimate_microusd', Math.round(d.costUsd * 1e6)],
    ]
    let recorded = 0
    for (const [meter, quantity] of values) {
      if (quantity === 0) continue
      const r = await recorder.record(ctx.tx, {
        meter,
        quantity,
        occurredAt: new Date(event.at),
        workspaceId: ctx.workspaceId,
        userId: event.userId ?? null,
        dimensions: { model: d.model, connectionKind: d.connectionKind },
        source: 'runner_event',
        idempotencyKey: `runner-event:${event.id}:${meter}`,
      })
      if (r.recorded) recorded += 1
    }
    if (recorded > 0 && afterRecord) await afterRecord(ctx.tx, d.connectionKind)
  }
}

export function storageUsageSink(deps: { db: Db; recorder: UsageRecorder; classes: ObjectClassRegistry; now(): Date }): StorageUsageSink {
  return async (report) => {
    const at = deps.now()
    const day = dayOf(at)
    await deps.db.withOrg(
      report.orgId,
      async (tx) => {
        for (const c of report.byClass) {
          if (!deps.classes[c.class as keyof ObjectClassRegistry]?.countsTowardQuota) continue
          await deps.recorder.record(tx, {
            meter: 'storage.bytes',
            quantity: c.bytes,
            occurredAt: at,
            dimensions: { class: c.class },
            source: 'storage_usage',
            idempotencyKey: `storage:${day}:${c.class}`,
          })
        }
      },
      { name: 'usage.storage_gauge' },
    )
  }
}

/** One `members` gauge per organisation for the day of `now` (idempotent per day). */
export async function recordMembers(deps: { db: Db; recorder: UsageRecorder }, now: Date): Promise<number> {
  const day = dayOf(now)
  const counts = await deps.db.system('usage.meter', (tx) =>
    tx.named('usage.members_count')<{ org_id: string; n: number }>`
      select m.org_id, count(*)::int as n from memberships m join organizations o on o.id = m.org_id
      where o.deleted_at is null group by m.org_id`,
  )
  let recorded = 0
  for (const c of counts) {
    const r = await deps.db.withOrg(
      c.org_id,
      (tx) => deps.recorder.record(tx, { meter: 'members', quantity: c.n, occurredAt: now, source: 'members', idempotencyKey: `members:${day}` }),
      { name: 'usage.members' },
    )
    if (r.recorded) recorded += 1
  }
  return recorded
}
