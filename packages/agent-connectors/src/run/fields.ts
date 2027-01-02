/**
 * The fields that a kind of record has in one company: what they are called there, what they hold, and what can be chosen. A change is held
 * against them before it leaves, so that a text is not cut over there, and so that whoever wrote it hears the name of the field.
 */
import { parseJson } from '@nexgile/agent-spec/json-text'
import { BadInput, NotAllowed } from '../calls/fill.ts'
import type { Json, JsonObject } from '../json.ts'
import { isText } from './common.ts'

export const FIELD_TYPES = ['text', 'integer', 'decimal', 'boolean', 'date', 'date-time', 'choice', 'choices', 'record', 'other'] as const
/** `record`: the number of another record. `other`: nothing that a package can hold, such as a place on a map. */
export type FieldType = (typeof FIELD_TYPES)[number]

export interface RecordField {
  /** For packages, as `fieldNameOf` makes it from the name over there: `Contract_Level__c`. */
  name: string
  /** What the system calls it, when a package cannot write that: "Contract level", or a number. */
  key?: string
  /** As people see it over there. */
  title: string
  type: FieldType
  /** For `choice` and `choices`: what is stored, and what people see. `goesWith`: what another field has to say then, such as the state of a status. */
  choices?: Array<{ value: string; title: string; goesWith?: string }>
  /** For `record`: the kinds that it may name. `key`: what a change calls it then. `says`: how an answer names this kind, when it does so in another way. */
  to?: Array<{ kind: string; key: string; says?: string }>
  /** For `record`: how a question goes on from here to a field of the record that it names, such as `Account` for `AccountId`. */
  way?: string
  /** It is an amount of money, so it has a currency. */
  isAmount?: true
  /** The most signs of a text. */
  most?: number
  /** A new record needs it. */
  isNeeded?: true
  /** The account may read it, but not write it: neither into a new record, nor into one that is there. */
  isFixed?: true
  /** It holds what people see of another field, such as the words of a choice that is a number. */
  wordsOf?: string
  /** What people wrote about it over there. */
  about?: string
}

export interface KindName {
  /** As the system calls it: `Case`. */
  kind: string
  title: string
}
export interface RecordKind extends KindName {
  /** The fields with the number and the name of a record, for a system where each kind has its own. */
  number?: string
  called?: string
  /** What the pages of the system call this kind, when it is another name. */
  page?: string
  /** What a call has to name, when the kind was asked for by its address. */
  at?: string
  /** Those that the account may see, and no others. */
  fields: RecordField[]
}

/** Neither found nor allowed: both look the same from outside, and a system says the same for both. */
export const noKind = (system: string, kind: string): BadInput => new BadInput(`${system} has no kind of record "${kind}", or the account of the connection may not see it.`)

/**
 * A kind of record as it can be used, also when the system has left out something of it: nobody can ask for a field without a name, or choose what has no
 * value. What has no title is called by its name.
 */
export const wholeKind = (kind: string, there: RecordKind | null): RecordKind | null => there && {
  ...there, title: there.title ?? kind,
  fields: there.fields.filter(({ name }) => isText(name)).map(({ choices, ...one }) => ({
    ...one, title: one.title ?? one.name, ...(choices && { choices: choices.filter(({ value }) => typeof value === 'string').map((choice) => ({ ...choice, title: choice.title ?? choice.value })) }),
  })),
}

const named = (names: readonly string[]): string => names.map((name) => `"${name}"`).join(', ')

/** The one that somebody may have meant: the same letters, or the title in place of the name. */
function near({ fields }: RecordKind, name: string): string {
  const bare = (text: string) => text.toLowerCase().replaceAll(/__c$|[^\p{L}\p{N}]/gu, '')
  const found = fields.find((one) => bare(one.name) === bare(name) || bare(one.title) === bare(name))
  return found ? ` Did you mean "${found.name}"?` : ''
}

/** Those of the names that can be asked for. A system may refuse the whole question because of one that is not there. The answer says what is left out. */
export function seenFields(kind: RecordKind, names: readonly string[]): RecordField[] {
  const there = new Map(kind.fields.map((one) => [one.name, one]))
  return names.flatMap((name) => there.get(name) ?? [])
}

const DAY = /^\d{4}-\d\d-\d\d$/
const DECIMAL = /^-?\d{1,18}(?:\.\d{1,6})?$/

/**
 * The values of the company's fields as the system takes them, by the names over there. `isNew`: also whether a field is missing that a new record needs. `BadInput` names
 * the field and what is wrong with it, and never the value.
 */
