/**
 * Two records of one customer were made one over there, and a run has the number of the one that is gone (docs/agents/customer-systems.md#two-records-that-became-one).
 * A read gives the record that is left and says so. A change is refused with its number: a person has said yes to the other one.
 */
import type { ActionDescription, AppDescription } from '@nexgile/agent-connectors'
import { valueAt } from '@nexgile/agent-connectors/calls'
import type { Json, JsonObject } from '../../contracts/index.ts'
import { CallFailure } from '../failure.ts'

/** The code when a record of a change was merged into another one. */
export const MERGED_INTO = 'merged_into'

/** A field of the input with the number of a record of which two can be made one. `kind`: null, the number says it. */
export interface Named {
  field: string
  kind: string | null
  record: string
}
/** `into`: the number of the record that is left. */
export interface Gone extends Named {
  into: string
}

/** More of them in one call are more than anybody makes one at once. */
export const MOST_MERGED = 5
/** So many numbers of one call are asked for. */
const MOST_NAMED = 20
/** With these a system says no to a number that it does not have any more, in the address or in the middle of a change. Some take it for one that the account may not see. */
const SAYS_NO: ReadonlySet<string> = new Set(['not_found', 'bad_input', 'server_refused', 'value_not_allowed', 'not_allowed'])
export const mayBeMerged = (error: unknown): boolean => error instanceof CallFailure && error.kind === 'refused' && SAYS_NO.has(error.code)

type OfMerged = Pick<AppDescription, 'merged'>
type OfRecord = Pick<ActionDescription, 'record' | 'input'>

/** The field with the number of the record that an action is about: "contact" of "Contact/{contact}", and "record" of "{object}/{record}". */
const aboutOf = ({ record }: OfRecord): string | null => /\/\{([^{}]+)\}$/.exec(record ?? '')?.[1] ?? null

/** What of the input can be the number of such a record. */
export function namedIn({ merged }: OfMerged, action: OfRecord, input: JsonObject): Named[] {
  if (!merged) return []
  const { kinds, fields } = merged
  const textAt = (name: string): string | null => {
    const value = Object.hasOwn(action.input.properties, name) && Object.hasOwn(input, name) ? input[name] : null
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
  }
  return Object.entries(fields)
    .flatMap(([field, of]): Named[] => {
      if (!Object.hasOwn(action.input.properties, field) || !Object.hasOwn(input, field)) return []
      const by = /^\{(.+)\}$/.exec(of)?.[1]
      const kind = kinds === undefined ? null : by === undefined ? of : (textAt(by) ?? kinds[0]!)
      if (kind !== null && !kinds!.includes(kind)) return []
      const given = input[field]
      const all = (Array.isArray(given) ? given : [given]).flatMap((one) => (typeof one === 'string' && one.trim() !== '' ? [one.trim()] : []))
      return [...new Set(all)].map((record) => ({ field, kind, record }))
    })
    .slice(0, MOST_NAMED)
}

/** What the answer to a read says itself: the number of the record that is left, when it is another one than the one that was asked for. */
export function shownMerged(app: OfMerged, action: OfRecord, input: JsonObject, value: Json | undefined): Gone | null {
  const about = aboutOf(action)
  const named = app.merged?.seen_at && about !== null ? namedIn(app, action, input).find(({ field }) => field === about) : undefined
  const into = named && valueAt(value, app.merged!.seen_at!)
  return named && isOther(named.record, into) ? { ...named, into } : null
}
export const isOther = (record: string, into: Json | undefined): into is string => typeof into === 'string' && into !== '' && into.toLowerCase() !== record.toLowerCase()

/** Those that have to be looked up before a change. Where the change carries the version, the system says itself that the record has become another one. */
export const beforeChangeOf = (named: readonly Named[], action: OfRecord, hasVersion: boolean): Named[] => (hasVersion ? named.filter(({ field }) => field !== aboutOf(action)) : [...named])

/** The same input with the record that is left. */
export function withLeft(input: JsonObject, { field, record, into }: Gone): JsonObject {
  const isIt = (one: Json | undefined) => typeof one === 'string' && one.trim() === record
  const value = input[field]
  return { ...input, [field]: Array.isArray(value) ? value.map((one) => (isIt(one) ? into : one)) : into }
}

const saidMerged = ({ record, into }: Gone, system: string): string => `The record "${record}" was merged into "${into}" in ${system}`
/** For whoever reads the answer: it is about another number than the one that was asked for. */
export const notedMerged = (gone: Gone, system: string): string => `${saidMerged(gone, system)}. This is the one that is left.`
export const refusedMerged = (gone: Gone, system: string): CallFailure =>
  new CallFailure('refused', MERGED_INTO, `${saidMerged(gone, system)}. Nothing was changed. Read "${gone.into}", the one that is left, and decide with what stands there.`)
