/**
 * What a page puts right before it reads: a state whose time is over, a look that it orders, facts that fell behind. It writes, and a database that
 * takes no changes for a while (`takesNoChanges`) can still be read. Then the page opens without the upkeep: whoever asks next does it.
 */
import type { Tx } from './db.ts'

const ONLY_READS = new WeakMap<Tx, Promise<boolean>>()

/** What the first answer of the transaction says of its server; it costs no question of its own. */
export const noteOnlyReads = (tx: Tx, onlyReads: Promise<boolean>): void => void ONLY_READS.set(tx, onlyReads)

export const onlyReads = async (tx: Tx): Promise<boolean> => (await ONLY_READS.get(tx)) ?? false

/** Runs `work`, but leaves it out where the transaction can only read. Never for what a person asked for: that is refused, and the person learns it. */
export async function asUpkeep(tx: Tx, work: () => Promise<unknown>): Promise<void> {
  if (!(await onlyReads(tx))) await work()
}
