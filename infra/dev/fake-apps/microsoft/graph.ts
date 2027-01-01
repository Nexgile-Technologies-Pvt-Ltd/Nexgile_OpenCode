/**
 * The frame of the made-up Microsoft Graph (BAS-3, #1982): who asks, with which right, for whom, and how pages and errors look.
 * The mail, the calendars, the files and the rest are areas of their own that bring their addresses along.
 */
import { randomUUID } from 'node:crypto'
import { BadCommand, isRecord, jsonOf, mediaType, partsOf, PEOPLE, uuidOf, type Answer, type AppCall, type Around, type Command, type Person } from '../core.ts'
import type { Token } from '../oauth.ts'
import { DEV_ENTRA, entraId, GRAPH, principalOf, tokenOf, type Entra } from './entra.ts'
import type { FileHost } from './file-host.ts'
import { BadQuery, chosenIn, countIn, filterOf, ordersOf, selected, sorted } from './odata.ts'

export const GRAPH_HOST = 'graph.microsoft.com'
export const DOCS = 'https://learn.microsoft.com/en-us/graph'

/** Whose mail, calendar or files: a person, a mailbox that several share, or a room. */
export interface Owner {
  id: string
  name: string
  mail: string
  kind: 'person' | 'shared' | 'room'
  person: Person | null
  /** Who may open a shared mailbox, by the key of the person. */
  open: readonly string[]
  /** The name of its time zone, as Windows names it. */
  zone: string
}
const owner = (kind: Owner['kind'], name: string, mail: string, zone: string, open: readonly string[] = [], person: Person | null = null): Owner => ({ id: person ? entraId(person) : uuidOf(`entra/user/fabrikam/${mail}`), name, mail, kind, person, open, zone })
export const ROOMS = [
  { ...owner('room', 'Berlin', 'room-berlin@fabrikam.test', 'W. Europe Standard Time'), capacity: 8, city: 'Berlin' },
  { ...owner('room', 'New York', 'room-new-york@fabrikam.test', 'Eastern Standard Time'), capacity: 4, city: 'New York' },
] as const
export const OWNERS: readonly Owner[] = [
  ...PEOPLE.map(p => owner('person', p.name, p.email, 'W. Europe Standard Time', [], p)),
  owner('shared', 'Invoices', 'invoices@fabrikam.test', 'W. Europe Standard Time', ['mia', 'eddie', 'olivia']),
  owner('shared', 'Service Desk', 'service-desk@fabrikam.test', 'W. Europe Standard Time', ['victor', 'olivia']),
  ...ROOMS,
]
export const ownerOf = (value: unknown): Owner | undefined => {
  const asked = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return OWNERS.find(o => o.id === asked || o.mail === asked || o.person?.key === asked || (o.person !== null && principalOf(o.person).toLowerCase() === asked))
}
/** For a command: a person, a shared mailbox or a room, by key or address. */
export function ownerIn(value: unknown): Owner {
  const found = ownerOf(value)
  if (!found) throw new BadCommand(`there is no mailbox ${JSON.stringify(String(value).slice(0, 80))}: there is ${OWNERS.map(o => o.person?.key ?? o.mail).join(', ')}`)
  return found
}

export class GraphError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly inner: Record<string, unknown> = {}, readonly headers: Record<string, string> = {}) {
    super(message)
  }
}

/** One call, after it was found out who asks and whether they may. */
export interface GraphCall {
  call: AppCall
  /** The named parts of the address. */
  at: Record<string, string>
  query: URLSearchParams
  /** The JSON of the body, or an empty record. */
  body: Record<string, unknown>
  /** Null: the app in its own name. */
  person: Person | null
  permissions: readonly string[]
  /** For an address that begins with `/me` or `/users/{id}`. */
  owner: Owner
  /** The path as it was called, below `/v1.0`. */
  path: string
}

