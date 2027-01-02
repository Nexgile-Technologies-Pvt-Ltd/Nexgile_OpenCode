/** How the lists of Specs say what each of their filters has to show, and how rows of every kind are made (#2512). */
import { type AskedList, pickIn } from '@nexgile/agent-runtime/testing'
import { folded } from '../../text-search/looked-for.ts'
import type { FilledSpecs, Json } from './filled-lists.ts'

export type Filled = Pick<FilledSpecs, 'c' | 'at'>

/** Every n-th row of a table becomes another one: `n` counts them, by `by`. */
export const spread = (table: string, by: string, set: string, where = 'true'): string => `update ${table} t set ${set} from (select ctid as row, row_number() over (order by ${by}) as n from ${table} where ${where}) x where t.ctid = x.row`
export const day = (days: string): string => `(current_date + (${days})::int)`
export const ago = (hours: string): string => `date_trunc('milliseconds', now()) - (${hours}) * interval '1 hour'`
export const NAMES = ['Anna Groß', 'Søren Łukasz', 'Maeve O’Connor', 'Zoë Kowalska', 'Hans Müller–Lüdenscheidt', 'İpek Yılmaz', '50 % _x\\y']
export const THINGS = ['Größen der „Nordwind“', 'Übergabe Łódź', 'Réclamations', 'Køb og salg', 'D’accord – oui', 'Returns 100% *', 'Plain words']
export const thing = (n = 'n'): string => `${pickIn(THINGS, n)} || ' ' || (${n})`

// ── what each filter is asked for, and which rows fit ────────────────────────

export const own = (field: string, values?: readonly string[]) => ({ values: (rows: readonly Json[]) => values ?? [...new Set(rows.map((row) => row[field]).filter((one) => one !== null && one !== undefined).map(String))].slice(0, 8), fits: (row: Json, value: string) => String(row[field]) === value })
/** Several values of one filter, with a comma between them: any of them. */
export const anyOf = (field: string, values: readonly string[]) => ({ values: () => [...values, values.slice(0, 2).join(',')], fits: (row: Json, value: string) => value.split(',').includes(String(row[field])) })
export const flag = (is: (row: Json) => boolean) => ({ values: () => ['true', 'false'], fits: (row: Json, value: string) => is(row) === (value === 'true') })
/** By the id that `of` reads, `none` where the list can be asked for those without one, and `me`. */
export const byId = (of: (row: Json) => string | null | undefined, { none = true, me }: { none?: boolean; me?: string } = {}) => ({
  values: (rows: readonly Json[]) => [...[...new Set(rows.map(of))].filter((id): id is string => typeof id === 'string').slice(0, 4), ...(none ? ['none'] : []), ...(me ? ['me'] : [])],
  fits: (row: Json, value: string) => (value === 'none' ? !of(row) : of(row) === (value === 'me' ? me : value)),
})
/** Every word, in any order, and a key or a number as people type it. */
export const byWords = (of: (row: Json) => ReadonlyArray<unknown>, { key }: { key?: (row: Json) => string } = {}) => {
  const texts = (row: Json) => of(row).filter((one): one is string => typeof one === 'string')
  return {
    of: (row: Json) => [...texts(row), ...(key ? [key(row)] : [])],
    is: (row: Json, search: string) => (key !== undefined && key(row).toLowerCase() === search.trim().toLowerCase()) || folded(search).split(/\s+/).every((word) => folded(texts(row).join('\n')).includes(word)),
  }
}
export const day10 = (time: string): string => time.slice(0, 10)

export interface AskedSpecs extends AskedList {
  /** Where the rows stand in the answer, if not in `items`. */
  rows?: string
  /** What of a row is not the same each time that it is read. */
  drop?: readonly string[]
  /** A page size other than 50. */
  limit?: number
  /** One parameter that is always sent. */
  always?: Record<string, string>
}
