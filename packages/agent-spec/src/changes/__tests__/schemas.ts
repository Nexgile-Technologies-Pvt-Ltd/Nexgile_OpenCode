/** Looking into the schemas of the format, for the tests that hold a list against it. */
import { ActionCallSchema, DataSchemaSchema, StepSchema } from '../../schema/index.ts'
import { z } from 'zod'

export type Schema = z.core.$ZodType
type Def = { type: string; shape?: Record<string, Schema>; element?: Schema; valueType?: Schema; options?: Schema[]; getter?: () => Schema; innerType?: Schema; values?: unknown[]; items?: Schema[] }
const defOf = (schema: Schema) => schema._zod.def as unknown as Def

/** Without "optional", "nullable" and "lazy" around it. */
function open(schema: Schema): Schema {
  const def = defOf(schema)
  if (def.type === 'optional' || def.type === 'nullable') return open(def.innerType!)
  return def.type === 'lazy' ? open(def.getter!()) : schema
}
const isOptional = (schema: Schema): boolean => defOf(schema).type === 'optional'
/** The forms of a value that has fields: one, or several of a union. */
function optionsOf(schema: Schema): Schema[] {
  const inner = open(schema)
  const def = defOf(inner)
  return def.shape ? [inner] : def.type === 'union' ? def.options!.flatMap(optionsOf) : []
}
function shapeOf(schema: Schema): Record<string, Schema> {
  const [only, ...more] = optionsOf(schema)
  if (!only || more.length > 0) throw new Error('This schema has no fields, or several forms.')
  return defOf(only).shape!
}
/** What stands in a list or under a name. For a union, that of the first list in it. */
function itemOf(schema: Schema): Schema | undefined {
  const def = defOf(open(schema))
  if (def.type === 'array') return def.element
  if (def.type === 'record') return def.valueType
  return def.type === 'union' ? def.options!.map(itemOf).find((item) => item !== undefined) : undefined
}
/** The names of all fields inside a value, at any depth: `found_by.method`. Steps and shapes of data hold themselves, and are not looked into. */
function inside(schema: Schema, before = ''): string[] {
  const inner = open(schema)
  const def = defOf(inner)
  if ([StepSchema, DataSchemaSchema].some((one) => def === defOf(open(one as unknown as Schema)))) return []
  const names = def.shape
    ? Object.entries(def.shape).flatMap(([name, field]) => [`${before}${name}`, ...inside(field, `${before}${name}.`)])
    : def.type === 'union' ? def.options!.flatMap((option) => inside(option, before))
    : def.type === 'array' ? inside(def.element!, before)
    : def.type === 'record' ? inside(def.valueType!, before)
    : def.type === 'tuple' ? def.items!.flatMap((item) => inside(item, before))
    : []
  return [...new Set(names)]
}
const literal = (schema: Schema): unknown => (defOf(schema).type === 'literal' ? defOf(schema).values![0] : undefined)

const description = (schema: Schema): string | undefined => z.globalRegistry.get(schema)?.description ?? (['optional', 'nullable'].includes(defOf(schema).type) ? description(defOf(schema).innerType!) : undefined)

const pattern = (schema: Schema): string | undefined => (z.globalRegistry.get(schema) as { pattern?: string } | undefined)?.pattern ?? (schema._zod.parent ? pattern(schema._zod.parent as Schema) : undefined)
/** The schemas right under this one, a field with its name. */
function children(schema: Schema): [string | undefined, Schema][] {
  const { shape, options, element, valueType, items } = defOf(schema)
  return [...Object.entries(shape ?? {}), ...[...(options ?? []), ...(items ?? []), element, valueType].flatMap((one) => (one ? [[undefined, one] as [undefined, Schema]] : []))]
}

export const schemasOf = { open, description, pattern, children, isOptional, optionsOf, shapeOf, itemOf, inside, literal, step: StepSchema as unknown as Schema, data: DataSchemaSchema as unknown as Schema }
export const ACTION_CALLS = optionsOf(ActionCallSchema)
