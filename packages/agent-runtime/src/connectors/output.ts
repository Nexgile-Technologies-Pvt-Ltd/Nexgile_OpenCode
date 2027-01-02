/** What a system answered, in the form that the package names: other fields are left out, and an amount that came as a number is a text. */
import { NUMBER_WORDS } from '@nexgile/agent-spec/checked-numbers'
import { DataSchemaSchema, fitAnswer, pathText, type DataSchema, type TextData } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject } from '../contracts/index.ts'
import { CallFailure } from './failure.ts'
import { hasTooManyDigits } from './numbers.ts'

/** Beside a "null" of a read of one row, for whoever reads the answer. */
export const NOTHING_FOUND = 'Nothing was found.'

/** The output schema of a call. A schema of another kind is a mistake of our code. */
export function outputSchemaOf(schema: JsonObject | null): DataSchema | null {
  if (schema === null) return null
  const result = DataSchemaSchema.safeParse(schema)
  if (!result.success) throw new TypeError(`This is no output schema: ${result.error.issues[0]!.message}`)
  return result.data
}

/** `notes`: gets what stands in the answer in the place of a field that the package names and that is not there. */
export function fitted(schema: DataSchema | null, value: Json, system: string, notes: string[] = []): Json {
  if (schema === null) return value
  const result = fitAnswer(schema, value)
  if (result.ok) {
    notes.push(...inOtherLetters(schema, value))
    return result.value
  }
  // the message of a problem can hold a value, and this text goes where no content check looks
  const [{ path, code }] = result.problems as [(typeof result.problems)[0]]
  const place = path.length === 0 ? 'it' : `"${pathText(path)}"`
  const no = (what: string): CallFailure => new CallFailure('unusable', 'bad_answer', `The answer of ${system} does not fit the output that the package names: ${place} ${what}`)
  const [field, found] = [schemaAt(schema, path), at(value, path)]
  const help = helpWith(field, found)
  if (help !== null) throw no(help)
  const inside = envelopeOf(schema, value)
  const now = inside === null ? '' : ` What the package names lies in "${inside}" of the answer: perhaps the system puts it there now.`
  switch (code) {
    case 'missing': {
      const other = otherLettersOf(at(value, path.slice(0, -1)), schemaAt(schema, path.slice(0, -1)), String(path.at(-1)))
      throw no(`is missing.${other === null ? now : ` It has "${other}", which the package does not name: perhaps the system calls it so now.`}`)
    }
    case 'unknown_field': throw no('is not named.')
    case 'wrong_type': throw no(`${found === null ? 'has nothing in it (null), and the package says that there always is something. "nullable: true" in the output lets it through' : `is of another kind: the package names ${wanted(field)}, and it came as ${kindOf(found)}`}.${now}`)
    case 'wrong_value': throw no(`has a value that is not possible there${whyNot(field, found)}.`)
  }
}

const KINDS: Record<DataSchema['type'], string> = { string: 'a text', integer: 'a whole number', boolean: 'true or false', array: 'a list', object: 'a group of fields' }
const wanted = (field: DataSchema | undefined): string => (field === undefined ? 'something else' : field.type === 'string' && field.format === 'decimal' ? 'an amount' : KINDS[field.type])
const kindOf = (value: unknown): string =>
  Array.isArray(value) ? 'a list' : typeof value === 'object' ? 'a group of fields' : typeof value === 'number' ? (Number.isInteger(value) ? 'a number' : 'a number with a part behind the point') : typeof value === 'boolean' ? 'true or false' : 'a text'

/** Of the value only what a word of the package says about it. */
function whyNot(field: DataSchema | undefined, value: unknown): string {
  if (field === undefined || !('enum' in field) || !field.enum) return boundsOf(field)
  const choices = field.enum.slice(0, MOST_CHOICES).map((one) => `"${one}"`).join(', ') + (field.enum.length > MOST_CHOICES ? ', …' : '')
  const same = typeof value === 'string' ? field.enum.find((one) => plainName(String(one)) === plainName(value)) : undefined
  return same === undefined ? `: it is none of ${choices}, which the package names` : `: it is "${same}" in other letters, and the package names ${choices}`
}
const MOST_CHOICES = 12
const WRITTEN: Partial<Record<NonNullable<TextData['format']>, string>> = { decimal: 'an amount such as "12.50"', date: 'a day such as "2027-01-31"', 'date-time': 'a time with its zone such as "2027-01-31T09:00:00Z"', time: 'a time of day such as "09:30"', email: 'an email address', uri: 'a full address such as "https://acme.test/a"', ...NUMBER_WORDS }
function boundsOf(field: DataSchema | undefined): string {
  if (field === undefined || field.type === 'boolean' || field.type === 'object') return ''
  const [least, most, of] =
    field.type === 'array' ? [field.minItems, field.maxItems, ' entries'] : field.type === 'integer' || field.format === 'decimal' ? [field.minimum, field.maximum, ''] : [field.minLength, field.maxLength, ' characters']
  const written = field.type === 'string' && field.format !== undefined ? WRITTEN[field.format] : undefined
  const limits = [...(written === undefined ? [] : [written]), ...(least === undefined ? [] : [`at least ${least}${of}`]), ...(most === undefined ? [] : [`at most ${most}${of}`])]
  return limits.length === 0 ? '' : `: the package names ${limits.join(', ')}`
}

