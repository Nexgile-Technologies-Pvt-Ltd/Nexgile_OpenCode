/**
 * The form of a question and the check of its answer. The form is the `answer` of an `ask` step: the fields of an object of the package. The
 * checked answer becomes the output of the step, so nothing goes through that the form does not name: a field too many is refused, not
 * dropped. A field that may be left out is missing in the answer, as everywhere in a package.
 *
 * Every problem is found at once, with the field it belongs to: the page shows each sentence beside its field.
 */
import { hasWrongDigit, isCheckedNumber } from '@nexgile/agent-spec/checked-numbers'
import { checkData, compareDecimals, dateProblem, decimalProblem, momentProblem, plainData, timeOfDayProblem, type DataSchema, type ObjectData } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject, QuestionFieldDetails } from '../contracts/index.ts'

export const FORM_LIMITS = {
  fields: 30,
  /** Characters of a text answer when the form names no smaller number. */
  text: 20_000,
  /** Bytes of a file: 50 MB. */
  fileBytes: 50 * 1024 * 1024,
} as const

export type AnswerProblemCode = 'unknown_field' | 'missing' | 'wrong_kind' | 'not_an_option' | 'not_possible' | 'wrong_digit' | 'too_small' | 'too_large' | 'too_short' | 'too_long' | 'bad_character' | 'file_unknown' | 'not_taken'

export interface AnswerProblem {
  field: string
  code: AnswerProblemCode
  message: string
}
type Found = Omit<AnswerProblem, 'field'>

/** A file that this person has given for a field of this question already. */
export interface GivenFile {
  id: string
  field: string
}

export type Checked = { ok: true; answer: JsonObject } | { ok: false; problems: AnswerProblem[] }

/** What a person cannot fill in with this form, or null. A question that nobody can answer is refused when it is asked. */
export function formProblem(form: unknown): string | null {
  const schema = form as ObjectData | null
  if (typeof schema !== 'object' || schema === null || schema.type !== 'object' || typeof schema.properties !== 'object' || schema.properties === null) return 'The form of a question is an object with fields.'
  const fields = Object.entries(schema.properties)
  if (fields.length === 0) return 'The form of a question has no field.'
  if (fields.length > FORM_LIMITS.fields) return `The form of a question has at most ${FORM_LIMITS.fields} fields.`
  for (const [name, field] of fields) {
    if (field.type === 'object') return `The field "${name}" holds other fields. A form is flat.`
    if (field.type === 'array' && !isManyChoices(field)) return `The field "${name}" is a list. A form can only offer a list of choices ("enum").`
  }
  return null
}

const isManyChoices = (field: DataSchema): field is Extract<DataSchema, { type: 'array' }> & { items: { type: 'string'; enum: string[] } } =>
  field.type === 'array' && field.items.type === 'string' && field.items.enum !== undefined

/** The fields of a form that take a file. */
export const isFileField = (form: ObjectData, name: string): boolean => {
  const field = Object.hasOwn(form.properties, name) ? form.properties[name] : undefined
  return field?.type === 'string' && field.format === 'file'
}

// PostgreSQL refuses the null byte in jsonb. The other control characters have no meaning in an answer, except tab and line ends.
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/
/** Half of a character of two: it cannot be written down as UTF-8. */
const HALF = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/

/** Characters as a person counts them: an emoji outside the first plane is one, not two. */
const lengthOf = (text: string, most: number) => (text.length <= most ? text.length : [...text].length)

const option = (values: ReadonlyArray<string | number>, value: unknown): Found | null =>
  values.includes(value as string | number) ? null : { code: 'not_an_option', message: 'Choose one of the answers of the list.' }

