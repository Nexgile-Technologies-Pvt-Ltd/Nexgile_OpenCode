/** The columns of a table on which the answer to a question rests: those that a test needs when it makes up rows for that table (docs/agents/tests.md, "The rows that have to come back"). */
import { isObjectLink } from '../schema/index.ts'
import { type MapEntries, queryName } from './askable.ts'

export interface AskedOnce {
  query: string
  /** The numbers of the company and the tables that stand in it, by their ids. */
  numbers: readonly string[]
  tables: readonly string[]
}

const wordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}_][\p{L}\p{N}_]*/gu) ?? []
const own = <T>(all: Readonly<Record<string, T>>, id: string): T | undefined => (Object.hasOwn(all, id) ? all[id] : undefined)

/** In the order of the table: its key, what the question and its numbers name, what links it to the other tables, and what says who sees which row. */
export function columnsFor({ objects, numbers, links }: Pick<MapEntries, 'objects' | 'numbers' | 'links'>, id: string, asked: AskedOnce): string[] {
  const object = own(objects, id)
  if (!object) return []
  const named = new Set([...object.key, ...wordsOf(asked.query), ...(object.questions?.rows ?? []).flatMap(({ where }) => wordsOf(where ?? ''))])
  for (const number of asked.numbers.flatMap((one) => own(numbers, one) ?? [])) {
    if (number.object === id) for (const word of [...wordsOf(number.formula), ...wordsOf(number.where ?? ''), ...(number.day ? [number.day] : [])]) named.add(word)
  }
  for (const { from, to, when } of Object.values(links).filter(isObjectLink)) {
    if (!asked.tables.includes(from.object) || !asked.tables.includes(to.object)) continue
    if (from.object === id) for (const field of [...from.fields, ...(when ? [when.field] : [])]) named.add(field)
    if (to.object === id) for (const field of to.fields) named.add(field)
  }
  return Object.keys(object.fields).filter((name) => named.has(name) || named.has(name.toLowerCase()) || named.has(queryName(name)))
}