/** `person`: one of these permissions is needed in the name of a person; `app`: in the name of the app, `null` when Graph does not offer it. */
export interface Route {
  on: string
  person: readonly string[] | null
  app: readonly string[] | null
  /**
   * Resource-specific consent: the app is let in without a right for the whole company, when an owner of this one team agreed to one of these.
   * https://learn.microsoft.com/en-us/microsoftteams/platform/graph-api/rsc/resource-specific-consent
   */
  agreed?: { needs: readonly string[]; there(at: Record<string, string>): readonly string[] }
  /** What is needed on top when the mailbox is not the one of the person who is signed in. */
  shared?: readonly string[]
  /** Two areas share one address, and the body says for which of them it is. */
  when?(body: string): boolean
  run(c: GraphCall): Answer | Promise<Answer>
}
export interface Area {
  /** In whose words a missing right is refused. */
  speaks: 'outlook' | 'files' | 'directory' | 'teams' | 'planner'
  routes: readonly Route[]
  /** The limits of this part of Graph: null, or the seconds to wait. */
  limit?(c: GraphCall): number | null
  commands: Record<string, Command>
  state(): Record<string, unknown>
  reset(): void
}
/** What an area gets. */
export interface GraphBase {
  around: Around
  entra: Entra
  files: FileHost
  /** A list as Graph gives it: `$filter`, `$orderby`, `$top`, `$skip`, `$count` and `$select`, with the address of the next page. */
  list(c: GraphCall, items: readonly Record<string, unknown>[], options?: { usual?: number; most?: number; context?: string; done?: readonly string[] }): Answer
  one(c: GraphCall, item: Record<string, unknown>, status?: number, headers?: Record<string, string>): Answer
  /** The address of something in Graph, as it is reached here. */
  address(path: string): string
}

const missingRole = (needs: readonly string[], has: readonly string[], agreed: readonly string[]) => new GraphError(403, 'Forbidden', `Missing role permissions on the request. API requires one of '${needs.join(', ')}'. Roles on the request '${has.join(', ')}'. Resource specific consent grants on the request '${agreed.join(', ')}'.`)
const DENIED: Record<Area['speaks'], (needs: readonly string[], has: readonly string[]) => GraphError> = {
  outlook: () => new GraphError(403, 'ErrorAccessDenied', 'Access is denied. Check credentials and try again.'),
  files: () => new GraphError(403, 'accessDenied', 'Access denied'),
  directory: () => new GraphError(403, 'Authorization_RequestDenied', 'Insufficient privileges to complete the operation.'),
  teams: (needs, has) => new GraphError(403, 'Forbidden', `Missing scope permissions on the request. API requires one of '${needs.join(', ')}'. Scopes on the request '${has.join(', ')}'`),
  planner: () => new GraphError(403, '', 'You do not have the required permissions to access this item.'),
}

export interface Graph {
  handle(call: AppCall): Promise<Answer>
  refuse(error: GraphError): Answer
  areas: readonly Area[]
}

const BODIES = ['POST', 'PATCH', 'PUT']

