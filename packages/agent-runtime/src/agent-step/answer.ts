/**
 * Reads the final answer of an agent (RTM-4). An answer counts only when the whole text is one JSON value that fits
 * the agent's output schema. Nothing is guessed: text around the value, two values or a value of the wrong shape are a
 * problem with a sentence that the model can act on.
 */

import { compile, type JsonSchema, type Validator } from '@earendil-works/pi-schema'
import { formats } from '@earendil-works/pi-schema/formats'
import { isOpenedSign } from '@nexgile/agent-spec/expr'
import { parseJson } from '@nexgile/agent-spec/json-text'
import { checkData, type DataSchema, type ListForm, plainData, TEXT_FORMATS, type TextFormat } from '@nexgile/agent-spec/schema'
import { type ReadList, readShort } from '@nexgile/agent-spec/short-table'
import { DEPTH_MAX, isTooDeep } from '../content-checks/depth.ts'
import { signsIn } from '../content-checks/signs.ts'
import type { Json } from '../contracts/index.ts'
import { unsaveableIn } from '../store/saveable.ts'

export type AnswerProblem = 'empty' | 'not_json' | 'not_short' | 'several_answers' | 'wrong_shape'

export type AnswerReading =
  /** `lists`: it came in the short form (STP-4), with these lists in it. */
  | { ok: true; value: Json; lists?: ReadList[] }
  | { ok: false; problem: AnswerProblem; message: string }

/** At most this many schema errors go back to the model: more do not help it, and each costs tokens. */
const MAX_ERRORS_SHOWN = 10

const holdsSign = (value: unknown): boolean => typeof value === 'string' && signsIn(value).length > 0

/** What a package takes in a text of this form, an answer may say: a moment without seconds, or an address with a letter that ASCII does not have. */
const fitsPackage = (format: string, value: string): boolean => (TEXT_FORMATS as readonly string[]).includes(format) && checkData({ type: 'string', format: format as TextFormat }, value).length === 0
/** A sign such as `[email 1 …]` stands for a value that the model must not see (SHP-3), so it cannot have its form. */
const SIGN_FORMATS = Object.fromEntries(
  Object.entries(formats).map(([name, check]) => [name, (value: string) => holdsSign(value) || check(value) || fitsPackage(name, value)]),
)
/** What a sign cannot fulfil in the place of its value. The gateway checks the input of an action again, with the true value. */
const FORM_OF_A_TEXT = new Set(['format', 'pattern', 'minLength', 'maxLength', 'enum', 'const'])

/** What a step has opened can be a number, or yes or no, and its sign is a text all the same. */
const holdsOpenedAlone = (value: unknown): boolean => typeof value === 'string' && isOpenedSign(value)

/** Compiles a schema once. A reference that names nothing is an error of the package, so it throws here. */
export function compileSchema(schema: JsonSchema): Validator {
  return compile(schema, { formats: SIGN_FORMATS })
}

/** The errors of a value as lines a model and a person understand, or an empty list when the value fits. */
export function schemaErrors(validator: Validator, value: unknown): string[] {
  const errors = validator.errors(value).filter(({ path, keyword, message }) => {
    const at = valueAt(value, path)
    return !(FORM_OF_A_TEXT.has(keyword) && holdsSign(at)) && !(keyword === 'type' && holdsOpenedAlone(at) && !/object|array/.test(message))
  })
  const lines = errors.slice(0, MAX_ERRORS_SHOWN).map((error) => `${readablePath(error.path)}: ${error.message}`)
  if (errors.length > MAX_ERRORS_SHOWN) lines.push(`and ${errors.length - MAX_ERRORS_SHOWN} more`)
  return lines
}

/**
 * A model that writes a letter as an escape gets it wrong now and then, and "\u0000fc" in the place of "ü" is the character 0. No text can have it, neither in
 * the database nor in a business system, so the model hears it and writes the text again.
 */
