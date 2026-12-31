/**
 * The one way in which use of a model is counted, whoever paid it and wherever it was asked (CTL-1, docs/cloud/budgets.md): the meters of the usage page
 * (`usage_events`) and, for an organisation with budgets in money, what it cost and for whom (`spend_entries`). Nothing else may write a meter whose name
 * begins with `ai.`: `__tests__/ai-use-guard.test.ts` looks for it.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpendWork } from '@nexgile/platform-client'
import type { SpendPayer } from '@nexgile/platform-client/internal'
import { payerIn, type BudgetService } from './budgets.ts'
import { METERS, type Meter } from './meters.ts'
import type { UsageRecorder } from './record.ts'
import { recordSpend } from './spend.ts'

export interface AiUse {
  /** `runner-event:<id>`, `cowork:<turn>`: the same use reported twice counts once. */
  key: string
  source: string
  at: Date
  model: string
  connectionKind: 'byok' | 'platform'
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number }
  costUsd: number
  /** Whether a price is known. Left out (a runner of a release before budgets): one that cost something has one. */
  priced?: boolean
  /** The person of the usage page: who asked. */
  userId: string | null
  workspaceId: string | null
  sessionId?: string | null
  threadId?: string | null
  /** Whom it counts for; left out: the person who asked, else the owner of the workspace. */
  payer?: SpendPayer
  work?: SpendWork
  purseId?: string | null
}

export interface AiUseRecorder {
  /** How many meters were new; 0: it was counted already. */
  record(tx: OrgTx, use: AiUse): Promise<number>
}

/** How old a report without a purse may be: a workspace that was without a connection sends what it kept. */
const OLDEST_REPORT_MS = 35 * 86_400_000

const inSpan = (at: Date, from: Date, until: Date): Date => (at < from ? from : at > until ? until : at)

interface Counted {
  userId: string | null
  work: SpendWork
  from: Date
  purseId: string | null
}

/** What the platform wrote down when the purse was opened goes before what a report says. */
async function countedFor(tx: OrgTx, use: AiUse, now: Date): Promise<Counted> {
  if (use.purseId) {
    const [purse] = await tx.named('spend.purse_of_use')<{ userId: string | null; work: SpendWork; from: Date }>`
      select user_id::text as "userId", work, opened_at as "from" from spend_purses
      where org_id = ${tx.orgId} and id = ${use.purseId} and workspace_id is not distinct from ${use.workspaceId}::uuid`
    if (purse) return { ...purse, purseId: use.purseId }
  }
  const from = new Date(now.getTime() - OLDEST_REPORT_MS)
  if (use.workspaceId === null) return { userId: use.userId, work: use.work ?? 'chat', from, purseId: null }
  const [workspace] = await tx.named('spend.workspace_kind')<{ kind: string }>`select kind from workspaces where org_id = ${tx.orgId} and id = ${use.workspaceId}`
  const usual: SpendWork = workspace?.kind === 'specs_agent' ? 'specs' : workspace?.kind === 'studio_agent' ? 'studio' : workspace?.kind === 'review_agent' ? 'review' : use.threadId || workspace?.kind === 'thread' ? 'thread' : 'chat'
  return { userId: await payerIn(tx, use.workspaceId, use.payer ?? use.userId), work: use.work ?? usual, from, purseId: null }
}

/** Without `budgets` only the meters are written. */
export function createAiUseRecorder(o: { recorder: UsageRecorder; budgets: BudgetService | null; now: () => Date }): AiUseRecorder {
  return {
    async record(tx, use) {
      const budgets = o.budgets?.on(tx.orgId) ? o.budgets : null
      // Before the meters of this use are there, or it would be copied with the use from before the switch
      await budgets?.ready(tx)
      const { tokens } = use
      const microusd = Math.max(0, Math.round(use.costUsd * 1e6) || 0)
      const values: Array<[Meter, number]> = [
        ['ai.tokens.input', tokens.input],
        ['ai.tokens.output', tokens.output],
        ['ai.tokens.cache_read', tokens.cacheRead],
        ['ai.tokens.cache_creation', tokens.cacheWrite],
        ['ai.cost_estimate_microusd', microusd],
      ]
      let recorded = 0
      for (const [meter, quantity] of values) {
        if (quantity === 0) continue
        const r = await o.recorder.record(tx, {
          meter,
          quantity,
          occurredAt: use.at,
          workspaceId: use.workspaceId,
          userId: use.userId,
          dimensions: { model: use.model, connectionKind: use.connectionKind },
          source: use.source,
          idempotencyKey: `${use.key}:${meter}`,
        })
        if (r.recorded) recorded += 1
      }
      if (budgets) {
        const now = o.now()
        const counted = await countedFor(tx, use, now)
        const used = tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite > 0
        const isNew = await recordSpend(tx, {
          key: use.key,
          at: inSpan(use.at, counted.from, now),
          userId: counted.userId,
          workspaceId: use.workspaceId,
          sessionId: use.sessionId,
          threadId: use.threadId,
          work: counted.work,
          model: use.model,
          connectionKind: use.connectionKind,
          // More than the meter takes is a mistake, or somebody's hand; what it can take counts
          microusd: Math.min(microusd, METERS['ai.cost_estimate_microusd'].cap),
          priced: use.priced ?? (microusd > 0 || !used),
          purseId: counted.purseId,
        })
        if (isNew && microusd > 0) await budgets.tell(tx, counted)
      }
      return recorded
    },
  }
}
