/** The values of a settled case as a person reads and writes them (EVL-4): "1,200.00", "Yes", "Feb 15, 2027". */
import { parseJson } from '@nexgile/agent-spec/json-text'
import { written } from '@nexgile/agent-spec/signs'
import type { TFunction } from 'i18next'
import { fieldPlaces, testedOf, type FieldPlace } from '@nexgile/agent-spec/make-tests'
import type { AgentPackage, DataSchema } from '@nexgile/agent-spec/schema'
import { readResult, writeResult } from '@nexgile/agent-spec/tables'
import type { StudioTested } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { dayWords, numberWords } from '../words'

export type Fields = Readonly<Record<string, unknown>>
/** What is needed of a field to show or to type its value. */
export type Field = Pick<FieldPlace, 'id' | 'title' | 'type' | 'values' | 'currency'>

/** The fields of the cases and of the decisions. Empty when the newest version has no such rule, agent or workflow, or cannot be read. */
export function fieldsOf(model: unknown, tests: StudioTested): { input: Field[]; decision: Field[] } {
  const tested = testedOf(model as AgentPackage, tests)
  return tested ? { input: fieldPlaces(tested.input), decision: fieldPlaces(tested.decision) } : { input: [], decision: [] }
}

const isGroup = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Each value with its place: `{ customer: { country: 'DE' } }` is `customer.country`. A list is one value. */
export function placesIn(value: Fields, around = ''): Array<[place: string, value: unknown]> {
  return Object.entries(value).flatMap(([name, one]): Array<[string, unknown]> => (isGroup(one) && Object.keys(one).length > 0 ? placesIn(one, `${around}${name}.`) : [[`${around}${name}`, one]]))
}

/** The other way round. */
export function fromPlaces(places: ReadonlyArray<readonly [place: string, value: unknown]>): Record<string, unknown> {
  const all: Record<string, unknown> = {}
  for (const [place, value] of places) {
    const names = place.split('.')
    let at = all
    for (const name of names.slice(0, -1)) {
      if (!Object.hasOwn(at, name) || !isGroup(at[name])) Object.defineProperty(at, name, { value: {}, enumerable: true, configurable: true, writable: true })
      at = at[name] as Record<string, unknown>
    }
    Object.defineProperty(at, names.at(-1)!, { value, enumerable: true, configurable: true, writable: true })
  }
  return all
}

const DAY = /^\d{4}-\d\d-\d\d$/

export function valueWords(t: TFunction, value: unknown, type: string | undefined): string {
  if (value === null || value === undefined) return t('studio.tests.value.nothing')
  if (typeof value === 'boolean') return t(value ? 'studio.tests.value.yes' : 'studio.tests.value.no')
  if (typeof value === 'number') return numberWords(value)
  if (typeof value !== 'string') return written(JSON.stringify(value))
  if (value === '') return t('studio.tests.value.empty')
  if (type === 'decimal') return numberWords(value)
  if (type === 'date' && DAY.test(value)) return dayWords(value)
  // two values that only look the same are told apart
  return (type === 'date-time' && formatDateTime(value)) || written(value)
}

/** "allowed: Yes, reason: The invoice is paid." */
export const decisionWords = (t: TFunction, decision: Fields, fields: readonly Field[]): string =>
  placesIn(decision).map(([place, value]) => {
    const field = fields.find(({ id }) => id === place)
    return t('studio.tests.value.named', { name: field?.title ?? place, value: valueWords(t, value, field?.type) })
  }).join(', ')

type Typed = Pick<Field, 'type' | 'currency'>
const decimal = (currency: string | undefined): DataSchema => ({ type: 'string', format: 'decimal', ...(currency !== undefined && { currency }) })
const MEASURED: Readonly<Record<string, (currency: string | undefined) => DataSchema>> = {
  integer: () => ({ type: 'integer' }),
  decimal,
  // of an action that is gone: nobody knows more about the field than that a number stood there
  number: decimal,
  date: () => ({ type: 'string', format: 'date' }),
}

/** A number, an amount or a day, read as a cell of a decision table is: `1.200,50 €` is 1200.50, and `1.234` can be two amounts. Null: the field holds something else. */
function readMeasured({ type, currency }: Typed, text: string): ReturnType<typeof readResult> | null {
  const schema = MEASURED[type]?.(currency)
  return schema && text.trim() !== '' ? readResult(text, schema) : null
}

/** What can mean two things, or is in another currency. Null for the rest: that it is no number needs no more than the words of the field. */
export function whyNotTyped(field: Typed, text: string): string | null {
  const read = readMeasured(field, text)
  return read && !read.ok && (read.code === 'unclear' || / is in .+, and this field is in /.test(read.message)) ? read.message : null
}

/** What stands in the field when the person leaves it: what was understood of a number, an amount or a day. */
export function understood(field: Typed, text: string): string {
  const read = readMeasured(field, text)
  return read?.ok ? asTyped(read.value, field.type) : text
}

/** What somebody typed or chose, as the value of its field. Undefined for what does not fit. */
export function typedValue(field: Typed, text: string): unknown {
  const measured = readMeasured(field, text)
  if (measured) return !measured.ok ? undefined : field.type === 'number' ? Number(measured.value) : measured.value
  const { type } = field
  if (type in MEASURED) return undefined
  switch (type) {
    case 'boolean': return text === 'true' ? true : text === 'false' ? false : undefined
    case 'array':
    case 'object':
      try {
        const value: unknown = parseJson(text)
        return typeof value === 'object' && value !== null && Array.isArray(value) === (type === 'array') ? value : undefined
      } catch {
        return undefined
      }
    default: return text
  }
}
/** A value as the text that stands in its field, which `typedValue` reads again: the amount 1.234 is written 1.2340, because 1.234 can be two amounts. */
export function asTyped(value: unknown, type?: string): string {
  if (value === undefined || value === null) return ''
  if ((type === 'decimal' && typeof value === 'string') || type === 'number') return writeResult(String(value), { type: 'string', format: 'decimal' })
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}
