/** From what a system of the catalogue answered to what the package gets, in the words of its description. */
import { dayFrom, entryFrom, listIn, ownFieldsIn, refusalIn, timeFrom, valueAt } from '@nexgile/agent-connectors/calls'
import { type ActionDescription, type AppAnswer, type AppDescription, entryOf, type Meaning, type OwnFields, type RunName, type SaysNo } from '@nexgile/agent-connectors/schema'
import { sharedFields } from '@nexgile/agent-spec/apps'
import type { DataSchema, ObjectData } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject } from '../../contracts/index.ts'
import { CallFailure } from '../failure.ts'
import { failureOf, saidBy, usedUp } from '../http/answer.ts'
import { numbersFor } from '../numbers.ts'
import { fitted } from '../output.ts'

export type Run = Partial<Record<RunName, string | null>>

/** What the codes of a system mean, as a status that every system has. */
const STATUS: Record<Exclude<Meaning, 'day_used_up'>, number> = { not_allowed: 403, not_found: 404, sign_in_needed: 401, too_many_calls: 429, version_changed: 412 }

/** A good status with a refusal behind it, as the failure that it is. Null: the system did what it was asked. */
export function refusedBehind(answer: Json | undefined, no: SaysNo | undefined, run: Run, { system, headers, at, secrets }: { system: string; headers: Headers; at: Date; secrets: readonly string[] }): CallFailure | null {
  const refusal = refusalIn(answer, no, run)
  if (refusal === null) return null
  if (refusal === 'unclear') return new CallFailure('unusable', 'bad_answer', `${system} did not say whether it did this.`)
  const { code, words } = refusal
  const meaning = code !== null && Object.hasOwn(no?.codes ?? {}, code) ? no!.codes![code]! : null
  // a code is a word of the system, so it is read like its other words
  const said = saidBy({ message: words ?? code ?? '' }, secrets)
  if (meaning === 'day_used_up') return usedUp(system, said)
  const status = meaning === null ? refusal.status : STATUS[meaning]
  if (status === null) return new CallFailure('refused', 'error_in_answer', `${system} refused this.${said}`)
  return failureOf(status, { system, headers, now: at, words: said, said: meaning === null ? `(it answered ${status} for this)` : code === null || code === words ? '' : `("${/^[\w.-]{1,60}$/.test(code) ? code : 'a code of its own'}")` })
}

/** What a bad status means when the code in the answer says more than it. Null: the status says it all. */
export function meantBy(answer: Json | undefined, refusals: AppDescription['refusals']): number | 'day_used_up' | null {
  const code = refusals && answer !== undefined ? valueAt(answer, refusals.code) : undefined
  const meaning = (typeof code === 'string' || typeof code === 'number') && Object.hasOwn(refusals!.codes, String(code)) ? refusals!.codes[String(code)]! : null
  return meaning === null || meaning === 'day_used_up' ? meaning : STATUS[meaning]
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

/** What a list or an entry needs of a description. `own`: the company's fields that the package names. */
export type Reading = Pick<ActionDescription, 'output' | 'codes' | 'own_fields'> & { own?: ObjectData['properties'] }

/** One entry in our words, with the company's fields in the field that the description has for them. */
function read(entry: Json, how: AppAnswer, { output, codes, own_fields: own, own: names = {} }: Reading, run: Run): Json {
  const known = entryFrom(entry, { fields: how.fields, codes }, Object.keys(entryOf(output)), run)
  return own?.output === undefined ? known : { ...(known as JsonObject), [own.output]: ownIn(entry, own, names, run) }
}
function ownIn(entry: Json, own: OwnFields, names: ObjectData['properties'], run: Run): JsonObject {
  const found = ownFieldsIn(entry, own, Object.keys(names), run)
  return Object.fromEntries(Object.entries(found).map(([name, value]) => {
    const schema = names[name]!
    const said = own.texts && typeof value === 'string' ? fromText(value, schema, own.texts.between) : value
    if (schema.type !== 'string') return [name, said]
    return [name, schema.format === 'date-time' ? timeFrom(said)! : schema.format === 'date' ? dayFrom(said) : said]
  }))
}

/** What a system that writes every value as a text means with this one. A text that is no such value stays, so that the check of the answer finds it. */
function fromText(text: string, { type }: DataSchema, between: string): Json {
  if (text === '') return type === 'array' ? [] : null
  if (type === 'array') return text.split(between).filter((one) => one !== '')
  if (type === 'boolean') return text === 'true' ? true : text === 'false' ? false : text
  return type === 'integer' && /^-?\d{1,15}(?:\.0+)?$/.test(text) ? Number(text) : text
}

/** The entries of one page in our words. */
export function entriesIn(answer: Json | undefined, how: AppAnswer, reading: Reading, run: Run, system: string, isCounted: (entry: Json) => boolean = () => true): { entries: Json[]; count: number } {
  const list = listIn(answer, how, run)?.filter(isCounted)
  if (list === undefined) throw new CallFailure('unusable', 'bad_answer', `The answer of ${system} has no list where the catalogue expects it.`)
  return { entries: list.map((one) => read(one, how, reading, run)), count: list.length }
}

/** The one entry of an answer in our words. */
export function entryIn(answer: Json | undefined, how: AppAnswer, reading: Reading, run: Run): Json {
  const value = how.value === undefined ? answer : valueAt(answer, how.value, run)
  return read(value ?? {}, how, reading, run)
}

/** The version of the record that the answer is about. */
export function versionIn(answer: Json | undefined, { version }: AppAnswer, headers: Headers, run: Run): string | null {
  const found = version === undefined ? undefined : valueAt(answer, version, run)
  return typeof found === 'string' || typeof found === 'number' ? String(found) : version === undefined ? headers.get('etag') : null
}
