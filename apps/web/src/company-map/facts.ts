/** What stands beside the name of the map, above every tab: how many entries it has, how many wait for a decision, and whether this person may write a new one. A tab that has read them says so. */
import { createContext, useContext, useEffect } from 'react'

export interface MapFacts {
  /** Those that the person may see. */
  entries: number
  /** Null: not said to this person, because they decide nothing. */
  waiting: number | null
  /** They may write an entry. */
  mayWrite?: boolean
}
export const MapFactsOf = createContext<(facts: MapFacts) => void>(() => {})

export function useSayFacts(facts: MapFacts | null): void {
  const say = useContext(MapFactsOf)
  const [entries, waiting, mayWrite] = [facts?.entries ?? null, facts?.waiting ?? null, facts?.mayWrite === true]
  useEffect(() => {
    if (entries !== null) say({ entries, waiting, mayWrite })
  }, [say, entries, waiting, mayWrite])
}
