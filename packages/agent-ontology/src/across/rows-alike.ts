/**
 * Tables that say the same under the same number, when neither their names nor their numbers tell it: `T_0010` counts its rows from 1 on, and so does every other table. Of each
 * table some rows are looked at, always those whose keys end the same, and what stands in them is compared as marks.
 */
import { placeOf } from '../from-sql/describe.ts'
import { heard } from './heard.ts'
import { MOST_KEYS_AT_ONCE } from './keys.ts'
import type { Pair } from './pairs.ts'
import { coresOf, END, inTurns, type KeyColumn, type Profile, type ProfileLimits } from './profile.ts'
import { columnsToCompare } from './same-rows.ts'
import { baseOf } from './slice.ts'
import { sameAbout } from './words.ts'

/** Columns of each table that are looked at, and keys: its first ones. */
const COLUMNS = 12
const KEYS = 2
/** A value that stands in more of the rows is a word of a list and tells nothing. */
const RARE = 0.1
/** Rows that say the same. */
const ENOUGH = 5
/** A table that is like many others is like none of them. */
const MOST_FOR_ONE = 3

/** Of each row its number together with one of its values. */
type Signs = Map<string, string>
async function signsOf(profile: Profile, key: KeyColumn): Promise<Signs> {
  const { source, table } = profile
  const columns = columnsToCompare(table, key.place.columns, []).slice(0, COLUMNS)
  // the more digits of the end a key has, the more likely it is in the part of a larger table too
  const ending = (text: string) => { let length = 0; while (length < END.length && text.endsWith(END.slice(-length - 1))) length++; return length }
  const keys = (key.some?.keys ?? []).map((one) => ({ one, ending: ending(baseOf(one.at(-1)!, key.some!.way)) })).sort((a, b) => b.ending - a.ending).slice(0, MOST_KEYS_AT_ONCE).map(({ one }) => one)
  if (columns.length === 0 || keys.length < ENOUGH) return new Map()
  const rows = await heard(source.ask.rows({ table, columns: key.place.columns }, keys, columns))
  if (!rows.ok) return new Map()
  const signs: Signs = new Map()
  for (const at of columns.keys()) {
    const counts = new Map<number, number>()
    for (const { values } of rows.value) if (values[at]) counts.set(values[at].text, (counts.get(values[at].text) ?? 0) + 1)
    for (const row of rows.value) { const mark = row.values[at]; if (mark && counts.get(mark.text)! <= Math.max(2, RARE * rows.value.length)) for (const core of coresOf(row.key)) signs.set(`${core} ${mark.text}`, core) }
  }
  return signs
}

/** The pairs whose rows say the same. Only tables without a pair so far are looked at, beside all of the other source. */
export async function pairsByRows(left: readonly Profile[], right: readonly Profile[], known: readonly Pair[], { atOnce, until }: Pick<ProfileLimits, 'atOnce' | 'until'>): Promise<Pair[]> {
  const paired = new Set(known.flatMap(({ left: one, right: two }) => [one, two]))
  const [alone, aloneThere] = [new Set(left.filter((profile) => !paired.has(profile))), new Set(right.filter((profile) => !paired.has(profile)))]
  if (alone.size === 0 && aloneThere.size === 0) return []
  const places = [...(aloneThere.size > 0 ? left : alone), ...(alone.size > 0 ? right : aloneThere)].flatMap((profile) => profile.keys.slice(0, KEYS).map((key) => ({ profile, key })))
  const signs = new Map<KeyColumn, Signs>()
  await inTurns(places, 2 * atOnce, async ({ profile, key }) => { if (!until()) signs.set(key, await signsOf(profile, key)) })

  const index = new Map<string, Set<Profile>>()
  for (const { profile, key } of places) if (right.includes(profile)) for (const sign of signs.get(key)?.keys() ?? []) index.set(sign, (index.get(sign) ?? new Set()).add(profile))
  const have = new Set(known.map(({ left: one, right: two }) => `${placeOf(one.table)}\0${placeOf(two.table)}`))
  return places.filter(({ profile }) => left.includes(profile)).flatMap(({ profile, key }) => {
    const rows = new Map<Profile, Set<string>>()
    for (const [sign, core] of signs.get(key) ?? []) for (const other of index.get(sign) ?? []) if (alone.has(profile) || aloneThere.has(other)) rows.set(other, (rows.get(other) ?? new Set()).add(core))
    return [...rows].filter(([, cores]) => cores.size >= ENOUGH).sort((a, b) => b[1].size - a[1].size).slice(0, MOST_FOR_ONE).flatMap(([other]): Pair[] => {
      const both = `${placeOf(profile.table)}\0${placeOf(other.table)}`
      if (have.has(both)) return []
      have.add(both)
      return [{ left: profile, right: other, names: sameAbout(profile.about, other.about), columns: 0 }]
    })
  })
}
