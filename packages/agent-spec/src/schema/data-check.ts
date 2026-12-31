/**
 * Compares a value with a `DataSchema`: an input before it is used, an answer of a system or of a model, a form that a person filled in.
 *
 * `checkData` refuses a field that the schema does not name: use it for everything that goes into an action, an agent or a workflow.
 * `fitData` leaves such fields out and turns a JSON number into the text of an amount where the schema says `sent_as: number`: use it for
 * what comes back from a business system. `sentData` is the other way: what goes to one. `jsonSchemaOf` gives plain JSON Schema for a
 * model or an editor.
 */
import type { DataSchema, ObjectData, TextData } from './data.ts'
import { compareDecimals } from './data.ts'
import { openApiProblem } from '../openapi/index.ts'
import { nameOfSign, nameWritten, strangeIn, written } from '../signs/index.ts'
import { SQL_DATABASE_NAMES, sqlProblem } from '../sql/index.ts'
import { characterCount, EMAIL_PATTERN, isBuiltInName, MOST_OF_EMAIL } from './text.ts'
import { unknownDataField } from './unknown-field.ts'
import { DECIMAL_PATTERN, dateProblem, decimalProblem, decimalSuggestion, momentProblem, TIME_PATTERN, timeOfDayProblem, type Json } from './values.ts'

export interface DataProblem {
  path: (string | number)[]
  code: 'missing' | 'unknown_field' | 'wrong_type' | 'wrong_value'
  message: string
}

/** No more problems than a person or a model can use. */
const MOST_PROBLEMS = 50
const MOST_LEVELS = 64

interface Work {
  /** `check`: the value stays as it is. `fit`: what is not named is left out, and numbers become amounts. `send`: amounts become numbers. */
  way: 'check' | 'fit' | 'send'
  problems: DataProblem[]
}

const kindOf = (value: unknown): string => (value === null ? 'nothing (null)' : Array.isArray(value) ? 'a list' : typeof value === 'object' ? 'a group of fields' : typeof value === 'string' ? 'a text' : typeof value === 'number' ? 'a number' : typeof value === 'boolean' ? 'true or false' : typeof value)
const wanted: Record<DataSchema['type'], string> = { string: 'a text', integer: 'a whole number', boolean: 'true or false', array: 'a list', object: 'a group of fields' }
/** An amount is a text here and nowhere else, so its message says what it is. */
const wantedBy = (schema: DataSchema): string => (schema.type === 'string' && schema.format === 'decimal' ? 'an exact amount' : wanted[schema.type])

function textProblemOf(schema: TextData, value: string): string | null {
  if (schema.enum && !schema.enum.includes(value)) {
    // two texts that look the same, and one of them holds a sign more
    const [strange] = strangeIn(value)
    return `${strange ? `This has a sign in it that nobody sees (${nameOfSign(strange.sign)}), and is` : 'This is'} not one of the possible values: ${schema.enum.slice(0, 20).map((choice) => `"${written(choice)}"`).join(', ')}${schema.enum.length > 20 ? ' and more' : ''}.`
  }
  const count = characterCount(value)
  if (schema.minLength !== undefined && count < schema.minLength) return `This text has ${count} characters. At least ${schema.minLength} are needed.`
  if (schema.maxLength !== undefined && count > schema.maxLength) return `This text has ${count} characters. At most ${schema.maxLength} are possible.`
  switch (schema.format) {
    case 'decimal': {
      const problem = decimalProblem(value)
      if (problem) return problem
      if (schema.minimum !== undefined && compareDecimals(value, schema.minimum) < 0) return `This is less than ${schema.minimum}.`
      if (schema.maximum !== undefined && compareDecimals(value, schema.maximum) > 0) return `This is more than ${schema.maximum}.`
      return null
    }
    case 'date':
      return dateProblem(value)
    case 'date-time':
      return momentProblem(value)
    case 'time':
      return timeOfDayProblem(value)
    case 'email':
      return value.length <= MOST_OF_EMAIL && EMAIL_PATTERN.test(value) ? null : 'This is not an email address.'
    case 'uri':
      return URL.canParse(value) ? null : 'This is not a full address, such as "https://acme.test/a".'
    case 'sql':
      // without its database the package is refused
      return sqlProblem(value, schema.database ?? 'postgres')
    case 'openapi':
      return openApiProblem(value)
    default:
      return null
  }
}

