/**
 * How sure it is that two tables hold the same things: a number between 0 and 1, what speaks for it and what speaks against it.
 *
 * The weights were set by measuring: on the made-up company and on hundreds of made-up worlds with other names, keys and traps (`__tests__/worlds.ts`), so that of the
 * proposals with 0.9 and more at most one in a hundred is wrong.
 */
import type { TableDescription } from '../from-sql/describe.ts'
import type { Meeting } from './meet.ts'
import type { Pair } from './pairs.ts'
import type { Profile } from './profile.ts'
import type { SameRows } from './same-rows.ts'
import { pointsTo } from './words.ts'

export type MetKeys = Extract<Meeting, { ok: true }>
/** The day on which the newest row of a table came, and the day of the last change, where a column tells it. */
export interface Newest { row: string | null; change: string | null }
export interface Evidence {
  pair: Pair
  meeting: MetKeys
  /** What the rows with the same key say, or null when nobody could look. */
  rows: SameRows | null
  newest: { left: Newest; right: Newest }
  /** The columns that were compared as keys. */
  keys: { left: readonly string[]; right: readonly string[] }
}

export type For =
  | { sign: 'names' | 'columns' }
  /** Both tables have a number of the same thing as their own key, whatever the tables are called: `RUECKNR` and `RETURN_NO`. */
  | { sign: 'key_names' }
  | { sign: 'keys'; share: number }
  | { sign: 'rows'; fields: number }
export type Against =
  /** The same keys would meet by accident. */
  | { sign: 'by_chance'; share: number }
  /** So few keys met that it says little. */
  | { sign: 'few_keys'; keys: number }
  /** Many keys of the smaller side have no partner. */
  | { sign: 'many_alone'; share: number }
  /** Rows with the same key say something else in each column that was compared. */
  | { sign: 'other_rows' }
  /** Nothing in the rows could be compared. */
  | { sign: 'not_compared' }
  /** Columns with the same meaning that say something else. */
  | { sign: 'fields_differ'; fields: { left: string; right: string }[] }
  | { sign: 'other_names' }
  /** A word in the name: `test`, `old`, `export`. */
  | { sign: 'name_warns'; side: 'left' | 'right'; word: string }
  /** Nothing has changed there since that day, and the other side goes on. */
  | { sign: 'not_looked_after'; side: 'left' | 'right'; since: string }
  /** A view in which each row says the same as the other source: it may show the other source. */
  | { sign: 'maybe_a_view_of_it'; side: 'left' | 'right' }
  | { sign: 'only_a_part'; side: 'left' | 'right' }
  /** Each of its rows belongs to one of another table of the same source, which is where the things are. */
  | { sign: 'belongs_to'; side: 'left' | 'right'; table: string }
  /** The column that was taken for its key is called after another thing: the order number of a parcel leads to the order, and the parcel is none. */
  | { sign: 'names_another'; side: 'left' | 'right'; column: string }
  /** A model that was asked (`with-model.ts`) does not hold it for the same, does not know, or takes another table of the same source for the real one. */
  | { sign: 'model_says_no' | 'model_not_sure' }
  | { sign: 'model_prefers'; table: string }

export interface Judged { sure: number; reasons: For[]; against: Against[] }

/** Under this a pair is no proposal. It is listed with what speaks against it. */
export const LEAST_SURE = 0.3
/** Days without a change after which a table counts as left alone, when the other one goes on. */
const LEFT_ALONE = 90
const FEW = 20
/** The rows are the same things, and it can still be the wrong table for them: a copy, a test. Then a person has to look, however well everything fits. */
export const WITH_A_WARNING = 0.5
const MUCH_BY_CHANCE = 0.3
const daysBetween = (one: string, two: string): number => (Date.parse(two) - Date.parse(one)) / 86_400_000
const later = (one: string | null, two: string | null): string | null => (one === null || (two !== null && two > one) ? two : one)
/**
 * The day since which nothing has happened there, although the other table goes on. Old rows are no sign of it when the other side only says that somebody changed one: then
 * nobody knows whether they were changed here too.
 */
export function leftAloneSince(own: Newest, other: Newest): string | null {
  const last = later(own.row, own.change)
  const there = own.change === null ? other.row : later(other.row, other.change)
  return last !== null && there !== null && daysBetween(last, there) > LEFT_ALONE ? last : null
}

/** The share of keys with a partner, seen from the side that has fewer without one. */
export function shareThatMeets({ proof: { lead, other } }: MetKeys): number {
  const shareOf = (side: typeof lead, there: typeof lead) => (there.partOf !== undefined || side.looked === 0 ? 0 : (side.one + side.several) / side.looked)
  return Math.max(shareOf(lead, other), shareOf(other, lead))
}

