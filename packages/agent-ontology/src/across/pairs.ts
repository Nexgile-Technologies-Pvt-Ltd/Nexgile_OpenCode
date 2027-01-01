/**
 * Which tables of two sources are worth a look beside each other. Their names and comments say it, or their columns, or their keys: a table `T_0815` with the numbers of the
 * customers is found although nothing in it is called so.
 */
import { placeOf } from '../from-sql/describe.ts'
import { overlapOf, type KeyColumn, type Overlap, type Profile } from './profile.ts'
import { fieldOf, sameAbout } from './words.ts'

export interface Pair {
  left: Profile
  right: Profile
  /** How much the names of the tables say the same, from 0 to 1. */
  names: number
  /** The same of their columns. */
  columns: number
}
/** From here on a pair is worth a question to the databases. */
const ALIKE = 0.5
/** Columns that nearly every table has, so that they tell nothing. */
const COMMON_FIELDS: ReadonlySet<string> = new Set(['created', 'changed', 'day', 'status', 'kind', 'language', 'name', 'amount', 'currency', 'unit', 'quantity', 'begins', 'ends'])
/** In a source with thousands of tables so many of them are looked at for one word. */
const MOST_FOR_A_SIGN = 60
/** So many telling columns in common are enough. */
const ENOUGH_COLUMNS = 3

const fieldsOf = (profile: Profile): Set<string> => new Set(profile.table.columns.flatMap(({ name }) => { const field = fieldOf(name); return field === null || COMMON_FIELDS.has(field) ? [] : [field] }))

/** The pairs for which the names of tables or columns speak, the most likely ones first. */
export function pairsByName(left: readonly Profile[], right: readonly Profile[]): Pair[] {
  // a source can have thousands of tables, so each one only meets those with a word of its own
  const signsOf = ({ about }: Profile): string[] => [...about.things.map((group) => `thing ${group}`), ...about.words.filter((word) => word.length > 2).map((word) => `word ${word.replace(/(?:e?s|en)$/, '')}`)]
  const bySign = new Map<string, Set<Profile>>()
  const add = (sign: string, profile: Profile) => { const some = bySign.get(sign) ?? new Set<Profile>(); if (some.size < MOST_FOR_A_SIGN) bySign.set(sign, some.add(profile)) }
  const fields = new Map([...left, ...right].map((profile) => [profile, fieldsOf(profile)]))
  const pairSigns = (profile: Profile): string[] => { const own = [...fields.get(profile)!].sort(); return own.flatMap((one, at) => own.slice(at + 1).map((two) => `fields ${one} ${two}`)) }
  // the ones that others name and that have most rows first, when there are too many with one sign
  for (const profile of right.toSorted((a, b) => isTaken(a) - isTaken(b) || b.namedBy - a.namedBy || (b.table.rows.count ?? 0) - (a.table.rows.count ?? 0))) for (const sign of [...signsOf(profile), ...pairSigns(profile)]) add(sign, profile)
  return left.flatMap((one) => {
    const near = new Set([...signsOf(one), ...pairSigns(one)].flatMap((sign) => [...(bySign.get(sign) ?? [])]))
    return [...near].flatMap((other): Pair[] => {
      const shared = [...fields.get(one)!].filter((field) => fields.get(other)!.has(field)).length
      const columns = Math.min(1, shared / (ENOUGH_COLUMNS + 1))
      const names = sameAbout(one.about, other.about)
      return names >= ALIKE || (names >= 0.1 && shared >= ENOUGH_COLUMNS) ? [{ left: one, right: other, names, columns }] : []
    })
  }).sort((a, b) => worthOf(b) - worthOf(a))
}
const isTaken = ({ about }: Profile): number => (about.notReal === null ? 0 : 0.2)
const worthOf = ({ left, right, names, columns }: Pair): number => names + 0.5 * columns + 0.05 * Math.min(4, left.namedBy + right.namedBy) - isTaken(left) - isTaken(right)

/** Numbers that only count up are in every table. From such a share on, their keys alone say nothing. */
const DENSE = 0.3
/** So many of the keys have to meet when no name speaks for it. */
const MOST_MEET = 0.3

/** The pairs for which only their keys speak. */
export function pairsByKeys(left: readonly Profile[], right: readonly Profile[], known: readonly Pair[]): Pair[] {
  const have = new Set(known.map(({ left: one, right: two }) => `${placeOf(one.table)}\0${placeOf(two.table)}`))
  const telling = (profiles: readonly Profile[]) => profiles.flatMap((profile) => profile.keys.filter((key) => (overlapOf(key, key)?.byChance ?? 1) < DENSE).map((key) => ({ profile, key })))
  const others = telling(right)
  return telling(left).flatMap(({ profile, key }) => others.flatMap(({ profile: other, key: theirs }): Pair[] => {
    const both = `${placeOf(profile.table)}\0${placeOf(other.table)}`
    if (have.has(both)) return []
    const overlap = overlapOf(key, theirs)
    if (overlap === null || overlap.share < MOST_MEET || overlap.byChance > DENSE) return []
    have.add(both)
    return [{ left: profile, right: other, names: sameAbout(profile.about, other.about), columns: 0 }]
  }))
}

export interface KeyPair { left: KeyColumn; right: KeyColumn; overlap: Overlap | null }
/** Two columns that are tried with every key rule, for each pair of tables. */
const MOST_TRIES = 3
/** The keys of two tables that could meet, the most likely ones first. */
export function keysToTry({ left, right }: Pair): KeyPair[] {
  const worth = ({ left: one, right: two, overlap }: KeyPair) => (overlap === null ? 0.3 : overlap.share - 0.5 * overlap.byChance) + 0.1 * sameEnd(one, two) + 0.05 * (isPrimary(one) + isPrimary(two))
  return left.keys.flatMap((one) => right.keys.map((two) => ({ left: one, right: two, overlap: overlapOf(one, two) })))
    .filter(({ overlap }) => overlap === null || overlap.share >= SOME_MEET).sort((a, b) => worth(b) - worth(a)).slice(0, MOST_TRIES)
}
const SOME_MEET = 0.1
const isPrimary = ({ place: { table, columns } }: KeyColumn): number => (table.primaryKey?.join('\0') === columns.join('\0') ? 1 : 0)
const sameEnd = (one: KeyColumn, two: KeyColumn): number => (one.place.columns.length === two.place.columns.length ? 1 : 0)
