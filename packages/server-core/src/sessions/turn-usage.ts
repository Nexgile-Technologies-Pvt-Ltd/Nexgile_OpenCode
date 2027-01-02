import type { AgentEventUsage } from '@nexgile/core/types'
import { priceBilledTokens, type ProfileModelPrices } from '@nexgile/shared/config/profile-settings'

/** The cumulative counters of a session's token usage that a turn adds to. */
export interface CumulativeUsage {
  outputTokens: number
  costUsd: number
  /** `told`: the last totals that the backend itself said, when what was counted since is an estimate. */
  lastRunningTotals?: { costUsd: number; outputTokens: number; told?: { costUsd: number; outputTokens: number } }
}

/**
 * Add one turn's output tokens and cost to a session's cumulative usage.
 *
 * Backends that report running totals (Claude's `total_cost_usd`/`modelUsage` keep growing across
 * turns and resumes) add only the change since the totals counted last: summing them counted every
 * earlier turn again on each new one. Totals below the last ones mean the backend started counting
 * again (/clear, a new SDK session) and count in full; all-zero totals (crash/startup results) carry
 * nothing and are skipped.
 *
 * A turn of such a backend that was stopped has no totals. It is counted by the estimate of its requests
 * (`isEstimate`), and the next totals, which hold that turn too, put the difference right.
 *
 * `factor`: the engine's amounts are so many times too low (`claudeCostFactor`).
 */
export function addTurnUsage(target: CumulativeUsage, usage: AgentEventUsage, prices?: ProfileModelPrices, factor = 1): void {
  const costBefore = target.costUsd
  addReportedUsage(target, factor === 1 ? usage : timesUsage(usage, factor))
  // The profile's custom prices (PRV-04) replace the provider's cost for the turn's billed
  // tokens; running totals are still tracked, so removing the prices later counts nothing twice.
  if (prices && usage.billedTokens) target.costUsd = costBefore + priceBilledTokens(usage.billedTokens, prices, usage.billedLong)
}

const timesUsage = (usage: AgentEventUsage, factor: number): AgentEventUsage => ({
  ...usage,
  ...(usage.costUsd === undefined ? {} : { costUsd: usage.costUsd * factor }),
  ...(usage.runningTotals ? { runningTotals: { ...usage.runningTotals, costUsd: usage.runningTotals.costUsd * factor } } : {}),
})

const NONE = { costUsd: 0, outputTokens: 0 }

function addReportedUsage(target: CumulativeUsage, usage: AgentEventUsage): void {
  const totals = usage.runningTotals
  const last = target.lastRunningTotals
  if (!totals) {
    target.outputTokens += usage.outputTokens
    target.costUsd += usage.costUsd ?? 0
    if (!usage.isEstimate) return
    const from = last ?? NONE
    target.lastRunningTotals = {
      costUsd: from.costUsd + (usage.costUsd ?? 0),
      outputTokens: from.outputTokens + usage.outputTokens,
      told: last?.told ?? { costUsd: from.costUsd, outputTokens: from.outputTokens },
    }
    return
  }
  if (totals.costUsd <= 0 && totals.outputTokens <= 0) return

  const told = last?.told ?? last
  const goesOn = !!last && !!told && totals.costUsd >= told.costUsd && totals.outputTokens >= told.outputTokens
  const counted = goesOn ? last : NONE
  // what an estimate counted too much is taken off what comes next: nothing that was reported is taken back
  const costUsd = Math.max(totals.costUsd, counted.costUsd)
  const outputTokens = Math.max(totals.outputTokens, counted.outputTokens)
  target.costUsd += costUsd - counted.costUsd
  target.outputTokens += outputTokens - counted.outputTokens
  target.lastRunningTotals = costUsd === totals.costUsd && outputTokens === totals.outputTokens ? { ...totals } : { costUsd, outputTokens, told: { ...totals } }
}

/** What a branch's starting totals are read from: the session it was branched from. */
export interface BranchParent {
  sdkSessionId?: string
  tokenUsage?: Pick<CumulativeUsage, 'lastRunningTotals'>
}

/**
 * The running totals a branch starts from once its fork of the parent's SDK session is established.
 *
 * A fork's first result carries the total saved in the parent's transcript, and the CLI saves it
 * when its process exits: a parent that has exited hands over its latest total, a parent still
 * running hands over none. Starting from the parent's counted totals covers both: the first is
 * counted as a change and the parent's cost isn't counted again, the second falls below them and
 * counts in full. A parent that has moved to another SDK session since counts a different
 * transcript, so its totals aren't used.
 */
export function branchStartTotals(
  parent: BranchParent | null | undefined,
  forkedSdkSessionId: string,
): CumulativeUsage['lastRunningTotals'] {
  const totals = parent?.sdkSessionId === forkedSdkSessionId ? parent.tokenUsage?.lastRunningTotals : undefined
  return totals ? { ...totals } : undefined
}
