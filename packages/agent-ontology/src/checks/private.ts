/**
 * Which fields say something about a person: those that a person has marked, those whose names say it, and those that a link compares with one
 * of them. `boss` is no word for anything personal, but when it holds the address of a colleague, its values are addresses.
 */
import type { EntryContent } from '../entry/entry.ts'
import { columnOf, type TableDescription } from '../from-sql/describe.ts'
import { looksPersonal } from '../from-sql/personal.ts'
import { fieldsAt, namesIn, objectOfSide, sideOf } from './look.ts'

/** The same objects, with the mark `personal` on every such field. `tableOf`: the table of an object, when somebody could look at it. */
export function withPersonalMarks(objects: ReadonlyMap<string, EntryContent>, links: readonly EntryContent[], tableOf: (id: string) => TableDescription | null): Map<string, EntryContent> {
  const marks = new Map<string, Set<string>>()
  for (const [id, object] of objects) {
    const table = tableOf(id)
    marks.set(id, new Set(fieldsAt(object).filter(({ personal, column }) => personal || (table !== null && looksPersonal(table, columnOf(table, column) ?? { name: column }))).map(({ field }) => field)))
  }
  // a mark can go through several links, and each round takes it at least one further
  for (let isNew = true; isNew;) {
    isNew = false
    for (const link of links) {
      const [from, to] = (['from', 'to'] as const).map((side) => ({ marked: marks.get(objectOfSide(link, side) ?? ''), fields: sideOf(link, side) })) as [{ marked?: Set<string>; fields: string[] }, { marked?: Set<string>; fields: string[] }]
      if (!from.marked || !to.marked) continue
      for (const [index, field] of from.fields.entries()) {
        const other = to.fields[index]
        if (other === undefined || from.marked.has(field) === to.marked.has(other)) continue
        from.marked.add(field)
        to.marked.add(other)
        isNew = true
      }
    }
  }
  return new Map([...objects].map(([id, object]) => {
    const marked = marks.get(id)!
    const fields = typeof object.fields === 'object' && object.fields !== null ? Object.fromEntries(Object.entries(object.fields).map(([name, shape]) => [name, marked.has(name) ? { ...(shape as object | null), personal: true } : (shape as unknown)])) : object.fields
    return [id, { ...object, fields, key: namesIn(object.key) }]
  }))
}
