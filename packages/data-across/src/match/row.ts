/** A record of a list as a match takes it: out of the columns that the map names for each field. The same for whoever reads the list, so that the same two lists give the same pairs. Pure. */
import { type Field, FIELDS, type MatchRow } from './fields.ts'

/** Several phones and several addresses are read one by one. Parts of a name or a street are one text. */
const SEVERAL: ReadonlySet<Field> = new Set(['phone', 'mail'])
/** A longer one is no name and no address, and the match leaves it out. */
const MOST_LETTERS = 1_000

/** Of one of `FIELDS`: where its columns stand in a row of the source, and what comes between their values. */
export interface PlacesOfField { of: readonly number[]; between: string }
/** For each of `FIELDS`. `placesIn`: where its columns stand, in their order. */
export const placesOf = (placesIn: (field: Field) => readonly number[]): PlacesOfField[] => FIELDS.map((field) => ({ between: SEVERAL.has(field) ? ', ' : ' ', of: placesIn(field) }))

export function matchRow(key: string, row: ReadonlyArray<string | null>, places: readonly PlacesOfField[]): MatchRow {
  return [key, ...places.map(({ of, between }) => {
    const text = of.flatMap((at) => { const value = row[at]; return value === null || value === undefined || value.trim() === '' ? [] : [value.trim()] }).join(between)
    return text === '' || text.length > MOST_LETTERS ? null : text
  })]
}