/** The column of this key that is called after another thing than its table, or that leads to another table of its source. Null when it is a number of its own. */
export function namesAnother({ about, table }: Profile, key: readonly string[]): string | null {
  if (isOwnKey(table, key)) return null
  return key.find((column) => {
    const groups = pointsTo(column)
    return (about.things.length > 0 && groups.length > 0 && !groups.some((group) => about.things.includes(group))) || (key.length === 1 && table.foreignKeys.some(({ columns }) => columns.length === 1 && columns[0] === column))
  }) ?? null
}
const isOwnKey = ({ primaryKey }: TableDescription, key: readonly string[]): boolean => primaryKey?.join('\0') === key.join('\0')

export function judge({ pair: { left, right, names, columns }, meeting, rows, newest, keys }: Evidence): Judged {
  const [reasons, against]: [For[], Against[]] = [[], []]
  let [weight, most] = [-2.2, 1]
  const add = (by: number) => { weight += by }
  const atMost = (limit: number) => { most = Math.min(most, limit) }

  if (names >= 0.9) { reasons.push({ sign: 'names' }); add(2.2) } else if (names >= 0.5) { reasons.push({ sign: 'names' }); add(1) } else if (names < 0.3) { against.push({ sign: 'other_names' }); add(-1.5) }
  const [mine, theirs] = [keys.left, keys.right].map((key) => key.flatMap(pointsTo)) as [number[], number[]]
  if (isOwnKey(left.table, keys.left) && isOwnKey(right.table, keys.right) && mine.some((group) => theirs.includes(group))) { reasons.push({ sign: 'key_names' }); if (names < 0.9) add(1.5) }
  if (columns >= 0.75) { reasons.push({ sign: 'columns' }); add(0.4) }

  const share = shareThatMeets(meeting)
  const [met, byChance] = [meeting.proof.lead.one + meeting.proof.lead.several, meeting.byChance]
  reasons.push({ sign: 'keys', share })
  add(2.5 * Math.max(0, share - byChance))
  if (byChance >= MUCH_BY_CHANCE) { against.push({ sign: 'by_chance', share: byChance }); add(-0.8 * byChance) }
  if (met < FEW) { against.push({ sign: 'few_keys', keys: met }); add(-1.2) }
  if (share < 0.7) { against.push({ sign: 'many_alone', share: 1 - share }); add(-0.8) }

  if (rows === null || !rows.compared) { against.push({ sign: 'not_compared' }); add(-0.3) } else if (rows.fields.length === 0) { against.push({ sign: 'other_rows' }); add(rows.compared === 'same_names' ? -6 : -2.5) } else {
    reasons.push({ sign: 'rows', fields: rows.fields.length })
    const telling = rows.fields.filter(({ how }) => how === 'same').reduce((sum, { same, rows: all, byChance: anyway }) => sum + Math.max(0, same / all - anyway), 0)
    add(Math.min(4.5, 2.4 * telling) - 1)
  }
  if (rows && rows.fields.length > 0 && rows.differ.length > 0) { against.push({ sign: 'fields_differ', fields: rows.differ.map(({ lead, other }) => ({ left: lead, right: other })) }); add(-0.5 * Math.min(4, rows.differ.length)) }

  for (const [side, { about, table, belongsTo }] of [['left', left], ['right', right]] as const) {
    if (about.notReal !== null) { against.push({ sign: 'name_warns', side, word: about.notReal }); add(-1.5); atMost(WITH_A_WARNING) }
    const [own, other] = side === 'left' ? [newest.left, newest.right] : [newest.right, newest.left]
    const since = leftAloneSince(own, other)
    if (since !== null) { against.push({ sign: 'not_looked_after', side, since }); add(-1.5); atMost(WITH_A_WARNING) }
    if (table.kind === 'view' && rows?.fields.length && rows.fields.every(({ same, rows: all }) => same === all) && share === 1) { against.push({ sign: 'maybe_a_view_of_it', side }); atMost(WITH_A_WARNING) }
    const another = namesAnother(side === 'left' ? left : right, keys[side])
    if (another !== null) { against.push({ sign: 'names_another', side, column: another }); add(-2) }
    if (belongsTo !== null) { against.push({ sign: 'belongs_to', side, table: belongsTo }); add(-1.5); atMost(WITH_A_WARNING) }
    const count = side === 'left' ? meeting.proof.lead : meeting.proof.other
    if (count.partOf !== undefined) against.push({ sign: 'only_a_part', side })
  }
  return { sure: Math.round(100 * Math.min(most, 1 / (1 + Math.exp(-weight)))) / 100, reasons, against }
}
