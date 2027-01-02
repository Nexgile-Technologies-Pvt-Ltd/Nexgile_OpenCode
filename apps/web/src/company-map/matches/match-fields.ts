/** What the form of a match works out by itself (ONE-3): which fields of two objects hold a name, a street or a phone, and which of them may not be compared yet. */
import { guessFields } from '@nexgile/agent-spec/record-fields'
import { MAP_MATCH_FIELDS, type MapMatchField } from '@nexgile/platform-client'
import { fieldsOf, itemsOf, textOf, withField, type Fields } from '../../studio/ontology/questions/form-parts'
import type { Content } from '../read'

/** As in packages/data-across/src/match/decide.ts: measured with made-up and public lists (docs/agents/matching.md). */
export const USUAL = { sure: 0.92, look: 0.6 } as const
export const SIDES = ['from', 'to'] as const
export type Side = (typeof SIDES)[number]
export interface ComparedField { as: MapMatchField; from: string[]; to: string[] }

export const objectOf = (content: Fields, side: Side): string => textOf(fieldsOf(content[side]).object)
const namesOf = (value: unknown): string[] => itemsOf(value).map((one) => textOf(one))
export const comparedIn = (content: Fields): ComparedField[] =>
  itemsOf(content.compare).map(fieldsOf).flatMap(({ as, from, to }) => { const field = MAP_MATCH_FIELDS.find((one) => one === as); return field ? [{ as: field, from: namesOf(from), to: namesOf(to) }] : [] })
/** In the order of a record, and without a line for what is not compared. */
export const withCompared = (content: Fields, lines: readonly ComparedField[]): Record<string, unknown> => withField(content, 'compare', MAP_MATCH_FIELDS.flatMap((as) => lines.find((line) => line.as === as) ?? []))

/** What both objects have. */
export function guessCompared(from: Content, to: Content): ComparedField[] {
  const [left, right] = [guessFields(from), guessFields(to)]
  return MAP_MATCH_FIELDS.flatMap((as) => (left[as] && right[as] ? [{ as, from: left[as], to: right[as] }] : []))
}

/** Fields that are compared and of which the map does not say that two lists may be joined by them. Without that word the match is not made. */
export function closedFields(content: Fields, read: ReadonlyMap<string, Content>): { object: string; field: string; title: string }[] {
  const all = SIDES.flatMap((side) => {
    const object = objectOf(content, side)
    const fields = fieldsOf(read.get(`object/${object}`)?.fields)
    return comparedIn(content).flatMap((line) => line[side]).filter((name) => Object.hasOwn(fields, name) && !namesOf(fieldsOf(fields[name]).agents_may).includes('join')).map((name) => ({ object, field: name, title: textOf(fieldsOf(fields[name]).title) || name }))
  })
  return all.filter((one, index) => all.findIndex(({ object, field }) => object === one.object && field === one.field) === index)
}

/** An object that says of these fields that lists may be joined by them. What agents may do with them besides stays as it is: a field that nothing may touch is compared now, and never shown. */
export function opened(object: Content, names: readonly string[]): Record<string, unknown> {
  const fields = fieldsOf(object.fields)
  const open = names.filter((name) => Object.hasOwn(fields, name)).map((name) => [name, { ...fieldsOf(fields[name]), agents_may: [...new Set([...namesOf(fieldsOf(fields[name]).agents_may), 'join'])] }])
  return { ...object, fields: { ...fields, ...Object.fromEntries(open) } }
}
