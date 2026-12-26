/**
 * What a person says about a file of settled cases (EVL-4), as the fields of a form, and back as the `reading` that the service takes
 * (`PastReadingSchema` of `@nexgile/agent-spec/make-tests`).
 */
import type { StudioPastField, StudioPastLooked } from '@nexgile/platform-client'
import { asTyped, typedValue } from './values'

export const PERSONAL_KINDS = ['name', 'address', 'email', 'phone', 'number', 'other'] as const
export type PersonalKind = (typeof PERSONAL_KINDS)[number]
export const START_KINDS = ['text', 'amount', 'day', 'whole', 'yes_no'] as const
export type StartKind = (typeof START_KINDS)[number]
export const DAY_ORDERS = ['ymd', 'dmy', 'mdy'] as const
export type DayOrder = (typeof DAY_ORDERS)[number]

/** Where a field comes from. What the person chose for the other ways stays while they look around. */
export interface FieldSource {
  from: 'nowhere' | 'column' | 'always'
  column: string
  /** The same value in every case, as typed. */
  always: string
  /** What a word of the column means, as typed. A word that is not here is read as it stands. */
  words: Readonly<Record<string, string>>
}
export interface StartSource {
  /** `shop.orders.0.amount`. */
  place: string
  column: string
  as: StartKind
}
export interface ReadingForm {
  input: Readonly<Record<string, FieldSource>>
  decision: Readonly<Record<string, FieldSource>>
  start: readonly StartSource[]
  /** The column with the day of the decision, or empty. */
  day: string
  sameSince: string
  decimal: '.' | ','
  days: DayOrder
  personal: Readonly<Record<string, PersonalKind>>
  names: readonly string[]
}

type Group = Readonly<Record<string, unknown>>
const group = (value: unknown): Group => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Group) : {})
const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const among = <T extends string>(value: unknown, all: readonly T[], other: T): T => all.find((one) => one === value) ?? other

const sourceOf = ({ type }: StudioPastField, from: unknown): FieldSource => {
  const { column, words, always } = group(from)
  return {
    from: typeof column === 'string' ? 'column' : always !== undefined ? 'always' : 'nowhere',
    column: text(column), always: asTyped(always, type), words: Object.fromEntries(Object.entries(group(words)).map(([word, value]) => [word, asTyped(value, type)])),
  }
}

/** The proposal of the service, or what a person said about the last file. */
export function formOf({ proposal, fields }: Pick<StudioPastLooked, 'proposal' | 'fields'>): ReadingForm {
  const { input, decision, start, day, same_since: sameSince, writing, personal } = proposal
  const sources = (all: readonly StudioPastField[], from: unknown) => Object.fromEntries(all.map((field) => [field.id, sourceOf(field, Object.hasOwn(group(from), field.id) ? group(from)[field.id] : undefined)]))
  return {
    input: sources(fields.input, input),
    decision: sources(fields.decision, decision),
    start: Object.entries(group(start)).map(([place, from]) => ({ place, column: text(group(from).column), as: among(group(from).as, START_KINDS, 'text') })),
    day: text(day),
    sameSince: text(sameSince),
    decimal: among(group(writing).decimal, ['.', ','], '.'),
    days: among(group(writing).days, DAY_ORDERS, 'ymd'),
    personal: Object.fromEntries(Object.entries(group(personal)).map(([column, kind]) => [column, among(kind, PERSONAL_KINDS, 'other')])),
    names: [],
  }
}

/** The fields whose value was typed and does not fit: `input.amount`. */
export function wrongIn(form: ReadingForm, fields: StudioPastLooked['fields']): string[] {
  return (['input', 'decision'] as const).flatMap((part) =>
    fields[part].flatMap((field) => {
      const { id } = field
      const source = form[part][id]
      return source?.from === 'always' && typedValue(field, source.always) === undefined ? [`${part}.${id}`] : []
    }))
}

export function readingOf(form: ReadingForm, fields: StudioPastLooked['fields'], file: Pick<StudioPastLooked['file'], 'columns' | 'words'>): Record<string, unknown> {
  const sources = (part: 'input' | 'decision') =>
    Object.fromEntries(fields[part].flatMap((field): Array<[id: string, from: Record<string, unknown>]> => {
      const { id } = field
      const source = form[part][id]
      if (!source || source.from === 'nowhere') return []
      if (source.from === 'always') return [[id, { always: typedValue(field, source.always) }]]
      if (source.column === '') return []
      // the words of another column that was chosen before mean nothing here
      const there = new Set(file.words[file.columns.indexOf(source.column)])
      const words = Object.entries(source.words).flatMap(([word, typed]) => {
        const value = typed === '' || !there.has(word) ? undefined : typedValue(field, typed)
        return value === undefined ? [] : [[word, value]]
      })
      return [[id, { column: source.column, ...(words.length > 0 && { words: Object.fromEntries(words) }) }]]
    }))
  const start = form.start.filter(({ place, column }) => place.trim() !== '' && column !== '')
  return {
    input: sources('input'),
    decision: sources('decision'),
    ...(start.length > 0 && { start: Object.fromEntries(start.map(({ place, column, as }) => [place.trim(), { column, as }])) }),
    ...(form.day !== '' && { day: form.day }),
    ...(form.sameSince !== '' && { same_since: form.sameSince }),
    writing: { decimal: form.decimal, days: form.days },
    personal: form.personal,
    ...(form.names.length > 0 && { names: form.names }),
  }
}

/** Whether a word of a column needs a meaning: for a field that is yes or no, or one of a few values. A word that is such a value itself needs none. */
export function wordsToExplain({ type, values }: Pick<StudioPastField, 'type' | 'values'>, words: readonly string[]): readonly string[] {
  if (type !== 'boolean' && values.length === 0) return []
  const known = new Set(values.map((value) => value.trim().toLowerCase()))
  return words.filter((word) => !known.has(word.toLowerCase()))
}

/** The names of places in the business systems that the objects of the business map know: `shop.orders.0.amount`. */
export function startPlaces(model: { objects?: unknown }): string[] {
  return Object.values(group(model.objects)).flatMap((object) => {
    const { id, table, fields, source } = group(object)
    const { ref, place } = group(Array.isArray(source) ? source[0] : source)
    const system = text(ref)
    // a table of a database, or the first name in the path of a service: "GET /invoices/{invoiceId}"
    const rows = text(table) || (/\/([\w-]+)/.exec(text(place))?.[1] ?? '') || (text(id) && `${text(id)}s`)
    return system && rows ? Object.keys(group(fields)).map((name) => `${system}.${rows}.0.${name}`) : []
  })
}
