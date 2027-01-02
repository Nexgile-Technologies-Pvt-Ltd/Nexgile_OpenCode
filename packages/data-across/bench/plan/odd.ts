/**
 * The same company with values on which programs stumble. They take the places of ordinary ones, in the rows and in the questions alike, so that a question chooses, groups, sorts and joins by them.
 */
import type { Row } from '../../src/join/index.ts'
import { dice, THREE_MAP } from './world.ts'

/** `plain`: no two of them are one word to a source that looks at neither capitals nor accents nor blanks at the end, none is a blank alone, and a surname begins with a capital as all others. */
export type OddKind = 'all' | 'plain' | 'large'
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
const WORDS: Readonly<Record<OddKind, Readonly<Record<string, string>>>> = { all: ALL, plain: PLAIN, large: {} }
/** As large as they can be so that the products and shares of these questions still have no more than 38 digits. */
const AMOUNTS = ['9999999.99', '-9999999.99', '9999999.98', '0', '-0.01']
const WHOLE = ['9999999', '-9999999', '0']
/** As large as somebody can write them into a column of 14 digits. */
const LARGE_AMOUNTS = ['999999999999.99', '-999999999999.99', '999999999999.98', '0', '-0.01']

/** `share`: of the amounts and numbers. Those by which rows are joined stay as they are. */
export function withOddValues(rows: Readonly<Record<string, readonly Row[]>>, seed: number, { kind = 'all', share = 0.15 }: { kind?: OddKind; share?: number } = {}): Record<string, Row[]> {
  const { chance, one } = dice(seed * 31)
  const keys = new Set(['id', 'no', 'pos', 'invoice_no', 'now_id'])
  return Object.fromEntries(Object.entries(rows).map(([id, all]) => {
    const fields = Object.entries(THREE_MAP.objects[id]!.fields) as Array<[string, { type: string; format?: string }]>
    return [id, all.map((row) => row.map((value, at) => {
      const [name, field] = fields[at] ?? ['', null]
      if (value === null || field === null || keys.has(name)) return value
      if (field.type === 'string' && field.format === undefined) return WORDS[kind][value] ?? value
      const others = field.type === 'integer' ? WHOLE : field.format === 'decimal' ? (kind === 'large' ? LARGE_AMOUNTS : AMOUNTS) : null
      return others && chance(share) ? one(others) : value
    }))]
  }))
}
export const oddQuestion = (text: string, kind: OddKind = 'all'): string => text.replace(/'((?:[^']|'')*)'/g, (whole, inside: string) => {
  const odd = WORDS[kind][inside.replaceAll("''", "'")]
  return odd === undefined ? whole : `'${odd.replaceAll("'", "''")}'`
})
