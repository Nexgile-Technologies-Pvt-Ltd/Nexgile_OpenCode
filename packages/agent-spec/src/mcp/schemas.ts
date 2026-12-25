/**
 * Which schemas of a tool are taken. They come from outside, so nothing in them is followed to an address, and a schema that has no end is
 * refused: nobody can read it before they approve it, and no form can be made from it.
 */
import type { Json } from '../schema/values.ts'

type JsonObject = { [key: string]: Json }

export interface HeaderParameter {
  /** The header is `Mcp-Param-<name>`. */
  name: string
  /** The names of the fields from the input down to the value. */
  path: string[]
}

/** Keywords whose value holds one schema for each name. */
const NAMED = ['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas'] as const
/** Keywords whose value is a schema, or a list of them. */
const DIRECT = ['items', 'prefixItems', 'additionalItems', 'unevaluatedItems', 'contains', 'additionalProperties', 'unevaluatedProperties', 'propertyNames', 'allOf', 'anyOf', 'oneOf', 'not', 'if', 'then', 'else', 'contentSchema'] as const
const MOST_STEPS = 200
const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]{1,100}$/

const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)

class SchemaProblem extends Error {}

interface Child {
  schema: JsonObject
  /** The name of the field, when only `properties` lead to it. */
  field: string | null
}

function* childrenOf(schema: JsonObject): Generator<Child> {
  for (const keyword of NAMED) {
    const group = schema[keyword]
    if (isObject(group)) for (const [name, child] of Object.entries(group)) if (isObject(child)) yield { schema: child, field: keyword === 'properties' ? name : null }
  }
  for (const keyword of DIRECT) {
    const value = schema[keyword]
    for (const child of Array.isArray(value) ? value : [value]) if (isObject(child)) yield { schema: child, field: null }
  }
}

/** The schema that a reference in the same document names. */
function targetOf(root: JsonObject, ref: string): JsonObject {
  if (!ref.startsWith('#')) throw new SchemaProblem('One of its schemas refers to another address. Nothing is loaded from there.')
  let pointer: string
  try {
    pointer = decodeURIComponent(ref.slice(1))
  } catch {
    throw new SchemaProblem('One of its schemas has a reference that cannot be read.')
  }
  let at: Json | undefined = root
  if (pointer !== '' && !pointer.startsWith('/')) at = anchored(root, pointer)
  else for (const part of pointer.split('/').slice(1)) {
    const name = part.replaceAll('~1', '/').replaceAll('~0', '~')
    at = typeof at === 'object' && at !== null && Object.hasOwn(at, name) ? (at as JsonObject)[name] : undefined
  }
  if (!isObject(at)) throw new SchemaProblem('One of its schemas has a reference that leads nowhere.')
  return at
}

function anchored(schema: JsonObject, name: string): JsonObject | undefined {
  if (schema.$anchor === name) return schema
  for (const child of childrenOf(schema)) {
    const found = anchored(child.schema, name)
    if (found) return found
  }
  return undefined
}

/** Goes through a schema and everything that it refers to. */
function follow(root: JsonObject, { mayRepeat }: { mayRepeat: boolean }): void {
  const isOpen = new Set<JsonObject>()
  const isDone = new Set<JsonObject>()
  const go = (schema: JsonObject, steps: number): void => {
    if (isDone.has(schema)) return
    if (isOpen.has(schema)) {
      if (mayRepeat) return
      throw new SchemaProblem('Its input schema refers to itself, so it has no end.')
    }
    if (steps > MOST_STEPS) throw new SchemaProblem('One of its schemas has too many references, one behind the other.')
    if (schema.$dynamicRef !== undefined || schema.$recursiveRef !== undefined) {
      if (!mayRepeat) throw new SchemaProblem('Its input schema refers to itself, so it has no end.')
      for (const ref of [schema.$dynamicRef, schema.$recursiveRef]) if (typeof ref === 'string') targetOf(root, ref)
    }
    isOpen.add(schema)
    if (schema.$ref !== undefined) {
      if (typeof schema.$ref !== 'string') throw new SchemaProblem('One of its schemas has a reference that cannot be read.')
      go(targetOf(root, schema.$ref), steps + 1)
    }
    for (const child of childrenOf(schema)) go(child.schema, steps + 1)
    isOpen.delete(schema)
    isDone.add(schema)
  }
  go(root, 0)
}

const badHeader = (why: string) => new SchemaProblem(`A field of its input is marked for a header ("x-mcp-header"), and ${why}.`)

/** The fields of the input that also go into headers, or a problem: the protocol does not allow a tool with a wrong mark. */
function headersOf(input: JsonObject): HeaderParameter[] {
  const headers: HeaderParameter[] = []
  const go = (schema: JsonObject, path: string[] | null): void => {
    const name = schema['x-mcp-header']
    if (name !== undefined) {
      if (typeof name !== 'string' || !HEADER_NAME.test(name)) throw badHeader('the name is none for a header')
      if (path === null || path.length === 0) throw badHeader('the mark stands at a place where a value cannot be found')
      if (schema.type !== 'string' && schema.type !== 'integer' && schema.type !== 'boolean') throw badHeader('its value is no text, no whole number and not true or false')
      if (headers.some((other) => other.name.toLowerCase() === name.toLowerCase())) throw badHeader('two fields have the same one')
      headers.push({ name, path })
    }
    for (const child of childrenOf(schema)) go(child.schema, child.field === null || path === null ? null : [...path, child.field])
  }
  go(input, [])
  return headers
}

export function schemaProblem({ inputSchema, outputSchema }: { inputSchema: Json; outputSchema: Json }): { problem: string | null; headers: HeaderParameter[] } {
  try {
    if (!isObject(inputSchema) || inputSchema.type !== 'object') throw new SchemaProblem('It has no input schema of the type "object".')
    if (outputSchema !== null && !isObject(outputSchema)) throw new SchemaProblem('Its output schema is none.')
    follow(inputSchema, { mayRepeat: false })
    // a tree in an answer is nothing to worry about: what is taken from it, the package says
    if (outputSchema !== null) follow(outputSchema, { mayRepeat: true })
    return { problem: null, headers: headersOf(inputSchema) }
  } catch (error) {
    if (!(error instanceof SchemaProblem)) throw error
    return { problem: error.message, headers: [] }
  }
}
