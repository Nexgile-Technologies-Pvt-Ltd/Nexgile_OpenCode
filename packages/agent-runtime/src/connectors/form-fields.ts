/**
 * What a page asks a person for, made from the schemas that check the settings. So a further field, or a further way to sign in, needs its words
 * on the page and no new page.
 */
import { z } from 'zod'

export interface FormField {
  /** Its name in the settings. */
  name: string
  /**
   * `yes`: it is there or not. `list`: several texts. `words`: names with a value each, such as headers. `group`: fields of its own, which are there
   * together or not at all. `entries`: names that somebody gives, with the same fields of their own for each.
   */
  type: 'text' | 'number' | 'choice' | 'long_text' | 'yes' | 'list' | 'words' | 'group' | 'entries'
  isRequired: boolean
  choices?: string[]
  /** Of a number: its bounds. Of a list: how many there may be. */
  least?: number
  most?: number
  longest?: number
  /** What holds when nothing is chosen. The schema says it with `.meta({ usual })`. */
  usual?: string | number
  /** Of a group, and of each entry. */
  fields?: FormField[]
}

/** What is used of a JSON schema. */
export interface Described {
  type?: string
  const?: unknown
  enum?: string[]
  minimum?: number
  maximum?: number
  maxLength?: number
  minItems?: number
  maxItems?: number
  items?: Described
  usual?: string | number
  default?: unknown
  properties?: Record<string, Described>
  required?: string[]
  additionalProperties?: Described | false
  anyOf?: Described[]
  oneOf?: Described[]
}

export const describe = (schema: z.ZodType): Described => z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as Described

/** The fields of an object. `leaveOut`: what the page asks for in another way, or not at all. */
export const formFields = ({ properties = {}, required = [] }: Described, leaveOut: readonly string[] = []): FormField[] =>
  Object.entries(properties).filter(([name]) => !leaveOut.includes(name)).map(([name, one]) => formField(name, one, required.includes(name)))

/** Texts with several lines. */
const LONG = ['ca', 'over', 'services']

export function formField(name: string, described: Described, isRequired: boolean): FormField {
  const { enum: several, const: only, minimum, maximum, maxLength, minItems, maxItems, items, default: otherwise, properties, additionalProperties } = described
  const type = typeOf(name, described)
  const choices = several ?? (typeof only === 'string' ? [only] : undefined)
  const [least, most, longest] = type === 'list' ? [minItems, maxItems, items?.maxLength] : [minimum, maximum, maxLength]
  const usual = described.usual ?? (typeof otherwise === 'string' || typeof otherwise === 'number' ? otherwise : undefined)
  const own = type === 'entries' ? additionalProperties || undefined : properties ? described : undefined
  return {
    name,
    type,
    isRequired,
    ...(choices && { choices }),
    ...(least !== undefined && { least }),
    ...(most !== undefined && { most }),
    ...(longest !== undefined && { longest }),
    ...(usual !== undefined && { usual }),
    ...(own && { fields: formFields(own) }),
  }
}

function typeOf(name: string, { type, const: only, enum: choices, properties, additionalProperties }: Described): FormField['type'] {
  if (choices || typeof only === 'string') return 'choice'
  if (only === true || type === 'boolean') return 'yes'
  if (type === 'object') return properties ? 'group' : additionalProperties && additionalProperties.properties ? 'entries' : 'words'
  if (type === 'array') return 'list'
  if (type === 'integer') return 'number'
  return LONG.includes(name) ? 'long_text' : 'text'
}
