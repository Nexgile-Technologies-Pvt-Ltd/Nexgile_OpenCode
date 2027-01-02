/** Whether a changed place of a file can stand where it is, found out without reading the whole file: most changes are refused there, and a whole flow takes forty times as long. */
import type { z } from 'zod'

type Schema = z.core.$ZodType
type Def = { type: string; innerType?: Schema; element?: Schema; valueType?: Schema; options?: readonly Schema[]; shape?: Record<string, Schema>; catchall?: Schema; getter?: () => Schema }
const defOf = (schema: Schema) => schema._zod.def as unknown as Def

/** The schemas that one below this name can have to follow; null when this cannot be said, and then only the whole file says it. */
function below(schema: Schema, name: string | number): readonly Schema[] | null {
  const def = defOf(schema)
  if (def.type === 'optional' || def.type === 'nullable') return below(def.innerType!, name)
  if (def.type === 'lazy') return below(def.getter!(), name)
  if (def.type === 'array') return [def.element!]
  // a number is the place in a list
  if (typeof name === 'number' && (def.type === 'record' || def.type === 'object')) return []
  if (def.type === 'record') return [def.valueType!]
  if (def.type === 'object') {
    const inner = Object.hasOwn(def.shape!, name) ? def.shape![name] : def.catchall
    return inner === undefined ? null : [inner]
  }
  if (def.type !== 'union') return ['string', 'number', 'boolean', 'literal', 'enum', 'null', 'never'].includes(def.type) ? [] : null
  return together(def.options!, name)
}
function together(schemas: readonly Schema[], name: string | number): readonly Schema[] | null {
  const all = schemas.map((schema) => stepDown(schema, name))
  return all.includes(null) ? null : [...new Set(all.flatMap((some) => some!))]
}
const known = new WeakMap<Schema, Map<string, readonly Schema[] | null>>()
function stepDown(schema: Schema, name: string | number): readonly Schema[] | null {
  // each item of a list follows the same one
  const key = typeof name === 'number' ? '*' : `.${name}`
  const names = known.get(schema) ?? new Map<string, readonly Schema[] | null>()
  known.set(schema, names)
  if (!names.has(key)) names.set(key, below(schema, name))
  return names.get(key)!
}

/** False when the file cannot be right: what stands at `path`, or around it, follows none of the schemas that it can follow there. True says nothing yet about the file as a whole. */
export function canFit(schema: z.ZodType, path: readonly (string | number)[], file: unknown): boolean {
  const places: { value: unknown; schemas: readonly Schema[] }[] = []
  let value = file
  let schemas: readonly Schema[] | null = [schema]
  for (const name of path) {
    if (typeof value !== 'object' || value === null || !Object.hasOwn(value, name)) break
    value = (value as Record<string | number, unknown>)[name]
    schemas = together(schemas, name)
    if (schemas === null) break
    places.push({ value, schemas })
  }
  // from the inside out: the smallest one is read fastest
  return places.reverse().every((place) => place.schemas.some((one) => (one as z.ZodType).safeParse(place.value).success))
}
