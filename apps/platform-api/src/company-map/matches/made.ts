/**
 * ACR-3 (#2458): the pairs that were made for a question, for the next question of the same person (`MadePairs`). Who asks for the claims of each region asks for those of one customer a minute later,
 * and both lists need not be read and compared again for that. They are found under a name only by the person in whose name they were made, and whether they may still ask both sources is looked up
 * before.
 */
import type { Db } from '@nexgile/db'
import { MadePairs } from '@nexgile/data-across/match'

const byDatabase = new WeakMap<Db, MadePairs>()
/** One for each program: what it holds goes with it. */
export function madePairs(db: Db): MadePairs {
  const own = byDatabase.get(db) ?? new MadePairs()
  byDatabase.set(db, own)
  return own
}
