/**
 * Writes `src/api/routes.ts`: every route of the Runtime with its types, from its description `docs/agents/runtime-openapi.json`.
 * Commit it with the change; a test fails when it is old.
 *
 *   cd apps/agent-console && bun run api
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { type ApiRoute, writtenRoutes } from '../src/api/route-table.ts'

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

/**
 * Routes that no page of the Console asks: programs, tools, other platforms, workers and the browser itself do. They have
 * their types, in an interface of their own, and no line in the table, which every start loads. A page that begins to ask
 * one does not compile until its name is taken out here.
 */
const NO_PAGE_ASKS = new Set(
  `api.describe channels.remove_secret channels.take connections.remove_secret conversations.all conversations.read_sheet
  conversations.read_sheet_file conversations.read_sheet_shown conversations.read_sheets conversations.read_summary door.mcp events.take
  events.take_of_connection events.tell file_links.open guard.restore health.live health.ready knowledge_bases.compare_settings
  knowledge_bases.put_document knowledge_bases.source memory_entries.change memory_entries.delete memory_entries.find memory_entries.get
  memory_entries.list memory_entries.put my_channel_links.claim my_channel_links.page my_connections.complete my_connections.page
  notices.drive notices.sharepoint oauth_client.document other_agents.called run_files.get runs.decision
  runs.start_with_files schedules.keep_call schedules.remove_call sign_in.begin sign_in.complete worker.alive worker.file worker.hand_over
  worker.next worker.result workers.list`.split(/\s+/),
)

/** Asked by no page: what the list above names, and what people without an account ask from a page of their own (src/window). */
export const askedByNoPage = (id: string, path: string): boolean => NO_PAGE_ASKS.has(id) || /^\/(?:api\/v1\/public|talk)\//.test(path)

export function routesText(api: OpenApi): string {
  const types: string[] = []
  const others: string[] = []
  const table: Array<[string, ApiRoute]> = []
  for (const [path, methods] of Object.entries(api.paths)) {
    // where agents of other platforms ask ours: no page calls that
    if (/^\/(?:talk\/[^/]+\/[^/]+\/)?a2a(?:\/|$)/.test(path)) continue
    for (const [method, operation] of Object.entries(methods)) {
      const { operationId: id, summary, parameters = [], requestBody, responses } = operation
      const fields = (place: 'path' | 'query') => {
        const some = parameters.filter((one) => one.in === place)
        // A query is text in the address, whatever it means
        return some.length === 0 ? null : typeOf({ type: 'object', properties: Object.fromEntries(some.map((one) => [one.name, one.schema])), required: some.filter((one) => one.required).map((one) => one.name) }, 2)
      }
      const all = Object.entries(responses).filter(([status]) => /^2/.test(status))
      // beside JSON it is what an answer that stays open says when nothing comes any more, and a page of the Console asks for JSON
      const answers = all.filter(([status]) => status !== '204' || !all.some(([, { content }]) => content?.['application/json'])).map(([status, answer]) => (answer.content?.['application/json'] ? typeOf(answer.content['application/json'].schema, 2) : status === '204' ? 'null' : 'unknown'))
      const given = requestBody?.content['application/json']?.schema
      // the JSON of another protocol has no shape here
      const json = given && Object.keys(given).length > 0 ? given : undefined
      const file = requestBody && !json ? Object.keys(requestBody.content)[0]! : null
      ;(askedByNoPage(id, path) ? others : types).push(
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
      if (askedByNoPage(id, path)) continue
      const roles = operation['x-roles']
      table.push([id, { method: method.toUpperCase() as ApiRoute['method'], path, roles: roles ?? null, ...(file && { file }) }])
    }
  }
  return `/**
 * The routes of the Runtime, written by scripts/api-routes.ts from docs/agents/runtime-openapi.json. Do not change it by hand:
 * run \`bun run api\` in apps/agent-console.
 */
import { type ApiRoute, readRoutes } from './route-table.ts'

export interface ApiRoutes {
${types.join('\n')}
}

/** What no page of the Console asks: programs, workers, other platforms, and people without an account from a page of their own. */
export interface OtherRoutes {
${others.join('\n')}
}

export type RouteId = keyof ApiRoutes

/** One line for each route, in the short words of route-table.ts: how it is asked, who may call it, and the type of a file. The Runtime decides who may, and this is only what the Console shows. */
export const API_ROUTES: { readonly [Id in RouteId]: ApiRoute } = readRoutes(\`
${writtenRoutes(table)}
\`)
`
}

export const currentRoutesText = (): string => routesText(JSON.parse(readFileSync(OPENAPI_FILE, 'utf8')) as OpenApi)

if (import.meta.main) {
  writeFileSync(ROUTES_FILE, currentRoutesText())
  console.log(`wrote ${ROUTES_FILE}`)
}
