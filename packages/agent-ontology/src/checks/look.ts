/** What one entry got from the checks: a result for each of them, as the map keeps it, and the numbers behind it for the report. */
import type { CheckResult, EntryContent } from '../entry/entry.ts'
import { EXAMPLES, type NoAnswer } from './rows.ts'
import { quote } from './say.ts'

export type FindingCode =
  | 'some_rows'
  | 'masked'
  | 'mask_there'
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
  | 'keys_same'
  | 'key_lost'
  | 'moved_nowhere'
  | 'old_number'
  | 'no_answer'
  | 'unused_rows'
  | 'one_answer'
  | 'other_decision'
  | 'other_rule'
  | 'other_answer'
  | 'not_added_up'

/** Something about the data that a person should know, also when the check passed. */
export interface Finding {
  code: FindingCode
  /** Fields of the object, of the object on the side "from" of a link, or of the output of a rule. Of a number, the field that is wrong. */
  fields: string[]
  /** How many rows, of how many. For a rule, past cases, and for a number, answers. Both 0: the database says that it hides something, and not in how many rows. */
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
  too_much: 'It goes through more records than the connection allows for one question.',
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
/** A link or a number that names a thing. Its rows lie in several sources. */
export const namesThing = ({ thing, from, to }: EntryContent): boolean => [thing, (from as { thing?: unknown } | undefined)?.thing, (to as { thing?: unknown } | undefined)?.thing].some((id) => typeof id === 'string')

/** What a draft can lack without being wrong about the system: who owns it, from when it holds, and where it comes from. */
const PAPERS = { description: 'A draft.', source: { kind: 'person', ref: 'person:nobody@example.test' }, owner: 'role:nobody', valid: { from: '2000-01-01', until: null } }

/** The entry for its schema, with made-up papers. They are checked before an approval, and not here. */
export function withoutPapers({ approved: _approved, ...fields }: EntryContent): object {
  return { ...fields, ...PAPERS, state: 'draft' }
}
/** The first things that are wrong with an entry, with their places. */
export const whatIsWrong = (problems: readonly { path: readonly PropertyKey[]; message: string }[]): string =>
  problems.slice(0, EXAMPLES).map(({ path, message }) => `${path.length > 0 ? `${quote(path.join('.'))}: ` : ''}${message}`).join(' ')