export function oddSigns(value: unknown): string[] {
  const place = unsaveableIn(value)
  return place === null ? [] : [`${place.join('.') || 'the text'}: has the character 0 or half of a character in it, which no text can have. Write each letter as itself, and not as an escape`]
}

/**
 * `shape` is what the schema was made from, when there is one: it also refuses an amount below its minimum. `form`: how a list may stand in the
 * answer. JSON is always taken, and an answer in the short form goes through the same checks.
 */
export function readAnswer(text: string, validator: Validator, shape?: DataSchema, form: ListForm = 'json'): AnswerReading {
  const body = withoutFence(text.trim())
  if (body === '') {
    return { ok: false, problem: 'empty', message: form === 'json' ? 'The answer was empty. Answer with one JSON value.' : 'The answer was empty. Answer with one value that fits the JSON Schema.' }
  }
  let value: Json
  try {
    value = parseJson(body)
  } catch (error) {
    const short = form === 'json' || !isShort(body) ? null : readShort(body, shape ? { plain: (written, path) => plainAt(shape, written, path) } : {})
    if (short?.ok) return checkedAnswer(shape ? withoutEmpty(shape, short.value) : short.value, validator, shape, short.lists)
    if (short) {
      return { ok: false, problem: 'not_short', message: `The answer is not written as the short form has to be: ${short.why}. Write the whole answer again, in the short form or as JSON, without any text before or after it.` }
    }
    if (startsWithSeveralValues(body)) {
      return {
        ok: false,
        problem: 'several_answers',
        message: 'The answer held more than one JSON value. Answer with exactly one, and nothing around it.',
      }
    }
    return {
      ok: false,
      problem: 'not_json',
      message:
        `The answer was not one JSON value (${reason(error)}). ` +
        'Answer with the JSON value alone, without any text before or after it.',
    }
  }
  return checkedAnswer(value, validator, shape)
}

function checkedAnswer(given: Json, validator: Validator, shape?: DataSchema, lists?: ReadList[]): AnswerReading {
  const value = shape && !isTooDeep(given) ? plainData(shape, given) : given
  // a schema that lets everything through says nothing about it
  const errors = isTooDeep(value) ? [`the answer: has more than ${DEPTH_MAX} lists and objects in each other`] : [...oddSigns(value), ...schemaErrors(validator, value)]
  if (errors.length === 0 && shape) errors.push(...shapeErrors(shape, value))
  if (errors.length > 0) {
    return {
      ok: false,
      problem: 'wrong_shape',
      message: `The answer does not fit the output schema:\n${errors.map((line) => `- ${line}`).join('\n')}`,
    }
  }
  return { ok: true, value, ...(lists && { lists }) }
}