function valueProblem(name: string, field: DataSchema, value: unknown, files: ReadonlyArray<GivenFile>, details: QuestionFieldDetails): Found | null {
  switch (field.type) {
    case 'boolean':
      return typeof value === 'boolean' ? null : { code: 'wrong_kind', message: 'Say yes or no.' }
    case 'integer':
      if (typeof value !== 'number' || !Number.isSafeInteger(value)) return { code: 'wrong_kind', message: 'Write a whole number.' }
      if (field.enum) return option(field.enum, value)
      if (field.minimum !== undefined && value < field.minimum) return { code: 'too_small', message: `The smallest number here is ${field.minimum}.` }
      if (field.maximum !== undefined && value > field.maximum) return { code: 'too_large', message: `The largest number here is ${field.maximum}.` }
      return null
    case 'array': {
      if (!isManyChoices(field) || !Array.isArray(value)) return { code: 'wrong_kind', message: 'Choose from the list.' }
      if (new Set(value).size !== value.length) return { code: 'not_an_option', message: 'One answer is there twice.' }
      if (field.minItems !== undefined && value.length < field.minItems) return { code: 'too_short', message: `Choose at least ${field.minItems}.` }
      if (field.maxItems !== undefined && value.length > field.maxItems) return { code: 'too_long', message: `Choose at most ${field.maxItems}.` }
      return value.map(v => option(field.items.enum, v)).find(p => p !== null) ?? null
    }
    case 'object':
      return { code: 'wrong_kind', message: 'A form is flat.' }
    case 'string':
      break
  }
  if (typeof value !== 'string') {
    return { code: 'wrong_kind', message: field.format === 'decimal' ? 'Send the number as text, such as "0.10".' : 'This has to be text.' }
  }
  if (field.enum) return option(field.enum, value)
  switch (field.format) {
    case 'file':
      return files.some(f => f.id === value && f.field === name) ? null : { code: 'file_unknown', message: 'This file is not here any more. Choose it again.' }
    case 'decimal': {
      const problem = decimalProblem(value)
      if (problem !== null) return { code: 'not_possible', message: problem }
      if (field.minimum !== undefined && compareDecimals(value, field.minimum) < 0) return { code: 'too_small', message: `The smallest number here is ${field.minimum}.` }
      if (field.maximum !== undefined && compareDecimals(value, field.maximum) > 0) return { code: 'too_large', message: `The largest number here is ${field.maximum}.` }
      return null
    }
    case 'date':
    case 'date-time':
    case 'time': {
      const problem = (field.format === 'date' ? dateProblem : field.format === 'time' ? timeOfDayProblem : momentProblem)(value)
      if (problem !== null) return { code: 'not_possible', message: problem }
      // days in this form stand in the order of their letters
      if (field.format === 'date' && details.min !== undefined && value < details.min) return { code: 'too_small', message: `The first possible day is ${details.min}.` }
      if (field.format === 'date' && details.max !== undefined && value > details.max) return { code: 'too_large', message: `The last possible day is ${details.max}.` }
      return null
    }
    // as the step sees it that gets the answer, so that no run fails on an address that a person could have corrected
    case 'email':
      return checkData(field, value).length === 0 ? null : { code: 'not_possible', message: 'Write an email address, such as mia@example.com.' }
    case 'uri':
      return checkData(field, value).length === 0 && value.length <= 2000 ? null : { code: 'not_possible', message: 'Write a whole address, such as https://example.com/page.' }
    case 'sql':
    case 'openapi':
    case 'iban':
    case 'bic':
    case 'routing-number':
    case 'vat-id':
    case 'gtin':
    case undefined: {
      if (CONTROL.test(value) || HALF.test(value)) return { code: 'bad_character', message: 'This text holds a character that cannot be saved. Write it again.' }
      const most = Math.min(field.maxLength ?? FORM_LIMITS.text, FORM_LIMITS.text)
      const length = lengthOf(value, most)
      if (length > most) return { code: 'too_long', message: `This text has ${length} characters. At most ${most} fit.` }
      if (field.minLength !== undefined && [...value].length < field.minLength) return { code: 'too_short', message: `At least ${field.minLength} characters are needed.` }
      const [problem] = field.format === undefined ? [] : checkData(field, value)
      return problem ? { code: isCheckedNumber(field.format) && hasWrongDigit(field.format, value) ? 'wrong_digit' : 'not_possible', message: problem.message } : null
    }
  }
}

const isPlainText = (field: DataSchema) => field.type === 'string' && field.format === undefined && field.enum === undefined
/** Nothing was said: no value, an empty one, or a text of spaces only. */
const isEmpty = (field: DataSchema, value: unknown) =>
  value === undefined || value === null || (typeof value === 'string' && (isPlainText(field) ? value.trim() : value) === '') || (Array.isArray(value) && value.length === 0)

/** What one field has in `details`, also when it has the name of something that every object has. */
export const detailsOf = (details: Record<string, QuestionFieldDetails>, name: string): QuestionFieldDetails => (Object.hasOwn(details, name) ? details[name]! : {})

/** Whether the form takes a file of this kind. It is what the browser says by the name of the file, so it helps a person and protects nothing. */
export function takesKind({ types }: QuestionFieldDetails, type: string): boolean {
  const given = type.toLowerCase().split(';')[0]!.trim()
  return types === undefined || types.some(kind => (kind.endsWith('/*') ? given.startsWith(kind.slice(0, -1)) : given === kind))
}

/** Checks what a person sent against the form. */
export function checkAnswer(form: ObjectData, sent: unknown, files: ReadonlyArray<GivenFile> = [], details: Record<string, QuestionFieldDetails> = {}): Checked {
  if (typeof sent !== 'object' || sent === null || Array.isArray(sent)) {
    return { ok: false, problems: [{ field: '', code: 'wrong_kind', message: 'An answer is an object with the fields of the form.' }] }
  }
  const given = new Map<string, unknown>(Object.entries(sent))
  const problems: AnswerProblem[] = []
  const fields: Array<[string, Json]> = []
  for (const [name, field] of Object.entries(form.properties)) {
    // an account number in groups of four, as it stands on the paper that the person holds
    const value = plainData(field, given.get(name) as Json)
    given.delete(name)
    if (isEmpty(field, value)) {
      if (form.required?.includes(name)) problems.push({ field: name, code: 'missing', message: 'This needs an answer.' })
      continue
    }
    const problem = valueProblem(name, field, value, files, detailsOf(details, name))
    if (problem !== null) problems.push({ field: name, ...problem })
    else fields.push([name, value as Json])
  }
  for (const field of given.keys()) problems.push({ field, code: 'unknown_field', message: 'The question has no such field.' })
  // `fromEntries` makes own fields, also for one with the name `__proto__`
  return problems.length > 0 ? { ok: false, problems } : { ok: true, answer: Object.fromEntries(fields) }
}
