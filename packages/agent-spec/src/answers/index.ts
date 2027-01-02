/**
 * The form of a question to a person: which kind of field each one is, and what somebody wrote as the Runtime wants to have it. The inbox of
 * the Runtime's console and a try in Studio show the same form.
 */
import { type CheckedNumber, isCheckedNumber, plainNumber } from '../checked-numbers/plain/index.ts'
import type { ObjectData } from '../schema/index.ts'

type FieldSchema = ObjectData['properties'][string]
export type FieldKind = 'choice' | 'many' | 'yes_no' | 'integer' | 'decimal' | 'date' | 'date-time' | 'time' | 'email' | 'uri' | 'file' | 'text' | CheckedNumber

export interface FormField {
  name: string
  kind: FieldKind
  title: string
  description: string | null
  isRequired: boolean
  options: string[]
  /** What a person reads for an option, when the form has words for it. */
  words: ReadonlyMap<string, string>
  /** The options are whole numbers. */
  isNumber: boolean
  currency: string | null
  /** As the form has them, for the sentence that says what does not fit. */
  least: string | null
  most: string | null
  /** Of a file: its kinds and its size in bytes. Null: any. */
  types: readonly string[] | null
  maxBytes: number | null
}

/** What the package says about a field and its form has no words for (`QuestionFieldDetails` of the Runtime). */
export interface FieldDetails {
  options?: Readonly<Record<string, string>>
  min?: string
  max?: string
  types?: readonly string[]
  maxBytes?: number
}

/** What stands in the fields: a text, or the chosen ones of a list of many. */
export type Written = Record<string, string | readonly string[]>

function kindOf(schema: FieldSchema): FieldKind {
  if (schema.type === 'array') return 'many'
  if (schema.type === 'boolean') return 'yes_no'
  if ('enum' in schema && schema.enum) return 'choice'
  if (schema.type === 'integer') return 'integer'
  // what is wrong with these two, the Runtime says
  if (schema.type !== 'string' || schema.format === 'sql' || schema.format === 'openapi') return 'text'
  return schema.format ?? 'text'
}

/** The fields in their order. What the form does not say is left out, never guessed. */
export function fieldsOf(form: Record<string, unknown>, details: Readonly<Record<string, FieldDetails>> = {}): FormField[] {
  const { properties = {}, required = [] } = form as Partial<ObjectData>
  return Object.entries(properties).map(([name, schema]) => {
    const kind = kindOf(schema)
    const options = schema.type === 'array' ? (schema.items.type === 'string' ? (schema.items.enum ?? []) : []) : kind === 'choice' && 'enum' in schema ? (schema.enum ?? []).map(String) : []
    const { minimum, maximum, minLength, maxLength, minItems, maxItems, currency, types, max_bytes: maxBytes } = schema as unknown as Record<string, unknown>
    const text = (value: unknown): string | null => (value === undefined ? null : String(value))
    const more: FieldDetails = Object.hasOwn(details, name) ? details[name]! : {}
    return {
      name, kind, options, title: schema.title ?? name, description: schema.description ?? null, isRequired: required.includes(name), isNumber: schema.type === 'integer',
      currency: typeof currency === 'string' ? currency : null, least: text(more.min ?? minimum ?? minLength ?? minItems), most: text(more.max ?? maximum ?? maxLength ?? maxItems),
      words: new Map(Object.entries(more.options ?? {})), types: more.types ?? (types as string[] | undefined) ?? null, maxBytes: more.maxBytes ?? (maxBytes as number | undefined) ?? null,
    }
  })
}

/** `1.250` is a thousand to one person and one to another. Nobody may guess which. */
export const isUnclear = (text: string): boolean => /^-?[1-9]\d{0,2}[.,]\d{3}$/.test(text)
/** A number that is kept, as it stands in a field: one that could be read in two ways gets one more digit. */
export const clearOf = (number: string): string => (isUnclear(number) ? `${number}0` : number)
/** What somebody wrote as a decimal, with a point, and with its minus before it: lists out of SAP have it behind, `500,00-`. What cannot be read as one stays as it is. */
export const decimalOf = (text: string): string => {
  const plain = text.replace(/^(\d+[.,]\d\d)\s?[-−]$/, '-$1').replace(/^−(?=\d)/, '-')
  return /^-?\d+,\d+$/.test(plain) ? plain.replace(',', '.') : plain
}

/**
 * What the Runtime gets. An empty field is left out: the Runtime says when it is needed. What cannot be read as the kind of its field goes
 * as it was written, and the Runtime says what is wrong with it. `unclear`: the numbers that could be read in two ways; nothing is sent then.
 */
export function answerOf(fields: readonly FormField[], written: Written): { answer: Record<string, unknown>; unclear: string[] } {
  const answer: Record<string, unknown> = {}
  const unclear: string[] = []
  for (const { name, kind, options, isNumber } of fields) {
    const value = written[name]
    if (value === undefined || value.length === 0) continue
    if (typeof value !== 'string') {
      // in the order of the form
      answer[name] = options.filter((one) => value.includes(one))
      continue
    }
    // a business system can have a choice with a space at its end, and it counts
    const text = kind === 'text' || kind === 'choice' ? value : value.trim()
    if (text.trim() === '') continue
    if (kind === 'decimal' && isUnclear(text)) unclear.push(name)
    answer[name] = kind === 'choice' && isNumber ? Number(text) : valueOf(kind, text)
  }
  return { answer, unclear }
}

function valueOf(kind: FieldKind, text: string): unknown {
  switch (kind) {
    case 'yes_no':
      return text === 'yes'
    case 'integer':
      return /^[+-]?\d+$/.test(text) && Number.isSafeInteger(Number(text)) ? Number(text) : text
    case 'decimal':
      return decimalOf(text)
    case 'date-time': {
      // the field of the browser has the time of the person, without a zone
      const at = new Date(text)
      return Number.isNaN(at.getTime()) ? text : at.toISOString()
    }
    default:
      return isCheckedNumber(kind) ? plainNumber(kind, text) : text
  }
}

/** What a person reads for an option. */
export const wordsOf = ({ words }: Pick<FormField, 'words'>, option: string): string => words.get(option) ?? option

/** An answer as people read it: in the order of the form, which the database forgets, with the words of a choice, a file by its name and a moment in their own time. */
export function readAnswer(fields: readonly FormField[], answer: unknown, files: readonly { id: string; name: string }[], moment: (at: string) => string): unknown {
  if (typeof answer !== 'object' || answer === null) return answer
  const given = new Map(Object.entries(answer))
  const read = (field: FormField, value: unknown): unknown => {
    if (typeof value !== 'string') return value
    if (field.kind === 'choice') return wordsOf(field, value)
    if (field.kind === 'file') return files.find(({ id }) => id === value)?.name ?? value
    return field.kind === 'date-time' ? moment(value) : value
  }
  return Object.fromEntries(fields.filter(({ name }) => given.has(name)).map((field) => [field.name, read(field, given.get(field.name))]))
}
