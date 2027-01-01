/**
 * Every filter of a list (#2215): what stays of the whole list when somebody asks for a part of it. A filter is a question to the database, or a piece of a program, and what it lets
 * through is compared here with what stands in the rows themselves. Only for tests.
 */
import { lookedFor } from '@nexgile/agent-spec/signs'

type Json = Record<string, any>
/** Whether a row stays when somebody asks for this value. */
type Fits = (row: Json, value: string) => boolean
interface InParts { each: string; values?: readonly string[]; is: Fits }
/** What can be asked of a list, and what has to come. */
export interface AskedList {
  /** What the whole list needs, where a route leaves something out by itself. Several: a route gives one part or the other, and each row of a part has what `is` says. */
  whole?: Record<string, string> | InParts
  /** Each filter, by the name of its parameter. `values`: those to ask for, where the route takes any text; without it, each that the route names. */
  fits: Record<string, Fits | { values: (rows: readonly Json[]) => readonly string[]; fits: Fits }>
  /** What the search has to find: every text that a person sees in the row and the page says it looks in. `byWords`: every word, in any order. */
  finds?: { of: (row: Json) => ReadonlyArray<string | null | undefined>; byWords?: boolean; /** Where a search asks for more than that it stands in one of them. */ is?: (row: Json, search: string) => boolean }
  /** With a search, what fits best comes first: the rows are compared, and not their order. */
  bestFirst?: boolean
  /** The number beside the list is that of the whole area, whatever somebody looks for. */
  countsAll?: boolean
  /** Parameters that no row can answer for, each with the reason or with the test that looks at it. */
  not?: Readonly<Record<string, string>>
}
export interface ListToAsk {
  asked: AskedList
  /** The fields of its query, and which of them is the search. */
  fields: Readonly<Record<string, unknown>>
  search?: string
  /** Every page of the list with these parameters. `count`: how many the page says there are. */
  pages(query: Record<string, string>): Promise<Array<{ rows: Json[]; count: number | null }>>
}

const isInParts = (whole: AskedList['whole']): whole is InParts => typeof (whole as Partial<InParts> | undefined)?.is === 'function'
const valuesOf = (schema: unknown): string[] | null => {
  let def = (schema as { _zod?: { def: Json } } | undefined)?._zod?.def
  while (def && (def.innerType ?? def.in)) def = (def.innerType ?? def.in)._zod.def
  return def?.type === 'enum' ? (Object.values(def.entries) as string[]) : null
}
const PAGE = new Set(['after', 'before', 'cursor', 'offset', 'limit', 'language', 'separator', 'format', 'timeZone'])
/** The parameters of a list that are no place in it and no form of the answer. */
export const filtersIn = (fields: Readonly<Record<string, unknown>>): string[] => Object.keys(fields).filter((name) => !PAGE.has(name))
/** What does not fit together: a filter that nobody asks for here, and one that the list does not have. */
export function forgottenOf(id: string, { asked: { fits, finds, whole, not = {} }, fields, search = 'search' }: Omit<ListToAsk, 'pages'>): string[] {
  const known = new Set([...Object.keys(fits), ...Object.keys(not), ...(finds ? [search] : []), ...(isInParts(whole) ? [whole.each] : [])])
  const there = filtersIn(fields)
  return [...there.filter((name) => !known.has(name)).map((name) => `${id} has a new filter ${name}`), ...[...known].filter((name) => !there.includes(name)).map((name) => `${id} has no filter ${name}`)]
}

/** Values for a column, one after the other, by the number `n` of the row. */
export const pickIn = (values: readonly string[], n = 'n'): string => `(array[${values.map((one) => `'${one.replaceAll("'", "''")}'`).join(', ')}])[1 + (${n}) % ${values.length}]`

const words = (query: Record<string, string>): string => Object.entries(query).map(([name, value]) => `${name}=${value}`).join(' & ')

