/** The form of a question: which kind of field each one is, and what a person wrote as the Runtime wants to have it. */
import type { ObjectData } from '@nexgile/agent-spec/schema'

type FieldSchema = ObjectData['properties'][string]
export type FieldKind = 'choice' | 'many' | 'yes_no' | 'integer' | 'decimal' | 'date' | 'date-time' | 'time' | 'email' | 'uri' | 'file' | 'text'

export interface FormField {
  name: string
  kind: FieldKind
  title: string
  description: string | null
  isRequired: boolean
  options: string[]
  /** The options are whole numbers. */
  isNumber: boolean
  currency: string | null
  /** As the form has them, for the sentence that says what does not fit. */
  least: string | null
  most: string | null
}

/** What stands in the fields: a text, or the chosen ones of a list of many. */
export type Written = Record<string, string | readonly string[]>

function kindOf(schema: FieldSchema): FieldKind {
  if (schema.type === 'array') return 'many'
  if (schema.type === 'boolean') return 'yes_no'
  if ('enum' in schema && schema.enum) return 'choice'
  if (schema.type === 'integer') return 'integer'
  return (schema.type === 'string' && schema.format) || 'text'
}

/** The fields in their order. What the form does not say is left out, never guessed. */
export function fieldsOf(form: Record<string, unknown>): FormField[] {
  const { properties = {}, required = [] } = form as Partial<ObjectData>
  return Object.entries(properties).map(([name, schema]) => {
    const kind = kindOf(schema)
    const options = schema.type === 'array' ? (schema.items.type === 'string' ? (schema.items.enum ?? []) : []) : kind === 'choice' && 'enum' in schema ? (schema.enum ?? []).map(String) : []
    const { minimum, maximum, minLength, maxLength, minItems, maxItems, currency } = schema as unknown as Record<string, unknown>
    const text = (value: unknown): string | null => (value === undefined ? null : String(value))
    return {
      name, kind, options, title: schema.title ?? name, description: schema.description ?? null, isRequired: required.includes(name), isNumber: schema.type === 'integer',
      currency: typeof currency === 'string' ? currency : null, least: text(minimum ?? minLength ?? minItems), most: text(maximum ?? maxLength ?? maxItems),
    }
  })
}

/** `1.250` is a thousand to one person and one to another. Nobody may guess which. */
const isUnclear = (text: string): boolean => /^-?[1-9]\d{0,2}[.,]\d{3}$/.test(text)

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
    const text = kind === 'text' ? value : value.trim()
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
      return /^[+-]?\d{1,15}$/.test(text) ? Number(text) : text
    case 'decimal':
      return /^-?\d+,\d+$/.test(text) ? text.replace(',', '.') : text
    case 'date-time': {
      // the field of the browser has the time of the person, without a zone
      const at = new Date(text)
      return Number.isNaN(at.getTime()) ? text : at.toISOString()
    }
    default:
      return text
  }
}

/** An answer as people read it: in the order of the form, which the database forgets, with a file by its name and a moment in their own time. */
export function readAnswer(fields: readonly FormField[], answer: unknown, files: readonly { id: string; name: string }[], moment: (at: string) => string): unknown {
  if (typeof answer !== 'object' || answer === null) return answer
  const given = new Map(Object.entries(answer))
  const read = (kind: FieldKind, value: unknown): unknown =>
    typeof value !== 'string' ? value : kind === 'file' ? (files.find(({ id }) => id === value)?.name ?? value) : kind === 'date-time' ? moment(value) : value
  return Object.fromEntries(fields.filter(({ name }) => given.has(name)).map(({ name, kind }) => [name, read(kind, given.get(name))]))
}
