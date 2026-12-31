/**
 * Lists inside of documents, each of whose items is a row for whoever asks (KNW-6): `orders.lines[]` is the list `lines` in the documents of `orders`. A row has what
 * stands in its item, `lines[].sku`, and what stands above it in the document, such as its number.
 */
import type { ColumnDescription } from '@nexgile/agent-ontology/from-sql'
import { listsIn } from '@nexgile/agent-ontology/questions'
import { fieldsIn, type Declared } from './fields.ts'
import { at, type Doc, type Value } from './value.ts'

/** Lists in lists in lists: more of them nobody has in mind when they ask something. */
const DEEPEST = 3
const MOST_LISTS = 20
/** Of one list. A document can hold a hundred thousand items. */
const MOST_ITEMS = 1_000

/** Reads a field of a row by its place in the document. */
export type RowOfList = (column: string) => Value | undefined

/** The rows of a list: one for each item that holds something. One value where the others have a list is a list of one. */
export function* rowsOfList(document: Doc, list: string, most = Infinity): Generator<RowOfList> {
  const levels = listsIn(list)
  const reads = (items: readonly Value[]): RowOfList => (column) => {
    const level = levels.slice(0, items.length).findLastIndex((path) => column === path || column.startsWith(`${path}.`))
    const [from, rest] = level < 0 ? [document, column] : [items[level], column.slice(levels[level]!.length + 1)]
    return at(from, rest === '' ? [] : rest.split('.'))
  }
  let left = most
  function* below(items: readonly Value[]): Generator<RowOfList> {
    if (items.length === levels.length) return void (yield reads(items))
    const found = reads(items)(levels[items.length]!.slice(0, -2))
    for (const item of Array.isArray(found) ? found : [found]) {
      if (item === null || item === undefined) continue
      if (left <= 0) return
      if (items.length === levels.length - 1) left--
      yield* below([...items, item])
    }
  }
  yield* below([])
}

/** The lists whose items are documents, also those inside of other ones: `lines[]`, `lines[].serials[]`. */
export function listsOfDocuments(documents: readonly Doc[]): string[] {
  const found = new Set<string>()
  const look = (value: Value | undefined, place: string, depth: number): void => {
    if (value instanceof Map) {
      if (depth > DEEPEST * 2) return
      for (const [name, inside] of value) if (name !== '' && !name.includes('.') && !name.startsWith('$')) look(inside, place === '' ? name : `${place}.${name}`, depth + 1)
      return
    }
    if (!Array.isArray(value)) return
    const own = `${place}[]`
    const items = value.slice(0, MOST_ITEMS).filter((item) => item instanceof Map)
    if (items.length === 0 || listsIn(own).length > DEEPEST) return
    if (found.size < MOST_LISTS) found.add(own)
    for (const item of items) look(item, own, depth + 1)
  }
  for (const document of documents) look(document, '', 0)
  return [...found].sort()
}

/** What the rows of a list have: first the fields above it, then those of its items. A field with a list of its own is another table, and none of these. */
export function fieldsOfList(documents: readonly Doc[], list: string, declared: Declared): { columns: ColumnDescription[]; rows: number } {
  const isSingle = ({ kind }: ColumnDescription): boolean => kind !== 'list' && kind !== 'json'
  const columns = fieldsIn(documents, new Map([...declared].filter(([place]) => !place.startsWith(`${list.slice(0, list.indexOf('['))}`)))).filter(isSingle)
  let rows = 0
  for (const level of listsIn(list)) {
    const all = documents.flatMap((document) => [...rowsOfList(document, level, MOST_ITEMS)].map((row) => row(level)!))
    rows = all.length
    const inside = all.filter((item): item is Doc => item instanceof Map)
    if (inside.length > 0) columns.push(...fieldsIn(inside).filter(isSingle).map((column) => ({ ...column, name: `${level}.${column.name}` })))
    if (inside.length < all.length) columns.push(...fieldsIn(all.filter((item) => !(item instanceof Map)).map((item): Doc => new Map([['item', item]]))).filter(isSingle).map((column) => ({ ...column, name: level })))
  }
  return { columns, rows }
}
