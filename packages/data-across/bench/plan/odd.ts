/**
 * The same company with values on which programs stumble. They take the places of ordinary ones, in the rows and in the questions alike, so that a question chooses, groups, sorts and joins by them.
 */
import type { Row } from '../../src/join/index.ts'
import { dice, THREE_MAP } from './world.ts'

/**
 * `plain`: no two of them are one word to a source that looks at neither capitals nor accents nor blanks at the end, none is a blank alone, and a surname begins with a capital as all others. `days`:
 * those for "without an end" and "nobody knows", where a calendar or a clock changed, and what programs write for a day when they keep a moment. `wide`: whole
 * numbers of 16 to 19 digits, which a program loses as soon as it takes one for a floating number, also as the key of a row, and amounts of 18 digits. `ways`: each region, state, material, language
 * and country is written in several ways, as in a system into which everybody types, so that most lists have to put some of their lines together.
 */
export type OddKind = 'all' | 'plain' | 'large' | 'days' | 'wide' | 'ways'
const ALL: Readonly<Record<string, string>> = {
  // regions
  North: '', South: ' ', west: 'e\u0301', West: '\u00e9', "L'Aquila": ' both ends ', a_b: 'a line\nand another', '100%': '\u{1F600} \u0645\u0631\u062d\u0628\u0627',
  // states and materials
  open: 'null', Open: 'NULL', closed: "'", waiting: '\\', Lamp: '"', lamp: 'a\ttab', Cable: 'x'.repeat(80), 'Tower light': 'two  blanks', Ärmel: '\u00c4rmel ',
  // surnames, by which tickets and contacts are joined
  Öz: '\u200bseen by nobody', Li: '', Weiß: '\u00a0',
}
const PLAIN: Readonly<Record<string, string>> = {
  South: '', North: '\u{1F600} \u0645\u0631\u062d\u0628\u0627', West: 'a line\nand another', "L'Aquila": ' a blank before', open: 'null', closed: "'", waiting: '\\', Lamp: '"', Cable: 'x'.repeat(80), 'Tower light': 'two  blanks', Öz: '\u200bseen by nobody', Li: 'A\ttab',
}
const DAYS_ASKED: Readonly<Record<string, string>> = { '2025-12-31': '9999-12-31', '2026-06-30': '1980-07-01', '2026-07-01': '2000-02-29', '2026-12-31': '1970-01-01', '2027-01-01': '1582-10-15', '1900-01-01': '0001-01-01' }
const WORDS: Readonly<Record<OddKind, Readonly<Record<string, string>>>> = { all: ALL, plain: PLAIN, large: {}, days: DAYS_ASKED, wide: {}, ways: {} }
const FAR_DAYS = [
  '9999-12-31', '9999-12-30', '0001-01-01', '0001-01-02', '1582-10-04', '1582-10-15', '1752-09-14', '1753-01-01', '1899-12-30', '1899-12-31', '1900-02-28', '1900-03-01', '1969-12-31', '1970-01-01', '1980-07-01',
  '2000-02-29', '2024-02-29', '2020-12-31', '2021-01-01', '2021-01-03', '2021-01-04', '2035-07-01', '2038-01-19', '2100-02-28', '2100-03-01', '4000-02-29',
]
/** Of UTC. Most of them are a midnight of Berlin or of New York, as a program keeps a birthday, or the day on which a contract ends. */
const FAR_TIMES = [
  '9999-12-31 00:00:00', '9999-12-31 12:00:00', '9999-12-31 23:59:59', '0001-01-01 00:00:00', '0001-01-01 12:00:00', '1899-12-30 12:00:00', '1969-12-31 23:59:59', '1970-01-01 00:00:00', '1965-12-31 23:00:00', '1966-01-01 05:00:00',
  '1980-06-30 22:00:00', '1980-07-01 04:00:00', '1993-06-30 22:00:00', '1993-07-01 04:00:00', '2000-02-28 23:00:00', '2024-02-29 05:00:00', '2035-06-30 22:00:00', '2035-07-01 04:00:00', '2038-01-19 03:14:08', '2099-12-30 23:00:00', '2099-12-31 05:00:00',
]
/** As large as they can be so that the products and shares of these questions still have no more than 38 digits. */
const AMOUNTS = ['9999999.99', '-9999999.99', '9999999.98', '0', '-0.01']
const WHOLE = ['9999999', '-9999999', '0']
/** To a floating number the first two are one, and so are the third and the fourth. */
const WIDE_WHOLE = ['9007199254740993', '9007199254740992', '-999999999999999999', '-999999999999999998', '4611686018427387904', '0']
/** The products of two of them, and of one with a number, still have no more than 38 digits, so almost no question may be refused for that. */
const WIDE_AMOUNTS = ['1234567890123456.71', '1234567890123456.72', '-1234567890123456.71', '9999999999999999.99', '0.01']
/** Two numbers of an invoice beside each other are one to a floating number too. */
const WIDE_KEYS = new Set(['no', 'invoice_no'])
const wideKey = (value: string): string => String(9_007_199_254_700_000n + BigInt(value))
/** Not the ones by which rows are joined: with another way of writing it, a row has no partner. */
const WRITTEN = new Set(['region', 'state', 'material', 'language', 'country'])
const WAYS: ReadonlyArray<(one: string) => string> = [(one) => one, (one) => one.toUpperCase(), (one) => one.toLowerCase(), (one) => one.toUpperCase(), (one) => `${one} `]
/** As large as somebody can write them into a column of 14 digits. */
const LARGE_AMOUNTS = ['999999999999.99', '-999999999999.99', '999999999999.98', '0', '-0.01']

