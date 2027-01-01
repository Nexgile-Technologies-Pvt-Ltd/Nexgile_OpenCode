/**
 * How many keys of one place find their partner in another one (CMP-8, #2440): of each part of a thing in the part that leads, and of the side of a link that holds the key in the other side.
 * Whoever counts them again later sees that a source writes its keys in another way now. Only numbers, and never a key.
 */
import type { TableName } from '../from-sql/describe.ts'
import type { PartNumbers } from './things.ts'

/** A key as a source has it: in this table, in these columns. */
export interface KeyAt {
  /** As the map calls it. */
  source: string
  table: TableName
  columns: string[]
}
export interface Found {
  /** The part of a thing. Null: the side of a link that holds the key. */
  part: string | null
  from: KeyAt
  to: KeyAt
  /** Keys that were looked at. */
  keys: number
  /** The share of them that has a partner, from 0 to 1. A key of which the rule leaves nothing has none. */
  share: number
}

/** Without the parts that nobody could look at. `places`: where the key of each part is. */
export function foundInThing(numbers: Readonly<Record<string, PartNumbers | null>>, lead: string | undefined, places: ReadonlyMap<string, KeyAt>): Found[] {
  const to = lead === undefined ? undefined : places.get(lead)
  if (!to) return []
  return Object.entries(numbers).flatMap(([part, one]): Found[] => {
    const from = places.get(part)
    if (part === lead || !one || !from || one.keys === 0) return []
    // the rule leaves nothing of any key, so nobody could be asked for a partner
    if (one.lost === one.keys) return [{ part, from, to, keys: one.keys, share: 0 }]
    return one.asked === null || one.asked === 0 || one.found === null ? [] : [{ part, from, to, keys: one.keys, share: ((one.keys - one.lost) / one.keys) * (one.found / one.asked) }]
  })
}