export function writtenFields(read: RecordKind, values: JsonObject, { isNew, given = [] }: { isNew: boolean; /** Fields that the action fills by itself. */ given?: readonly string[] }): JsonObject {
  const kind = wholeKind(read.kind, read)!
  const there = new Map(kind.fields.map((one) => [one.name, one]))
  const written = Object.entries(values).map(([name, value]): [string, Json] => {
    const field = there.get(name)
    if (!field) throw new BadInput(`"${kind.title}" has no field "${name}", or the account may not see it.${near(kind, name)}`)
    if (field.isFixed && kind.fields.every(({ isFixed }) => isFixed)) throw new NotAllowed(`The account of the connection may only read "${kind.title}", and write none of its fields.`)
    if (field.isFixed) throw new BadInput(`The account may not write the field "${name}" of "${kind.title}".`)
    return [field.key ?? name, value === null ? null : writtenValue(field, value)]
  })
  if (isNew) {
    const isThere = (name: string) => given.includes(name) || (Object.hasOwn(values, name) && values[name] !== null && values[name] !== '')
    const missing = kind.fields.filter((one) => one.isNeeded && !one.isFixed && !isThere(one.name)).map(({ name }) => name)
    if (missing.length > 0) throw new BadInput(`A new "${kind.title}" needs ${named(missing)} here.`)
  }
  return Object.fromEntries(written)
}

function writtenValue({ name, type, choices = [], most }: RecordField, value: Json): Json {
  const bad = (what: string) => new BadInput(`"${name}" ${what}.`)
  if (type === 'choices') {
    const all = Array.isArray(value) ? value : [value]
    for (const one of all) if (!choices.some((choice) => choice.value === one)) throw bad(choiceWords(choices))
    return all
  }
  if (typeof value === 'object') throw bad('takes one value, and not a list or an object')
  if (type === 'boolean') {
    if (typeof value !== 'boolean') throw bad('has to be true or false')
    return value
  }
  if (type === 'integer' || type === 'decimal') {
    const text = String(value)
    if (typeof value === 'boolean' || !DECIMAL.test(text) || (type === 'integer' && text.includes('.'))) throw bad(type === 'integer' ? 'has to be a whole number' : 'has to be a number')
    const number = Number(text)
    if (!isHeldAsNumber(text)) throw bad('has more digits than a number can hold')
    return number
  }
  const text = String(value)
  if (type === 'choice' && !choices.some((choice) => choice.value === text)) throw bad(choiceWords(choices))
  if (type === 'date' && !(DAY.test(text) && !Number.isNaN(Date.parse(text)))) throw bad('has to be a day, such as "2027-03-31"')
  if (type === 'date-time' && !(/T.*(?:Z|[+-]\d\d:?\d\d)$/.test(text) && !Number.isNaN(Date.parse(text)))) throw bad('has to be a time with its zone, such as "2027-03-31T08:00:00Z"')
  if (type === 'other') throw bad('holds something that cannot be written from here')
  // it would be cut over there, or refused with words that name no field
  if (most !== undefined && [...text].length > most) throw bad(`has at most ${most} characters`)
  return text
}
/** JSON that somebody has written for a value. A number in it that would be another one over there is refused. Anything that is no JSON throws a `SyntaxError`. */
export const jsonOfText = (name: string, text: string): Json =>
  parseJson(text, (digits) => {
    throw new BadInput(`${name} has the number ${digits} in it, and that is more digits than a number can hold. Write it as a text, in quotes.`)
  }) as Json
const withoutZeros = (text: string): string => (text.includes('.') ? text.replace(/\.?0+$/, '') : text)
/** An amount is a text here, and JSON would round one with many digits. Whether every digit of this one stays. */
export function isHeldAsNumber(text: string): boolean {
  if (!/^-?\d+(?:\.\d+)?$/.test(text)) return false
  const number = Number(text)
  return Number.isInteger(number) ? BigInt(number) === BigInt(text.split('.')[0]!) && !/\.0*[1-9]/.test(text) : withoutZeros(String(number)) === withoutZeros(text)
}
const MOST_NAMED = 20
const choiceWords = (choices: readonly { value: string }[]): string => `has to be one of ${named(choices.slice(0, MOST_NAMED).map(({ value }) => value))}${choices.length > MOST_NAMED ? ` and ${choices.length - MOST_NAMED} more` : ''}`
