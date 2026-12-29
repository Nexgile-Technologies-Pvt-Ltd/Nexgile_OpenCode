/**
 * What the small libraries of `sdks/clients` know of the API of the Runtime, read from its description: a line for each route that a program may
 * call, and the shapes of the answers that `sdks/clients/api.json` names. The writers beside this file write it down in each language.
 */

export interface Schema {
  type?: string | string[]
  enum?: unknown[]
  const?: unknown
  format?: string
  anyOf?: Schema[]
  oneOf?: Schema[]
  items?: Schema
  properties?: Record<string, Schema>
  required?: string[]
  additionalProperties?: boolean | Schema
}
interface Operation {
  operationId: string
  summary: string
  security?: Array<Record<string, unknown>>
  requestBody?: { content: Record<string, { schema?: Schema }> }
  responses: Record<string, { content?: Record<string, { schema?: Schema }> }>
}
export interface OpenApi {
  paths: Record<string, Record<string, Operation>>
}

/** What is wanted of a route: the names of the shapes of its body and its answer, and those of what lies in them. */
export type Wanted = Record<string, { body?: string; answer?: string; names?: Record<string, string> }>

export type Type =
  | { kind: 'text' | 'time' | 'flag' | 'whole' | 'number' | 'any' }
  /** One of these words. A newer Runtime can say others. */
  | { kind: 'words'; words: string[] }
  | { kind: 'list' | 'map'; of: Type }
  | { kind: 'shape'; name: string }

export interface Field {
  name: string
  type: Type
  isRequired: boolean
  isNullable: boolean
}
export interface Shape {
  name: string
  /** What brings it: `runs.get`. */
  from: string
  fields: Field[]
}
export interface ApiModel {
  /** `runs.get GET /api/v1/areas/{area}/runs/{run}` */
  routes: string[]
  shapes: Shape[]
}

export const pascal = (name: string): string => name.replace(/(?:^|[^A-Za-z0-9]+)([A-Za-z0-9])/g, (_, sign: string) => sign.toUpperCase())

/** The types that a schema allows, without null. */
function plain(schema: Schema): { schema: Schema; isNullable: boolean } {
  const some = schema.anyOf ?? schema.oneOf
  if (some) {
    const others = some.filter((one) => one.type !== 'null')
    return { schema: others.length === 1 ? others[0]! : {}, isNullable: others.length < some.length }
  }
  if (Array.isArray(schema.type)) {
    const others = schema.type.filter((type) => type !== 'null')
    return { schema: others.length === 1 ? { ...schema, type: others[0]! } : {}, isNullable: others.length < schema.type.length }
  }
  return { schema, isNullable: false }
}

export function modelOf(api: OpenApi, wanted: Wanted): ApiModel {
  const shapes = new Map<string, Shape>()
  const routes: string[] = []
  const found = new Set<string>()

  const typeOf = (schema: Schema, name: string, way: string, from: string, names: Record<string, string>): Type => {
    if (schema.const !== undefined || schema.enum) {
      const words = (schema.enum ?? [schema.const]).filter((one): one is string => typeof one === 'string')
      return words.length > 0 ? { kind: 'words', words } : { kind: 'any' }
    }
    switch (schema.type) {
      case 'string': return { kind: schema.format === 'date-time' ? 'time' : 'text' }
      case 'boolean': return { kind: 'flag' }
      case 'integer': return { kind: 'whole' }
      case 'number': return { kind: 'number' }
      case 'array': return { kind: 'list', of: typeOf(plain(schema.items ?? {}).schema, name, way, from, names) }
      case 'object': {
        if (!schema.properties) {
          const rest = schema.additionalProperties
          return { kind: 'map', of: rest && typeof rest === 'object' ? typeOf(plain(rest).schema, name, way, from, names) : { kind: 'any' } }
        }
        const called = names[way] ?? name
        const { required = [] } = schema
        const fields = Object.entries(schema.properties).map(([field, value]): Field => {
          const { schema: inner, isNullable } = plain(value)
          return { name: field, type: typeOf(inner, `${called}${pascal(field)}`, way === '' ? field : `${way}.${field}`, from, names), isRequired: required.includes(field), isNullable }
        })
        const before = shapes.get(called)
        if (before && JSON.stringify(before.fields) !== JSON.stringify(fields)) throw new Error(`sdks/clients/api.json gives two shapes the name ${called}`)
        if (!before) shapes.set(called, { name: called, from, fields })
        return { kind: 'shape', name: called }
      }
      default: return { kind: 'any' }
    }
  }

  for (const [path, methods] of Object.entries(api.paths)) {
    for (const [method, { operationId: id, security = [], requestBody, responses }] of Object.entries(methods)) {
      if (!security.some((one) => 'accessKey' in one)) continue
      routes.push(`${id} ${method.toUpperCase()} ${path}`)
      const want = wanted[id]
      if (!want) continue
      found.add(id)
      const { body, answer, names = {} } = want
      const schemaOf = (one: { content?: Record<string, { schema?: Schema }> } | undefined) => one?.content?.['application/json']?.schema
      const [asked, given] = [schemaOf(requestBody), Object.entries(responses).filter(([status]) => status.startsWith('2')).map(([, one]) => schemaOf(one)).find((one) => one !== undefined)]
      if (body !== undefined) typeOf(must(asked, `${id} takes no JSON`), body, '', id, names)
      if (answer !== undefined) typeOf(must(given, `${id} answers no JSON`), answer, '', id, names)
    }
  }
  const lost = Object.keys(wanted).filter((id) => !found.has(id))
  if (lost.length > 0) throw new Error(`sdks/clients/api.json names a route that no program can call any more: ${lost.join(', ')}`)
  return { routes, shapes: [...shapes.values()] }
}

function must<T>(value: T | undefined, words: string): T {
  if (value === undefined) throw new Error(words)
  return value
}