export function createGraph(around: Around, entra: Entra, files: FileHost, create: readonly ((base: GraphBase) => Area)[]): Graph {
  const address = (path: string) => `${around.at(GRAPH_HOST)}/v1.0${path}`
  const refuse = (error: GraphError): Answer => {
    const id = randomUUID()
    return { status: error.status, headers: { 'request-id': id, 'client-request-id': id, ...error.headers }, body: { error: { code: error.code, message: error.message, innerError: { ...error.inner, date: around.now().toISOString().slice(0, 19), 'request-id': id, 'client-request-id': id } } } }
  }

  const base: GraphBase = {
    around,
    entra,
    files,
    address,
    list(c, items, { usual = 100, most = 999, context, done = [] } = {}) {
      const q = c.query
      const has = (name: string) => !done.includes(name) && q.get(name) !== null && q.get(name) !== ''
      let left = [...items]
      if (has('$filter')) left = left.filter(filterOf(q.get('$filter')!))
      if (has('$orderby')) left = sorted(left, ordersOf(q.get('$orderby')!))
      const top = countIn(q, '$top', usual, 1, most)
      const size = Math.min(top, c.call.pageSize ?? Infinity)
      const skip = countIn(q, '$skip', 0, 0, Number.MAX_SAFE_INTEGER)
      const page = left.slice(skip, skip + size)
      const next = new URLSearchParams(q)
      next.set('$skip', String(skip + size))
      return {
        status: 200,
        body: {
          '@odata.context': `${GRAPH}/v1.0/$metadata#${context ?? 'Collection'}`,
          ...(q.get('$count') === 'true' ? { '@odata.count': left.length } : {}),
          value: page.map(item => selected(item, chosenIn(q))),
          ...(skip + size < left.length ? { '@odata.nextLink': `${address(c.path)}?${next}` } : {}),
        },
      }
    },
    one: (c, item, status = 200, headers = {}) => ({ status, headers, body: selected(item, chosenIn(c.query)) }),
  }
  const areas = create.map(make => make(base))

  function tokenIn(call: AppCall): Token {
    const text = tokenOf(call)
    if (text === null) throw new GraphError(401, 'InvalidAuthenticationToken', 'Access token is empty.')
    const found = entra.grants.look(text)
    if (found === 'expired') throw new GraphError(401, 'InvalidAuthenticationToken', 'Lifetime validation failed, the token is expired.')
    if (typeof found === 'string') throw new GraphError(401, 'InvalidAuthenticationToken', 'Access token validation failure. Invalid signature.')
    if (found.grant.audience !== GRAPH) throw new GraphError(401, 'InvalidAuthenticationToken', 'Access token validation failure. Invalid audience.')
    return found
  }

  async function handle(call: AppCall): Promise<Answer> {
    try {
      const token = tokenIn(call)
      const { person, scopes } = token.grant
      // `mailFolders('inbox')` is the same as `mailFolders/inbox`, and `Users` the same as `users`
      const path = /^\/v1\.0(\/.*)$/.exec(call.path)?.[1]?.replace(/\('([^']*)'\)/g, '/$1')
      if (!path) throw new GraphError(400, 'BadRequest', `Invalid version: ${call.path.split('/')[1]?.slice(0, 40)}`)
      if (path === '/$batch') return await batch(call)

      // `/me/x` and `/users/{id}/x` are the same address: `~/x`
      const mine = /^\/me(\/.*)?$/i.exec(path)
      const theirs = /^\/users\/([^/]+)(\/.*)?$/i.exec(path)
      if (mine && !person) throw new GraphError(400, 'BadRequest', '/me request is only valid with delegated authentication flow.')
      const own = mine ? ownerOf(person!.key)! : theirs ? ownerOf(decodeURIComponent(theirs[1]!)) : undefined
      if (theirs && !own) throw new GraphError(404, 'Request_ResourceNotFound', `Resource '${decodeURIComponent(theirs[1]!).slice(0, 100)}' does not exist or one of its queried reference-property objects are not present.`)
      const asked = mine ? `~${mine[1] ?? ''}` : theirs ? `~${theirs[2] ?? ''}` : path

      let other = false
      for (const area of areas) {
        for (const route of area.routes) {
          const [method, pattern] = route.on.split(' ') as [string, string]
          const at = partsOf(asked, pattern, true)
          if (!at) continue
          if (method !== call.method) {
            other = true
            continue
          }
          if (route.when && !route.when(new TextDecoder().decode(call.body))) continue
          const needs = person ? route.person : route.app
          if (needs === null) throw person ? DENIED[area.speaks]([], scopes) : new GraphError(403, 'Forbidden', 'This API is not supported with application permissions.')
          // only the app of the bot is in a team: the other one of these services has no file for Teams
          const agreed = person === null && route.agreed && token.grant.clientId === DEV_ENTRA.bot.clientId ? route.agreed.there(at) : null
          const isAgreed = agreed !== null && route.agreed!.needs.some(p => agreed.includes(p))
          if (agreed !== null && !isAgreed && !needs.some(p => scopes.includes(p))) throw missingRole([...route.agreed!.needs, ...needs], scopes, agreed)
          const foreign = person !== null && own !== undefined && own.person?.key !== person.key
          if (!isAgreed && !needs.some(p => scopes.includes(p)) && !(foreign && route.shared?.some(p => scopes.includes(p)))) throw DENIED[area.speaks](needs, scopes)
          if (foreign && route.shared && !(route.shared.some(p => scopes.includes(p)) && own.open.includes(person.key))) throw DENIED[area.speaks](route.shared, scopes)
          const type = mediaType(call.headers)
          const parsed = BODIES.includes(method) && call.body.byteLength > 0 && (type === '' || type.endsWith('json')) ? jsonOf(call.body) : undefined
          if (BODIES.includes(method) && type.endsWith('json') && call.body.byteLength > 0 && !isRecord(parsed)) throw new GraphError(400, 'BadRequest', 'Unable to read JSON request payload. Please ensure Content-Type header is set and payload is of valid JSON format.')
          const c: GraphCall = { call, at, query: call.query, body: isRecord(parsed) ? parsed : {}, person, permissions: scopes, owner: own!, path }
          const wait = area.limit?.(c) ?? null
          if (wait !== null) throw tooMany(wait)
          const answer = await route.run(c)
          const id = randomUUID()
          return { ...answer, headers: { 'request-id': id, 'client-request-id': call.headers['client-request-id'] ?? id, ...answer.headers } }
        }
      }
      throw other ? new GraphError(405, 'Request_BadRequest', `The method ${call.method} is not allowed for this address.`) : new GraphError(400, 'BadRequest', `Resource not found for the segment '${path.split('/')[1]?.slice(0, 60)}'.`)
    } catch (error) {
      if (error instanceof GraphError) return refuse(error)
      if (error instanceof BadQuery) return refuse(new GraphError(400, 'BadRequest', error.message))
      throw error
    }
  }

  /** Up to 20 calls in one: https://learn.microsoft.com/en-us/graph/json-batching */
  async function batch(call: AppCall): Promise<Answer> {
    const body = jsonOf(call.body)
    if (call.method !== 'POST' || !isRecord(body) || !Array.isArray(body.requests)) throw new GraphError(400, 'BadRequest', 'A batch is a POST with { "requests": [ … ] }.')
    if (body.requests.length > 20) throw new GraphError(400, 'BadRequest', 'Number of requests in the batch exceeds the maximum of 20.')
    const responses: { id: string; status: number; headers: Record<string, string>; body?: unknown }[] = []
    for (const request of body.requests as unknown[]) {
      if (!isRecord(request) || typeof request.id !== 'string' || typeof request.method !== 'string' || typeof request.url !== 'string') throw new GraphError(400, 'BadRequest', 'Each request of a batch has an id, a method and a url.')
      const before = Array.isArray(request.dependsOn) ? request.dependsOn : []
      if (before.some(id => (responses.find(r => r.id === id)?.status ?? 424) >= 400)) {
        responses.push({ id: request.id, status: 424, headers: {} })
        continue
      }
      const url = new URL(`http://x/v1.0${request.url.startsWith('/') ? '' : '/'}${request.url}`)
      const headers = Object.fromEntries(Object.entries(isRecord(request.headers) ? request.headers : {}).map(([key, value]) => [key.toLowerCase(), String(value)]))
      const answer = await handle({ ...call, method: request.method.toUpperCase(), path: url.pathname, query: url.searchParams, headers: { ...headers, authorization: call.headers.authorization! }, body: request.body === undefined ? new Uint8Array() : Buffer.from(JSON.stringify(request.body)) })
      responses.push({ id: request.id, status: answer.status, headers: { 'Content-Type': 'application/json', ...answer.headers }, ...(answer.body === undefined ? {} : { body: answer.body instanceof Uint8Array ? Buffer.from(answer.body).toString('base64') : answer.body }) })
    }
    return { status: 200, body: { responses } }
  }

  return { handle, refuse, areas }
}

