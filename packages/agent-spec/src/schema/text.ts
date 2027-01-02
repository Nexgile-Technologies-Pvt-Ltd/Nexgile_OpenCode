/**
 * Texts, ids and names of the package format.
 *
 * An id is the name of a file and a part of a reference such as `${steps.read-invoice.output}`, so it is short, in small letters and
 * works on every system. A name is a field of a business object: `invoiceId`, `sys_id`.
 */
import { z } from 'zod'
import { isFieldName } from '../documents/fields.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { isBuiltInName } from './patterns.ts'

export const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/
export const FIELD_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/


/** Names of devices on Windows. A file `con.yaml` cannot be made there. */
export const DEVICE_NAMES = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/

/** Characters that no text may hold: they cannot be seen, and a null byte ends a text in some programs. */
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/
/** What ends a line, for a text of one line. */
const LINE_ENDS = /[\t\n\r\u0085\u2028\u2029]/
/** Marks that change the direction of the text around them. In a title they can show a reviewer another text than the one that is there. */
const DIRECTION_MARKS = /[\u202A-\u202E\u2066-\u2069]/
/** Half of a pair of code units. It cannot be written as UTF-8, so the file would not come back as it was. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/

/** The characters of a text as a person counts them. */
export function characterCount(value: string): number {
  if (!/[\uD800-\uDFFF]/.test(value)) return value.length
  let count = 0
  for (const _ of value) count++
  return count
}

/** What is wrong with the characters of a text, or null. */
export function textProblem(value: string, lines: 'one' | 'many'): string | null {
  const control = CONTROL_CHARACTERS.exec(value)
  if (control) {
    const code = control[0]!.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')
    return `This text holds the invisible character U+${code}${code === '0000' ? ' (a null byte)' : ''} at place ${control.index + 1}. Take it out.`
  }
  if (LONE_SURROGATE.test(value)) return 'This text holds half of a character, which cannot be saved. Write the character again.'
  if (lines === 'one' && LINE_ENDS.test(value)) return 'This text has to be one line, without a line break or a tab.'
  if (lines === 'one' && DIRECTION_MARKS.test(value)) return 'This text holds an invisible mark that turns the direction of the text. Take it out, so that everybody reads the same.'
  return null
}

export interface TextOptions {
  max: number
  /** 'one' for a title, 'many' for instructions. */
  lines?: 'one' | 'many'
  /** What to say about a number in its place. */
  notNumber?: (value: number) => string
}

/** A text that is not empty, with a maximum in characters. */
export function text({ max, lines = 'many', notNumber }: TextOptions) {
  return z
    .string(notNumber && { error: ({ input }) => (typeof input === 'number' ? notNumber(input) : undefined) })
    .superRefine((value, ctx) => {
      if (value.trim() === '') {
        ctx.addIssue({ code: 'custom', message: 'This text is empty. Write it, or leave the field out if it is not required.' })
        return
      }
      const count = characterCount(value)
      if (count > max) ctx.addIssue({ code: 'custom', message: `This text has ${count} characters. At most ${max} are possible.` })
      const problem = textProblem(value, lines)
      if (problem) ctx.addIssue({ code: 'custom', message: problem })
    })
    .meta({ minLength: 1, maxLength: max })
}

/** What is wrong with an id, or null. */
export function idProblem(value: string): string | null {
  if (value.length > PACKAGE_LIMITS.id) return `An id has at most ${PACKAGE_LIMITS.id} characters. This one has ${characterCount(value)}.`
  if (!ID_PATTERN.test(value)) {
    const suggestion = value
      .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
    const example = suggestion !== '' && ID_PATTERN.test(suggestion) && !isBuiltInName(suggestion) ? suggestion : 'book-refund'
    return `An id has only small letters a to z, digits and hyphens, and does not begin with a hyphen. For example "${example}".`
  }
  if (isBuiltInName(value)) return `"${value}" cannot be an id, because programs use this word for something else. Choose another one.`
  if (DEVICE_NAMES.test(value)) return `"${value}" cannot be an id, because Windows cannot make a file with this name. Choose another one.`
  return null
}

/** What is wrong with the name of a field, or null. */
export function fieldNameProblem(value: string): string | null {
  if (value.length > PACKAGE_LIMITS.fieldName) return `The name of a field has at most ${PACKAGE_LIMITS.fieldName} characters. This one has ${characterCount(value)}.`
  if (!FIELD_NAME_PATTERN.test(value)) return 'The name of a field has only letters a to z, digits and underscores, and does not begin with a digit. For example "invoiceId".'
  if (isBuiltInName(value)) return `"${value}" cannot be the name of a field, because programs use this word for something else. Choose another one.`
  return null
}

const refined = (problemOf: (value: string) => string | null) => (value: string, ctx: z.core.$RefinementCtx<string>) => {
  const problem = problemOf(value)
  if (problem) ctx.addIssue({ code: 'custom', message: problem })
}

/** An address with a domain behind it. Whether somebody reads there, nobody can tell from it. */
export const EMAIL_PATTERN = /^[^\s@]{1,64}@[^\s@.]+(\.[^\s@.]+)+$/
export const MOST_OF_EMAIL = 254
export const EmailSchema = z.string().max(MOST_OF_EMAIL).regex(EMAIL_PATTERN, { error: 'This is not an email address. Write one such as "mia.member@example.test".' })

