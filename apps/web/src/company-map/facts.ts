/** What stands beside the name of the map, above every tab: how many entries it has, and how many wait for a decision. A tab that has read them says so. */
import { createContext, useContext, useEffect } from 'react'

export interface MapFacts {
  /** Those that the person may see. */
  entries: number
  /** Null: not said to this person, because they decide nothing. */
  waiting: number | null
}
export const MapFactsOf = createContext<(facts: MapFacts) => void>(() => {})

export function useSayFacts(facts: MapFacts | null): void {
  const say = useContext(MapFactsOf)
  const [entries, waiting] = [facts?.entries ?? null, facts?.waiting ?? null]
  useEffect(() => {
    if (entries !== null) say({ entries, waiting })
  }, [say, entries, waiting])
}
