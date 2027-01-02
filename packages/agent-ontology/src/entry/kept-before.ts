/**
 * A source is read again, and now a program knows that a column keeps cents. The map keeps what it has (`withSaidKept`), so that none of its numbers changes by itself. A number that was found together
 * with the table takes the amounts as they will be there: over whole cents it divides them, and where a person has said already that they come in full it does not.
 */
import type { ObjectField } from '@nexgile/agent-spec/schema'
import { movesOfField, textFor } from '../from-models/kept.ts'
import { withPeoplesWords } from './asked.ts'
import type { BusinessMap, EntryContent, EntryFields, MapEntry } from './entry.ts'
import { idFrom } from './map.ts'
import type { Find } from './merge.ts'

type Fields = Readonly<Record<string, ObjectField>>
const fieldsIn = ({ fields }: EntryFields): Fields => (typeof fields === 'object' && fields !== null && !Array.isArray(fields) ? (fields as Fields) : {})
const placeOf = (content: EntryFields): string | null => {
  const first = Array.isArray(content.source) ? content.source[0] : content.source
  return first ? JSON.stringify([first.kind, first.ref, first.place ?? '']) : null
}

/**
 * The same finds, with the formulas as the tables of the map need them. A table that is still the draft of the machine itself is written anew, with its numbers. Only where a person has written or
 * approved a number, which can be over this table, it keeps what it has, too.
 */
export function asTheMapKeeps({ entries }: BusinessMap, found: readonly Find[], isUntouched: (entry: MapEntry) => boolean): readonly Find[] {
  const there = new Map(entries.flatMap((entry) => { const place = entry.kind === 'object' ? placeOf(entry.content) : null; return place === null ? [] : [[place, entry] as const] }))
  const numbers = entries.filter((entry) => entry.kind === 'number' && !isUntouched(entry))
  const keeps = new Map<Find, Find>()
  const changed = new Map(found.flatMap((find) => {
    const place = find.kind === 'object' ? placeOf(find.content) : null
    const known = place === null ? undefined : there.get(place)
    if (!known) return []
    const own = fieldsIn(find.content)
    const isNew = isUntouched(known)
    if (isNew && !numbers.some(({ content }) => content.thing !== undefined || content.object === known.content.id)) return []
    const now = fieldsIn(withPeoplesWords(find.content as EntryContent, known.content))
    const others = Object.keys(own).filter((name) => movesOfField(own[name]) !== movesOfField(now[name]))
    if (others.length === 0) return []
    if (isNew) keeps.set(find, { ...find, content: { ...find.content, fields: { ...own, ...Object.fromEntries(others.map((name) => [name, now[name]])) } } })
    return [[find.content.id ?? idFrom(find.content.title, 'object'), { own, now }] as const]
  }))
  if (changed.size === 0) return found
  return found.map((find) => {
    if (keeps.has(find)) return keeps.get(find)!
    const table = find.kind === 'number' && typeof find.content.object === 'string' ? changed.get(find.content.object) : undefined
    if (!table) return find
    const said = (text: unknown): unknown => (typeof text === 'string' ? textFor(text, table.own, table.now) : text)
    const { formula, where } = find.content
    const content = { ...find.content, formula: said(formula), ...(where !== undefined && { where: said(where) }) }
    const howIt = (one: EntryFields): string => `${String(one.formula)}${one.where === undefined ? '' : ` where ${String(one.where)}`}`
    return { ...find, content, ...(find.open && { open: find.open.map((point) => (point.value === howIt(find.content) ? { ...point, value: howIt(content) } : point)) }) }
  })
}
