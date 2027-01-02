/**
 * Of which fields a plan needs the whole value, because it does more with them than show a text as it is: it compares, groups, sorts, counts or adds up by them, brings rows together, or reads a
 * number or a day.
 *
 * A connection of Cowork can show a part of a column alone, such as its last four letters. In a list that is what it is: a part. Two customers with the same four letters at the end are one for
 * everything else, and a number made of it looks as right as every other one.
 */
import { type CheckedQuestion, type CheckedTable, everyTableOf } from '@nexgile/agent-spec/asked'
import { columnsIn } from '@nexgile/agent-spec/meanings'
import { formulasOf, pathsOfKey } from './trees.ts'
import type { Plan, PlanPart } from './types.ts'

/** `column`: as its source calls it. `title` and `of`: as people call the field and its object. */
export interface FieldOfSource { connection: string; object: string; column: string; title: string; of: string }

const pathOf = (path: string): [as: string, name: string] => [path.slice(0, path.indexOf('.')), path.slice(path.indexOf('.') + 1)]

/** Of one question alone, as `t0.name`. What a list shows is not among them: `select iban from debtor`. */
function pathsComparedBy(question: CheckedQuestion): string[] {
  const { keys, isGrouped, order, where, chosen = [] } = question
  const inOrder = new Set(order.flatMap(({ by }) => ('key' in by ? [by.key] : [])))
  const ofTable = ({ as, on, once }: CheckedTable): string[] => {
    const other = on?.pairs[0] ? pathOf(on.pairs[0][1])[0] : as
    const ofKey = (key: typeof once, of: string): string[] => (key ? [...key.fields, key.moved, key.firstBy, key.paired?.own].flatMap((name) => (name === undefined ? [] : [`${of}.${name}`])) : [])
    return [...(on?.pairs.flat() ?? []), ...(on?.only ? columnsIn(on.only) : []), ...ofKey(on?.keys?.own, as), ...ofKey(on?.keys?.other, other), ...ofKey(once, as)]
  }
  return [
    ...keys.flatMap((key, at) => (key.kind === 'field' && !isGrouped && !inOrder.has(at) ? [] : pathsOfKey(key))), ...formulasOf(question).flatMap(columnsIn), ...(where ? columnsIn(where) : []),
    ...chosen.flatMap((one) => (one.where ? columnsIn(one.where) : [])), ...everyTableOf(question).flatMap(ofTable),
  ]
}

export function neededWhole({ parts, needs, last, also = [] }: Pick<Plan, 'parts' | 'needs' | 'last' | 'also'>): FieldOfSource[] {
  const found = new Map<string, FieldOfSource>()
  const byId = new Map(parts.map((part) => [part.id, part]))
  /** `isShown`: nothing else is done with it here. */
  const take = ({ connection, asks, tables }: PlanPart, path: string, isShown = false): void => {
    const [as, name] = pathOf(path)
    const object = everyTableOf(asks).find((table) => table.as === as)?.id
    const table = tables.find(({ id }) => id === object)
    if (!table) return
    const field = table.fields[name]
    if (isShown && field?.type === 'string' && field.format === undefined) return
    found.set(`${table.id}.${name}`, { connection, object: table.id, column: (field as { column?: string } | undefined)?.column ?? name, title: field?.title ?? name, of: table.title })
  }
  /** What a part gives under this name, and of which columns of its source that is made. A key that is made of them is none of these: its fields are looked at below. */
  const given = (id: string, name: string): void => {
    const part = byId.get(id)
    const from = part?.asks.columns[Object.keys(part.fields).indexOf(name)]?.from
    if (from) for (const path of 'key' in from ? pathsOfKey(part!.asks.keys[from.key]!) : columnsIn(from.formula)) take(part!, path)
  }
  for (const part of parts) {
    for (const path of pathsComparedBy(part.asks)) take(part, path)
    for (const key of part.asks.keys) if (key.kind === 'field') take(part, key.field, true)
    for (const { of, moved, paired } of part.made) for (const name of [...of, moved, paired?.own]) if (name !== undefined) given(part.id, name)
    for (const name of [part.once, part.first?.by, ...(part.first?.then ?? [])]) if (typeof name === 'string') given(part.id, name)
    for (const { field, columns, moved, paired } of part.keys?.pairs ?? []) {
      given(part.keys!.part, field)
      for (const path of [...columns, moved, paired?.column]) if (path !== undefined) take(part, path)
    }
  }
  for (const { part, field, other } of needs) { given(part, field); given(other.part, other.field) }
  for (const question of [...(last ? [last] : []), ...also]) for (const path of pathsComparedBy(question)) given(...pathOf(path))
  return [...found.values()]
}
