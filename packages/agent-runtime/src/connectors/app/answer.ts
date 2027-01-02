/** From what a system of the catalogue answered to what the package gets, in the words of its description. */
import { dayFrom, entryFrom, listIn, ownFieldsIn, refusalIn, timeFrom, valueAt } from '@nexgile/agent-connectors/calls'
import { type ActionDescription, type AppAnswer, type AppDescription, entryOf, type Meaning, type OwnFields, type Place, type RunName, type SaysNo, stepsOf } from '@nexgile/agent-connectors/schema'
import { sharedFields } from '@nexgile/agent-spec/apps'
import type { DataSchema, ObjectData } from '@nexgile/agent-spec/schema'
import type { ContentShape, Json, JsonObject, PersonalFields, PersonalWord } from '../../contracts/index.ts'
import { CallFailure } from '../failure.ts'
import { failureOf, type Meant, saidBy, usedUp } from '../http/answer.ts'
import { numbersFor } from '../numbers.ts'
import { fitted } from '../output.ts'

export type Run = Partial<Record<RunName, string | null>>

/** What the codes of a system mean, as a status that every system has. */
const STATUS: Record<Exclude<Meaning, 'day_used_up'>, number> = { not_allowed: 403, not_possible: 422, not_found: 404, sign_in_needed: 401, too_many_calls: 429, version_changed: 412, still_running: 425, in_use: 423 }

/** A good status with a refusal behind it, as the failure that it is. Null: the system did what it was asked. */
export function refusedBehind(answer: Json | undefined, no: SaysNo | undefined, run: Run, { system, headers, at, secrets, refusals, isChange = false }: { system: string; headers: Headers; at: Date; secrets: readonly string[]; refusals?: AppDescription['refusals']; isChange?: boolean }): CallFailure | null {
  const refusal = refusalIn(answer, no, run)
  if (refusal === null) return null
  if (refusal === 'unclear') return new CallFailure('unusable', 'bad_answer', `${system} did not say whether it did this.`)
  const { code, words } = refusal
  const other = code === null ? null : otherMeaning(answer, (refusals?.unless ?? []).filter((one) => one.code === code && (isChange || one.only_changes !== true)))
  const meaning = other ?? (code !== null && Object.hasOwn(no?.codes ?? {}, code) ? no!.codes![code]! : null)
  // a code is a word of the system, so it is read like its other words
  const said = saidBy({ message: words ?? code ?? '' }, secrets)
  if (meaning === 'day_used_up') return usedUp(system, said)
  const status = meaning === null ? refusal.status : STATUS[meaning]
  if (status === null) return new CallFailure('refused', 'error_in_answer', `${system} refused this.${said}`)
  return failureOf(status, { system, headers, now: at, words: said, waitMs: untilReset(refusals, { answer, headers, now: at }), said: meaning === null ? `(it answered ${status} for this)` : code === null || code === words ? '' : `("${/^[\w.-]{1,60}$/.test(code) ? code : 'a code of its own'}")` })
}

/** How long its limit still holds. Null: neither a header of its own nor the answer says it. The last one counts where several limits are reached. */
function untilReset(refusals: AppDescription['refusals'], { answer, headers, now }: { answer: Json | undefined; headers: Headers; now: Date }): number | null {
  const all = (refusals?.resets ?? []).flatMap(({ header, at: place, in: unit, while: only }) => {
    const there = place === undefined || answer === undefined ? undefined : valueAt(answer, place)
    const value = header === undefined ? (typeof there === 'number' ? String(there) : typeof there === 'string' ? there.trim() : '') : (headers.get(header)?.trim() ?? '')
    if (!/^\d{1,15}(?:\.\d+)?$/.test(value) || (only && headers.get(only.header)?.trim() !== only.is)) return []
    return [Math.ceil(Number(value) * (unit === 'milliseconds' ? 1 : 1000)) - (unit === 'seconds_from_now' ? 0 : now.getTime())]
  })
  return all.length === 0 ? null : Math.max(0, ...all)
}

/** One code can have two meanings, and then the words beside it say which one it is. */
function otherMeaning(answer: Json | undefined, about: ReadonlyArray<{ says: string; means: Meaning }>): Meaning | null {
  if (answer === undefined || about.length === 0) return null
  const said = JSON.stringify(answer).toLowerCase()
  return about.find((one) => said.includes(one.says.toLowerCase()))?.means ?? null
}

