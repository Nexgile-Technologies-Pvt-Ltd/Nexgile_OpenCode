/** What is used of a limit and what is left of it at a moment, for the ledger and for people who decide about an action. */
import type { Decimal, LimitUse } from '../contracts/index.ts'
import { getCounter, type AreaTx, type CounterRow } from '../store/index.ts'
import { leftOf } from './amount.ts'
import { keyDigest } from './key.ts'
import { windowOf, type Window } from './window.ts'

/** One window of one limit has one id, for every program. */
export const counterIdOf = (counter: string, window: Window): string => keyDigest('counter', counter, [window.key])

export interface LimitLeft {
  use: LimitUse
  left: Decimal
  /** When the window ends and the limit is whole again. Null for the limit of a case. */
  until: Date | null
}

export async function usedOf(tx: AreaTx, { counter, per, timeZone }: Pick<LimitUse, 'counter' | 'per' | 'timeZone'>, caseId: string | null, now: Date): Promise<{ row: CounterRow | null; window: Window }> {
  const window = windowOf(per, now, timeZone, caseId)
  return { row: await getCounter(tx, counterIdOf(counter, window)), window }
}

/** What each limit leaves now. It is no promise: the ledger looks again when the action takes its part. */
export async function limitsLeft(tx: AreaTx, limits: readonly LimitUse[], caseId: string, now: Date): Promise<LimitLeft[]> {
  const found: LimitLeft[] = []
  for (const use of limits) {
    const { row, window } = await usedOf(tx, use, caseId, now)
    found.push({ use, left: leftOf(use.max, row ? [row.reserved, row.spent] : []), until: window.end })
  }
  return found
}
