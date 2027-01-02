/** Over which thing a number of one table can go, when it needs more than its own columns: an invoice over its order (DRF-2, docs/cloud/company-map-drafts.md). */
import { isObjectPlace, isWay, namesInText, objectPlace, placeId, type MapForNumbers, type Reach } from '@nexgile/agent-spec/meanings'
import type { BusinessObject, MapThing } from '@nexgile/agent-spec/schema'
import { nameOver, type SaidNumber } from '../../from-queries/index.ts'
import { fieldOf } from '../../across/words.ts'
import { everyPart, parsed } from './parts.ts'

/** Things to which every row of this table leads, and how many steps it takes. */
export const thingsFrom = (reach: Reach, { things }: Pick<MapForNumbers, 'things'>, objectId: string): { thing: MapThing; length: number }[] =>
  [...reach.from(objectPlace(objectId))].flatMap(([place, way]) => (isWay(way) && way.length > 0 && !isObjectPlace(place) ? [{ thing: things[placeId(place)]!, length: way.length }] : []))

/** Over the order of an invoice, `count()` would count orders. `key`: the column that tells the invoices apart. Null: several do, and nobody can count by them. */
export function countedBy(text: string, key: string | null): string | null {
  const counts = [...everyPart(parsed(text))].filter((part) => part.kind === 'call' && part.name === 'count')
  if (counts.length === 0) return text
  if (key === null) return null
  return counts.toSorted((one, other) => other.from - one.from).reduce((now, one) => { const inside = now.slice(one.from + 'count('.length, one.to - 1).trim(); return `${now.slice(0, one.from)}count_different(${key}${inside === '' ? '' : `, ${inside}`})${now.slice(one.to)}` }, text)
}
export const onlyKey = ({ key: [key, more] }: BusinessObject): string | null => (key === undefined || more !== undefined ? null : key)

/**
 * A table with a row for each time in which something about one of them was valid: the partner and the first day are its key together, and the last day stands beside them. Whoever moved has two rows and
 * is one partner. The column that tells the partners apart. Null: each row is one of its own, such as a letter that was written on some day.
 */
export function onlyKeyOfHistory({ key, fields }: BusinessObject): string | null {
  const isA = (kind: 'begins' | 'ends') => (name: string): boolean => fieldOf(fields[name]?.column ?? name) === kind
  const others = key.filter((name) => !isA('begins')(name))
  return key.length === 2 && others.length === 1 && Object.keys(fields).some(isA('ends')) ? others[0]! : null
}

/** Each row of this table is one of them, and no other system has any: a bill by its year and its number. So the rows are counted as they were, also where no column alone tells them apart. */
const isRowOf = ({ in: parts }: MapThing, { id, key }: BusinessObject): boolean => {
  const [own, ...others] = Object.values(parts)
  return others.length === 0 && own!.object === id && [own!.key].flat().toSorted().join('\n') === key.toSorted().join('\n')
}

/** The same number over each thing to which its rows lead, the nearest one first. */
export function overThings({ object: _table, ...said }: SaidNumber, object: BusinessObject, { map, reach }: { map: MapForNumbers; reach: Reach }): SaidNumber[] {
  const byKey = countedBy(said.formula, onlyKey(object))
  return thingsFrom(reach, map, object.id).toSorted((one, other) => one.length - other.length).flatMap(({ thing }): SaidNumber[] => {
    const formula = byKey ?? (isRowOf(thing, object) ? said.formula : null)
    if (formula === null) return []
    const over = (text: string, isFormula: boolean): string => (namesInText(text, { over: 'object', isFormula }) ?? []).toReversed()
      .reduce((now, { name, from, isNumber }) => (isNumber ? now : `${now.slice(0, from)}${nameOver(map, thing, object.id, name)}${now.slice(from + name.length)}`), text)
    return [{ ...said, thing: thing.id, formula: over(formula, true), ...(said.where !== undefined && { where: over(said.where, false) }), ...(said.day !== undefined && { day: nameOver(map, thing, object.id, said.day) }) }]
  })
}
