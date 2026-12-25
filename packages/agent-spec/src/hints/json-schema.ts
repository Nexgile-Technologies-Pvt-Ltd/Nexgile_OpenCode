/**
 * The JSON Schema of each kind of file, as `packages/agent-spec/json-schema` has it, and the way through it: from a place in a file to what
 * can stand there. The hints of an editor come from it.
 */
import { z } from 'zod'
import { PACKAGE_PARTS, type PartName, type ProblemPath } from '../schema/index.ts'

export interface JsonSchema {
  $ref?: string
  $defs?: Record<string, JsonSchema>
  description?: string
  type?: string
  const?: unknown
  enum?: unknown[]
  pattern?: string
  properties?: Record<string, JsonSchema>
  required?: string[]
  additionalProperties?: boolean | JsonSchema
  propertyNames?: JsonSchema
  items?: JsonSchema
  prefixItems?: JsonSchema[]
  anyOf?: JsonSchema[]
  oneOf?: JsonSchema[]
  allOf?: JsonSchema[]
}

export const jsonSchemaOf = (part: PartName): JsonSchema => z.toJSONSchema(PACKAGE_PARTS[part].schema, { io: 'input', target: 'draft-2020-12', reused: 'inline' }) as JsonSchema

const made = new Map<PartName, JsonSchema>()
const schemaOf = (part: PartName): JsonSchema => {
  const schema = made.get(part) ?? jsonSchemaOf(part)
  made.set(part, schema)
  return schema
}

type Fields = Readonly<Record<string, unknown>>
export const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The schemas inside, without `$ref` and without a choice: each one describes one way to write the value. */
function ways(root: JsonSchema, schema: JsonSchema, depth = 0): JsonSchema[] {
  if (depth > 20) return []
  const { $ref, anyOf, oneOf, allOf, ...own } = schema
  const inner = $ref === undefined ? (anyOf ?? oneOf ?? allOf) : [root.$defs?.[$ref.replace('#/$defs/', '')] ?? (root as JsonSchema)]
  if (!inner) return [schema]
  // What stands beside a reference says more about this place than the description of what it leads to
  return inner.flatMap((one) => ways(root, one, depth + 1)).map((one) => (own.description === undefined ? one : { ...one, description: own.description }))
}

const typeOf = (value: unknown): string => (Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value === 'number' ? 'number' : typeof value === 'object' ? 'object' : typeof value)

/** How much of a value speaks against a schema. A file is half-written here, so what is missing says nothing. */
function against(schema: JsonSchema, value: unknown): number {
  if (value === undefined || value === null || value === '') return 0
  const type = typeOf(value)
  if (schema.type !== undefined && schema.type !== type && !(schema.type === 'integer' && type === 'number')) return 100
  if (!isFields(value) || !schema.properties) return 0
  let wrong = 0
  for (const [name, inner] of Object.entries(value)) {
    const field = Object.hasOwn(schema.properties, name) ? schema.properties[name] : undefined
    if (field === undefined) wrong += schema.additionalProperties === false ? 1 : 0
    // `kind: read` decides between the kinds of steps
    else if (field.const !== undefined && inner !== null && field.const !== inner) wrong += 10
  }
  return wrong
}

/** The ways that fit a value best: with `kind: read`, only the step that reads. */
function fitting(schemas: readonly JsonSchema[], value: unknown): JsonSchema[] {
  const least = Math.min(...schemas.map((schema) => against(schema, value)))
  return schemas.filter((schema) => against(schema, value) === least)
}

/**
 * What can stand at a place of a file. `value` is what the file says, without what is being typed. More than one when it is not decided yet,
 * and none for a place that the format does not have. With `isOpen` the fields beside it decide nothing: somebody who writes another `kind`
 * is offered every kind, although the fields of the old one are still there.
 */
export function schemasAt(part: PartName, value: unknown, path: ProblemPath, isOpen = false): JsonSchema[] {
  const root = schemaOf(part)
  const fit = (schemas: JsonSchema[], now: unknown, deep: number) => (isOpen && deep === path.length - 1 ? schemas : fitting(schemas, now))
  let here = fit(ways(root, root), value, 0)
  let now = value
  for (const [index, name] of path.entries()) {
    now = Array.isArray(now) ? now[Number(name)] : isFields(now) && Object.hasOwn(now, name) ? now[name as string] : undefined
    const inner = here.flatMap((schema): JsonSchema[] => {
      if (typeof name === 'number') return schema.type === 'array' ? [schema.prefixItems?.[name] ?? schema.items ?? {}] : []
      if (schema.properties && Object.hasOwn(schema.properties, name)) return [schema.properties[name]!]
      return typeof schema.additionalProperties === 'object' ? [schema.additionalProperties] : []
    })
    here = fit(inner.flatMap((schema) => ways(root, schema)), now, index + 1)
  }
  return here
}
