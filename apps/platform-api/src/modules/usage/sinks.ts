/**
 * The producers of the usage meters that come from other modules (PLT-11 steps 1 and 5):
 *
 * - `usageRunnerEventSink`: PLT-15's `usage.ai_tokens` runner events → one usage event per non-zero meter
 *   (`ai.tokens.input|output|cache_read|cache_creation`, and `ai.cost_estimate_microusd` = round(costUsd × 10⁶); ai-use.ts),
 *   idempotency key `runner-event:<event id>:<meter>`, attributed to the organisation and workspace of the runner's
 *   credential (the sink's context) and the event's person. A value over a meter's cap is refused and logged; the
 *   runner event itself is kept (PLT-15 stores it either way);
 * - `ownUseRunnerEventSink`: the end of a turn → how long the agent worked and what the chat is called, where the organisation has budgets (CTL-12);
 * - `storageUsageSink`: PLT-17's daily `storage.usage` → one `storage.bytes` gauge per organisation, day and class
 *   that counts toward the quota;
 * - `recordMembers`: the daily `usage.members` job → one `members` gauge per organisation and day.
 */
import type { Db } from '@nexgile/db'
import { SessionTurnFinishedData, UsageAiTokensData } from '@nexgile/platform-client/internal'
import type { RunnerEventSink } from '../runners/event-sinks.ts'
import type { ObjectClassRegistry } from '../storage/classes.ts'
import type { StorageUsageSink } from '../storage/lifecycle.ts'
import { createAiUseRecorder, type AiUseRecorder } from './ai-use.ts'
import type { BudgetService } from './budgets.ts'
import { noteTurn } from './own-use.ts'
import { dayOf, type UsageRecorder } from './record.ts'

/** Turns that ended (CTL-12): what the chat is called, and how long an agent worked in it. */
const TURN_ENDS = ['session.turn_finished', 'thread.turn_finished', 'thread.finished', 'thread.needs_you'] as const
export const USAGE_RUNNER_EVENT_TYPES = ['usage.ai_tokens', ...TURN_ENDS] as const

/** Called after the AI meters of an event were recorded (the quota check of `ai.cost_estimate_microusd.monthly`). */
export type AfterAiUsage = (tx: Parameters<RunnerEventSink>[1]['tx'], connectionKind: 'byok' | 'platform') => Promise<void>

export function usageRunnerEventSink(recorder: UsageRecorder, afterRecord?: AfterAiUsage, aiUse: AiUseRecorder = createAiUseRecorder({ recorder, budgets: null, now: () => new Date() })): RunnerEventSink {
  return async (event, ctx) => {
    if (event.type !== 'usage.ai_tokens') return
    const parsed = UsageAiTokensData.safeParse(event.data)
    if (!parsed.success) return
    const d = parsed.data
    const recorded = await aiUse.record(ctx.tx, {
      key: `runner-event:${event.id}`,
      source: 'runner_event',
      at: new Date(event.at),
      model: d.model,
      connectionKind: d.connectionKind,
      tokens: { input: d.inputTokens, output: d.outputTokens, cacheRead: d.cacheReadTokens, cacheWrite: d.cacheCreationTokens },
      costUsd: d.costUsd,
      budgetUsd: d.budgetUsd,
      priced: d.priced,
      userId: event.userId ?? null,
      workspaceId: ctx.workspaceId,
      sessionId: event.sessionId,
      threadId: event.threadId,
      payer: d.payer,
      work: d.work,
      purseId: d.purse,
    })
    if (recorded > 0 && afterRecord) await afterRecord(ctx.tx, d.connectionKind)
  }
}

/** What the page of a person's own use needs beside the costs (own-use.ts), where the organisation has budgets. */
export function ownUseRunnerEventSink(budgets: Pick<BudgetService, 'on'>): RunnerEventSink {
  return async (event, ctx) => {
    if (!(TURN_ENDS as readonly string[]).includes(event.type) || !event.sessionId || !budgets.on(ctx.tx.orgId)) return
    const turn = event.type === 'session.turn_finished' ? SessionTurnFinishedData.safeParse(event.data).data : undefined
    await noteTurn(ctx.tx, {
      key: `runner-event:${event.id}`,
      at: new Date(event.at),
      userId: event.userId ?? null,
      workspaceId: ctx.workspaceId,
      sessionId: event.sessionId,
      threadId: event.threadId ?? null,
      runnerProjectId: event.projectSlug ?? null,
      title: event.title ?? null,
      model: turn?.model ?? null,
      ms: turn?.durationMs ?? null,
    })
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
