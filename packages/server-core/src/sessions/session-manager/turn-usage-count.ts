/**
 * What a turn cost, counted once: into the session's totals, the project's ledger (PRJ-10) and whoever meters turns (the
 * cloud runner's usage events, RUN-12).
 *
 * An engine says it with `complete`, the last event of a turn. A turn that is ended from here (Stop, the agent's questions, a
 * plan, a limit, a deadline) has no such event any more: for it counts what its requests had used until then
 * (`usage_update.turn`), or it would have cost nothing and no budget would hold (#1178).
 */
import type { AgentEventUsage } from '@nexgile/core/types'
import type { SessionManager } from '../SessionManager'
import { addTurnUsage } from '../turn-usage'
import { noteTurn } from '../../look-back/recorder'
import type { ManagedSession } from './managed-session'
import { sessionCostFactor, sessionModelPrices } from './model-settings'
import { recordProjectTurnUsage } from './project-usage'
import { sessionLog } from './runtime'

const NOTHING_USED = { inputTokens: 0, outputTokens: 0, totalTokens: 0, contextTokens: 0, costUsd: 0 }

/** The session's totals with what the running turn used so far. */
export function tokenUsageNow(managed: ManagedSession): ManagedSession['tokenUsage'] {
  if (!managed.openTurnUsage) return managed.tokenUsage
  const now = { ...(managed.tokenUsage ?? NOTHING_USED) }
  addTurnUsage(now, managed.openTurnUsage, sessionModelPrices(managed), sessionCostFactor(managed))
  now.totalTokens = now.inputTokens + now.outputTokens
  return now
}

/** What the running turn cost so far, by the last thing that its engine said. */
export const openTurnUsd = (managed: ManagedSession): number =>
  managed.openTurnUsage ? (tokenUsageNow(managed)?.costUsd ?? 0) - (managed.tokenUsage?.costUsd ?? 0) : 0

export async function countTurnUsage(manager: SessionManager, managed: ManagedSession, usage: AgentEventUsage): Promise<void> {
  const toldUsd = openTurnUsd(managed)
  managed.openTurnUsage = undefined
  managed.tokenUsage ??= { ...NOTHING_USED }
  // inputTokens = current context size (full conversation sent this turn), NOT accumulated
  // Each API call sends the full conversation history, so we use the latest value
  managed.tokenUsage.inputTokens = usage.inputTokens
  // outputTokens and costUsd are accumulated across all turns (total session usage)
  const before = { costUsd: managed.tokenUsage.costUsd, outputTokens: managed.tokenUsage.outputTokens }
  // The profile's custom prices (PRV-04), or the organisation's contract, set the turn's cost when there are some
  addTurnUsage(managed.tokenUsage, usage, sessionModelPrices(managed), sessionCostFactor(managed))
  noteTurn(managed, managed.tokenUsage.costUsd - before.costUsd, toldUsd)
  // A session in a project: the turn goes into the project's usage ledger (PRJ-10).
  if (managed.projectId) {
    void recordProjectTurnUsage(managed, before, usage).catch(e => sessionLog.warn('[ProjectUsage] Failed to record a turn:', e))
  }
  managed.tokenUsage.totalTokens = managed.tokenUsage.inputTokens + managed.tokenUsage.outputTokens
  // Cache tokens reflect current state, not accumulated
  managed.tokenUsage.cacheReadTokens = usage.cacheReadTokens ?? 0
  managed.tokenUsage.cacheCreationTokens = usage.cacheCreationTokens ?? 0
  // Update context window (use latest value - may change if model switches)
  if (usage.contextWindow) managed.tokenUsage.contextWindow = usage.contextWindow
  // The turn's own usage for listeners that meter it: the session's `inputTokens` and cache counts are the last request's, so
  // they are no running totals to take differences of.
  const turn = {
    sessionId: managed.id,
    workspaceId: managed.workspace.id,
    model: managed.model,
    usage,
    outputTokens: managed.tokenUsage.outputTokens - before.outputTokens,
    costUsd: managed.tokenUsage.costUsd - before.costUsd,
    totals: { outputTokens: managed.tokenUsage.outputTokens, costUsd: managed.tokenUsage.costUsd },
  }
  // A listener notes the turn before the session is saved and counts it after that. Whatever moment a crash comes at, its note and the
  // saved totals say together whether the turn still has to be counted (the desktop app has no listener)
  const whenSaved = manager.notifyTurnUsage(turn)
  if (whenSaved.length === 0) return
  manager.persistSession(managed)
  await manager.flushSession(managed.id).catch(e => sessionLog.warn('[TurnUsage] Failed to save the session before its usage was counted:', e))
  for (const count of whenSaved) count()
}

/** A turn is over and its engine did not say what it used: what its requests had used until then counts. */
export async function countOpenTurn(manager: SessionManager, managed: ManagedSession): Promise<void> {
  if (managed.openTurnUsage) await countTurnUsage(manager, managed, managed.openTurnUsage)
}
