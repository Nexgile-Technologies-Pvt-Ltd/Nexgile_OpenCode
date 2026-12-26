/** The values of a settled case as a person reads and writes them (EVL-4): "1,200.00", "Yes", "Feb 15, 2027". */
import { written } from '@nexgile/agent-spec/signs'
import type { TFunction } from 'i18next'
import { fieldPlaces, testedOf, type FieldPlace } from '@nexgile/agent-spec/make-tests'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { StudioTested } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { dayWords, numberWords } from '../words'

export type Fields = Readonly<Record<string, unknown>>
/** What is needed of a field to show or to type its value. */
export type Field = Pick<FieldPlace, 'id' | 'title' | 'type' | 'values'>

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

/** What somebody typed or chose, as the value of its field. Undefined for what does not fit. */
export function typedValue(type: string, text: string): unknown {
  switch (type) {
    case 'boolean': return text === 'true' ? true : text === 'false' ? false : undefined
    case 'integer': return /^-?\d{1,15}$/.test(text.trim()) ? Number(text) : undefined
    case 'decimal': return /^-?\d+(?:\.\d+)?$/.test(text.trim()) ? text.trim() : undefined
    case 'date': return DAY.test(text.trim()) ? text.trim() : undefined
    case 'array':
    case 'object':
      try {
        const value: unknown = JSON.parse(text)
        return typeof value === 'object' && value !== null && Array.isArray(value) === (type === 'array') ? value : undefined
      } catch {
        return undefined
      }
    default: return text
  }
}
/** A value as the text that stands in its field. */
export const asTyped = (value: unknown): string => (value === undefined || value === null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value))