/** `share`: of the amounts and numbers. Those by which rows are joined stay as they are. */
export function withOddValues(rows: Readonly<Record<string, readonly Row[]>>, seed: number, { kind = 'all', share = kind === 'days' ? 0.3 : 0.15, anyBlanks = true }: { kind?: OddKind; share?: number; /** Of `ways`: some have a blank at the end, which not every system keeps. */ anyBlanks?: boolean } = {}): Record<string, Row[]> {
  const { chance, one } = dice(seed * 31)
  const ways = anyBlanks ? WAYS : WAYS.slice(0, 4)
  const keys = new Set(['id', 'no', 'pos', 'invoice_no', 'now_id'])
  return Object.fromEntries(Object.entries(rows).map(([id, all]) => {
    const fields = Object.entries(THREE_MAP.objects[id]!.fields) as Array<[string, { type: string; format?: string }]>
    return [id, all.map((row) => row.map((value, at) => {
      const [name, field] = fields[at] ?? ['', null]
      if (kind === 'wide' && value !== null && WIDE_KEYS.has(name)) return wideKey(value)
      if (value === null || field === null || keys.has(name)) return value
      if (field.type === 'string' && field.format === undefined) return kind === 'ways' ? (WRITTEN.has(name) ? one(ways)(value) : value) : (WORDS[kind][value] ?? value)
      if (kind === 'days') { const far = field.format === 'date' ? FAR_DAYS : field.format === 'date-time' ? FAR_TIMES : null; return far && chance(share) ? one(far) : value }
      const others = field.type === 'integer' ? (kind === 'wide' ? WIDE_WHOLE : WHOLE) : field.format === 'decimal' ? (kind === 'wide' ? WIDE_AMOUNTS : kind === 'large' ? LARGE_AMOUNTS : AMOUNTS) : null
      return others && chance(share) ? one(others) : value
    }))]
  }))
}
export const oddQuestion = (text: string, kind: OddKind = 'all'): string => text.replace(/'((?:[^']|'')*)'/g, (whole, inside: string) => {
  const odd = WORDS[kind][inside.replaceAll("''", "'")]
  return odd === undefined ? whole : `'${odd.replaceAll("'", "''")}'`
})