function look(schema: DataSchema, value: unknown, path: (string | number)[], work: Work): Json {
  const report = (code: DataProblem['code'], message: string, at = path) => {
    if (work.problems.length < MOST_PROBLEMS) work.problems.push({ path: at, code, message })
    return null
  }
  if (path.length > MOST_LEVELS) return report('wrong_value', 'This value is too deep.')
  if (value === null || value === undefined) return schema.nullable === true && value === null ? null : report('wrong_type', `Here has to be ${wantedBy(schema)}, not ${value === null ? 'nothing (null)' : 'nothing'}.`)
  const wrong = () => report('wrong_type', `Here has to be ${wantedBy(schema)}, not ${kindOf(value)}.`)
  switch (schema.type) {
    case 'string': {
      if (typeof value === 'number' && schema.format === 'decimal') {
        const text = String(value)
        if (work.way === 'fit' && schema.sent_as === 'number') {
          if (!DECIMAL_PATTERN.test(text)) return report('wrong_value', `The number ${text} has more digits than an amount can hold.`)
          const problem = textProblemOf(schema, text)
          return problem ? report('wrong_value', problem) : text
        }
        const suggestion = decimalSuggestion(value)
        return report('wrong_type', `An amount is a text, so that no digit is lost.${suggestion ? ` Write "${suggestion}".` : ''}`)
      }
      if (typeof value !== 'string') return wrong()
      const problem = textProblemOf(schema, value)
      if (problem) return report('wrong_value', problem)
      if (work.way !== 'send' || schema.format !== 'decimal' || schema.sent_as !== 'number') return value
      const number = Number(value)
      const text = String(number)
      if (!DECIMAL_PATTERN.test(text) || compareDecimals(text, value) !== 0) return report('wrong_value', `The system takes this amount as a JSON number, and that cannot hold all digits of "${value}".`)
      return number
    }
    case 'integer':
      if (typeof value !== 'number') return wrong()
      if (!Number.isSafeInteger(value)) return report('wrong_type', `Here has to be a whole number of at most 15 digits, not ${value}.`)
      if (schema.enum && !schema.enum.includes(value)) return report('wrong_value', `This is not one of the possible values: ${schema.enum.slice(0, 20).join(', ')}.`)
      if (schema.minimum !== undefined && value < schema.minimum) return report('wrong_value', `This is less than ${schema.minimum}.`)
      if (schema.maximum !== undefined && value > schema.maximum) return report('wrong_value', `This is more than ${schema.maximum}.`)
      return value
    case 'boolean':
      return typeof value === 'boolean' ? value : wrong()
    case 'array':
      if (!Array.isArray(value)) return wrong()
      if (schema.minItems !== undefined && value.length < schema.minItems) return report('wrong_value', `This list has ${value.length} items. At least ${schema.minItems} are needed.`)
      if (schema.maxItems !== undefined && value.length > schema.maxItems) return report('wrong_value', `This list has ${value.length} items. At most ${schema.maxItems} are possible.`)
      return value.map((item, index) => look(schema.items, item, [...path, index], work))
    case 'object': {
      if (typeof value !== 'object' || Array.isArray(value)) return wrong()
      const fields = value as Record<string, unknown>
      const result: Record<string, Json> = {}
      for (const [name, field] of Object.entries(schema.properties)) {
        if (!Object.hasOwn(fields, name) || fields[name] === undefined) {
          if (schema.required?.includes(name)) report('missing', `The field "${name}" is missing.`, [...path, name])
          continue
        }
        result[name] = look(field, fields[name], [...path, name], work)
      }
      if (work.way !== 'fit') {
        for (const name of Object.keys(fields)) if (!Object.hasOwn(schema.properties, name)) report('unknown_field', unknownDataField(name, Object.keys(schema.properties)), [...path, name])
      }
      return result
    }
  }
}

/** What is wrong with a value, or an empty list. A field that the schema does not name is wrong. */
export function checkData(schema: DataSchema, value: unknown): DataProblem[] {
  const work: Work = { way: 'check', problems: [] }
  look(schema, value, [], work)
  return work.problems
}