/** `creditLimit`, `credit_limit` and `Credit-Limit` are one name. */
const plainName = (name: string): string => name.replaceAll(/[^\p{L}\p{N}]/gu, '').toLowerCase()
type Fields = Readonly<Record<string, unknown>>
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)

/** What a system calls this field when only its letters are others, and the package does not name it. A name that is nothing like it can hold anything, so it is not said. */
function otherLettersOf(value: unknown, schema: DataSchema | undefined, name: string): string | null {
  if (!isFields(value) || schema?.type !== 'object') return null
  const plain = plainName(name)
  return Object.keys(value).find((key) => key !== name && !Object.hasOwn(schema.properties, key) && plainName(key) === plain && /^[\p{L}\p{N} _.:@$-]+$/u.test(key) && key.length <= 2 * name.length + 4) ?? null
}

/** Of a longer answer the beginning says enough. */
const MOST_LOOKED_AT = 20_000
/** The fields that may be missing, are missing, and stand in the answer in other letters. Once for each, also when a list has it many times. */
function inOtherLetters(schema: DataSchema, whole: unknown): string[] {
  const found = new Map<string, string>()
  let left = MOST_LOOKED_AT
  const look = (schema: DataSchema, value: unknown, path: string): void => {
    if (left-- <= 0) return
    if (schema.type === 'array' && Array.isArray(value) && (schema.items.type === 'object' || schema.items.type === 'array')) {
      for (const one of value) {
        if (left <= 0) return
        look(schema.items, one, `${path}[]`)
      }
    }
    if (schema.type !== 'object' || !isFields(value)) return
    for (const [name, field] of Object.entries(schema.properties)) {
      const at = path === '' ? name : `${path}.${name}`
      if (Object.hasOwn(value, name)) {
        if (field.type === 'object' || field.type === 'array') look(field, value[name], at)
      } else if (!found.has(at)) {
        const other = otherLettersOf(value, schema, name)
        if (other !== null) found.set(at, other)
      }
    }
  }
  look(schema, whole, '')
  const inside = envelopeOf(schema, whole)
  if (inside !== null) return [`Nothing that the package names is in this answer. It lies in "${inside}": perhaps the system puts it there now.`]
  return [...found].map(([at, other]) => `"${at}" is not in this answer. It has "${other}", which the package does not name: perhaps the system calls it so now.`)
}

/** In so many names systems pack what they give. Another name can hold anything, so it is not said. */
const ENVELOPES = ['data', 'result', 'results', 'items', 'records', 'rows', 'values', 'value', 'entries', 'elements', 'list', 'content', 'response', 'payload', 'body', 'd', 'hits', 'objects', '_embedded']
function envelopeOf(schema: DataSchema, value: unknown): string | null {
  if (!isFields(value)) return null
  const named = schema.type === 'object' ? Object.keys(schema.properties) : []
  // nothing that the package names stands where it is expected
  if (named.some((name) => Object.hasOwn(value, name))) return null
  return ENVELOPES.find((name) => Object.hasOwn(value, name) && hasNamed(schema, value[name], named)) ?? null
}
const hasNamed = (schema: DataSchema, inside: unknown, named: readonly string[]): boolean =>
  (schema.type === 'object' ? isFields(inside) && named.some((name) => Object.hasOwn(inside, name)) : schema.type === 'array' && Array.isArray(inside)) && fitAnswer(schema, inside).ok

type Path = ReadonlyArray<string | number>
const at = (value: unknown, path: Path): unknown => path.reduce<unknown>((inside, key) => (inside as Record<string | number, unknown> | null | undefined)?.[key], value)

function schemaAt(schema: DataSchema, path: Path): DataSchema | undefined {
  return path.reduce<DataSchema | undefined>((inside, key) => (inside?.type === 'array' ? inside.items : inside?.type === 'object' ? inside.properties[key] : undefined), schema)
}

/** A right number that the field cannot hold: what the package can say instead. */
function helpWith(field: DataSchema | undefined, value: unknown): string | null {
  if (field?.type === 'string' && field.format === 'decimal' && hasTooManyDigits(value)) return 'has more digits than an amount can have, which are at most 18 before the point and 6 behind it. Leave "format: decimal" out of this field: then it is a text with every digit.'
  if (field?.type === 'string' && field.format === 'decimal' && field.sent_as !== 'number' && typeof value === 'number') return 'came as a number of JSON. Say "sent_as: number" for this field.'
  if (field?.type === 'integer' && typeof value === 'string' && /^-?\d{16,}$/.test(value)) return 'is a whole number with more digits than JSON holds exactly. Make this field a text ("type: string"): then it comes with every digit.'
  return null
}
