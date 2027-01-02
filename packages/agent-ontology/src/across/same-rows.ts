/**
 * Whether the rows that have the same key are the same thing. Numbers meet by accident: customers and suppliers that are both counted from 1000 on have all their keys in common,
 * and nothing else. So the other columns of some of these rows are put beside each other: are the names, towns and days the same too, and more often than in rows that have
 * nothing to do with each other?
 *
 * What the rows hold is here as marks only (`marks.ts`).
 */
import type { ColumnDescription, TableDescription } from '../from-sql/describe.ts'
import type { KeyRow } from './keys.ts'
import { isSame, isSameText, markOf, type Mark } from './marks.ts'
import { keyBy, type SideRule } from './rule.ts'
import { sameField } from './words.ts'

/** Columns of one table that are compared, the ones with a known name first. */
const MOST_COLUMNS = 40
/** From fewer rows with a value on both sides nobody can tell. */
const ENOUGH_ROWS = 10
/** So much more often than by accident two columns have to say the same. */
export const SAYS_THE_SAME = 0.3
/** Of the rows that are not the same anyway, so many have to have the word that usually stands for the other one. */
const STANDS_FOR = 0.6
/** A list of few words that both sides write in their own way: `North` and `1`. */
const FEW_WORDS = 30

export interface FieldPair {
  lead: string
  other: string
  /** Rows with a value on both sides, and how many of them say the same. */
  rows: number
  same: number
  /** So many of them have most of the words in common and not all, as `info@lamp.test` and `office@lamp.test`. */
  nearly: number
  /** The share of rows that say the same although they do not belong together. */
  byChance: number
  /** `words`: each value of the one side stands for one of the other, as `North` for `1`. */
  how: 'same' | 'words'
}
export interface SameRows {
  /** Rows that were put beside each other. */
  rows: number
  /** Columns that say the same, each one once. */
  fields: FieldPair[]
  /** Columns with one meaning by their names that say something else. */
  differ: FieldPair[]
  /** What was compared: columns whose names mean the same, or only others, or nothing. Without any, nothing speaks for it and nothing against it. */
  compared: 'same_names' | 'others' | null
}

/** The columns of a table that are worth a comparison: no key, no long text, no picture. */
export function columnsToCompare(table: TableDescription, key: readonly string[], others: readonly ColumnDescription[]): string[] {
  const fits = table.columns.filter(({ name, kind, maxLength, notAsked }) => !notAsked && !key.includes(name) && ['text', 'integer', 'decimal', 'date', 'moment', 'uuid'].includes(kind) && (maxLength === undefined || maxLength <= 1_000))
  const known = (name: string) => Math.max(0, ...others.map((other) => sameField(name, other.name)))
  return (fits.length <= MOST_COLUMNS ? fits : fits.map((column) => ({ column, known: known(column.name) })).sort((left, right) => right.known - left.known).slice(0, MOST_COLUMNS).map(({ column }) => column)).map(({ name }) => name)
}

