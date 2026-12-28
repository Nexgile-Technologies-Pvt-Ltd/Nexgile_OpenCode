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
 *
 * `test/__snapshots__/openapi.json` holds the document, so every contract change shows in the diff; regenerate it
 * with `cd apps/platform-api && bun scripts/openapi.ts`.
 */
import { ApiErrorBodySchema, isNonJsonResponse, OpenApiDocumentSchema, ROUTES, type AnyRouteDef, type RouteTable } from '@nexgile/platform-client'
import { z } from 'zod'
import type { HandlerDef } from './bind-routes.ts'

type JsonSchema = Record<string, unknown>

const toSchema = (schema: z.ZodType, io: 'input' | 'output'): JsonSchema => {
  const { $schema: _drop, ...rest } = z.toJSONSchema(schema, { io, unrepresentable: 'throw', target: 'draft-2020-12' }) as JsonSchema
  return rest
}

/** Path and query parameters from an object schema's properties. */
function parameters(schema: z.ZodType | undefined, where: 'path' | 'query'): JsonSchema[] {
  if (!schema) return []
  const json = toSchema(schema, 'input')
  const props = (json.properties ?? {}) as Record<string, JsonSchema>
  const required = new Set((json.required as string[] | undefined) ?? [])
  return Object.entries(props).map(([name, s]) => ({ name, in: where, required: where === 'path' || required.has(name), schema: s }))
}

const ERROR_RESPONSE = { description: 'An error (PLT-01): `{ error: { code, message, requestId, details? } }`.', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } }

function responses(route: AnyRouteDef): Record<string, unknown> {
  const status = String(route.status ?? 200)
  const out: Record<string, unknown> = {}
  if (status === '204') out[status] = { description: 'No content.' }
  else if (isNonJsonResponse(route.response)) {
    const types = route.response.kind === 'stream' ? route.response.contentTypes : ['application/octet-stream']
    out[status] = { description: `A ${route.response.kind} answer.`, content: Object.fromEntries(types.map((t) => [t, { schema: { type: 'string' } }])) }
  } else out[status] = { description: 'Success.', content: { 'application/json': { schema: toSchema(route.response, 'output') } } }
  out['4XX'] = ERROR_RESPONSE
  out['5XX'] = ERROR_RESPONSE
  return out
}

/** The fields of a form, and its file beside them. */
function formBody(route: AnyRouteDef, { file, contentType }: NonNullable<AnyRouteDef['form']>): JsonSchema {
  const fields = toSchema(route.body!, 'input')
  const schema = { ...fields, properties: { [file]: { type: 'string', contentMediaType: contentType }, ...(fields.properties as JsonSchema) }, required: [file, ...((fields.required as string[] | undefined) ?? [])] }
  return { required: true, content: { 'multipart/form-data': { schema } } }
}

export interface OpenApiDocument {
  openapi: '3.1.0'
  info: { title: string; version: string; description: string }
  paths: Record<string, Record<string, unknown>>
  components: Record<string, unknown>
}

export function openApiDocument(routes: RouteTable = ROUTES): OpenApiDocument {
  const paths: Record<string, Record<string, unknown>> = {}
  const tokenRoutes = (Object.values(routes) as AnyRouteDef[]).filter((r) => r.auth === 'session_or_token').sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method))
  for (const route of tokenRoutes) {
    const path = route.path.replace(/:([A-Za-z][A-Za-z0-9]*)/g, '{$1}')
    const op: Record<string, unknown> = {
      operationId: route.id,
      security: [{ bearerAuth: [...(route.scopes ?? [])] }],
      'x-required-scopes': [...(route.scopes ?? [])],
      parameters: [...parameters(route.params, 'path'), ...parameters(route.query, 'query')],
      responses: responses(route),
    }
    if (route.form) op.requestBody = formBody(route, route.form)
    else if (route.body) op.requestBody = { required: true, content: { 'application/json': { schema: toSchema(route.body, 'input') } } }
    if (route.idempotency === 'supported') op['x-idempotency'] = 'supported'
    else if (route.idempotency) op['x-idempotency'] = 'refused'
    if (route.deprecated) {
      op.deprecated = true
      op['x-sunset'] = route.deprecated.sunset
    }
    paths[path] = { ...paths[path], [route.method.toLowerCase()]: op }
  }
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
      schemas: { Error: toSchema(ApiErrorBodySchema, 'output') },
    },
  }
}

/** The served document: one per process (ROUTES do not change at run time). */
let cached: OpenApiDocument | null = null
export function servedOpenApiDocument(): OpenApiDocument {
  cached ??= openApiDocument()
  return cached
}

/** `openapi.get`. */
export function openApiHandlers(): { 'openapi.get': HandlerDef<(typeof ROUTES)['openapi.get']> } {
  return {
    'openapi.get': {
      authz: { public: 'the contract of the token routes; no organisation data' },
      rateLimit: { key: 'ip', limit: 60, windowSeconds: 60 },
      audit: null,
      async handle(ctx) {
        ctx.responseHeaders.set('Cache-Control', 'public, max-age=300')
        return servedOpenApiDocument() as unknown as z.infer<typeof OpenApiDocumentSchema>
      },
    },
  }
}
