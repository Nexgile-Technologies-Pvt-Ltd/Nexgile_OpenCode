/**
 * The form in which a person answers what a system asks back (`elicitation/create` of an MCP server, CNX-11), and the answer as the system
 * wants it. The kinds of fields of the protocol are few and flat, and nearly those of a question of ours: a number becomes a decimal, and a
 * choice has its words in the details.
 *
 * The titles come from outside. So they are cut to what a form can show, and a field for which there is no kind here is left out when the
 * system can do without it.
 */
import type { DataSchema, ObjectData } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject, QuestionFieldDetails } from '../contracts/index.ts'
import { FORM_LIMITS, formProblem } from '../people/form.ts'

const MOST = { title: 200, description: 1_000, message: 5_000, options: 300, option: 500 } as const
/** A system can also want nothing but a yes: a form without a field. */
const CONFIRM = 'confirm'

interface AskedField {
  /** As the system calls it. */
  name: string
  schema: DataSchema
  details?: QuestionFieldDetails
  isNumber: boolean
}
export interface AskedForm {
  message: string
  form: ObjectData
  details: Record<string, QuestionFieldDetails>
  /** The fields of the system by their names in our form. Empty: it only wants a yes. */
  fields: ReadonlyMap<string, AskedField>
}

const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)
const cut = (text: string, most: number): string => (text.length > most ? `${text.slice(0, most).toWellFormed()}…` : text)
const wordsOf = (value: unknown, most: number): string | undefined => (typeof value === 'string' && value.trim() !== '' ? cut(value, most) : undefined)
const wholeOf = (value: unknown): number | undefined => (typeof value === 'number' && Number.isSafeInteger(value) ? value : undefined)
const decimalOf = (value: unknown): string | undefined => (typeof value === 'number' && Number.isFinite(value) && !String(value).includes('e') ? String(value) : undefined)
/** Only what is there. A field with `undefined` is another one than a field that is missing. */
const only = <T extends object>(fields: T): T => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as T

/** The choices of a field: the older versions name them in `enum` and `enumNames`, the newer ones in `oneOf` or `anyOf` with a title each. Null: it has none that can be shown. */
function choicesOf(schema: JsonObject): { values: string[]; words: Record<string, string> } | null {
  const named = [schema.oneOf, schema.anyOf].find(Array.isArray)
  const values = named ? named.map((one) => (isObject(one) ? one.const : null)) : Array.isArray(schema.enum) ? schema.enum : null
  if (values === null || values.length === 0 || values.length > MOST.options || !values.every((one): one is string => typeof one === 'string' && one !== '' && one.length <= MOST.option) || new Set(values).size !== values.length) return null
  const titles = named ? named.map((one) => (one as JsonObject).title) : Array.isArray(schema.enumNames) ? schema.enumNames : []
  return { values, words: Object.fromEntries(values.flatMap((value, at) => (wordsOf(titles[at], MOST.title) ? [[value, wordsOf(titles[at], MOST.title)!]] : []))) }
}

function fieldOf(name: string, asked: Json): AskedField | null {
  if (!isObject(asked)) return null
  const suggested = asked.default === undefined || isObject(asked.default) ? undefined : cut([asked.default].flat().map(String).join(', '), MOST.title)
  const pattern = wordsOf(asked.pattern, MOST.title)
  const description = [wordsOf(asked.description, MOST.description), pattern && `It has to look like this: ${pattern}`, suggested && `The system suggests: ${suggested}`].filter(Boolean).join('\n')
  const base = only({ title: wordsOf(asked.title, MOST.title) ?? cut(name, MOST.title), description: description || undefined })
  const plain = (schema: DataSchema, isNumber = false): AskedField => ({ name, schema: only({ ...base, ...schema }), isNumber })
  switch (asked.type) {
    case 'boolean':
      return plain({ type: 'boolean' })
    case 'integer':
      return plain(only({ type: 'integer', minimum: wholeOf(asked.minimum), maximum: wholeOf(asked.maximum) }))
    case 'number':
      return plain(only({ type: 'string', format: 'decimal', minimum: decimalOf(asked.minimum), maximum: decimalOf(asked.maximum) }), true)
    case 'array': {
      const choices = isObject(asked.items) ? choicesOf(asked.items) : null
      if (choices === null) return null
      return { ...plain(only({ type: 'array', items: { type: 'string', enum: choices.values }, minItems: wholeOf(asked.minItems), maxItems: wholeOf(asked.maxItems) })), details: { options: choices.words } }
    }
    case 'string': {
      if (asked.enum !== undefined || asked.oneOf !== undefined) {
        const choices = choicesOf(asked)
        return choices && { ...plain({ type: 'string', enum: choices.values }), details: { options: choices.words } }
      }
      const format = (['email', 'uri', 'date', 'date-time'] as const).find((one) => one === asked.format)
      if (format) return plain({ type: 'string', format })
      const least = wholeOf(asked.minLength)
      if (least !== undefined && least > FORM_LIMITS.text) return null
      return plain(only({ type: 'string', minLength: least, maxLength: wholeOf(asked.maxLength) }))
    }
    default:
      return null
  }
}

/** Null: no person can answer this here. */
export function formOfAsked({ params }: JsonObject): AskedForm | null {
  if (!isObject(params) || typeof params.message !== 'string') return null
  const { requestedSchema: schema } = params
  const properties = isObject(schema) && isObject(schema.properties) ? Object.entries(schema.properties) : []
  const needed = isObject(schema) && Array.isArray(schema.required) ? schema.required : []
  const fields = new Map<string, AskedField>()
  for (const [at, [name, asked]] of properties.entries()) {
    const field = fieldOf(name, asked)
    if (field) fields.set(/^[A-Za-z][\w-]{0,99}$/.test(name) ? name : `field ${at + 1}`, field)
    else if (needed.includes(name)) return null
  }
  if (properties.length > 0 && fields.size === 0) return null
  const form: ObjectData = fields.size === 0
    ? { type: 'object', properties: { [CONFIRM]: { type: 'boolean', title: 'Go on' } }, required: [CONFIRM] }
    : { type: 'object', properties: Object.fromEntries([...fields].map(([key, { schema }]) => [key, schema])), required: [...fields].flatMap(([key, { name }]) => (needed.includes(name) ? [key] : [])) }
  if (formProblem(form) !== null) return null
  return { message: cut(params.message, MOST.message), form, details: Object.fromEntries([...fields].flatMap(([key, { details }]) => (details ? [[key, details]] : []))), fields }
}

/** What the system gets for the answer of a person. An answer of null: they do not answer. */
export function toSystem({ fields }: Pick<AskedForm, 'fields'>, answer: Json): JsonObject {
  if (!isObject(answer) || (fields.size === 0 && answer[CONFIRM] !== true)) return { action: 'decline' }
  return { action: 'accept', content: Object.fromEntries(Object.entries(answer).flatMap(([key, value]) => (fields.has(key) ? [[fields.get(key)!.name, fields.get(key)!.isNumber ? Number(value) : value]] : []))) }
}