/** Each column beside each column, for the rows with the same common key. */
export function compareRows(lead: { columns: readonly string[]; rule: SideRule; rows: readonly KeyRow[] }, other: { columns: readonly string[]; rule: SideRule; rows: readonly KeyRow[] }): SameRows {
  const there = new Map<string, KeyRow>()
  for (const row of other.rows) { const key = keyBy(other.rule, row.key); if (key !== null && !there.has(key)) there.set(key, row) }
  const seen = new Set<string>()
  const pairs = lead.rows.flatMap((row) => { const key = keyBy(lead.rule, row.key); const partner = key === null || seen.has(key) ? undefined : there.get(key); if (key === null || !partner) return []; seen.add(key); return [{ key, lead: row, other: partner }] })
  const keyMarks = pairs.map(({ key, lead: one, other: two }) => [key, ...one.key, ...two.key].flatMap((text) => markOf(text) ?? []))
  const columnOf = (rows: readonly { key: string; lead: KeyRow; other: KeyRow }[], side: 'lead' | 'other', at: number) => {
    const values = rows.map((row) => row[side].values[at] ?? null)
    // a second column with the number itself says nothing that the key did not say
    const isKey = values.filter((value, index) => value !== null && keyMarks[index]!.some((key) => isSame(key, value) || (key.digits !== undefined && key.digits === value.digits))).length
    return { values, isKey: isKey > 0.5 * rows.length }
  }
  const [left, right] = [lead.columns.map((_, at) => columnOf(pairs, 'lead', at)), other.columns.map((_, at) => columnOf(pairs, 'other', at))]

  const found: (FieldPair & { named: number; lift: number })[] = []
  let compared: SameRows['compared'] = null
  for (const [at, one] of left.entries()) for (const [to, two] of right.entries()) {
    if (one.isKey || two.isKey) continue
    const filled = pairs.flatMap((_, index) => { const [a, b] = [one.values[index], two.values[index]]; return a && b ? [[a, b] as const] : [] })
    if (filled.length < ENOUGH_ROWS) continue
    const named = sameField(lead.columns[at]!, other.columns[to]!)
    const size = filled.length
    const shareOf = (shift: number) => filled.filter(([a], index) => isSame(a, filled[(index + shift) % size]![1])).length / size
    const [same, byChance] = [shareOf(0), (shareOf(1) + shareOf(Math.floor(size / 2))) / 2]
    // a column that says the same in every row can say nothing
const [mine, theirs] = [variety(filled.map(([a]) => a)), variety(filled.map(([, b]) => b))]
    if (named >= 0.5 && Math.min(mine, theirs) > 1 / size) compared = 'same_names'
    else if (Math.min(mine, theirs) >= 0.3) compared ??= 'others'
    const pair = { lead: lead.columns[at]!, other: other.columns[to]!, rows: size, named }
    const nearly = filled.filter(([a, b]) => isSame(a, b) && !isSameText(a, b)).length
    found.push({ ...pair, same: Math.round(same * size), nearly, byChance, how: 'same', lift: same - byChance })
    const words = same - byChance < SAYS_THE_SAME ? wordsOfBoth(filled) : null
    const stands = words ? (words.same - words.byChance) / (1 - words.byChance) : 0
    if (words && stands >= STANDS_FOR) found.push({ ...pair, same: Math.round(words.same * size), nearly: 0, byChance: words.byChance, how: 'words', lift: 0.5 * stands })
  }

  const [taken, fields] = [new Set<string>(), [] as FieldPair[]]
  const plain = ({ lead: from, other: to, rows, same, nearly, byChance, how }: FieldPair): FieldPair => ({ lead: from, other: to, rows, same, nearly, byChance, how })
  for (const one of found.filter(({ lift }) => lift >= SAYS_THE_SAME).sort((a, b) => b.lift + b.named * 0.3 - (a.lift + a.named * 0.3))) {
    const names = [`lead ${one.lead}`, `other ${one.other}`]
    if (names.some((name) => taken.has(name))) continue
    for (const name of names) taken.add(name)
    fields.push(plain(one))
  }
  const differ = found.filter(({ how, named, lift, lead: from, other: to, rows, same }) => how === 'same' && named === 1 && lift < 0.1 && same < 0.5 * rows && !taken.has(`lead ${from}`) && !taken.has(`other ${to}`)).map(plain)
  return { rows: pairs.length, fields, differ, compared }
}

/** The share of different values among these. */
const variety = (marks: readonly Mark[]): number => new Set(marks.map(({ text }) => text)).size / marks.length

/** Two lists of few words: how often the word of the one side is the one that usually stands beside it, and how often anyway. */
function wordsOfBoth(pairs: readonly (readonly [Mark, Mark])[]): { same: number; byChance: number } | null {
  const [left, right] = [new Map<number, Map<number, number>>(), new Map<number, number>()]
  for (const [{ text: a }, { text: b }] of pairs) {
    const beside = left.get(a) ?? new Map<number, number>()
    left.set(a, beside.set(b, (beside.get(b) ?? 0) + 1))
    right.set(b, (right.get(b) ?? 0) + 1)
  }
  if (pairs.length < 3 * ENOUGH_ROWS || left.size < 2 || right.size < 2 || left.size > FEW_WORDS || right.size > FEW_WORDS || left.size * 4 > pairs.length) return null
  const usual = [...left.values()].reduce((sum, beside) => sum + Math.max(...beside.values()), 0)
  return { same: usual / pairs.length, byChance: Math.max(...right.values()) / pairs.length }
}
