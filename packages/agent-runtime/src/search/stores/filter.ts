/**
 * What of an index may be found at all: the rights of whoever asks, and the conditions of the base and of the read. It is a small tree that each
 * store writes in its own language. Every value stays a value there: a store that takes a text gets it with its signs written for that language, and
 * the common list of tests sends quotes, brackets and operators to each one.
 *
 * Nothing is left out in silence. A field that is not there, and a comparison that a store does not have, end the search with a sentence: whoever
 * asks must not find more because a store can do less.
 */
import { comparable, comparableFields, type FixedCondition, fitsAll, valuesOf } from '@nexgile/agent-spec/documents'
import type { Json } from '../../contracts/index.ts'
import { type IndexField, type IndexLook, StoreProblem } from './store.ts'

export type Value = string | number | boolean
export type Sign = 'less' | 'at_most' | 'more' | 'at_least'

export type Filter =
  | { all: readonly Filter[] }
  | { any: readonly Filter[] }
  | { not: Filter }
  /** The field has one of these values. With a list, one of its values is enough. */
  | { field: IndexField; in: readonly Value[] }
  /** `value`: a number, or the text of a day or a time. */
  | { field: IndexField; is: Sign; value: number | string }
  | { field: IndexField; begins: string }
  /** The field has a value. */
  | { field: IndexField; isThere: true }

export const all = (filters: readonly (Filter | null)[]): Filter | null => {
  const those = filters.filter((one) => one !== null)
  return those.length === 0 ? null : those.length === 1 ? those[0]! : { all: those }
}
const any = (filters: readonly Filter[]): Filter => (filters.length === 1 ? filters[0]! : { any: filters })

/** How a store writes each piece. One that is not there is a sentence for whoever asks. */
export interface Writer<T> {
  all(parts: T[]): T
  any(parts: T[]): T
  not(part: T): T
  in(field: IndexField, values: readonly Value[]): T
  is?(field: IndexField, sign: Sign, value: number | string): T
  begins?(field: IndexField, text: string): T
  isThere?(field: IndexField): T
}

export function written<T>(filter: Filter, store: string, writer: Writer<T>): T {
  const cannot = (what: string, { name }: IndexField): never => {
    throw new StoreProblem('cannot', `${store} cannot ${what}, and a condition wants that of the field "${name}". Take the condition out, or compare the field in another way.`)
  }
  const write = (one: Filter): T => {
    if ('all' in one) return writer.all(one.all.map(write))
    if ('any' in one) return writer.any(one.any.map(write))
    if ('not' in one) return writer.not(write(one.not))
    if (!one.field.filters) throw new StoreProblem('cannot', `The index does not find parts by the field "${one.field.name}": it was made without that. Whoever looks after the index can change it.`)
    if ('in' in one) return writer.in(one.field, one.in)
    if ('is' in one) return writer.is ? writer.is(one.field, one.is, one.value) : cannot('compare which value is larger', one.field)
    if ('isThere' in one && one.field.knowsEmpty === false) return cannot('say whether a field has a value', one.field)
    if ('begins' in one) return writer.begins ? writer.begins(one.field, one.begins) : cannot('look for the beginning of a text', one.field)
    return writer.isThere ? writer.isThere(one.field) : cannot('say whether a field has a value', one.field)
  }
  return write(filter)
}

const NUMBER = /^-?\d{1,15}(\.\d{1,15})?$/
const DAY = /^\d{4}-\d{2}-\d{2}/
const YES: Readonly<Record<string, boolean>> = { true: true, false: false, yes: true, no: false }

/** A field that a condition names, also when the letters are written in another size. Null: the index surely has none. */
export function fieldNamed({ fields, isWhole }: IndexLook, name: string): IndexField | null {
  const found = fields.find((one) => one.name === name) ?? fields.find((one) => comparable(one.name) === comparable(name))
  if (found) return found
  return isWhole ? null : { name, kind: 'unknown', filters: true, words: false, shows: true }
}

/** The values of a condition in the form that the field has. What cannot be such a value is left out: nothing in the field is equal to it. */
function valuesFor(field: IndexField, values: readonly string[]): Value[] {
  switch (field.kind) {
    case 'number':
      return values.filter((one) => NUMBER.test(one)).map(Number)
    case 'yes':
      return values.flatMap((one) => (Object.hasOwn(YES, comparable(one)) ? [YES[comparable(one)]!] : []))
    // a store that does not say what is in the field can have the number, or the text that looks like it
    case 'unknown':
      return values.flatMap((one): Value[] => (NUMBER.test(one) && String(Number(one)) === one ? [one, Number(one)] : comparable(one) === 'true' || comparable(one) === 'false' ? [one, comparable(one) === 'true'] : [one]))
    default:
      return [...values]
  }
}

const NOTHING_FITS = 'has nothing that can be compared with it'

