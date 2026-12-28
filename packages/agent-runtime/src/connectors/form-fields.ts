/**
 * What a page asks a person for, made from the schemas that check the settings. So a further field, or a further way to sign in, needs its words
 * on the page and no new page.
 */
import { z } from 'zod'

export interface FormField {
  /** Its name in the settings. */
  name: string
  /** `yes`: it is there or not. `words`: names with a value each, such as headers. `group`: fields of its own, which are there together or not at all. */
  type: 'text' | 'number' | 'choice' | 'long_text' | 'yes' | 'words' | 'group'
  isRequired: boolean
  choices?: string[]
  least?: number
  most?: number
  longest?: number
  /** What holds when nothing is chosen. The schema says it with `.meta({ usual })`. */
  usual?: string | number
  /** Of a group. */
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
  usual?: string | number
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
const LONG = ['ca', 'over']

export function formField(name: string, described: Described, isRequired: boolean): FormField {
  const { enum: choices, minimum, maximum, maxLength, usual } = described
  return {
    name,
    type: typeOf(name, described),
    isRequired,
    ...(choices && { choices }),
    ...(minimum !== undefined && { least: minimum }),
    ...(maximum !== undefined && { most: maximum }),
    ...(maxLength !== undefined && { longest: maxLength }),
    ...(usual !== undefined && { usual }),
    ...(described.properties && { fields: formFields(described) }),
  }
}

function typeOf(name: string, { type, const: only, enum: choices, properties }: Described): FormField['type'] {
  if (choices) return 'choice'
  if (only === true) return 'yes'
  if (type === 'object') return properties ? 'group' : 'words'
  if (type === 'integer') return 'number'
  return LONG.includes(name) ? 'long_text' : 'text'
}
