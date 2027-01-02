/** The description of the API in OpenAPI 3.1, made from the table of routes. `docs/agents/runtime-openapi.json` is the text of `openApiForOthers`. */
import { type ApiFile, forOthers } from '@nexgile/agent-spec/api-file'
import { z } from 'zod'
import { HTTP_ERRORS, type HttpErrorCode } from './errors.ts'
import { BudgetStop } from './fields.ts'
import { featuresOf, type Route, type Who } from './routes.ts'

type JsonSchema = Record<string, unknown>

export const ErrorBody = z.object({
  error: z.object({
    code: z.enum(Object.keys(HTTP_ERRORS) as [HttpErrorCode, ...HttpErrorCode[]]),
    message: z.string(),
    /** Says more than the code, for some routes: `unknown_key`. */
    reason: z.string().optional(),
    /** For whoever wrote a text that did not get in because it can hurt people: where help is, or that a person looks at it. Show it to them. */
    say: z.string().optional(),
    fields: z.array(z.object({ field: z.string(), message: z.string(), code: z.string().optional() })).optional(),
    /** With the reason `budget_over`: which budget of the area holds it back. */
    budget: BudgetStop.optional(),
    requestId: z.string(),
  }),
})

/** The same for a route with `errorsAs: 'json-rpc'`: an error of JSON-RPC 2.0, with the HTTP status as its number and the code that programs read in `data`. */
export const RpcErrorBody = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.null(),
  error: z.object({
    code: z.int().min(400).max(599),
    message: z.string(),
    data: ErrorBody.shape.error.omit({ message: true, say: true }),
  }),
})

function schemaOf(schema: z.ZodType, io: 'input' | 'output'): JsonSchema {
  const { $schema: _, ...rest } = z.toJSONSchema(schema, { io, target: 'draft-2020-12' }) as JsonSchema
  return rest
}

/** Each field of an object as a parameter of the request. */
function parameters(schema: z.ZodType | undefined, place: 'path' | 'query', names: string[] = []): JsonSchema[] {
  const { properties = {}, required = [] } = schema ? (schemaOf(schema, 'input') as { properties?: Record<string, JsonSchema>; required?: string[] }) : {}
  return [...new Set([...names, ...Object.keys(properties)])].map((name) => ({ name, in: place, required: place === 'path' || required.includes(name), schema: properties[name] ?? { type: 'string' } }))
}

/** What stands beside the rights for a route of a part that is off at first. */
const switchWords = (features: readonly string[]): string =>
  features.length === 0 ? '' : ` Only where the area has the part ${features.map((feature) => `"${feature}"`).join(' or ')} switched on; else there is nothing at this address (404).`

const takesProgramKey = (who: Who): boolean => 'programKey' in who && who.programKey !== undefined
const whoWords = (who: Who): string => {
  if (who.kind === 'anyone') return `Needs no sign-in: ${who.why}.`
  if (who.kind === 'signed_in') return 'For everybody who is signed in, and for every access key.'
  if (who.kind === 'worker') return 'Only for the access key of an action worker, of the role worker.'
  if (who.kind === 'outside_agent') return 'Only for the access key of an agent of another kit, of the role agent.'
  if (who.kind === 'memory') return `Only for the access key of a program of the role memory that may ${who.does} what agents remember.`
  if (who.kind === 'own') return 'For everybody who is signed in, also without a role in the area any more unless somebody has said that they have left, and only for what is theirs. Not with an access key.'
  const needs = who.kind === 'any_role' ? 'a role in the area, also one that only a package names' : `the role ${who.roles.join(' or ')} in the area`
  return `Needs ${needs}.${who.people ? ` Not with ${who.programKey ? 'any other' : 'an'} access key.` : ''}${who.kind === 'roles' && who.costsKey ? ' Also with the access key of the role costs, which can do nothing else.' : ''}${who.kind === 'roles' && who.guardKey ? ' Also with the access key of the role guard, which can do nothing else.' : ''}${who.programKey ? ` Also with an access key of the role program that has the right ${who.programKey.join(' or ')}, for its own workflow or agent.` : ''}`
}