/** What goes wrong: a line for each question whose answer is not the rows that fit. `unseen`: values that say nothing here, because no row or each one fits. */
export async function wrongOfList(list: ListToAsk): Promise<{ wrong: string[]; asked: number; unseen: string[] }> {
  const { whole = {}, fits, finds, countsAll, bestFirst } = list.asked
  const search = list.search ?? 'search'
  const [wrong, unseen]: [string[], string[]] = [[], []]
  let asked = 0
  /** All rows of all pages, and the number that each page says there are. */
  const ask = async (query: Record<string, string>): Promise<Json[] | string> => {
    asked++
    try {
      const pages = await list.pages(query)
      const all = pages.flatMap(({ rows }) => rows)
      const counted = countsAll ? undefined : pages.find(({ count }) => count !== null && count !== all.length)
      if (counted) wrong.push(`${words(query)}: it says that there are ${counted.count}, and ${all.length} come.`)
      return all
    } catch (error) { return String(error) }
  }
  const line = (row: Json): string => JSON.stringify(row)
  const parts = isInParts(whole)
    ? (whole.values ?? valuesOf(list.fields[whole.each]) ?? []).map((value) => ({ query: { [whole.each]: value } as Record<string, string>, is: (row: Json) => whole.is(row, value) }))
    : [{ query: whole, is: () => true }]
  for (const part of parts) {
    const all = await ask(part.query)
    if (typeof all === 'string') { wrong.push(`${words(part.query)}: ${all.slice(0, 300)}`); continue }
    const strange = all.find((row) => !part.is(row))
    if (strange) wrong.push(`${words(part.query)}: this row does not belong there: ${line(strange).slice(0, 300)}`)
    if (all.length === 0) { unseen.push(`${words(part.query)}: none`); continue }
    const look = async (query: Record<string, string>, want: readonly Json[], says = true): Promise<void> => {
      if (says && (want.length === 0 || want.length === all.length)) unseen.push(`${words({ ...part.query, ...query })}: ${want.length === 0 ? 'none' : 'all'} of ${all.length}`)
      const got = await ask({ ...part.query, ...query })
      const name = words({ ...part.query, ...query })
      if (typeof got === 'string') return void wrong.push(`${name}: ${got.slice(0, 300)}`)
      const [there, here] = [new Set(got.map(line)), new Set(want.map(line))]
      const [lost, more] = [want.filter((row) => !there.has(line(row))), got.filter((row) => !here.has(line(row)))]
      if (lost.length + more.length > 0) wrong.push(`${name}: ${got.length} rows, and ${want.length} fit.${lost.length ? ` Not there: ${line(lost[0]!).slice(0, 300)}` : ''}${more.length ? ` Too much: ${line(more[0]!).slice(0, 300)}` : ''}`)
      else if (got.length !== want.length || (!(bestFirst && search in query) && got.some((row, at) => line(row) !== line(want[at]!)))) wrong.push(`${name}: the rows stand in another order, or twice.`)
    }
    const each = Object.entries(fits).map(([name, one]) => {
      const [values, is] = typeof one === 'function' ? [valuesOf(list.fields[name]) ?? [], one] : [one.values(all), one.fits]
      return { name, values: values.slice(0, 20), fits: is }
    })
    for (const { name, values, fits: is } of each) for (const value of values) await look({ [name]: value }, all.filter((row) => is(row, value)))
    for (const [at, a] of each.entries()) for (const b of each.slice(at + 1)) if (b.name !== 'days') for (const x of a.values.slice(0, 3)) for (const y of b.values.slice(0, 3)) if (!(['from', 'since'].includes(a.name) && ['to', 'until'].includes(b.name) && x > y)) await look({ [a.name]: x, [b.name]: y }, all.filter((row) => a.fits(row, x) && b.fits(row, y)), false)
    if (finds) {
      const texts = (row: Json): string[] => finds.of(row).filter((one): one is string => typeof one === 'string' && one.trim() !== '').map(lookedFor)
      const found = (text: string) => (row: Json): boolean => finds.is?.(row, text) ?? (finds.byWords ? lookedFor(text).split(/\s+/).every((word) => texts(row).join('\n').includes(word)) : texts(row).some((one) => one.includes(lookedFor(text))))
      const searches = new Set<string>()
      for (let field = 0; field < 8; field++) {
        const there = [...new Set(all.map((row) => finds.of(row)[field]).filter((one): one is string => typeof one === 'string' && one.trim().length > 1))]
        for (const text of new Set([there[0], there.at(-1)])) if (text) for (const one of [text, text.toUpperCase(), text.slice(Math.floor(text.length / 3), Math.floor(text.length / 3) + 5), lookedFor(text).slice(0, 12)]) if (one.trim() !== '') searches.add(one.trim().slice(0, 200))
      }
      for (const text of [...searches, 'nobody has this', '%', '_', '.*']) await look({ [search]: text }, all.filter(found(text)), false)
      for (const { name, values, fits: is } of each) for (const value of values.slice(0, 2)) for (const text of [...searches].slice(0, 2)) await look({ [name]: value, [search]: text }, all.filter((row) => is(row, value) && found(text)(row)), false)
    }
  }
  return { wrong, asked, unseen }
}