/** https://learn.microsoft.com/en-us/graph/throttling */
export const tooMany = (seconds: number): GraphError => new GraphError(429, 'TooManyRequests', 'Please retry again later.', { code: '429', status: '429' }, { 'retry-after': String(seconds) })

/**
 * `"displayName:mem" OR "mail:mia"`: words of a name from their beginning, in any order, and other fields from the beginning.
 * https://learn.microsoft.com/en-us/graph/search-query-parameter#use-search-on-directory-object-collections
 */
function searchOf(text: string): (person: ReturnType<typeof personShown>) => boolean {
  const clauses = [...text.matchAll(/"(displayName|mail|givenName|surname|userPrincipalName):([^"]+)"/g)]
  if (!/^\s*"[^":]+:[^"]+"(?:\s+OR\s+"[^":]+:[^"]+")*\s*$/.test(text) || clauses.length !== text.split('"').length >> 1) throw new GraphError(400, 'BadRequest', `Syntax error: character '${text.slice(0, 1)}' is not valid at position 0 in '${text.slice(0, 100)}'.`)
  const words = (value: string) => value.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word => word !== '')
  return person => clauses.some((clause) => {
    const [, field, value] = clause as unknown as [string, 'displayName' | 'mail', string]
    const held = String(person[field] ?? '')
    return field === 'displayName' ? words(value).length > 0 && words(value).every(word => words(held).some(one => one.startsWith(word))) : held.toLowerCase().startsWith(value.trim().toLowerCase())
  })
}