/** What a route takes as bytes, in one piece or as they come. */
const bytesOf = ({ file, pieces }: Route) => file ?? pieces

function errorsOf(route: Route): HttpErrorCode[] {
  const { who, params, query, body } = route
  const codes: HttpErrorCode[] = []
  // also a path whose signs are none
  if (params || query || body || route.path.includes(':')) codes.push('bad_request')
  if (who.kind !== 'anyone') codes.push('not_signed_in')
  if (who.kind === 'roles' || who.kind === 'any_role' || who.kind === 'own' || who.kind === 'memory') codes.push('forbidden', 'not_found')
  // the key of a worker or of an agent of another kit opens nothing else, and a session does nothing for another site
  if (who.kind === 'worker' || who.kind === 'outside_agent' || who.kind === 'signed_in') codes.push('forbidden')
  if (body || bytesOf(route)) codes.push('too_large', 'wrong_type')
  // a Runtime that somebody runs for others takes so many requests of programs in a minute, and no more (whole-part.ts)
  if (who.kind === 'outside_agent' || who.kind === 'memory' || ((who.kind === 'signed_in' || who.kind === 'roles' || who.kind === 'any_role') && (!who.people || takesProgramKey(who)))) codes.push('too_many')
  return [...codes, ...(route.errors ?? []), 'internal', 'unavailable']
}

/** Every status that a route can answer with, as the description of the API says it. */
function statusesOf(route: Route): ReadonlySet<number> {
  const { answer } = route
  const done = answer === null ? [204] : !('own' in answer) ? [route.status ?? 200] : [...(answer.json ? Object.keys(answer.json) : [answer.status ?? 200]), ...Object.keys(answer.or ?? {})]
  return new Set([...done.map(Number), ...errorsOf(route).map((code) => HTTP_ERRORS[code])])
}
const described = new WeakMap<Route, ReadonlySet<number>>()
/** Whether the description says that a route can answer so. People write programs after it, and a library that is made from it knows no other status. */
export function isDescribed(route: Route, status: number): boolean {
  let of = described.get(route)
  if (!of) described.set(route, (of = statusesOf(route)))
  return of.has(status)
}

/**
 * Whether the description says that an answer with this status can be of this type. Null: it has no content. A program that was made of the description reads JSON where a file
 * comes, or the other way round, and breaks off.
 */
export function isDescribedType({ answer }: Route, status: number, type: string | null): boolean {
  // an error, a page for a person in its place, and the way to somewhere else are not what a program takes
  if (type === null || status < 200 || status > 299) return true
  const plain = type.split(';')[0]!.trim().toLowerCase()
  if (answer === null || !('own' in answer)) return answer !== null && plain === 'application/json'
  if (answer.json?.[status as 200]) return plain === 'application/json' || (status === 200 && [answer.type ?? []].flat().includes(plain))
  return status !== (answer.status ?? 200) || [answer.type ?? []].flat().some((one) => one === plain || one === '*/*')
}

/** The example of a route is its first answer. Another status with another answer, such as "it is being made", has none. */
export const answersWithExample = (json: Readonly<Record<string, z.ZodType>>): Array<[status: string, schema: z.ZodType]> => {
  const all = Object.entries(json)
  return all.filter(([, schema]) => schema === all[0]![1])
}

