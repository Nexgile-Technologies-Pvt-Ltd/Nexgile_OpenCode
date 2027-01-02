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
 * `openApiDocument` says what the routes take and answer. What a program of somebody else gets is written so that such a program can be made from it
 * (`@nexgile/agent-spec/api-file`, and docs/agents/programs-from-the-api.md): with groups, in the versions 3.1, 3.0 and 2.0, whole or some groups of it.
 *
 * `test/__snapshots__/openapi.json` holds that, so every contract change shows in the diff; regenerate it
 * with `cd apps/platform-api && bun scripts/openapi.ts`.
 */
import { type ApiFile, ApiTexts, type AskedFile, forOthers, groupsOf } from '@nexgile/agent-spec/api-file'
import { ApiErrorBodySchema, isNonJsonResponse, type OpenApiDocumentSchema, ROUTES, type AnyRouteDef, type SettingsKind, type OpenApiArea, type RouteTable } from '@nexgile/platform-client'
import { settingsKind } from '@nexgile/platform-client/schemas/settings-kinds'
import { z } from 'zod'
import { ofKind, settingsPaths } from '../modules/settings-api/openapi.ts'
import { STUDIO_ROUTE_WORDS } from '../studio/programs/words.ts'
import { JsonText, KeptJson, type HandlerDef } from './bind-routes.ts'
import { ApiError } from './errors.ts'
import { exampleFor } from './examples.ts'
import { ROUTE_WORDS } from './route-words.ts'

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
      summary: STUDIO_ROUTE_WORDS[route.id]?.says ?? ROUTE_WORDS[route.id],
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

/**
 * The group of a route, by its name: `tasks.check.remove` is in `tasks`. Studio and the specs have some hundred routes each, and a program that sends a package
 * needs few of them, so `studio.pipeline.send` is in `studio.pipeline`. Those of the settings API are in the group of their page: `settings.people`.
 */
export function groupOfRoute(id: string): string {
  const [first, second, kind] = id.split('.') as [string, string?, string?]
  if (first === 'settingsApi' && kind !== undefined) return `settings.${settingsKind(kind as SettingsKind).area}`
  return (first === 'studio' || first === 'specs') && second !== undefined && kind !== undefined ? `${first}.${second}` : first
}

/** The document for somebody who makes a program from it. `origin`: where this platform is. */
export function openApiForOthers({ origin = '/', hasOpenWords = false, area = 'all' }: { origin?: string; hasOpenWords?: boolean; area?: OpenApiArea | 'all' } = {}): ApiFile {
  const all = openApiDocument()
  const some = area === 'all' ? all : { ...all, info: { ...all.info, title: 'Nexgile Studio API' }, paths: Object.fromEntries(Object.entries(all.paths).filter(([path]) => path.startsWith(`/api/v1/orgs/{orgId}/${area}`))) }
  const { paths, components, ...head } = some
  return forOthers({ ...head, servers: [{ url: origin }], paths, components } as unknown as ApiFile, groupOfRoute, hasOpenWords)
}

type Served = JsonText<z.infer<typeof OpenApiDocumentSchema>>
/**
 * What anybody may ask for, and the whole of it has five million characters: written out and packed once per process, or a few callers without an account keep it
 * busy. Some groups of it are only put together (`ApiTexts`).
 */
export class ServedOpenApi {
  readonly #texts = new Map<string, ApiTexts>()
  readonly #whole = new Map<string, Served>()
  constructor(private readonly origin: string) {}

  answer(area: OpenApiArea | 'all', asked: AskedFile): Served {
    const texts = this.#texts.get(area) ?? new ApiTexts((hasOpenWords) => openApiForOthers({ origin: this.origin, hasOpenWords, area }))
    this.#texts.set(area, texts)
    if (asked.groups.length > 0) {
      const problem = texts.problem(asked)
      if (problem !== null) throw new ApiError('validation_failed', problem, { details: { reason: 'no_such_group' } })
      return new JsonText(texts.text(asked))
    }
    const name = `${area} ${asked.version} ${asked.hasOpenWords}`
    const known = this.#whole.get(name) ?? new KeptJson<z.infer<typeof OpenApiDocumentSchema>>(texts.text(asked))
    this.#whole.set(name, known)
    return known
  }
}

/** `openapi.get`. */
export function openApiHandlers(config: { publicOrigin: string }): { 'openapi.get': HandlerDef<(typeof ROUTES)['openapi.get']> } {
  const served = new ServedOpenApi(config.publicOrigin)
  return {
    'openapi.get': {
      authz: { public: 'the contract of the token routes; no organisation data' },
      rateLimit: { key: 'ip', limit: 60, windowSeconds: 60 },
      audit: null,
      async handle(ctx, { query: { area, version = '3.1', words = 'fixed', groups = '' } }) {
        const answer = served.answer(area ?? 'all', { version, hasOpenWords: words === 'open', groups: groupsOf(groups) })
        ctx.responseHeaders.set('Cache-Control', 'public, max-age=300')
        return answer
      },
    },
  }
}
