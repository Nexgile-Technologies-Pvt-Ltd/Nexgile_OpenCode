/** From what a system of the catalogue answered to what the package gets, in the words of its description. */
import { entryFrom, listIn, refusalIn, valueAt } from '@nexgile/agent-connectors/calls'
import { type ActionDescription, type AppAnswer, entryOf, type RunName, type SaysNo } from '@nexgile/agent-connectors/schema'
import { sharedFields } from '@nexgile/agent-spec/apps'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { Json } from '../../contracts/index.ts'
import { CallFailure } from '../failure.ts'
import { failureOf, saidBy } from '../http/answer.ts'
import { numbersFor } from '../numbers.ts'
import { fitted } from '../output.ts'

export type Run = Partial<Record<RunName, string | null>>

/** What the codes of a system mean, as a status that every system has. */
const STATUS = { not_allowed: 403, not_found: 404, sign_in_needed: 401, too_many_calls: 429, version_changed: 412 } as const

/** A good status with a refusal behind it, as the failure that it is. Null: the system did what it was asked. */
export function refusedBehind(answer: Json | undefined, no: SaysNo | undefined, run: Run, { system, headers, at, secrets }: { system: string; headers: Headers; at: Date; secrets: readonly string[] }): CallFailure | null {
  const refusal = refusalIn(answer, no, run)
  if (refusal === null) return null
  if (refusal === 'unclear') return new CallFailure('unusable', 'bad_answer', `${system} did not say whether it did this.`)
  const { code, words } = refusal
  const meaning = code !== null && Object.hasOwn(no?.codes ?? {}, code) ? no!.codes![code]! : null
  const status = meaning === null ? refusal.status : STATUS[meaning]
  // a code is a word of the system, so it is read like its other words
  const said = saidBy({ message: words ?? code ?? '' }, secrets)
  if (status === null) return new CallFailure('refused', 'error_in_answer', `${system} refused this.${said}`)
  return failureOf(status, { system, headers, now: at, words: said, said: meaning === null ? `(it answered ${status} for this)` : code === null || code === words ? '' : `("${/^[\w.-]{1,60}$/.test(code) ? code : 'a code of its own'}")` })
}

/** Where a system writes null for "nothing", a field that need not be there is left out. */
function withoutNothing(schema: DataSchema, value: Json): Json {
  if (schema.type === 'array') return Array.isArray(value) ? value.map((one) => withoutNothing(schema.items, one)) : value
  if (schema.type !== 'object' || typeof value !== 'object' || value === null || Array.isArray(value)) return value
  return Object.fromEntries(Object.entries(value).flatMap(([name, one]): Array<[string, Json]> => {
    const inner = Object.hasOwn(schema.properties, name) ? schema.properties[name]! : null
    if (inner === null) return []
    if (one === null && inner.nullable !== true && schema.required?.includes(name) !== true) return []
    return [[name, withoutNothing(inner, one)]]
  }))
}

export interface Shape {
  /** What the description says that comes back. */
  there: DataSchema
  /** What the package says. Null: everything. */
  wanted: DataSchema | null
}

/** Makes the output of a call. First in the form of the description and then in the one of the package, so an amount is an amount in both. */
export function outputFrom({ there, wanted }: Shape, value: Json, system: string): { output: Json; notes: string[] } {
  // a field that the package does not name can be as it likes
  const known = wanted === null ? there : sharedFields(there, wanted)
  const { value: exact, notes } = numbersFor(known, withoutNothing(known, value))
  const own = fitted(known, exact, system)
  return { output: wanted === null ? own : fitted(wanted, own, system), notes }
}

/** The entries of one page in our words. */
export function entriesIn(answer: Json | undefined, how: AppAnswer, { output, codes }: Pick<ActionDescription, 'output' | 'codes'>, run: Run, system: string): { entries: Json[]; count: number } {
  const list = listIn(answer, how, run)
  if (list === undefined) throw new CallFailure('unusable', 'bad_answer', `The answer of ${system} has no list where the catalogue expects it.`)
  const names = Object.keys(entryOf(output))
  return { entries: list.map((one) => entryFrom(one, { fields: how.fields, codes }, names, run)), count: list.length }
}

/** The one entry of an answer in our words. */
export function entryIn(answer: Json | undefined, how: AppAnswer, { output, codes }: Pick<ActionDescription, 'output' | 'codes'>, run: Run): Json {
  const value = how.value === undefined ? answer : valueAt(answer, how.value, run)
  return entryFrom(value ?? {}, { fields: how.fields, codes }, Object.keys(entryOf(output)), run)
}

/** The version of the record that the answer is about. */
export function versionIn(answer: Json | undefined, { version }: AppAnswer, headers: Headers, run: Run): string | null {
  const found = version === undefined ? undefined : valueAt(answer, version, run)
  return typeof found === 'string' || typeof found === 'number' ? String(found) : version === undefined ? headers.get('etag') : null
}
