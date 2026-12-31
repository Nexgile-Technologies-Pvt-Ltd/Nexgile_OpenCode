/**
 * What stands on the card of a table, whether a package describes it or a program has just looked at it: its fields in words. In a database of documents a
 * collection and the lists in its documents are tables of their own, and one card holds them all.
 */
import type { Answer } from '../api/client.ts'

export type Named = Answer<'connections.questions'>['tables'][number]
export type Described = Answer<'connections.questions.table'>['tables'][number]
export type Drafted = NonNullable<Answer<'connections.questions.draft'>['seen']>

/** `missing`: so many documents have no such field. `other`: in so many it holds something of another kind. `never`: no question ever touches it. */
export type Note = { is: 'missing'; count: number } | { is: 'other'; kind: string; count: number } | { is: 'never' } | { is: 'personal' }

export interface FieldOfTable {
  /** Its place in the table or in the documents: `customer.name`, `lines[].sku`. */
  column: string
  title: string | null
  description: string | null
  currency: string | null
  /** `text`, `amount`, … as in the texts `asking.kind`. */
  kind: string
  notes: Note[]
}
export interface TableInWords {
  id: string
  place: string
  title: string
  description: string | null
  fields: FieldOfTable[]
}
export interface Line extends FieldOfTable {
  /** The list itself, whose parts are the rows of a table: `lines[]`. */
  isList: boolean
  /** Of which table it is. */
  table: string
}

/** `shop.orders.lines[]` is a list in the documents of `shop.orders`. */
export const isListIn = (place: string, list: string): boolean => list.startsWith(`${place}.`) && list.endsWith('[]')

/** A collection with the lists in its documents, or a table alone. The first one is the collection itself, unless only its lists are here. */
export function together<Table extends { place: string }>(tables: readonly Table[]): Table[][] {
  const inOrder = [...tables].sort((a, b) => a.place.length - b.place.length || (a.place < b.place ? -1 : 1))
  const groups: Table[][] = []
  for (const table of inOrder) {
    // a collection can have a point in its name too, so the longest one that fits has it
    const around = groups.findLast(([first]) => isListIn(first!.place, table.place))
    if (around) around.push(table)
    else groups.push([table])
  }
  return groups.sort(([a], [b]) => (a!.place < b!.place ? -1 : a!.place > b!.place ? 1 : 0))
}

/** The fields of a collection, and below them each list with the fields of its parts. A list also has the fields around it, and those stand here only once. */
export function linesOf(tables: readonly TableInWords[]): Line[] {
  const [first] = tables
  const [shown, lines] = [new Set<string>(), [] as Line[]]
  for (const table of tables) {
    const list = table === first ? null : table.place.slice(first!.place.length + 1)
    const isOwn = ({ column }: FieldOfTable): boolean => list === null || column === list || column.startsWith(`${list}.`)
    const rest = table.fields.filter(({ column }) => !shown.has(column))
    const line = (field: FieldOfTable): Line => ({ ...field, isList: false, table: table.id })
    lines.push(...rest.filter((field) => !isOwn(field)).map(line))
    if (list !== null) lines.push({ column: list, title: table.title, description: table.description, currency: null, kind: 'list', notes: [], isList: true, table: table.id })
    lines.push(...rest.filter(isOwn).map(line))
    for (const { column } of rest) shown.add(column)
  }
  return lines
}

/** The kind of a field by its form in a package. */
export function kindOf({ type, format }: { type?: unknown; format?: unknown }): string {
  if (type === 'string') return format === 'decimal' ? 'amount' : format === 'date' ? 'day' : format === 'date-time' ? 'moment' : 'text'
  return type === 'integer' ? 'whole' : type === 'number' ? 'number' : type === 'boolean' ? 'yesNo' : type === 'array' ? 'list' : 'other'
}

export const described = ({ id, place, title, description, described: fields }: Described): TableInWords => ({
  id, place, title, description,
  fields: fields.map(({ column, title: own, description: more, currency, type, format, isPersonal, may }) => ({
    column, title: own, description: more, currency, kind: kindOf({ type, format }),
    notes: [...(isPersonal ? [{ is: 'personal' } as const] : []), ...(may === null ? [{ is: 'never' } as const] : [])],
  })),
})
