/**
 * The OpenAPI document of the routes that take API tokens (PLT-14 step 13), served at `GET /api/v1/openapi.json`
 * (public, `Cache-Control: public, max-age=300`) and generated from `ROUTES`: OpenAPI 3.1.0, every
 * `session_or_token` route and no other.
 *
 * - Request schemas are `z.toJSONSchema(schema, { io: 'input', unrepresentable: 'throw' })`; responses use
 *   `io: 'output'`. A 204 has no content; a stream names its content types.
 * - Security is the `bearerAuth` scheme, with the route's scopes in `x-required-scopes`.
 * - The error body (PLT-01) is the shared component `Error`, answered for every 4xx and 5xx.
 * - A deprecated route is marked `deprecated: true` with `x-sunset`.
 * - A route of Studio has a sentence that says what it does, and an example of each body and parameter (OPN-1): made from its schemas
 *   (`examples.ts`), or written by hand where that says too little (`../studio/programs/words.ts`).
 * - `?area=studio` answers only Studio's routes: a build server needs no more, and the whole document has some megabytes.
 * - A kind of setting of the settings API (CLI-10) is a path of its own, with the fields that it has (`../modules/settings-api/openapi.ts`).
 *
 * `test/__snapshots__/openapi.json` holds the document, so every contract change shows in the diff; regenerate it
 * with `cd apps/platform-api && bun scripts/openapi.ts`.
 */
import { ApiErrorBodySchema, isNonJsonResponse, OpenApiDocumentSchema, ROUTES, type AnyRouteDef, type OpenApiArea, type RouteTable } from '@nexgile/platform-client'
import { z } from 'zod'
import { ofKind, settingsPaths } from '../modules/settings-api/openapi.ts'
import { STUDIO_ROUTE_WORDS } from '../studio/programs/words.ts'
import { KeptJson, type HandlerDef } from './bind-routes.ts'
import { exampleFor } from './examples.ts'

type JsonSchema = Record<string, unknown>

const isGroup = (value: unknown): value is JsonSchema => typeof value === 'object' && value !== null && !Array.isArray(value)
const isStudio = ({ id }: AnyRouteDef): boolean => id.startsWith('studio.')

const toSchema = (schema: z.ZodType, io: 'input' | 'output'): JsonSchema => {
  const { $schema: _drop, ...rest } = z.toJSONSchema(schema, { io, unrepresentable: 'throw', target: 'draft-2020-12' }) as JsonSchema
  return rest
}

/** Path and query parameters from an object schema's properties. */
function parameters(schema: z.ZodType | undefined, where: 'path' | 'query', withExamples: boolean): JsonSchema[] {
  if (!schema) return []
  const json = toSchema(schema, 'input')
  const props = (json.properties ?? {}) as Record<string, JsonSchema>
  const required = new Set((json.required as string[] | undefined) ?? [])
  return Object.entries(props).map(([name, s]) => {
    const example = withExamples && (where === 'path' || required.has(name)) ? exampleFor(s, name, 'request') : undefined
    return { name, in: where, required: where === 'path' || required.has(name), schema: s, ...(example !== undefined && { example }) }
  })
}

const ERROR_RESPONSE = { description: 'An error (PLT-01): `{ error: { code, message, requestId, details? } }`.', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } }

/** The schema of a body with its example. `written`: the one that somebody wrote for it. */
const withExample = (schema: JsonSchema, side: 'request' | 'answer', isWanted: boolean, written: unknown): JsonSchema => {
  const made = isWanted ? exampleFor(schema, '', side) : undefined
  // what somebody wrote stands for a whole field, and the others are made
  const example = isGroup(made) && isGroup(written) && side === 'answer' ? { ...made, ...written } : (written ?? made)
  return { schema, ...(example !== undefined && { example }) }
}

function responses(route: AnyRouteDef): Record<string, unknown> {
  const status = String(route.status ?? 200)
  const out: Record<string, unknown> = {}
  if (status === '204') out[status] = { description: 'No content.' }
  else if (isNonJsonResponse(route.response)) {
    const types = route.response.kind === 'stream' ? route.response.contentTypes : ['application/octet-stream']
    out[status] = { description: `A ${route.response.kind} answer.`, content: Object.fromEntries(types.map((t) => [t, { schema: { type: 'string' } }])) }
  } else out[status] = { description: 'Success.', content: { 'application/json': withExample(toSchema(route.response, 'output'), 'answer', isStudio(route), STUDIO_ROUTE_WORDS[route.id]?.answer) } }
  out['4XX'] = ERROR_RESPONSE
  out['5XX'] = ERROR_RESPONSE
  return out
}

