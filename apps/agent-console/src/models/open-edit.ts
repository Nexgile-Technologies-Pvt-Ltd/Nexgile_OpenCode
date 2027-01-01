/** What nobody has saved yet of a connection to models. It stays while the person looks at another page, until the Console is loaded anew. */
import type { Draft, Way } from './provider.ts'

/** What a person has begun to change in a card. */
export interface Open {
  /** Null: the one that holds. */
  way: Way | null
  /** Null: as they are saved. */
  fields: Draft['fields'] | null
  /** Null: as they are saved. Which secrets of the area stand for its own ones. */
  named: NonNullable<Draft['named']> | null
  /** The number of the change on which it was made. Undefined: the page does not know it yet. */
  base: number | null | undefined
  /** With the address, the labels and what only some need. */
  showsAll: boolean
  /** Another key takes the place of the one that is kept. */
  isReplacing: boolean
}
const kept = new Map<string, Open>()
export const keptEdit = (place: string): Open | null => kept.get(place) ?? null
export function saveEdit(place: string, open: Open | null): void {
  if (open) kept.set(place, open)
  else kept.delete(place)
}
