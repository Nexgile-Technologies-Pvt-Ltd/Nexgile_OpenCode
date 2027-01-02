/** What came later for a case and says nothing but thanks is counted like the rest (`came-again.ts`), and nobody has to read it (`../came-again/only-thanks.ts`, docs/agents/only-thanks.md). */
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import { all, type AreaTx, partOf, sqlOf } from './internal.ts'

/** The number of the last thing for the case `c` that somebody has to read. Whoever counts one more without a word about thanks has moved on from where the thanks end. */
export const toReadOf = (tx: AreaTx): SqlFragment => partOf(tx)`case when c.thanks_to = c.came_again then c.thanks_from - 1 else c.came_again end`

/** A letter with nothing but thanks came over this start, and began no run because its package says so. */
export async function countThanks(tx: AreaTx, triggerId: string, at: Date): Promise<void> {
  await sqlOf(tx)`update triggers set thanks = thanks + 1, thanks_at = greatest(thanks_at, ${at}) where area_id = ${tx.area} and id = ${triggerId}`
}

/** The starts over which such letters came: how many, and when the last one did. */
export async function listThanks(tx: AreaTx): Promise<Array<{ triggerId: string; letters: number; lastAt: Date }>> {
  return all(await sqlOf(tx)<{ triggerId: string; letters: number; lastAt: Date }>`select id as "triggerId", thanks as letters, thanks_at as "lastAt" from triggers where area_id = ${tx.area} and thanks > 0 order by id`)
}