/** The day after this one, in whichever month. */
export const dayAfter = (day: string): string => new Date(Date.parse(`${day.slice(0, 10)}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)

/** The same comparison for a field that has only whole numbers, and a store that refuses to compare it with 2020.5: what is more than that is more than 2020. */
export function amongWhole(sign: Sign, value: number | string): { sign: Sign; value: number | string } {
  if (typeof value !== 'number' || Number.isInteger(value)) return { sign, value }
  return { sign: sign === 'less' || sign === 'at_most' ? 'at_most' : 'more', value: Math.floor(value) }
}

/** A day is the whole day, whatever time stands behind it in the index: "at most 2027-01-31" has everything of the 31st. */
function comparedWith(field: IndexField, is: Sign, value: string): Filter | null {
  if (NUMBER.test(value)) return field.kind === 'number' || field.kind === 'unknown' ? { field, is, value: Number(value) } : null
  if (!DAY.test(value) || field.kind === 'number' || field.kind === 'yes' || Number.isNaN(Date.parse(value.slice(0, 10)))) return null
  const day = value.slice(0, 10)
  return is === 'less' || is === 'at_least' ? { field, is, value: day } : { field, is: is === 'at_most' ? 'less' : 'at_least', value: dayAfter(day) }
}

/** For a field that keeps moments, a day is all of them from its beginning to its end. */
const onThatDay = (field: IndexField, value: string): Filter | null => {
  const [from, to] = [comparedWith(field, 'at_least', value), comparedWith(field, 'at_most', value)]
  return from && to && { all: [from, to] }
}

/** What the conditions of a base and of a read mean for this index. The names and the values are taken as somebody wrote them: a store compares each letter. */
export function filterOf(conditions: readonly FixedCondition[], look: IndexLook): Filter | null {
  return all(conditions.map(({ field: name, is, values, orEmpty }): Filter => {
    const field = fieldNamed(look, name)
    if (!field) throw new StoreProblem('no_field', `A condition names the field "${name}", and the index has no such field.`)
    // a text with nothing in it says as little as none
    const isThere: Filter = field.kind === 'text' && field.filters ? { all: [{ field, isThere: true }, { not: { field, in: [''] } }] } : { field, isThere: true }
    const orNot = (filter: Filter): Filter => (orEmpty ? any([filter, { not: isThere }]) : filter)
    const nothing = (): never => {
      throw new StoreProblem('cannot', `A condition compares the field "${field.name}" with a value of another kind, so the index ${NOTHING_FITS}.`)
    }
    switch (is) {
      case 'is_empty':
        return { not: isThere }
      case 'is_not_empty':
        return isThere
      case 'equals':
      case 'one_of':
      case 'not_equals': {
        const those = field.kind === 'day' ? values.map((value) => onThatDay(field, value)).filter((one) => one !== null) : [valuesFor(field, values)].flatMap((some) => (some.length > 0 ? [{ field, in: some }] : []))
        if (those.length === 0) return nothing()
        return orNot(is === 'not_equals' ? (field.knowsEmpty === false ? { not: any(those) } : { all: [isThere, { not: any(those) }] }) : any(those))
      }
      case 'begins_with':
        return orNot(any(values.map((begins) => ({ field, begins }))))
      default: {
        const those = values.map((value) => comparedWith(field, is, value)).filter((one) => one !== null)
        return those.length === 0 ? nothing() : orNot(any(those))
      }
    }
  }))
}

/** Only parts whose field of the rights has one of these. Without any, there is nothing to find, and nobody has to ask. */
export function readBy(field: string, values: readonly string[], look: IndexLook): Filter {
  const found = look.fields.find(({ name }) => name === field) ?? (look.isWhole ? null : { name: field, kind: 'unknown' as const, filters: true, words: false, shows: true })
  if (!found) throw new StoreProblem('no_field', `The field "${field}" says who may see a part, and the index has no such field any more. So nobody gets anything out of it.`)
  return { field: found, in: values }
}

/**
 * The same once more over what came back: a store that does not know a filter, or a program between that takes it out, must not show somebody what
 * they may not see. A field that the store does not give back says nothing.
 */
export function stillFits(values: Readonly<Record<string, Json>>, { rights, conditions, look }: { rights: { field: string; values: readonly string[] } | null; conditions: readonly FixedCondition[]; look: IndexLook }): boolean {
  const hidden = new Set(look.fields.filter(({ shows }) => !shows).map(({ name }) => name))
  if (rights && !hidden.has(rights.field)) {
    const has = valuesOf(values[rights.field]) ?? []
    if (!has.some((one) => rights.values.includes(one))) return false
  }
  const kinds = new Map(look.fields.map(({ name, kind }) => [name, kind]))
  // 5.0 is the number 5, and a moment lies on its day
  const inOneForm = (name: string, value: string): string => (kinds.get(name) === 'number' && NUMBER.test(value) ? String(Number(value)) : kinds.get(name) === 'day' ? value.slice(0, 10) : value)
  const those = conditions.flatMap((one) => {
    const field = fieldNamed(look, one.field)
    return !field || hidden.has(field.name) ? [] : [{ ...one, field: comparable(field.name), values: one.values.map((value) => comparable(inOneForm(field.name, value))) }]
  })
  const named = Object.fromEntries(Object.entries(values).map(([name, value]) => [name, (valuesOf(value) ?? []).map((one) => inOneForm(name, one))]))
  return fitsAll(comparableFields(named), those)
}

/** A piece of a filter together with what it does not let through, for a store without a word for "not" around several of them. */
export interface BothWays<T> {
  yes: T
  no: T
}
/** Not (a and b) is (not a) or (not b). So a store needs only each comparison and its opposite. */
export const bothWays = <T>({ and, or, ...leaves }: { and(parts: T[]): T; or(parts: T[]): T } & Pick<Writer<BothWays<T>>, 'in' | 'is' | 'begins' | 'isThere'>): Writer<BothWays<T>> => ({
  all: (parts) => ({ yes: and(parts.map(({ yes }) => yes)), no: or(parts.map(({ no }) => no)) }),
  any: (parts) => ({ yes: or(parts.map(({ yes }) => yes)), no: and(parts.map(({ no }) => no)) }),
  not: ({ yes, no }) => ({ yes: no, no: yes }),
  ...leaves,
})
