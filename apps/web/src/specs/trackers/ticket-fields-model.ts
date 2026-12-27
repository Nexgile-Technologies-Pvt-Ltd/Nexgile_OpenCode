/**
 * The fields that a project of a tracker wants of a new ticket (docs/specs/jira.md, "Fields that your project wants"), without
 * React: what a person said of each, what is still missing, and what the server gets.
 */
import type { TicketField, TicketFieldValues } from '@nexgile/platform-client'

/** What the person said of a field. It counts for the same field of another choice of types, too, as far as it can be said there. */
export interface Said {
  id: string
  types: readonly string[]
  value: readonly string[]
}

const CHOSEN: ReadonlySet<TicketField['kind']> = new Set(['choice', 'choices', 'person'])
/** Several of its options are ticked, so what stands beside it is a list and no box. */
export const FILTER_FROM = 9

const isOf = (field: Pick<TicketField, 'id' | 'types'>, said: Said): boolean => said.id === field.id && said.types.length === field.types.length && field.types.every(type => said.types.includes(type))
export const fieldKey = (field: Pick<TicketField, 'id' | 'types'>): string => `${field.id} ${field.types.join(' ')}`

/** The value of a field: as it was said here, else as it was said last for this project. */
export function valueOf(field: TicketField, said: readonly Said[]): readonly string[] {
  const exact = said.find(one => isOf(field, one))
  if (exact) return exact.value
  const fits = (one: Said) => one.id === field.id && one.value.length > 0 && (!CHOSEN.has(field.kind) || one.value.every(id => field.options.some(option => option.id === id)))
  const mine = said.filter(fits)
  return (mine.find(one => one.types.some(type => field.types.includes(type))) ?? mine.at(-1))?.value ?? field.value
}

export const say = (said: readonly Said[], field: Pick<TicketField, 'id' | 'types'>, value: readonly string[]): Said[] => [...said.filter(one => !isOf(field, one)), { id: field.id, types: field.types, value }]

/** The value as the server gets it: without what is empty, and single words apart. */
const clean = (field: Pick<TicketField, 'kind'>, value: readonly string[]): string[] =>
  value.flatMap(one => (field.kind === 'words' ? one.split(',') : [one])).map(one => one.trim()).filter(Boolean)

/** The fields without which the tracker makes no ticket, and that say nothing yet. One that cannot be filled in here is not among them. */
export const missingOf = (fields: readonly TicketField[], said: readonly Said[]): TicketField[] =>
  fields.filter(field => field.required && field.kind !== 'other' && clean(field, valueOf(field, said)).length === 0)

/** What the server gets: each type with its fields, also with none, so that what was cleared is not offered again. */
export function valuesOf(fields: readonly TicketField[], said: readonly Said[]): TicketFieldValues {
  const out: TicketFieldValues = {}
  for (const field of fields) {
    if (field.kind === 'other') continue
    const value = clean(field, valueOf(field, said))
    for (const type of field.types) {
      out[type] ??= {}
      if (value.length > 0) out[type][field.id] = value
    }
  }
  return out
}

/** The names of the types that a field is for, where not every ticket has it. */
export function onlyFor(field: Pick<TicketField, 'types'>, types: ReadonlyArray<{ id: string; name: string }>): string[] {
  return types.every(type => field.types.includes(type.id)) ? [] : types.filter(type => field.types.includes(type.id)).map(type => type.name)
}
