/** The platform's side of the purses, as `apps/platform-api/src/modules/usage/runner-spending.ts` answers: one budget, in millionths of a dollar. */
import type { BudgetEnd } from '@nexgile/platform-client'
import type { RunnerSpendPurse, RunnerSpendRequest, RunnerSpendResponse } from '@nexgile/platform-client/internal'

export const END: BudgetEnd = { limitKey: 'budget', scope: 'person', work: 'all', period: 'day', amountUsd: 25, resetsAt: '2027-01-05T00:00:00.000Z', timeZone: 'UTC' }

export class FakePlatform {
  version = 1
  asked: RunnerSpendRequest[] = []
  isAway = false
  /** What a purse gets beside what the next call needs. */
  reserve = 0
  readonly purses = new Map<string, RunnerSpendPurse & { granted: number }>()
  constructor(public amount: number) {}

  /** What was used, and what purses may still use up. */
  taken(except?: string): { used: number; granted: number } {
    let [used, granted] = [0, 0]
    for (const purse of this.purses.values()) {
      const own = purse.usedMicrousd + (purse.measuredMicrousd ?? 0)
      used += own
      if (purse.id !== except) granted += Math.max(0, purse.granted - own)
    }
    return { used, granted }
  }

  ask = async (request: RunnerSpendRequest): Promise<RunnerSpendResponse> => {
    if (this.isAway) throw new Error('away')
    this.asked.push(structuredClone(request))
    await Promise.resolve()
    const purses = request.purses.map((said) => {
      const purse = { ...said, granted: this.purses.get(said.id)?.granted ?? 0 }
      this.purses.set(said.id, purse)
      const own = said.usedMicrousd + (said.measuredMicrousd ?? 0) + said.heldMicrousd
      if (said.done || said.needMicrousd === 0) {
        purse.granted = own
        return { id: said.id, state: 'granted' as const, grantedMicrousd: own }
      }
      const { used, granted } = this.taken(said.id)
      const left = this.amount - used - granted - said.heldMicrousd
      if (left >= said.needMicrousd) {
        purse.granted = own + said.needMicrousd + Math.min(this.reserve, left - said.needMicrousd)
        return { id: said.id, state: 'granted' as const, grantedMicrousd: purse.granted }
      }
      purse.granted = own
      if (granted + said.heldMicrousd > 0) return { id: said.id, state: 'wait' as const, grantedMicrousd: own, retryMs: 20 }
      return { id: said.id, state: 'ended' as const, grantedMicrousd: own, end: END }
    })
    return { version: this.version, purses }
  }
}