/** Whether a text that is no JSON begins as the short form does: with a name and its colon, or with the head of a list. */
const isShort = (body: string): boolean => /^(?!\{|\[\D)[^\n]*:(?:\s|$)/.test(body)

/** What a word without quotes is where the shape asks for a text: that text, and no number of it. Undefined: what it looks like. */
function plainAt(shape: DataSchema, written: string, path: readonly (string | number)[]): Json | undefined {
  return written !== 'null' && partOf(shape, path)?.type === 'string' ? written : undefined
}
const partOf = (shape: DataSchema, path: readonly (string | number)[]): DataSchema | undefined =>
  path.reduce<DataSchema | undefined>((at, part) => (at?.type === 'array' ? at.items : at?.type === 'object' && Object.hasOwn(at.properties, part) ? at.properties[part] : undefined), shape)

/** A line of a table has a place for each field, so an entry says with null that it does not have one. As JSON, it leaves the field out. */
function withoutEmpty(shape: DataSchema, value: Json): Json {
  if (Array.isArray(value)) return shape.type === 'array' ? value.map((one) => withoutEmpty(shape.items, one)) : value
  if (typeof value !== 'object' || value === null || shape.type !== 'object') return value
  const { properties, required = [] } = shape
  return Object.fromEntries(
    Object.entries(value).flatMap(([name, one]) => {
      const inside = Object.hasOwn(properties, name) ? properties[name]! : null
      if (one === null && inside && !required.includes(name)) return []
      return [[name, inside ? withoutEmpty(inside, one) : one]]
    }),
  )
}

function shapeErrors(shape: DataSchema, value: Json): string[] {
  const at = (path: (string | number)[]) => path.reduce<unknown>((inside, part) => (inside as Record<string, unknown>)[part], value)
  // a sign cannot have the form of its value. In SQL and in an OpenAPI document it is one value inside the whole, and the rest has its form all the same
  const problems = [...checkData(shape, value).filter(({ path }) => !holdsSign(at(path))), ...checkData(shape, withoutSigns(value)).filter(({ path }) => holdsSign(at(path)) && isWritten(shape, path))]
  return problems.slice(0, MAX_ERRORS_SHOWN).map(({ path, message }) => `${path.length === 0 ? 'the value' : path.join('.')}: ${message}`)
}

const withoutSigns = (value: Json): Json => {
  if (typeof value === 'string') return signsIn(value).reduceRight((text, { start, end }) => `${text.slice(0, start)}1${text.slice(end)}`, value)
  if (Array.isArray(value)) return value.map(withoutSigns)
  return typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).map(([name, one]) => [name, withoutSigns(one)])) : value
}
/** Whether the text at this place is SQL or an OpenAPI document. */
function isWritten(shape: DataSchema, path: (string | number)[]): boolean {
  const [part, ...rest] = path
  if (part === undefined) return shape.type === 'string' && (shape.format === 'sql' || shape.format === 'openapi')
  const inside = shape.type === 'array' ? shape.items : shape.type === 'object' && Object.hasOwn(shape.properties, part) ? shape.properties[part] : undefined
  return inside !== undefined && isWritten(inside, rest)
}

/** Models often put the value into one Markdown fence. A fence around the whole answer changes nothing about it. */
function withoutFence(text: string): string {
  const match = /^```[a-zA-Z]*[ \t]*\r?\n([\s\S]*?)\r?\n?```$/.exec(text)
  if (!match) return text
  const inside = match[1] ?? ''
  return inside.includes('```') ? text : inside.trim()
}

/**
 * Whether the text begins with a complete object or list that is followed by another one, in fences or not. Only used
 * to name the problem: such an answer is refused either way.
 */
function startsWithSeveralValues(text: string): boolean {
  const plain = text.replace(/```[a-zA-Z]*/g, ' ').trim()
  const end = endOfFirstValue(plain)
  if (end === null) return false
  const rest = plain.slice(end).trim()
  return rest.startsWith('{') || rest.startsWith('[')
}

/** The index behind the first object or list of the text, or null when the text does not begin with a whole one. */
function endOfFirstValue(text: string): number | null {
  if (!text.startsWith('{') && !text.startsWith('[')) return null
  let depth = 0
  let inString = false
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (inString) {
      if (char === '\\') index++
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') inString = true
    else if (char === '{' || char === '[') depth++
    else if (char === '}' || char === ']') {
      depth--
      if (depth === 0) return index + 1
    }
  }
  return null
}

/** The part of a value that a JSON Pointer names. */
function valueAt(value: unknown, pointer: string): unknown {
  let at = value
  for (const part of pointer.split('/').slice(1)) {
    if (typeof at !== 'object' || at === null) return undefined
    at = (at as Record<string, unknown>)[part.replace(/~1/g, '/').replace(/~0/g, '~')]
  }
  return at
}

function readablePath(pointer: string): string {
  if (pointer === '') return 'the value'
  return pointer
    .slice(1)
    .split('/')
    .map((part) => part.replace(/~1/g, '/').replace(/~0/g, '~'))
    .join('.')
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
