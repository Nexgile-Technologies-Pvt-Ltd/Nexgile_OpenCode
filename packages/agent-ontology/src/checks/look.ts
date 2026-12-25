/** What one entry got from the checks: a result for each of them, as the map keeps it, and the numbers behind it for the report. */
import type { CheckResult, EntryContent } from '../entry/entry.ts'
import type { NoAnswer } from './rows.ts'

export type FindingCode =
  | 'no_key'
  | 'key_twice'
  | 'key_empty'
  | 'field_empty'
  | 'mostly_empty'
  | 'always_same'
  | 'stale'
  | 'no_partner'
  | 'several_partners'
  | 'several_from'

/** Something about the data that a person should know, also when the check passed. */
export interface Finding {
  code: FindingCode
  /** Fields of the object, or of the object on the side "from" of a link. */
  fields: string[]
  /** How many rows, of how many. */
  count: number
  of: number
  text: string
}

export interface Checked extends CheckResult {
  findings?: Finding[]
}

export const passed = (name: string, findings: Finding[] = [], note?: string): Checked => {
  const says = [...findings.map(({ text }) => text), ...(note === undefined ? [] : [note])].join(' ')
  return { name, outcome: 'passed', ...(says === '' ? {} : { note: says }), ...(findings.length > 0 ? { findings } : {}) }
}
export const failed = (name: string, findings: Finding[], note?: string): Checked => ({ ...passed(name, findings, note), outcome: 'failed' })
/** It says nothing about the entry, and it is no pass. */
export const notRun = (name: string, note: string): Checked => ({ name, outcome: 'not_run', note })

export const WHY_NOT: Record<NoAnswer, string> = {
  no_right: 'The account may not read it.',
  too_slow: 'The database did not answer in time.',
  gone: 'It is not there any more.',
  failed: 'The database could not answer.',
}

export interface FieldAt {
  field: string
  /** Its column in the table. */
  column: string
  personal: boolean
  /** The entry says that it can be empty. */
  nullable: boolean
}

/** The fields of an object, also of a draft that is not complete yet. */
export function fieldsAt(object: EntryContent): FieldAt[] {
  const { fields } = object
  if (typeof fields !== 'object' || fields === null) return []
  return Object.entries(fields as Record<string, { column?: unknown; personal?: unknown; nullable?: unknown } | null>).map(([field, shape]) => ({
    field, column: typeof shape?.column === 'string' ? shape.column : field, personal: shape?.personal === true, nullable: shape?.nullable === true,
  }))
}
export const namesIn = (value: unknown): string[] => (Array.isArray(value) ? value.filter((name): name is string => typeof name === 'string') : [])

/** The fields of a link on one side. */
export const sideOf = (link: EntryContent, side: 'from' | 'to'): string[] => namesIn((link[side] as { fields?: unknown } | undefined)?.fields)
/** The object on one side of a link, or null for a draft without one. */
export const objectOfSide = (link: EntryContent, side: 'from' | 'to'): string | null => {
  const id = (link[side] as { object?: unknown } | undefined)?.object
  return typeof id === 'string' ? id : null
}