/** The fields of a form, and its file beside them. */
function formBody(route: AnyRouteDef, { file, contentType }: NonNullable<AnyRouteDef['form']>): JsonSchema {
  const fields = toSchema(route.body!, 'input')
  const schema = { ...fields, properties: { [file]: { type: 'string', contentMediaType: contentType }, ...(fields.properties as JsonSchema) }, required: [file, ...((fields.required as string[] | undefined) ?? [])] }
  return { required: true, content: { 'multipart/form-data': withExample(schema, 'request', isStudio(route), STUDIO_ROUTE_WORDS[route.id]?.body) } }
}

export interface OpenApiDocument {
  openapi: '3.1.0'
  info: { title: string; version: string; description: string }
  paths: Record<string, Record<string, unknown>>
  components: Record<string, unknown>
}

export function openApiDocument(routes: RouteTable = ROUTES): OpenApiDocument {
  const paths: Record<string, Record<string, unknown>> = {}
  const tokenRoutes = (Object.values(routes) as AnyRouteDef[]).filter((r) => r.auth === 'session_or_token' && !ofKind(r)).sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method))
  for (const route of tokenRoutes) {
    const path = route.path.replace(/:([A-Za-z][A-Za-z0-9]*)/g, '{$1}')
    const op: Record<string, unknown> = {
      operationId: route.id,
      ...(STUDIO_ROUTE_WORDS[route.id] && { summary: STUDIO_ROUTE_WORDS[route.id]!.says }),
      security: [{ bearerAuth: [...(route.scopes ?? [])] }],
      'x-required-scopes': [...(route.scopes ?? [])],
      parameters: [...parameters(route.params, 'path', isStudio(route)), ...parameters(route.query, 'query', isStudio(route))],
      responses: responses(route),
    }
    if (route.form) op.requestBody = formBody(route, route.form)
    else if (route.body) op.requestBody = { required: !route.body.safeParse(undefined).success, content: { 'application/json': withExample(toSchema(route.body, 'input'), 'request', isStudio(route), STUDIO_ROUTE_WORDS[route.id]?.body) } }
    if (route.idempotency === 'supported') op['x-idempotency'] = 'supported'
    else if (route.idempotency) op['x-idempotency'] = 'refused'
    if (route.repeatable) op['x-repeatable'] = true
    if (route.deprecated) {
      op.deprecated = true
      op['x-sunset'] = route.deprecated.sunset
    }
    paths[path] = { ...paths[path], [route.method.toLowerCase()]: op }
  }
  // CLI-10: the routes for `/config/{kind}` stand there once for each kind, with its own fields
  const settings = Object.values(routes).some(ofKind) ? settingsPaths({ toSchema, error: ERROR_RESPONSE }) : { paths: {}, schemas: {} }
  Object.assign(paths, settings.paths)
  return {
    openapi: '3.1.0',
    info: {
      title: 'Nexgile platform API',
      version: 'v1',
      description: 'The routes that accept API tokens (`Authorization: Bearer ngp_…` or `ngs_…`). Conventions: docs/cloud/rest-api.md; tokens and scopes: docs/cloud/api-tokens.md.',
    },
    paths,
    components: {
      securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', description: 'A personal (`ngp_`) or service (`ngs_`) API token of one organisation.' } },
      schemas: { Error: toSchema(ApiErrorBodySchema, 'output'), ...settings.schemas },
    },
  }
}

/** The served documents: each one once per process (ROUTES do not change at run time). */
const served = new Map<OpenApiArea | 'all', OpenApiDocument>()
export function servedOpenApiDocument(area: OpenApiArea | 'all' = 'all'): OpenApiDocument {
  const known = served.get(area)
  if (known) return known
  const all = area === 'all' ? openApiDocument() : servedOpenApiDocument()
  const document = area === 'all' ? all : { ...all, info: { ...all.info, title: 'Nexgile Studio API' }, paths: Object.fromEntries(Object.entries(all.paths).filter(([path]) => path.startsWith(`/api/v1/orgs/{orgId}/${area}`))) }
  served.set(area, document)
  return document
}

/** Five million characters that anybody may ask for: written out once per process, or a few callers without an account keep it busy. */
const written = new Map<OpenApiArea | 'all', KeptJson<z.infer<typeof OpenApiDocumentSchema>>>()
function writtenDocument(area: OpenApiArea | 'all' = 'all') {
  const known = written.get(area) ?? new KeptJson<z.infer<typeof OpenApiDocumentSchema>>(JSON.stringify(servedOpenApiDocument(area)))
  written.set(area, known)
  return known
}

/** `openapi.get`. */
export function openApiHandlers(): { 'openapi.get': HandlerDef<(typeof ROUTES)['openapi.get']> } {
  return {
    'openapi.get': {
      authz: { public: 'the contract of the token routes; no organisation data' },
      rateLimit: { key: 'ip', limit: 60, windowSeconds: 60 },
      audit: null,
      async handle(ctx, { query }) {
        ctx.responseHeaders.set('Cache-Control', 'public, max-age=300')
        return writtenDocument(query.area)
      },
    },
  }
}
