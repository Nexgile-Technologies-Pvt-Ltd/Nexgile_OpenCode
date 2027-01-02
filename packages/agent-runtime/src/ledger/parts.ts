/**
 * What goes out without a yes, added up for the same customer (`approval.in_parts`). Who asks for a sum and who adds to it do it under one lock,
 * so ten at the same moment are not ten that each see nothing.
 */
import type { PartsBefore, PartUse } from '../contracts/index.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { addAmountInParts, lockParts, sumOfParts, type AreaTx } from '../store/index.ts'
import { isAmount, isMoreThan } from './amount.ts'
import { keyedDigests } from './keyed-digest.ts'
import { keyDigest } from './key.ts'

/** Which request of which run. */
export type RequestOf = { runId: string; requestKey: string }

/** Above `over` only together with what went out before, or by itself: a person has to be asked. */
export const isTooMuch = ({ amount, over }: PartUse, { sum }: PartsBefore): boolean => isMoreThan([sum, amount], over)

export class Parts {
  private readonly keyed: ((digest: string) => readonly { digest: string }[]) | null

  /** `keys`: nobody can tell from a copy of the database whose sum it is. Without them, whoever tries all numbers of customers can. */
  constructor(keys?: RuntimeKeys) {
    this.keyed = keys ? keyedDigests(keys, 'amounts in parts: digest') : null
  }

  /** `own`: a claim of the same request that did not leave yet is not one of before. */
  async before(tx: AreaTx, use: PartUse, now: Date, own: RequestOf | null = null): Promise<PartsBefore> {
    const from = new Date(now.getTime() - use.withinMs)
    const { sum, count, since } = await sumOfParts(tx, { own, belongs: this.digestsOf(tx, use), currency: use.currency ?? '', since: from })
    return { sum, count, since: since?.toISOString() ?? null }
  }

  /** Adds this one, and gives what was there before. When that is too much together, the caller has to end the transaction without a change. */
  async add(tx: AreaTx, attemptId: string, use: PartUse, now: Date): Promise<PartsBefore> {
    await lockParts(tx, this.plain(tx, use))
    const before = await this.before(tx, use, now)
    await addAmountInParts(tx, { attemptId, belongs: this.digestsOf(tx, use)[0]!, currency: use.currency ?? '', amount: use.amount, at: now })
    return before
  }

  /** "C-17" and "c-17 " are one customer here: taken for two, nobody would be asked. */
  private plain(tx: AreaTx, { belongs }: PartUse): string {
    return keyDigest(tx.area, 'amounts in parts', belongs.map((part) => part.toLowerCase()))
  }
  private digestsOf(tx: AreaTx, use: PartUse): string[] {
    if (!isAmount(use.amount) || !isAmount(use.over)) throw new TypeError('ledger: a part without an amount')
    const plain = this.plain(tx, use)
    return this.keyed?.(plain).map(({ digest }) => digest) ?? [plain]
  }
}
