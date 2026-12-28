/**
 * Where the format takes one of several forms: a limit in money or in how often, a start by hand or by the clock, "stop" or steps of its
 * own. A form asks for one of them first. Each has a name that comes from the format, so a page can have its own words for it.
 */
import { against, formsAt, isFields, type JsonSchema } from '../hints/json-schema.ts'
import { at } from '../hints/here.ts'
import type { PartName, StepPath } from '../schema/index.ts'
import type { Json } from '../schema/values.ts'

export interface Way {
  /** `schedule` for `kind: schedule`, `stop` for the word "stop", or the field that only this form has: `sum_of`. */
  id: string
  schema: JsonSchema
  /** What stands in the file when a person takes this form: only what makes it this one. */
  blank: Json
}

const isObject = ({ type }: JsonSchema) => type === 'object'
/** The words and numbers that a schema names one by one. */
const wordsOf = ({ const: only, enum: values }: JsonSchema): Json[] | null => (only !== undefined ? [only as Json] : values ? (values as Json[]) : null)
/** A field that says in one word which form it is: `kind: schedule`, `max: none`. */
const markOf = ({ properties = {}, required = [] }: JsonSchema) => required.find((name) => properties[name]?.const !== undefined)

/** The values of a field that can only be chosen, or null when it is something else. */
export function choicesOf(schemas: readonly JsonSchema[]): Json[] | null {
  const words = schemas.map(wordsOf)
  return words.length > 0 && words.every((one) => one !== null) ? [...new Set(words.flat())] as Json[] : null
}

/** The forms of a place, in the order of the format. Empty when there is only one. */
export function waysOf(schemas: readonly JsonSchema[]): Way[] {
  // Several simple values, such as a text or a number, are one field to fill in
  if (schemas.length < 2 || !schemas.some(({ type }) => type === 'object' || type === 'array' || type === 'null')) return []
  const objects = schemas.filter(isObject)
  const isSimple = (schema: JsonSchema) => !isObject(schema) && schema.type !== 'array' && schema.type !== 'null' && wordsOf(schema) === null
  const simple = schemas.filter(isSimple)
  return schemas.flatMap((schema): Way[] => {
    // A text, a number or true and false: one value, whatever it is
    if (isSimple(schema)) return schema === simple[0] ? [{ id: 'one', schema: simple.length === 1 ? schema : {}, blank: '' }] : []
    const words = wordsOf(schema)
    if (words) return words.map((word) => ({ id: String(word), schema, blank: word }))
    if (schema.type === 'array') return [{ id: 'list', schema, blank: [] }]
    if (schema.type === 'null') return [{ id: 'null', schema, blank: null }]
    const { properties = {}, required = [] } = schema
    // Its names are chosen by the person: a column for each field
    if (Object.keys(properties).length === 0) return [{ id: 'map', schema, blank: {} }]
    const mark = markOf(schema)
    if (mark !== undefined) return [{ id: String(properties[mark]!.const), schema, blank: { [mark]: properties[mark]!.const as Json } }]
    const own = required.find((name) => objects.every((other) => other === schema || !Object.hasOwn(other.properties ?? {}, name))) ?? required[0]
    // Nothing in it has to be there: the first of its fields gives it a name
    return own === undefined ? [{ id: Object.keys(properties)[0]!, schema, blank: { [Object.keys(properties)[0]!]: '' } }] : [{ id: own, schema, blank: { [own]: '' } }]
  })
}

/** The form that a value has. Undefined when it could be several, as an empty group. */
export function wayOf(ways: readonly Way[], value: unknown): Way | undefined {
  if (value === undefined) return undefined
  const word = ways.find(({ blank }) => typeof blank !== 'object' && blank !== '' && blank === value)
  if (word) return word
  if (typeof value !== 'object' && ways.some(({ id }) => id === 'one')) return ways.find(({ id }) => id === 'one')
  const isWord = (way: Way) => typeof way.blank !== 'object' && way.blank !== ''
  const wrong = ways.filter((way) => !isWord(way)).map((way) => ({ way, count: value === null ? (way.blank === null ? 0 : 100) : way.id === 'one' && typeof value === 'object' ? 100 : against(way.schema, value) }))
  const least = Math.min(...wrong.map(({ count }) => count))
  const fitting = least >= 100 ? [] : wrong.filter(({ count }) => count === least).map(({ way }) => way)
  if (fitting.length < 2) return fitting[0]
  // The field that makes a form what it is, although it is still empty
  const begun = fitting.filter(({ blank }) => isFields(value) && isFields(blank) && Object.hasOwn(value, Object.keys(blank)[0]!))
  return begun.length === 1 ? begun[0] : undefined
}

/** A value in another form. What both have goes along: the time and the person of a limit, the title of a start. */
export function inWay(ways: readonly Way[], { schema, blank }: Way, value: unknown): Json {
  if (schema.type === 'array') return isFields(value) && schema.items && fitsIn(schema.items, value) ? [value as Json] : []
  if (!isFields(blank)) return structuredClone(blank)
  const from = Array.isArray(value) ? (value as unknown[])[0] : value
  // The word that makes it the form that it has now: "never" is no condition
  const now = wayOf(ways, from)
  const word = now && markOf(now.schema)
  const kept = isFields(from) ? Object.entries(from).filter(([name, inner]) => {
    const field = schema.properties?.[name]
    return field !== undefined && name !== word && inner !== '' && (field.const === undefined ? fitsIn(field, inner) : field.const === inner)
  }) : []
  return { ...(blank as { [name: string]: Json }), ...(Object.fromEntries(kept) as { [name: string]: Json }) }
}
const fitsIn = (field: JsonSchema, value: unknown) => {
  const ways = field.anyOf ?? field.oneOf
  return field.$ref !== undefined || (ways ? ways.some((one) => against(one, value) === 0) : against(field, value) === 0)
}

/**
 * Every form of the place `path` of a file. The form of the group around it counts from the moment in which a person has chosen it: in
 * `call: { query: "" }` the query is one to a database, although a request to a web service can have a field of this name too.
 */
export function formsOf(part: PartName, file: unknown, path: StepPath): JsonSchema[] {
  return formsAt(part, file, path, (around) => {
    if (around.length < 2) return around
    const group = path.slice(0, -1)
    const now = wayOf(waysOf(formsOf(part, file, group)), at(file, group))
    return now && isObject(now.schema) ? [now.schema] : around
  })
}
