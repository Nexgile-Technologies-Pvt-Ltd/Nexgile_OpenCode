/**
 * The form of a question and the check of its answer. The checked answer becomes the output of the step, so nothing goes through that the
 * form does not name: a field too many is refused, not dropped.
 *
 * Every problem is found at once, with the field it belongs to: the page shows each sentence beside its field.
 */
import { compareDecimal, isDecimal } from './decimal.ts'
import type { Answer, AnswerFile, AnswerValue, FormField } from './types.ts'

export const FORM_LIMITS = {
  fields: 30,
  options: 200,
  /** Characters of a text answer when the form names no smaller number. */
  text: 20_000,
  /** Bytes of a file when the form names no smaller number: 50 MB. */
  fileBytes: 50 * 1024 * 1024,
  fileName: 200,
} as const

export type ProblemCode =
  | 'unknown_field'
  | 'missing'
  | 'wrong_kind'
  | 'not_an_option'
  | 'not_a_number'
  | 'not_a_date'
  | 'too_small'
  | 'too_large'
  | 'too_long'
  | 'bad_character'
  | 'empty_file'
  | 'file_type'

export interface Problem {
  field: string
  code: ProblemCode
  message: string
}

export type Checked = { ok: true; answer: Answer } | { ok: false; problems: Problem[] }

// PostgreSQL refuses the null byte in text and jsonb. The other control characters have no meaning in an answer, except tab and line ends.
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/

/** A day that exists, as `2026-02-28`. */
export function isDay(text: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  if (m === null) return false
  const date = new Date(`${text}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text && Number(m[1]) >= 1
}

const megabytes = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${Math.floor((bytes / 1024 / 1024) * 10) / 10} MB`)

/** Whether a file may be an answer to this field, before its bytes are kept. Returns null when it may. */
export function fileProblem(field: Extract<FormField, { kind: 'file' }>, file: { type: string; bytes: number }): Omit<Problem, 'field'> | null {
  const most = Math.min(field.maxBytes ?? FORM_LIMITS.fileBytes, FORM_LIMITS.fileBytes)
  if (file.bytes === 0) return { code: 'empty_file', message: 'This file is empty. Choose the file again.' }
  if (file.bytes > most) return { code: 'too_large', message: `This file is larger than ${megabytes(most)}.` }
  if (field.types !== undefined && field.types.length > 0 && !field.types.includes(file.type)) {
    return { code: 'file_type', message: `This kind of file is not accepted here. Accepted: ${field.types.join(', ')}.` }
  }
  return null
}

const isFile = (v: unknown): v is AnswerFile =>
  typeof v === 'object' && v !== null && typeof (v as AnswerFile).file === 'string' && typeof (v as AnswerFile).name === 'string' &&
  typeof (v as AnswerFile).type === 'string' && Number.isInteger((v as AnswerFile).bytes)

function valueProblem(field: FormField, value: unknown): Omit<Problem, 'field'> | null {
  if (field.kind === 'file') {
    return isFile(value) ? fileProblem(field, value) : { code: 'wrong_kind', message: 'Choose a file.' }
  }
  if (typeof value !== 'string') {
    const hint = field.kind === 'number' ? ' Send a number as text, such as "0.10".' : ''
    return { code: 'wrong_kind', message: `This has to be text.${hint}` }
  }
  switch (field.kind) {
    case 'choice':
      return field.options.some(o => o.value === value) ? null : { code: 'not_an_option', message: 'Choose one of the answers of the list.' }
    case 'number':
      if (!isDecimal(value)) return { code: 'not_a_number', message: 'Write a number such as 1250.50, with a point and without spaces.' }
      if (field.min !== undefined && compareDecimal(value, field.min) < 0) return { code: 'too_small', message: `The smallest number here is ${field.min}.` }
      if (field.max !== undefined && compareDecimal(value, field.max) > 0) return { code: 'too_large', message: `The largest number here is ${field.max}.` }
      return null
    case 'date':
      if (!isDay(value)) return { code: 'not_a_date', message: 'Write a day that exists, such as 2027-02-28.' }
      if (field.min !== undefined && value < field.min) return { code: 'too_small', message: `The earliest day here is ${field.min}.` }
      if (field.max !== undefined && value > field.max) return { code: 'too_large', message: `The latest day here is ${field.max}.` }
      return null
    case 'text': {
      if (CONTROL.test(value)) return { code: 'bad_character', message: 'This text holds a character that cannot be saved. Write it again.' }
      const most = Math.min(field.maxLength ?? FORM_LIMITS.text, FORM_LIMITS.text)
      // Characters as a person counts them: an emoji outside the first plane is one, not two
      const length = value.length <= most ? value.length : [...value].length
      return length > most ? { code: 'too_long', message: `This text has ${length} characters. At most ${most} fit.` } : null
    }
  }
}

const isEmpty = (field: FormField, value: unknown) => value === undefined || value === null || (typeof value === 'string' && (field.kind === 'text' ? value.trim() === '' : value === ''))

/** Checks what a person sent against the form. The answer has every field of the form; one that was left out is null. */
export function checkAnswer(form: ReadonlyArray<FormField>, sent: unknown): Checked {
  if (typeof sent !== 'object' || sent === null || Array.isArray(sent)) {
    return { ok: false, problems: [{ field: '', code: 'wrong_kind', message: 'An answer is an object with the fields of the form.' }] }
  }
  const given = new Map(Object.entries(sent))
  const problems: Problem[] = []
  const fields: Array<[string, AnswerValue]> = []
  for (const field of form) {
    const value = given.get(field.id)
    given.delete(field.id)
    if (isEmpty(field, value)) {
      if (field.required) problems.push({ field: field.id, code: 'missing', message: 'This needs an answer.' })
      fields.push([field.id, null])
      continue
    }
    const problem = valueProblem(field, value)
    if (problem !== null) problems.push({ field: field.id, ...problem })
    fields.push([field.id, isFile(value) ? { file: value.file, name: value.name, type: value.type, bytes: value.bytes } : (value as string)])
  }
  for (const field of given.keys()) problems.push({ field, code: 'unknown_field', message: 'The question has no such field.' })
  // `fromEntries` makes own fields, also for a field with the id `__proto__`
  return problems.length > 0 ? { ok: false, problems } : { ok: true, answer: Object.fromEntries(fields) }
}
