/**
 * What is wrong with one field of an input, as one word. `checkData` says it in an English sentence. A page that made a form of the input
 * says it in its own words, and has the limits from the form.
 */
import { hasWrongDigit, isCheckedNumber } from '@nexgile/agent-spec/checked-numbers'
import { compareDecimals, type DataProblem, type DataSchema } from '@nexgile/agent-spec/schema'
import type { FileFieldCode } from '../files/index.ts'

/** The words are part of the API, and the same as those of an answer to a question where they mean the same. */
export type FieldCode =
  | 'missing'
  | 'unknown_field'
  | 'wrong_kind'
  | 'not_an_option'
  | 'too_small'
  | 'too_large'
  | 'too_short'
  | 'too_long'
  | 'not_possible'
  /** Of an account number and the like: it is one, and its check digits do not fit. */
  | 'wrong_digit'
  /** The value was right. The area hides it, and the workflow cannot work with the sign that stands there now. */
  | 'hidden'
  /** Of `connections`: the choice is not there for this caller, or is not said (`../connection-choices`). */
  | 'choice'
  | FileFieldCode

export function fieldCode(schema: DataSchema, input: unknown, { path, code }: DataProblem): FieldCode {
  if (code === 'missing' || code === 'unknown_field') return code
  let at: DataSchema | undefined = schema
  let value = input
  for (const step of path) {
    at = at?.type === 'object' ? at.properties[step] : at?.type === 'array' ? at.items : undefined
    value = (value as Record<string | number, unknown> | null | undefined)?.[step]
  }
  // `null` stands where a person left something out
  if (code === 'wrong_type') return value === null || value === undefined ? 'missing' : 'wrong_kind'
  return at === undefined ? 'not_possible' : limitOf(at, value)
}

/** Which limit the value is beyond. `not_possible`: it is written in a way that the format does not know. */
function limitOf(schema: DataSchema, value: unknown): FieldCode {
  if (Array.isArray(value) && schema.type === 'array') return schema.minItems !== undefined && value.length < schema.minItems ? 'too_short' : 'too_long'
  if (typeof value === 'number' && schema.type === 'integer') return schema.enum ? 'not_an_option' : schema.minimum !== undefined && value < schema.minimum ? 'too_small' : 'too_large'
  if (typeof value !== 'string' || schema.type !== 'string') return 'not_possible'
  if (schema.enum && !schema.enum.includes(value)) return 'not_an_option'
  if (isCheckedNumber(schema.format) && hasWrongDigit(schema.format, value)) return 'wrong_digit'
  const length = [...value].length
  if (schema.minLength !== undefined && length < schema.minLength) return 'too_short'
  if (schema.maxLength !== undefined && length > schema.maxLength) return 'too_long'
  if (schema.minimum !== undefined && compareDecimals(value, schema.minimum) < 0) return 'too_small'
  if (schema.maximum !== undefined && compareDecimals(value, schema.maximum) > 0) return 'too_large'
  return 'not_possible'
}
