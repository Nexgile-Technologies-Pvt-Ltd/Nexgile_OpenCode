/**
 * ACR-3 (#2458): the pairs that were made for a question, for the next question of the same person. Who asks for the claims of each region asks for those of one customer a minute later, and both
 * lists need not be read and compared again for that. Only the two keys of each pair stay, in the memory of this program, for ten minutes at most, and only for the person in whose name they were
 * made. Whether they may still ask both sources is looked up before.
 */
import type { Db } from '@nexgile/db'
import type { MatchedPair } from '@nexgile/data-across/match'

export const MADE_MS = 10 * 60_000
/** Of all matches together, about 100 MB. */
const MOST_PAIRS = 1_000_000

interface Made { pairs: MatchedPair[]; at: number }
export class MadePairs {
  private readonly all = new Map<string, Made>()
  private count = 0

  find(key: string, now: number): Made | null {
    for (const [one, { at }] of this.all) if (now - at >= MADE_MS || at > now) this.drop(one)
    return this.all.get(key) ?? null
  }
  put(key: string, pairs: MatchedPair[], now: number): void {
    this.drop(key)
    if (pairs.length > MOST_PAIRS) return
    const made = { pairs, at: now }
    this.all.set(key, made)
    this.count += pairs.length
    // also when nobody asks any more
    setTimeout(() => { if (this.all.get(key) === made) this.drop(key) }, MADE_MS).unref()
    // the oldest goes first
    for (const one of this.all.keys()) { if (this.count <= MOST_PAIRS) break; this.drop(one) }
  }
  forget(): void { for (const key of [...this.all.keys()]) this.drop(key) }
  private drop(key: string): void {
    const made = this.all.get(key)
    if (made && this.all.delete(key)) this.count -= made.pairs.length
  }
}

const byDatabase = new WeakMap<Db, MadePairs>()
/** One for each program: what it holds goes with it. */
export function madePairs(db: Db): MadePairs {
  const own = byDatabase.get(db) ?? new MadePairs()
  byDatabase.set(db, own)
  return own
}
