/**
 * The table of routes. Every route says in it who may call it and in which area; beside them, the server has only the files of the
 * Console (`src/console.ts`), and the OpenAPI file is made from it. To add one: write it with `route` in a file of `src/routes`, add that to
 * `src/routes/index.ts`, and give it a line in `src/__tests__/route-fixtures.ts`, which says who may call it a second time.
 */
import { type ProgramMay, ROLES, type Role } from '@nexgile/agent-runtime/store'
import type { z } from 'zod'
import { AREA_FEATURES, type AreaFeature } from '../features.ts'
import type { Runtime } from '../runtime.ts'
import type { Caller } from './caller.ts'
import type { HttpErrorCode } from './errors.ts'

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

/** Who may call a route. */
export type Who =
  /** No sign-in is asked for. `why` says what makes that safe. */
  | { kind: 'anyone'; why: string }
  /** Whoever is signed in, and every access key: the route tells of the caller alone. `people`: an access key may not. */
  | { kind: 'signed_in'; people?: true }
  /**
   * One of these roles in the area that the path names as `:area`. `people`: an access key may not. `costsKey`: so may the access key that can read
   * what agents cost, which can do nothing else (OBS-3), and `guardKey` the one that can only ask for checks (GRD-6). `programKey`: so
   * may the key that was made for one example, when it has one of these rights (TLK-3). The route itself looks whether it is for this workflow or agent.
   */
  | { kind: 'roles'; roles: readonly Role[]; people?: true; costsKey?: true; guardKey?: true; programKey?: readonly ProgramMay[] }
  /** Any role in the area, also one that only a package names, such as `finance-lead`. The route itself looks who of them may do what. `people`: an access key may not. */
  | { kind: 'any_role'; people?: true; costsKey?: true; guardKey?: true; programKey?: readonly ProgramMay[] }
  /**
   * Whoever is signed in, also without a role in the area any more, and only for what is theirs, such as a conversation: the route itself answers
   * 404 for everything else, as if it were not there. Never an access key.
   */
  | { kind: 'own' }
  /** Only the access key of an action worker, which can do nothing else (ADK-4). It says itself for which area it is. */
  | { kind: 'worker' }
  /** Only the access key of an agent that was built with another kit, which can do nothing else (ADK-7). It says itself for which area it is. */
  | { kind: 'outside_agent' }
  /**
   * Only the access key of the role `memory`, which can do nothing else (REM-4), in its own area. `does`: what it has to be allowed to do for at least one
   * kind of owners. For which ones it is asked, the route itself looks.
   */
  | { kind: 'memory'; does: 'read' | 'write' }

export interface RouteContext<Params = Record<string, string>, Query = unknown, Body = unknown> {
  runtime: Runtime
  request: Request
  /** The number of this request, which the log and an error message have too. */
  requestId: string
  caller: Caller
  /** The area of the path. An empty text for a route without one. */
  area: string
  params: Params
  query: Query
  body: Body
  /** What was sent to a route with `file`. For every other route it is empty. */
  file: Uint8Array
  /** The same for a route with `pieces`, as it comes in. */
  pieces: AsyncIterable<Uint8Array>
}

export interface OwnAnswer {
  own: string
  /** What it sends, when that is a file, a page or the JSON of another protocol: a program that somebody makes from the description saves it then. Beside `json`: what else can come. */
  type?: string | readonly string[]
  /** The status of what `own` describes (200). */
  status?: 200 | 204 | 302 | 303
  /** What else it can be, by status: a page for a person who came too late, or what the server of a protocol at this address answers itself. */
  or?: Partial<Record<200 | 202 | 204 | 302 | 303 | 304 | 400 | 401 | 403 | 404 | 406 | 413 | 415 | 429 | 500 | 502 | 503, string>>
  /** What is in it, when it is JSON, by status. */
  json?: Partial<Record<200 | 201 | 202 | 503, z.ZodType>>
}