/** What a bad status means here, by the code in the answer and by what else the description knows of it, and which field is wrong. */
export function meantBy(answer: Json | undefined, status: number, refusals: AppDescription['refusals'], { isChange = false, headers = new Headers(), now = new Date(0) }: { isChange?: boolean; headers?: Headers; now?: Date } = {}): Meant {
  if (!refusals) return { as: null, words: null }
  const { code: at, finer, between, codes, unless = [], statuses = {}, details = [] } = refusals
  const codeAt = (place: Place | undefined): string[] => {
    const found = answer === undefined || place === undefined ? undefined : valueAt(answer, place)
    return typeof found === 'string' || typeof found === 'number' ? [String(found)] : []
  }
  // the finer one stands last, and the last one that means something counts
  const all = [...codeAt(at).flatMap((code) => (between === undefined ? [code] : code.split(between))), ...codeAt(finer)]
  const other = otherMeaning(answer, unless.filter((one) => (isChange || one.only_changes !== true) && (one.status === undefined ? all.includes(one.code!) : one.status === status)))
  const known = all.findLast((one) => Object.hasOwn(codes, one))
  const meaning = other ?? (known === undefined ? null : codes[known]!) ?? (Object.hasOwn(statuses, String(status)) ? statuses[String(status)]! : null)
  const line = (one: Json, says: string | undefined) => (says === undefined ? one : (entryFrom(one, { fields: { words: { text: says } } }, ['words']) as JsonObject).words)
  const words = answer === undefined ? [] : typeof answer === 'string' ? [answer] : details.flatMap(({ at: place, says }) => valuesAt(answer, stepsOf(place)).map((one) => line(one, says))).filter((one): one is string => typeof one === 'string')
  // one place can say the same as another one, with more around it
  const own = [...new Set(words)].filter((one, _, every) => !every.some((other) => other !== one && other.includes(one)))
  const wait = untilReset(refusals, { answer, headers, now })
  return { as: meaning === null || meaning === 'day_used_up' ? meaning : STATUS[meaning], words: own.length === 0 ? null : own.join(' '), ...(wait !== null && { waitMs: wait }), ...(all.length > 0 && { codes: all }) }
}
/** An error of SOAP has a code too, and it means the same as in the other answers of the system: it is put where they have it. */
export function asRefusal(answer: Json | undefined, refusals: AppDescription['refusals']): Json | undefined {
  const codes = typeof answer === 'object' && answer !== null && !Array.isArray(answer) && Array.isArray(answer.fault) ? answer.fault : []
  if (!refusals || codes.length === 0) return answer
  return stepsOf(refusals.code).reduceRight<Json>((inside, step) => (typeof step === 'number' ? [...Array.from({ length: step }, () => null), inside] : { [step]: inside }), codes.at(-1)!)
}
/** Every value at a place. Here "*" is each field of an object too: some systems write what is wrong below the name of its field. */
function valuesAt(value: Json, [step, ...rest]: ReadonlyArray<string | number>): Json[] {
  if (step === undefined) return [value]
  if (typeof value !== 'object' || value === null) return []
  if (step === '*') return Object.values(value).slice(0, 20).flatMap((one) => valuesAt(one, rest))
  return Object.hasOwn(value, String(step)) ? valuesAt((value as JsonObject)[String(step)]!, rest) : []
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
  if (typeof version === 'object' && !Array.isArray(version)) {
    const at = Date.parse(String(timeFrom(valueAt(answer, version.http_date, run))))
    return Number.isNaN(at) ? null : new Date(at).toUTCString()
  }
  const found = version === undefined ? undefined : valueAt(answer, version, run)
  return typeof found === 'string' || typeof found === 'number' ? String(found) : version === undefined ? headers.get('etag') : null
}

/** The texts in the fields of an answer that say something about a person, each once: for whoever makes something else of them. */
export function personalWordsIn({ personal = {} }: Pick<ActionDescription, 'personal'>, output: Json): PersonalWord[] {
  const textsAt = (value: Json | undefined, fields: readonly string[]): string[] => {
    if (Array.isArray(value)) return value.flatMap((one) => textsAt(one, fields))
    const [field, ...inside] = fields
    if (field === undefined) return typeof value === 'string' && value.trim() !== '' ? [value.trim()] : []
    return typeof value === 'object' && value !== null && Object.hasOwn(value, field) ? textsAt(value[field], inside) : []
  }
  const all = Object.entries(personal).flatMap(([path, is]) => textsAt(output, path.split('.')).map((value) => ({ value, is })))
  return [...new Map(all.map((word) => [`${word.is} ${word.value}`, word])).values()]
}

/** Which fields of the answer say something about a person, for the checks of what comes in: `manager.name` of a description lies inside of `manager`. */
export function personalIn({ personal }: Pick<ActionDescription, 'personal'>): { personal?: PersonalFields } {
  if (personal === undefined) return {}
  type Branch = { [field: string]: ContentShape | Branch }
  const all: Branch = {}
  for (const [path, kind] of Object.entries(personal)) {
    const fields = path.split('.')
    const last = fields.pop()!
    let at = all
    for (const field of fields) at = (Object.hasOwn(at, field) && typeof at[field] === 'object' ? at[field] : (at[field] = {})) as Branch
    at[last] = kind
  }
  return { personal: all }
}