/** The id of a file, a step, a branch or a row. */
export const IdSchema = z.string().superRefine(refined(idProblem)).meta({ pattern: ID_PATTERN.source, maxLength: PACKAGE_LIMITS.id })

/** The name of a field. */
export const FieldNameSchema = z.string().superRefine(refined(fieldNameProblem)).meta({ pattern: FIELD_NAME_PATTERN.source, maxLength: PACKAGE_LIMITS.fieldName })
/** One side of an exchange rate: a field of the same object, or a currency such as EUR, which is written like one. */
export const RateSideSchema = z.string().superRefine(refined((value) => (FIELD_NAME_PATTERN.test(value) ? fieldNameProblem(value) : 'Write a currency here, such as EUR, or the field of this object that names the currency of each row.'))).meta({ pattern: FIELD_NAME_PATTERN.source, maxLength: PACKAGE_LIMITS.fieldName })
/** A field of a number over a thing. The name of another thing or object can stand in front of it, as in a formula: `order.ordered_on`. */
export const FieldOfNumberSchema = z
  .string()
  .superRefine(refined((value) => { const [first, second, ...more] = value.split('.') as [string, string?, ...string[]]; return more.length > 0 ? 'Write the name of the table and the one of the field, such as "order.ordered_on", and nothing more.' : fieldNameProblem(first) ?? (second === undefined ? null : fieldNameProblem(second)) }))
  .meta({ pattern: `${FIELD_NAME_PATTERN.source.slice(0, -1)}(\\.${FIELD_NAME_PATTERN.source.slice(1, -1)})?$`, maxLength: 2 * PACKAGE_LIMITS.fieldName + 1 })

export const TitleSchema = text({ max: PACKAGE_LIMITS.title, lines: 'one' }).describe('A short name for people, in any language.')
export const DescriptionSchema = text({ max: PACKAGE_LIMITS.description }).describe('What it is for, in a few sentences.')
export const ReasonSchema = text({ max: PACKAGE_LIMITS.reason }).describe('Why this was decided. A person reads it at the release.')

/** A text with a fixed beginning, such as `role:finance-lead`. */
export function reference(kinds: readonly string[], example: string) {
  const pattern = new RegExp(`^(${kinds.join('|')}):(.*)$`, 's')
  return z.string().superRefine((value, ctx) => {
    const match = pattern.exec(value)
    if (!match) {
      ctx.addIssue({ code: 'custom', message: `Write ${kinds.map((kind) => `"${kind}:" and an id`).join(', or ')}. For example "${example}".` })
      return
    }
    if (match[2] === '*') {
      ctx.addIssue({ code: 'custom', message: `"${value}" would mean all of them. Name each one by itself.` })
      return
    }
    const problem = idProblem(match[2]!)
    if (problem) ctx.addIssue({ code: 'custom', message: problem })
  }).meta({ pattern: `^(${kinds.join('|')}):[a-z0-9][a-z0-9-]*$` })
}

/** A role of the area in which the package runs. The Runtime's settings say who has it. */
export const RoleSchema = reference(['role'], 'role:finance-lead').describe('A role, such as "role:finance-lead". The settings of the area say who has it.')

/** A field of a document: "country", "valid from". */
export const DocumentFieldNameSchema = z.string().refine(isFieldName, { error: 'The name of a field begins with a letter and has only letters, numbers, spaces, "_", "." and "-", at most 60 of them.' })

/** Who may use something beside the operators and builders of the area. */
export const OpenToSchema = z
  .array(RoleSchema)
  .min(1)
  .max(PACKAGE_LIMITS.openTo)
  .superRefine((roles, ctx) => {
    roles.forEach((role, index) => {
      if (roles.indexOf(role) !== index) ctx.addIssue({ code: 'custom', message: `The role "${role}" is there twice.`, path: [index] })
    })
  })

const PERSON_PATTERN = /^person:[A-Za-z0-9][A-Za-z0-9._%+@-]{0,253}$/
export const PersonSchema = z.string().superRefine((value, ctx) => {
  if (!PERSON_PATTERN.test(value)) ctx.addIssue({ code: 'custom', message: 'Write "person:" and the name with which this person signs in. For example "person:mia@acme.test".' })
}).meta({ pattern: PERSON_PATTERN.source }).describe('One person, such as "person:mia@acme.test".')

/** Who is responsible: a role or one person. */
export const OwnerSchema = z.string().superRefine((value, ctx) => {
  const problem = value.startsWith('person:') ? PersonSchema.safeParse(value) : RoleSchema.safeParse(value)
  if (!problem.success) {
    const message = value.startsWith('person:') || value.startsWith('role:') ? problem.error.issues[0]!.message : 'Write "role:" and an id, or "person:" and a name. For example "role:finance-head".'
    ctx.addIssue({ code: 'custom', message })
  }
}).meta({ pattern: '^(role:[a-z0-9][a-z0-9-]*|person:.+)$' }).describe('Who is responsible for it, such as "role:finance-head" or "person:mia@acme.test".')

export const noneTwice = (values: readonly string[], ctx: z.core.$RefinementCtx<string[]>) => {
  const seen = new Set<string>()
  values.forEach((value, index) => {
    if (seen.has(value)) ctx.addIssue({ code: 'custom', message: `"${value}" stands here twice.`, path: [index] })
    seen.add(value)
  })
}