export interface Route {
  /** `access_keys.create`: the same for ever, because clients are made from it. */
  id: string
  method: Method
  /** `/api/v1/areas/:area/access-keys`. */
  path: string
  who: Who
  /**
   * The new part that this route belongs to (docs/agents/new-parts.md). Where the area has it switched off, there is nothing at this address:
   * 404, for whoever has a role in the area. Of several, one that is on is enough. A route without an area in its path asks `hasFeature` itself, as soon as it knows the area.
   */
  feature?: AreaFeature | readonly AreaFeature[]
  /**
   * What somebody writes in this request is their own text and of no case, and a model or a service reads it: a question, or a text to try. It has the class that stands in it (GRD-3). Without
   * this, whatever a request hands on counts as text of the highest class, unless it says itself whose it is.
   */
  asks?: true
  /** One sentence for the API's description. */
  summary: string
  params?: z.ZodType
  query?: z.ZodType
  body?: z.ZodType
  /**
   * A text that PostgreSQL does not take, with the sign 0 or with half of a character, is refused before the route sees it. Here the route
   * takes such a path and such a body and deals with them itself: the text says how.
   */
  anyText?: string
  /** The largest body in bytes (1 MB). */
  maxBody?: number
  /** In place of `body`: the route reads the JSON itself, because it is that of another protocol. These words say what it is. */
  reads?: string
  /** In place of `body`: the route takes the bytes of a file, of this type, or one of these, and no more than `max`. */
  file?: { type: string | readonly string[]; max: number; /** Where less than `max` is taken, such as in an area with a part switched off. */ maxHere?(runtime: Runtime, params: Record<string, string>): number; /** Where any other type is taken too, and the route reads what it is. */ anyTypeHere?(runtime: Runtime, params: Record<string, string>): boolean }
  /** In place of `file`: the route reads the bytes while they come in, so that a large file is never whole in the memory. */
  pieces?: { type: string; max: number }
  /** What it answers as JSON; what the schema does not name is never sent. Null: nothing (204). `own`: the route makes the whole answer, which the text describes. */
  answer: z.ZodType | OwnAnswer | null
  /** What stands in the description of the API as an example: a body and an answer with made-up values. */
  example?: { body?: unknown; answer?: unknown }
  /** Errors of its own, beside those that its parts bring. */
  errors?: readonly HttpErrorCode[]
  /**
   * `json-rpc`: this address is spoken to by clients of a protocol over JSON-RPC 2.0, such as the Model Context Protocol. They show their
   * program the words of an error only when its body is an error of that protocol. So an error here keeps its status and its headers, and
   * its body is `{ jsonrpc, id: null, error: { code, message, data } }`: the HTTP status as the code, and what every other error says in `data`.
   */
  errorsAs?: 'json-rpc'
  /** The status of an answer in JSON (200). */
  status?: 200 | 201
  handle(ctx: RouteContext<any, any, any>): Promise<unknown>
}

type Of<Schema, Otherwise> = Schema extends z.ZodType ? z.output<Schema> : Otherwise

/** A line of the table, with the types of its request. */
export function route<P extends z.ZodType | undefined = undefined, Q extends z.ZodType | undefined = undefined, B extends z.ZodType | undefined = undefined, A extends z.ZodType | OwnAnswer | null = null>(
  line: Omit<Route, 'params' | 'query' | 'body' | 'answer' | 'handle'> & {
    params?: P
    query?: Q
    body?: B
    answer: A
    handle(ctx: RouteContext<Of<P, Record<string, string>>, Of<Q, undefined>, Of<B, undefined>>): Promise<A extends z.ZodType ? z.input<A> : A extends null ? void : Response>
  },
): Route {
  return line as Route
}

const segments = (path: string): string[] => path.split('/').slice(1)
const isParam = (segment: string): boolean => segment.startsWith(':')

export const featuresOf = ({ feature = [] }: Pick<Route, 'feature'>): readonly AreaFeature[] => (typeof feature === 'string' ? [feature] : feature)

