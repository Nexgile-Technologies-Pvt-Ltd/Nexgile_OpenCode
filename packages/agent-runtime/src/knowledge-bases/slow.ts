/** Large bases in whose documents the search by meaning takes seconds, because the database has no index for them (#2103). */
import { MANY_PARTS, SEARCH_TROUBLES } from '../search/index.ts'
import { type AreaTx, type BaseNow, missingIndexOf, troublesSince } from '../store/index.ts'

export interface SlowSearch {
  /** When a Runtime has seen it first. */
  since: Date
  /** The database builds the index now. */
  isBuilding: boolean
  /** So much of the vectors is read for it. Null: nobody builds it, or that is not counted now. */
  percent: number | null
}

/** Of these bases, those that are slow. The Runtime looks for them every few seconds, and has written down since when it is so. */
export async function slowBases(tx: AreaTx, bases: ReadonlyArray<Pick<BaseNow, 'id' | 'shelf' | 'parts'>>): Promise<Map<string, SlowSearch>> {
  const slow = new Map<string, SlowSearch>()
  if (bases.length === 0) return slow
  for (const { code, about, firstAt: since } of await troublesSince(tx, [SEARCH_TROUBLES.slow, SEARCH_TROUBLES.noIndex])) {
    if (code === SEARCH_TROUBLES.slow) {
      for (const { id, parts } of bases) if (parts > MANY_PARTS) slow.set(id, { since, isBuilding: false, percent: null })
      continue
    }
    const base = bases.find(({ id }) => id === about.base)
    // it can have come since the Runtime looked last
    const index = base && (await missingIndexOf(tx, base.shelf))
    if (index) slow.set(base.id, { since, isBuilding: index.isBuilding, percent: index.percent })
  }
  return slow
}
