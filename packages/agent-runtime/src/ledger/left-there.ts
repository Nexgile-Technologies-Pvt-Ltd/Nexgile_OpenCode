/**
 * What the last action has left at a record of a business system, and whether the next one would leave the same once more (docs/agents/changed-by-hand.md). Only digests are kept:
 * which record it was, and what stands there, nobody can tell from a copy of the database.
 */
import type { LeftUse, SameLeft } from '../contracts/index.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { addLeft, type AreaTx, keepAsItIs, lastLeft } from '../store/index.ts'
import { keyDigest } from './key.ts'
import { keyedDigests } from './keyed-digest.ts'
import type { RequestOf } from './parts.ts'

export class Left {
  private readonly keyed: ((digest: string) => readonly { digest: string }[]) | null

  constructor(keys?: RuntimeKeys) {
    this.keyed = keys ? keyedDigests(keys, 'left there: digest') : null
  }

  /** Null: nothing of ours stands there, or something else, and then this one changes nothing back. */
  async before(tx: AreaTx, use: LeftUse, own: RequestOf): Promise<SameLeft | null> {
    const last = await lastLeft(tx, { record: this.recordOf(tx.area, use), own })
    if (last === null || last.state !== 'done' || last.isMadeUp || !this.valueOf(tx.area, use).includes(last.value)) return null
    const { attemptId, runId, at, undoneBy, kept } = last
    return { attemptId, runId, at, undoneBy, kept }
  }

  async add(tx: AreaTx, attemptId: string, use: LeftUse, at: Date): Promise<void> {
    await addLeft(tx, { attemptId, record: this.recordOf(tx.area, use)[0]!, value: this.valueOf(tx.area, use)[0]!, at })
  }

  async keep(tx: AreaTx, attemptId: string, use: LeftUse, { at, approvalId, now }: { at: Date; approvalId: string; now: string }): Promise<void> {
    await keepAsItIs(tx, attemptId, { at, approvalId, now: this.nowOf(tx.area, use, now)[0]! })
  }

  /** Whether there stands still what a person has said is to stay. */
  isKept(area: string, use: LeftUse, kept: NonNullable<SameLeft['kept']>, now: string): boolean {
    return this.nowOf(area, use, now).includes(kept.now)
  }

  private recordOf = (area: string, { record }: LeftUse): string[] => this.digests(area, 'left there', record)
  // the same value has another digest at each record
  private valueOf = (area: string, { record, value }: LeftUse): string[] => this.digests(area, 'value left there', [JSON.stringify(record), ...value])
  private nowOf = (area: string, { record }: LeftUse, now: string): string[] => this.digests(area, 'stands there now', [JSON.stringify(record), now])
  private digests(area: string, what: string, parts: readonly string[]): string[] {
    // as one text: a part may be empty here, or hold half a character, and still says which record it is
    const plain = keyDigest(area, what, [JSON.stringify(parts)])
    return this.keyed?.(plain).map(({ digest }) => digest) ?? [plain]
  }
}