/** What is wrong with the table. The program does not start with a wrong one. */
export function routeProblems(routes: readonly Route[]): string[] {
  const problems: string[] = []
  const ids = new Set<string>()
  const shapes = new Map<string, string>()
  for (const route of routes) {
    const { id, method, path, who } = route
    const say = (what: string) => problems.push(`${id || '(no id)'}: ${what}`)
    if (!/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*$/.test(id)) say('its id is not like access_keys.create')
    if (ids.has(id)) say('there are two with this id')
    ids.add(id)
    // where somebody speaks A2A, the protocol says how its addresses are written
    if (!/^(?:\/(?::[a-z][A-Za-z]*|[a-z0-9][a-z0-9.-]*))+$/.test(path) && !/^(?:\/talk\/:place\/:name)?\/a2a(?:\/(?::[a-z][A-Za-z]*|\.?[a-z][A-Za-z0-9.:-]*))+$/.test(path)) say(`its path ${path} is not like /api/v1/areas/:area/runs`)
    const shape = `${method} ${segments(path).map((s) => (isParam(s) ? ':' : s)).join('/')}`
    if (shapes.has(shape)) say(`has the path of ${shapes.get(shape)}`)
    shapes.set(shape, id)
    const inArea = /^\/api\/v1\/areas\/:area(?:\/|$)/.test(path)
    if (path.includes(':area') !== inArea) say('names its area in another place than /api/v1/areas/:area')
    if ([route.body, route.file, route.pieces].filter(Boolean).length > 1) say('takes its body in two ways')
    if (route.anyText !== undefined && ((!route.body && !route.params) || route.anyText.trim() === '')) say('takes any text without a place for it or without a word about it')
    for (const feature of featuresOf(route)) if (!AREA_FEATURES.includes(feature)) say(`belongs to "${feature}", which is no switch of an area`)
    if (route.feature !== undefined && !inArea) say('belongs to a switch of an area, but has no area in its path')
    if (!who) say('does not say who may call it')
    else if (who.kind === 'roles') {
      if (!inArea) say('has roles, but no area in its path')
      if (who.roles.length === 0 || who.roles.some((role) => !ROLES.includes(role))) say('names no role, or one that does not exist')
    } else if (who.kind === 'any_role' || who.kind === 'own' || who.kind === 'memory') {
      if (!inArea) say(`is for ${who.kind === 'own' ? 'what somebody has in an area' : who.kind === 'memory' ? 'what agents remember in an area' : 'the roles of an area'}, but has no area in its path`)
    } else if (inArea) say('has an area in its path, but does not name the roles')
    else if (who.kind === 'anyone' && who.why.trim() === '') say('is open to anyone without a reason')
  }
  return problems
}

export interface Match {
  route: Route
  params: Record<string, string>
}

/** Finds the route of a path. A path without a parameter wins over one with. */
export class RouteTable {
  private readonly lines: Array<{ route: Route; segments: string[] }>

  constructor(readonly routes: readonly Route[]) {
    const problems = routeProblems(routes)
    if (problems.length > 0) throw new Error(`The table of routes is wrong:\n${problems.join('\n')}`)
    const params = (parts: string[]) => parts.map((s) => (isParam(s) ? '1' : '0')).join('')
    this.lines = routes.map((r) => ({ route: r, segments: segments(r.path) })).sort((a, b) => (params(a.segments) < params(b.segments) ? -1 : 1))
  }

  /** The route; or the methods that the path does have; or null when there is no such path. */
  find(method: string, path: string): Match | { allow: string[] } | null {
    const given = segments(path)
    const allow = new Set<string>()
    for (const { route, segments: wanted } of this.lines) {
      if (wanted.length !== given.length || !wanted.every((segment, i) => (isParam(segment) ? given[i] !== '' : segment === given[i]))) continue
      if (route.method !== method) {
        allow.add(route.method)
        continue
      }
      const params: Record<string, string> = {}
      for (const [i, segment] of wanted.entries()) if (isParam(segment)) params[segment.slice(1)] = given[i]!
      return { route, params }
    }
    return allow.size > 0 ? { allow: [...allow] } : null
  }
}
