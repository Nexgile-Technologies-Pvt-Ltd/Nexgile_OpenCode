/**
 * Writes `src/api/routes.ts`: every route of the Runtime with its types, from its description `docs/agents/runtime-openapi.json`.
 * Commit it with the change; a test fails when it is old.
 *
 *   cd apps/agent-console && bun run api
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const OPENAPI_FILE = resolve(import.meta.dir, '../../../docs/agents/runtime-openapi.json')
export const ROUTES_FILE = resolve(import.meta.dir, '../src/api/routes.ts')

interface Schema {
  type?: string | string[]
  enum?: unknown[]
  const?: unknown
  anyOf?: Schema[]
  oneOf?: Schema[]
  allOf?: Schema[]
  items?: Schema
  prefixItems?: Schema[]
  properties?: Record<string, Schema>
  required?: string[]
  additionalProperties?: boolean | Schema
  $ref?: string
  description?: string
}
interface Operation {
  operationId: string
  summary: string
  parameters?: Array<{ name: string; in: 'path' | 'query'; required: boolean; schema: Schema }>
  /** JSON, or a file of another type. */
  requestBody?: { content: Record<string, { schema?: Schema }> }
  responses: Record<string, { content?: { 'application/json': { schema: Schema } } }>
  'x-roles'?: string[]
}
export interface OpenApi {
  paths: Record<string, Record<string, Operation>>
}

const quoted = (name: string): string => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name))
const union = (types: string[]): string => [...new Set(types)].join(' | ')

/** The type of a schema, as far as the routes use JSON Schema. What is not known here fails: a wrong type would be believed. */
export function typeOf(schema: Schema, depth = 1): string {
  const known = new Set(['type', 'enum', 'const', 'anyOf', 'oneOf', 'allOf', 'items', 'prefixItems', 'properties', 'required', 'additionalProperties', 'description', 'title', 'default', 'format', 'pattern', 'examples', 'propertyNames', 'deprecated', 'readOnly', 'contentEncoding', 'uniqueItems', 'multipleOf'])
  const strange = Object.keys(schema).find((key) => !known.has(key) && !/^(?:min|max|exclusive)/.test(key))
  if (strange) throw new Error(`The description of the API uses ${strange}, which scripts/api-routes.ts does not know`)
  if ('const' in schema) return JSON.stringify(schema.const)
  if (schema.enum) return union(schema.enum.map((value) => JSON.stringify(value)))
  const parts = schema.anyOf ?? schema.oneOf
  if (parts) return union(parts.map((part) => typeOf(part, depth)))
  if (schema.allOf) return schema.allOf.map((part) => `(${typeOf(part, depth)})`).join(' & ')
  if (Array.isArray(schema.type)) return union(schema.type.map((type) => typeOf({ ...schema, type }, depth)))
  switch (schema.type) {
    case 'string':
    case 'boolean':
    case 'null':
      return schema.type
    case 'number':
    case 'integer':
      return 'number'
    case 'array':
      return schema.prefixItems ? `[${schema.prefixItems.map((item) => typeOf(item, depth)).join(', ')}]` : `Array<${schema.items ? typeOf(schema.items, depth) : 'unknown'}>`
    case 'object': {
      const fields = Object.entries(schema.properties ?? {}).map(([name, field]) => `${quoted(name)}${schema.required?.includes(name) ? '' : '?'}: ${typeOf(field, depth + 1)}`)
      const rest = schema.additionalProperties
      if (rest && fields.length === 0) return `Record<string, ${rest === true ? 'unknown' : typeOf(rest, depth)}>`
      // A field that nobody named: TypeScript wants a type for it that the named ones have too
      if (rest) fields.push('[name: string]: unknown')
      if (fields.length === 0) return 'Record<string, never>'
      const space = '  '.repeat(depth + 1)
      return `{\n${fields.map((field) => `${space}${field}\n`).join('')}${'  '.repeat(depth)}}`
    }
    default:
      return 'unknown'
  }
}

export function routesText(api: OpenApi): string {
  const types: string[] = []
  const table: string[] = []
  for (const [path, methods] of Object.entries(api.paths)) {
    // where agents of other platforms ask ours: no page calls that
    if (path.startsWith('/a2a/')) continue
    for (const [method, operation] of Object.entries(methods)) {
      const { operationId: id, summary, parameters = [], requestBody, responses } = operation
      const fields = (place: 'path' | 'query') => {
        const some = parameters.filter((one) => one.in === place)
        // A query is text in the address, whatever it means
        return some.length === 0 ? null : typeOf({ type: 'object', properties: Object.fromEntries(some.map((one) => [one.name, one.schema])), required: some.filter((one) => one.required).map((one) => one.name) }, 2)
      }
      const all = Object.entries(responses).filter(([status]) => /^2/.test(status))
      // beside JSON it is what an answer that stays open says when nothing comes any more, and a page of the Console asks for JSON
      const answers = all.filter(([status]) => status !== '204' || !all.some(([, { content }]) => content?.['application/json'])).map(([status, answer]) => (answer.content ? typeOf(answer.content['application/json'].schema, 2) : status === '204' ? 'null' : 'unknown'))
      const json = requestBody?.content['application/json']?.schema
      const file = requestBody && !json ? Object.keys(requestBody.content)[0]! : null
      types.push(
        [
          `  /** ${summary.replaceAll('*/', '')} */`,
          `  '${id}': {`,
          `    params: ${fields('path') ?? 'undefined'}`,
          `    query: ${fields('query') ?? 'undefined'}`,
          `    body: ${json ? typeOf(json, 2) : file ? 'Blob' : 'undefined'}`,
          // a route that only sends the browser on has nothing for a program
          `    answer: ${answers.length === 0 ? 'unknown' : union(answers)}`,
          '  }',
        ].join('\n'),
      )
      const roles = operation['x-roles']
      table.push(`  '${id}': { method: '${method.toUpperCase()}', path: '${path}', roles: ${roles ? `[${roles.map((role) => `'${role}'`).join(', ')}]` : 'null'}${file ? `, file: '${file}'` : ''} },`)
    }
  }
  return `/**
 * The routes of the Runtime, written by scripts/api-routes.ts from docs/agents/runtime-openapi.json. Do not change it by hand:
 * run \`bun run api\` in apps/agent-console.
 */
export interface ApiRoutes {
${types.join('\n')}
}

export type RouteId = keyof ApiRoutes

/** \`roles\`: who may call the route in an area, '*' for every role; null for a route of no area. The Runtime decides, and this is only what the Console shows. \`file\`: the body is a file of this type. */
export const API_ROUTES: { readonly [Id in RouteId]: { method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; path: string; roles: readonly string[] | null; file?: string } } = {
${table.join('\n')}
}
`
}

export const currentRoutesText = (): string => routesText(JSON.parse(readFileSync(OPENAPI_FILE, 'utf8')) as OpenApi)

if (import.meta.main) {
  writeFileSync(ROUTES_FILE, currentRoutesText())
  console.log(`wrote ${ROUTES_FILE}`)
}