const personShown = (o: Owner) => {
  const [given, ...rest] = o.name.split(' ')
  return { id: o.id, displayName: o.name, givenName: o.kind === 'person' ? given : null, surname: o.kind === 'person' ? rest.join(' ') : null, mail: o.mail, userPrincipalName: o.person ? principalOf(o.person) : o.mail, jobTitle: null, officeLocation: null, mobilePhone: null, businessPhones: [], preferredLanguage: 'en-US', proxyAddresses: [`SMTP:${o.mail}`] }
}
/** The people of the company: https://learn.microsoft.com/en-us/graph/api/user-get */
export function createPeople(base: GraphBase): Area {
  const ANYBODY = ['User.ReadBasic.All', 'User.Read.All', 'Directory.Read.All']
  const inside = () => OWNERS.filter(o => !o.person?.outside || base.entra.isGuest(o.person))
  return {
    speaks: 'directory',
    routes: [
      {
        on: 'GET ~',
        person: ['User.Read', ...ANYBODY],
        app: ANYBODY,
        run(c) {
          if (c.person && c.owner.person?.key !== c.person.key && !ANYBODY.some(p => c.permissions.includes(p))) throw DENIED.directory([], [])
          if (!inside().includes(c.owner)) throw new GraphError(404, 'Request_ResourceNotFound', `Resource '${c.owner.mail}' does not exist or one of its queried reference-property objects are not present.`)
          return base.one(c, { '@odata.context': `${GRAPH}/v1.0/$metadata#users/$entity`, ...personShown(c.owner) })
        },
      },
      { on: 'GET /users', person: ANYBODY, app: ['User.Read.All', 'Directory.Read.All'], run(c) {
        const all = inside().map(personShown)
        const search = c.query.get('$search')
        if (search === null) return base.list(c, all, { context: 'users' })
        // The directory searches only for whoever says that the answer may be a little old
        if (c.call.headers.consistencylevel?.toLowerCase() !== 'eventual') throw new GraphError(400, 'Request_UnsupportedQuery', "Request with $search query parameter only works through MSGraph with a special request header: 'ConsistencyLevel: eventual'")
        return base.list(c, all.filter(searchOf(search)), { context: 'users' })
      } },
      {
        on: 'GET /organization',
        person: ['User.Read', 'Directory.Read.All'],
        app: ['Directory.Read.All'],
        run: c => base.list(c, [{ id: DEV_ENTRA.tenantId, displayName: 'Fabrikam', verifiedDomains: [{ name: DEV_ENTRA.domain, isDefault: true, isInitial: true }] }], { context: 'organization' }),
      },
    ],
    commands: {},
    state: () => ({}),
    reset: () => {},
  }
}