export function openApi(routes: readonly Route[]): JsonSchema {
  const paths: Record<string, Record<string, JsonSchema>> = {}
  for (const route of routes) {
    const { id, method, path, who, summary, answer, body, example } = route
    const file = bytesOf(route)
    const shown = (value: unknown): JsonSchema => (value === undefined ? {} : { example: value })
    const names = path.split('/').filter((part) => part.startsWith(':')).map((part) => part.slice(1))
    const responses: Record<string, JsonSchema> = {}
    if (answer === null) responses['204'] = { description: 'Done' }
    else if ('own' in answer) {
      // what it is stands there without a shape: whoever reads the file sees a file, or any JSON
      const files = answer.type === undefined ? {} : Object.fromEntries([answer.type].flat().map((type) => [type, {}]))
      if (!answer.json) responses[String(answer.status ?? 200)] = { description: answer.own, ...(answer.type !== undefined && { content: files }) }
      for (const [status, description] of Object.entries(answer.or ?? {})) responses[status] = { description }
      const hasExample = new Set(answersWithExample(answer.json ?? {}).map(([status]) => status))
      for (const [status, schema] of Object.entries(answer.json ?? {})) responses[status] = { description: answer.own, content: { 'application/json': { schema: schemaOf(schema, 'output'), ...(hasExample.has(status) && shown(example?.answer)) }, ...(Number(status) === 200 && files) } }
    }
    else responses[String(route.status ?? 200)] = { description: 'Done', content: { 'application/json': { schema: schemaOf(answer, 'output'), ...shown(example?.answer) } } }
    const error = route.errorsAs === 'json-rpc' ? 'RpcError' : 'Error'
    for (const code of errorsOf(route)) responses[String(HTTP_ERRORS[code])] ??= { description: code, content: { 'application/json': { schema: { $ref: `#/components/schemas/${error}` } } } }
    const both = [...parameters(route.params, 'path', names), ...parameters(route.query, 'query')]
    ;(paths[path.replace(/\/:([A-Za-z]+)/g, '/{$1}')] ??= {})[method.toLowerCase()] = {
      operationId: id,
      summary,
      description: `${whoWords(who)}${switchWords(featuresOf(route))}`,
      ...(both.length > 0 ? { parameters: both } : {}),
      ...(body ? { requestBody: { required: true, content: { 'application/json': { schema: schemaOf(body, 'input'), ...shown(example?.body) } } } } : {}),
      ...(route.reads !== undefined ? { requestBody: { required: true, description: `${route.reads}.`, content: { 'application/json': {} } } } : {}),
      ...(file ? { requestBody: { required: true, description: `At most ${file.max} bytes.`, content: Object.fromEntries([file.type].flat().map((type) => [type, {}])) } } : {}),
      responses,
      security: who.kind === 'anyone' ? [] : who.kind === 'worker' || who.kind === 'outside_agent' || who.kind === 'memory' ? [{ accessKey: [] }] : who.kind === 'own' || (who.people && !takesProgramKey(who)) ? [{ session: [] }] : [{ session: [] }, { accessKey: [] }],
      ...(who.kind === 'roles' ? { 'x-roles': who.roles } : who.kind === 'any_role' ? { 'x-roles': ['*'] } : {}),
      ...(route.feature === undefined ? {} : { 'x-feature': route.feature }),
    }
  }
  return {
    openapi: '3.1.0',
    info: { title: 'Nexgile Agent Runtime', version: '1', description: 'The API of a Runtime in your own network. Its address is the one of its settings.' },
    servers: [{ url: '/', description: 'The address of the Runtime, with its path if there is one' }],
    paths,
    components: {
      schemas: { Error: schemaOf(ErrorBody, 'output'), RpcError: schemaOf(RpcErrorBody, 'output') },
      securitySchemes: {
        session: { type: 'apiKey', in: 'cookie', name: 'nexgile-agents', description: 'The session of a person, from /sign-in' },
        accessKey: { type: 'http', scheme: 'bearer', description: 'An access key of an area, beginning with nxr_. The key of an agent of another kit begins with nxd_, one that can only read what agents cost with nxc_, and one that can only use what agents remember with nxm_' },
      },
    },
  }
}

/** What everybody gets who asks for it: in groups, by the first part of the name of a route, and without what a program of somebody else stumbles over. */
export const openApiForOthers = (routes: readonly Route[], { address = '/', hasOpenWords = false } = {}): ApiFile =>
  forOthers({ ...openApi(routes), ...(address !== '/' && { servers: [{ url: address }] }) } as ApiFile, (id) => id.split('.')[0]!, hasOpenWords)