type Changed = { ok: true; value: Json } | { ok: false; problems: DataProblem[] }

function changed(way: 'fit' | 'send', schema: DataSchema, value: unknown): Changed {
  const work: Work = { way, problems: [] }
  const result = look(schema, value, [], work)
  return work.problems.length === 0 ? { ok: true, value: result } : { ok: false, problems: work.problems }
}

/** The value as the schema names it: other fields are left out, and an amount that came as a JSON number is a text. */
export const fitData = (schema: DataSchema, value: unknown): Changed => changed('fit', schema, value)

/**
 * The value as a business system takes it: an amount with `sent_as: number` is a JSON number. One whose digits a number cannot hold is a
 * problem and is never sent. A key, a limit and an approval are made from the value before this.
 */
export const sentData = (schema: DataSchema, value: unknown): Changed => changed('send', schema, value)

/**
 * What a person left empty, or a cell with nothing in it: a field that has to be there and may be null is null. Nobody can write "null" into a
 * field of a form. Nothing else is added, so a field that is needed is still missing.
 */
export function withNulls(schema: ObjectData, value: { readonly [name: string]: Json }): { [name: string]: Json } {
  const given = Object.entries(value).map(([name, one]): [string, Json] => {
    const inner = Object.hasOwn(schema.properties, name) ? schema.properties[name] : undefined
    return [name, inner?.type === 'object' && typeof one === 'object' && one !== null && !Array.isArray(one) ? withNulls(inner, one) : one]
  })
  const empty = (schema.required ?? []).filter((name) => !Object.hasOwn(value, name) && schema.properties[name]?.nullable === true).map((name): [string, Json] => [name, null])
  return Object.fromEntries([...given, ...empty])
}

/** Plain JSON Schema (2020-12) of a shape: without the words that only this format has. */
export function jsonSchemaOf(schema: DataSchema): { [key: string]: Json } {
  const { nullable, ...rest } = schema
  const result: { [key: string]: Json } = { ...(rest as unknown as { [key: string]: Json }), type: nullable ? [schema.type, 'null'] : schema.type }
  if (schema.type === 'string') {
    for (const ours of ['currency', 'currency_field', 'sent_as', 'minimum', 'maximum', 'format', 'types', 'max_bytes', 'reading', 'database', 'from_person']) delete result[ours]
    if (schema.format === 'decimal') result.pattern = DECIMAL_PATTERN.source
    // the format "time" of JSON Schema wants a time zone, and a time of day in a package has none
    else if (schema.format === 'time') result.pattern = TIME_PATTERN.source
    // no maker of models knows these two as formats of JSON Schema
    else if (schema.format !== undefined && !['file', 'sql', 'openapi'].includes(schema.format)) result.format = schema.format
    const notes = [schema.description, schema.format === 'decimal' ? `An exact amount as text, such as "120.00"${schema.currency ? `, in ${schema.currency}` : ''}${schema.minimum ? `, at least ${schema.minimum}` : ''}${schema.maximum ? `, at most ${schema.maximum}` : ''}.` : undefined, schema.format === 'time' ? 'A time of day such as "14:30", without a time zone.' : undefined, schema.format === 'sql' ? `SQL that ${SQL_DATABASE_NAMES[schema.database ?? 'postgres']} can read, and nothing around it.` : undefined, schema.format === 'openapi' ? 'An OpenAPI document of version 3.0, 3.1 or 3.2 as YAML or JSON, and nothing around it.' : undefined].filter(Boolean)
    if (notes.length > 0) result.description = notes.join(' ')
  }
  if ((schema.type === 'string' || schema.type === 'integer') && nullable && schema.enum) result.enum = [...schema.enum, null]
  if (schema.type === 'array') result.items = jsonSchemaOf(schema.items)
  if (schema.type === 'object') {
    result.properties = Object.fromEntries(Object.entries(schema.properties).filter(([name]) => !isBuiltInName(name)).map(([name, field]) => [name, jsonSchemaOf(field)]))
    result.required = schema.required ?? []
    result.additionalProperties = false
  }
  return result
}
