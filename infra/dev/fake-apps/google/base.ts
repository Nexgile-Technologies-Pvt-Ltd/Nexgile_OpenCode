/**
 * What the interfaces of the made-up Google Workspace share (BAS-3, #1982): who asks, the scopes, the shape of errors, partial
 * answers (`fields`), uploads, several calls in one, and limits that count units.
 *
 * - https://developers.google.com/workspace/drive/api/guides/handle-errors (and the same page of each other interface)
 * - https://developers.google.com/workspace/drive/api/guides/fields-parameter
 * - https://developers.google.com/workspace/drive/api/guides/manage-uploads
 * - https://developers.google.com/workspace/gmail/api/guides/batch
 */
import { randomBytes } from 'node:crypto'
import { bearerOf, isRecord, jsonOf, mediaType, partsOf, type Answer, type AppCall, type Around, type Command, type Person } from '../core.ts'
import { DEV_GOOGLE, type Account } from './accounts.ts'
import type { Asker, Identity } from './identity.ts'
import { partsIn } from './mime.ts'

export const GOOGLE_DOCS = 'https://developers.google.com/workspace'
/** Where files, calendars and uploads are; Gmail, Sheets and the others have hosts of their own. */
export const API_HOST = 'www.googleapis.com'

const STATES: Record<number, string> = { 400: 'INVALID_ARGUMENT', 401: 'UNAUTHENTICATED', 403: 'PERMISSION_DENIED', 404: 'NOT_FOUND', 409: 'ALREADY_EXISTS', 410: 'FAILED_PRECONDITION', 412: 'FAILED_PRECONDITION', 429: 'RESOURCE_EXHAUSTED', 500: 'INTERNAL', 503: 'UNAVAILABLE' }

export class GoogleError extends Error {
  constructor(
    readonly status: number,
    /** Such as `notFound`. Interfaces that give no reason leave it out. */
    readonly reason: string,
    message: string,
    readonly more: { domain?: string; state?: string; location?: string; locationType?: string; details?: unknown[]; headers?: Record<string, string> } = {},
  ) {
    super(message)
  }
}
export const invalid = (message: string, more: GoogleError['more'] = {}): GoogleError => new GoogleError(400, 'invalidArgument', message, more)
export const notFound = (message = 'Requested entity was not found.'): GoogleError => new GoogleError(404, 'notFound', message)

/** One call, after it was found out who asks and whether they may. */
export interface GoogleCall {
  call: AppCall
  /** The named parts of the address. */
  at: Record<string, string>
  query: URLSearchParams
  /** The JSON of the body, or an empty record. */
  body: Record<string, unknown>
  account: Account
  person: Person | null
  /** The service account asks, in its own name or for somebody. */
  service: boolean
  scopes: readonly string[]
  /** What was uploaded. */
  media: { type: string; bytes: Uint8Array } | null
}
export interface Route {
  /** `GET /gmail/v1/users/{user}/messages`. */
  on: string
  /** One of these is needed. */
  scopes: readonly string[]
  /** The names in the query that this method knows, besides those of all methods. */
  query?: readonly string[]
  /** The names in the body that it knows. Not given: the route looks itself. */
  body?: readonly string[]
  /** It takes a file below `/upload` too, of at most so many bytes. */
  upload?: number
  run(c: GoogleCall): Answer | Promise<Answer>
}
export interface Api {
  name: string
  hosts: readonly string[]
  /** `reasons`: errors have a list with reasons (Drive, Calendar); `state`: they have a word such as `NOT_FOUND` (Sheets); `both`: Gmail. */
  errors: 'reasons' | 'state' | 'both'
  /** Null, or the refusal of a call that is one too many. */
  limit?(c: GoogleCall, route: Route): GoogleError | null
  /** What `fields` may name for this answer; null: everything that is there. */
  knowsField?(path: readonly string[], c: GoogleCall): boolean
  routes: readonly Route[]
  commands: Record<string, Command>
  state(): Record<string, unknown>
  /** An account left the company. */
  gone?(account: Account): void
  reset(): void
}
export interface Base {
  around: Around
  identity: Identity
  /** So many units a minute in the name of the project and of the person. Null, or whose limit is reached. */
  pay(api: string, c: GoogleCall, units: number, most: { project: number; person: number }): 'project' | 'person' | null
  /** One page of a list, with `pageToken` and the size of a page. */
  page<T>(c: GoogleCall, items: readonly T[], size: { usual: number; most: number; name?: string }): { items: T[]; next: { nextPageToken?: string } }
  /** What goes wrong with a resumable upload: Google forgets those that were begun, or only so many bytes of a part arrive (null: all of them). */
  uploads: { forget(): void; take(bytes: number | null): void }
}

/** Names that every method knows: https://cloud.google.com/apis/docs/system-parameters */
const COMMON = ['alt', 'fields', 'key', 'prettyPrint', 'quotaUser', 'userIp', 'uploadType', 'upload_id', 'upload_protocol', '$.xgafv', 'callback', 'access_token', 'oauth_token']
const KB256 = 256 * 1024
const WEEK = 7 * 86_400_000

/** `files(id,owners/emailAddress),nextPageToken` as a tree; null: everything. */
type Mask = Map<string, Mask | null>
export function maskOf(text: string): Mask {
  let at = 0
  const wrong = () => new GoogleError(400, 'invalidParameter', `Invalid field selection ${text.slice(0, 200)}`, { location: 'fields', locationType: 'parameter' })
  function one(out: Mask): void {
    const name = /^\s*(\*|[A-Za-z0-9_\-.]+)/.exec(text.slice(at))
    if (!name) throw wrong()
    at += name[0].length
    let below: Mask | null = null
    if (text[at] === '/') {
      at++
      one((below = new Map()))
    } else if (text[at] === '(') {
      at++
      below = list()
      if (text[at++] !== ')') throw wrong()
    }
    const before = out.get(name[1]!)
    out.set(name[1]!, before === null || below === null ? null : new Map([...(before ?? []), ...below]))
  }
  function list(): Mask {
    const out: Mask = new Map()
    for (;;) {
      one(out)
      if (text[at] !== ',') return out
      at++
    }
  }
  const out = list()
  if (at !== text.length) throw wrong()
  return out
}
function masked(value: unknown, mask: Mask | null): unknown {
  if (mask === null) return value
  if (Array.isArray(value)) return value.map(item => masked(item, mask))
  if (!isRecord(value)) return value
  const every = mask.get('*')
  return Object.fromEntries(Object.entries(value).flatMap(([name, held]) => (mask.has(name) || every !== undefined ? [[name, masked(held, mask.has(name) ? mask.get(name)! : every!)]] : [])))
}
const pathsOf = (mask: Mask, before: readonly string[] = []): string[][] => [...mask].flatMap(([name, below]) => (name === '*' ? [] : [[...before, name], ...(below ? pathsOf(below, [...before, name]) : [])]))

interface Session { route: Route; api: Api; c: GoogleCall; type: string; total: number | null; got: Uint8Array[]; size: number; at: number; done: Answer | null }

export interface Google {
  handle(call: AppCall): Promise<Answer>
  /** The errors of the interface that a call goes to. */
  refuse(call: AppCall, error: GoogleError): Answer
  /** "Too many calls" in the words of the interface. Google names no time after which to come again. */
  tooMany(call: AppCall): GoogleError
  apis: readonly Api[]
  reset(): void
}

export const tokenOf = (call: AppCall): string | null => bearerOf(call.headers.authorization)
export const unauthenticated = (message: string) => new GoogleError(401, 'authError', message, { location: 'Authorization', locationType: 'header', headers: { 'www-authenticate': 'Bearer realm="https://accounts.google.com/", error="invalid_token"' } })

export function createBase(around: Around, identity: Identity, create: readonly ((base: Base) => Api)[]): Google {
  let sessions = new Map<string, Session>()
  /** How many bytes of a part arrive. Null: all of them, as usual. */
  let arrives: number | null = null
  const base: Base = {
    around,
    identity,
    uploads: { forget: () => sessions.clear(), take: bytes => void (arrives = bytes) },
    pay(api, c, units, most) {
      if (around.limits.take(`google/${api}`, most.project, most.project / 60, units) !== null) return 'project'
      return around.limits.take(`google/${api}/${c.query.get('quotaUser') ?? c.account.mail}`, most.person, most.person / 60, units) === null ? null : 'person'
    },
    page(c, items, { usual, most, name = 'maxResults' }) {
      const given = c.query.get(name)
      const asked = given === null ? usual : Number(given)
      if (!Number.isInteger(asked) || asked < 0) throw invalid(`Invalid value at '${name}' (TYPE_INT32), "${given!.slice(0, 40)}"`)
      const size = Math.min(asked === 0 ? usual : asked, most, c.call.pageSize ?? Infinity)
      const token = c.query.get('pageToken')
      const from = token ? Number(/^page-(\d+)$/.exec(Buffer.from(token, 'base64url').toString())?.[1] ?? Number.NaN) : 0
      if (Number.isNaN(from)) throw new GoogleError(400, 'invalidArgument', 'Invalid pageToken', { location: 'pageToken', locationType: 'parameter' })
      return { items: items.slice(from, from + size), next: from + size < items.length ? { nextPageToken: Buffer.from(`page-${from + size}`).toString('base64url') } : {} }
    },
  }
  const apis = create.map(make => make(base))

  // ── Errors ────────────────────────────────────────────────────────────────────────────────────────────────────────

  const apiOf = (call: AppCall): Api | undefined => {
    const path = call.path.replace(/^\/(upload|resumable\/upload|batch)(?=\/)/, '')
    const here = apis.filter(api => api.hosts.includes(call.host))
    return here.find(api => api.routes.some(route => path.split('/')[1] === route.on.split(' ')[1]!.split('/')[1])) ?? here[0]
  }
  function shown(api: Api | undefined, error: GoogleError): Answer {
    const { domain = error.status === 403 && /quota|limit/i.test(error.reason) ? 'usageLimits' : 'global', state = STATES[error.status] ?? 'UNKNOWN', location, locationType, details, headers } = error.more
    const entry = { message: error.message, domain, reason: error.reason, ...(location ? { location, locationType } : {}) }
    const how = api?.errors ?? 'both'
    return {
      status: error.status,
      headers: { ...headers },
      body: { error: { code: error.status, message: error.message, ...(how === 'state' ? {} : { errors: [entry] }), ...(how === 'reasons' ? {} : { status: state }), ...(details ? { details } : {}) } },
    }
  }

  // ── One call ──────────────────────────────────────────────────────────────────────────────────────────────────────

  function asker(call: AppCall): Asker {
    const found = identity.look(tokenOf(call))
    if (found === 'missing') throw new GoogleError(401, 'required', 'Request is missing required authentication credential. Expected OAuth 2 access token, login cookie or other valid authentication credential. See https://developers.google.com/identity/sign-in/web/devconsole-project.', { location: 'Authorization', locationType: 'header' })
    if (typeof found === 'string') throw unauthenticated('Request had invalid authentication credentials. Expected OAuth 2 access token, login cookie or other valid authentication credential. See https://developers.google.com/identity/sign-in/web/devconsole-project.')
    return found
  }
  function routeOf(call: AppCall, path: string, upload: boolean): { api: Api; route: Route; at: Record<string, string> } {
    let other = false
    for (const api of apis.filter(a => a.hosts.includes(call.host))) {
      for (const route of api.routes) {
        if (upload && route.upload === undefined) continue
        const [method, pattern] = route.on.split(' ') as [string, string]
        const at = partsOf(path, pattern)
        if (!at) continue
        if (method === call.method) return { api, route, at }
        other = true
      }
    }
    throw new GoogleError(404, 'notFound', other ? `The method ${call.method} is not there for this address.` : 'Not Found')
  }
  const known = (names: readonly string[], allowed: readonly string[], query: boolean) => {
    const odd = names.find(name => !allowed.includes(name))
    if (odd === undefined) return
    const text = query ? `Invalid JSON payload received. Unknown name "${odd.slice(0, 80)}": Cannot bind query parameter. Field '${odd.slice(0, 80)}' could not be found in request message.` : `Invalid JSON payload received. Unknown name "${odd.slice(0, 80)}": Cannot find field.`
    throw invalid(text, { details: [{ '@type': 'type.googleapis.com/google.rpc.BadRequest', fieldViolations: [{ ...(query ? {} : { field: odd.slice(0, 80) }), description: text }] }] })
  }
  function readJson(type: string, bytes: Uint8Array): Record<string, unknown> {
    if (bytes.byteLength === 0) return {}
    if (!type.endsWith('json')) throw invalid(`Invalid content type ${type || '(none)'}: a body is JSON.`)
    const value = jsonOf(bytes)
    if (!isRecord(value)) throw new GoogleError(400, 'parseError', 'Invalid JSON payload received. Expected an object.')
    return value
  }

  async function run(api: Api, route: Route, c: GoogleCall): Promise<Answer> {
    if (route.body) known(Object.keys(c.body), route.body, false)
    const wait = api.limit?.(c, route) ?? null
    if (wait !== null) throw wait
    const fields = c.query.get('fields')
    const mask = fields ? maskOf(fields) : null
    const knows = (path: readonly string[]) => api.knowsField?.(path, c) ?? true
    const odd = mask ? pathsOf(mask).find(path => !knows(path)) : undefined
    if (odd) throw new GoogleError(400, 'invalidParameter', `Invalid field selection ${odd.at(-1)}`, { location: 'fields', locationType: 'parameter' })
    const answer = await route.run(c)
    return mask === null || answer.status >= 300 || !isRecord(answer.body) ? answer : { ...answer, body: masked(answer.body, mask) }
  }

  async function handle(call: AppCall): Promise<Answer> {
    const upload = /^\/(?:resumable\/)?upload(?=\/)/.exec(call.path)?.[0]
    const path = upload ? call.path.slice(upload.length) : call.path
    try {
      if (call.path === '/batch' || call.path.startsWith('/batch/')) return await batch(call)
      if (upload && call.query.has('upload_id')) return await goOn(call)
      const asks = asker(call)
      const { api, route, at } = routeOf(call, path, upload !== undefined)
      if (!route.scopes.some(s => asks.scopes.includes(s))) {
        throw new GoogleError(403, 'insufficientPermissions', 'Request had insufficient authentication scopes.', {
          headers: { 'www-authenticate': `Bearer realm="https://accounts.google.com/", error="insufficient_scope", scope="${route.scopes.join(' ')}"` },
          details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT', domain: 'googleapis.com', metadata: { service: call.host, method: route.on } }],
        })
      }
      known([...new Set(call.query.keys())], [...COMMON, ...(route.query ?? [])], true)
      const c: GoogleCall = { call, at, query: call.query, body: {}, account: asks.account, person: asks.account.person, service: asks.service, scopes: asks.scopes, media: null }
      const type = mediaType(call.headers)
      if (upload === undefined) {
        c.body = ['POST', 'PUT', 'PATCH'].includes(call.method) ? readJson(type, call.body) : {}
        return await run(api, route, c)
      }
      return await uploaded(api, route, c, type)
    } catch (error) {
      if (error instanceof GoogleError) return shown(apiOf(call), error)
      throw error
    }
  }

  // ── Uploads ───────────────────────────────────────────────────────────────────────────────────────────────────────

  const tooLarge = (most: number) => new GoogleError(413, 'uploadTooLarge', `Request is too large: at most ${most} bytes.`, { state: 'INVALID_ARGUMENT' })
  async function uploaded(api: Api, route: Route, c: GoogleCall, type: string): Promise<Answer> {
    const { call } = c
    const most = route.upload!
    switch (call.query.get('uploadType')) {
      case 'media':
        if (call.body.byteLength > most) throw tooLarge(most)
        return run(api, route, { ...c, media: { type: type || 'application/octet-stream', bytes: call.body } })
      case 'multipart': {
        const parts = partsIn(call.headers['content-type'], call.body)
        if (!type.startsWith('multipart/') || parts?.length !== 2) throw new GoogleError(400, 'badContent', 'A multipart upload is multipart/related with two parts: the description in JSON, then the file.')
        const [about, file] = parts as [(typeof parts)[0], (typeof parts)[0]]
        if (file.bytes.byteLength > most) throw tooLarge(most)
        return run(api, route, { ...c, body: readJson(about.type, about.bytes), media: { type: file.type || 'application/octet-stream', bytes: file.bytes } })
      }
      case 'resumable': {
        const total = call.headers['x-upload-content-length'] === undefined ? null : Number(call.headers['x-upload-content-length'])
        if (total !== null && (!Number.isInteger(total) || total < 0)) throw new GoogleError(400, 'badRequest', 'X-Upload-Content-Length is a number of bytes.')
        if (total !== null && total > most) throw tooLarge(most)
        c.body = readJson(type || 'application/json', call.body)
        if (route.body) known(Object.keys(c.body), route.body, false)
        const id = `made-up-upload-${randomBytes(24).toString('base64url')}`
        sessions.set(id, { route, api, c, type: call.headers['x-upload-content-type'] ?? 'application/octet-stream', total, got: [], size: 0, at: around.now().getTime(), done: null })
        const query = new URLSearchParams(call.query)
        query.set('upload_id', id)
        return { status: 200, headers: { 'location': `${around.at(call.host)}${call.path}?${query}`, 'x-guploader-uploadid': id, 'content-length': '0' } }
      }
      default:
        throw new GoogleError(400, 'badRequest', 'uploadType is media, multipart or resumable.')
    }
  }
  /** The parts of a resumable upload. The address of the session is all it takes: no token. */
  async function goOn(call: AppCall): Promise<Answer> {
    const id = call.query.get('upload_id')!
    const session = sessions.get(id)
    // "a session URI expires after one week"
    if (!session || around.now().getTime() - session.at > WEEK) throw notFound('The upload is not there or ran out: begin a new one.')
    if (call.method === 'DELETE') {
      sessions.delete(id)
      return { status: 499 }
    }
    if (call.method !== 'PUT') throw new GoogleError(405, 'httpMethodNotAllowed', 'The bytes of a resumable upload come with PUT.')
    if (session.done) return session.done
    const range = /^bytes (?:(\d+)-(\d+)|\*)\/(\d+|\*)$/.exec(call.headers['content-range'] ?? (call.body.byteLength > 0 || session.total === 0 ? `bytes 0-${call.body.byteLength - 1}/${call.body.byteLength}` : ''))
    const wrong = (why: string) => new GoogleError(400, 'badRequest', why)
    const more = (): Answer => ({ status: 308, headers: session.size > 0 ? { range: `bytes=0-${session.size - 1}` } : {} })
    const empty = session.total === 0 || call.headers['content-range'] === undefined
    if (!range && !empty) throw wrong('Content-Range is bytes 0-524287/2000000, or bytes */2000000 to ask how far it is.')
    if (range && range[3] !== '*') {
      const total = Number(range[3])
      if (session.total !== null && session.total !== total) throw wrong('Content-Range names another size than X-Upload-Content-Length.')
      if (total > session.route.upload!) throw tooLarge(session.route.upload!)
      session.total = total
    }
    if (range && range[1] === undefined && session.total !== session.size) return more()
    if (range && range[1] !== undefined) {
      const [first, last] = [Number(range[1]), Number(range[2])]
      if (last - first + 1 !== call.body.byteLength) throw wrong(`Content-Range names ${last - first + 1} bytes, and ${call.body.byteLength} came.`)
      // What was sent before a lost answer is there already: it goes on after the last byte that arrived
      if (first > session.size) return more()
      const fresh = call.body.subarray(session.size - first, arrives === null || last + 1 - session.size <= arrives ? undefined : session.size - first + arrives)
      if (session.size + fresh.byteLength > session.route.upload!) throw tooLarge(session.route.upload!)
      const ends = session.total !== null && session.size + fresh.byteLength === session.total
      if (last + 1 !== session.total && call.body.byteLength % KB256 !== 0) throw wrong('Each part but the last has a multiple of 256 KB.')
      session.got.push(Uint8Array.from(fresh))
      session.size += fresh.byteLength
      if (!ends) return more()
    }
    const answer = await run(session.api, session.route, { ...session.c, media: { type: session.type, bytes: Buffer.concat(session.got) } })
    session.done = answer
    session.got = []
    return answer
  }

  // ── Several calls in one ──────────────────────────────────────────────────────────────────────────────────────────

  async function batch(call: AppCall): Promise<Answer> {
    const parts = call.method === 'POST' ? partsIn(call.headers['content-type'], call.body) : null
    if (!parts || parts.length === 0) throw new GoogleError(400, 'badRequest', 'A batch is a POST with multipart/mixed, and each part is a call of the type application/http.')
    // "You're limited to 100 calls in a single batch request"
    if (parts.length > 100) throw new GoogleError(400, 'badRequest', 'The batch request contains too many calls: at most 100.')
    const line = `batch_${randomBytes(12).toString('hex')}`
    let text = ''
    for (const part of parts) {
      const inner = part.bytes.toString('utf8')
      const [head = '', ...rest] = inner.split(/\r?\n\r?\n/)
      const [first = '', ...lines] = head.split(/\r?\n/)
      const [, method, address] = /^([A-Z]+) (\S+)/.exec(first) ?? []
      let answer: Answer
      if (part.type !== 'application/http' || !method || !address) answer = shown(apiOf(call), new GoogleError(400, 'badRequest', 'A part of a batch is a call: GET /drive/v3/files/x'))
      else {
        const url = new URL(address, 'https://x')
        const headers = Object.fromEntries(lines.map(l => [l.slice(0, l.indexOf(':')).trim().toLowerCase(), l.slice(l.indexOf(':') + 1).trim()]))
        // "The outer batch request's headers apply to every call", and those of a call win
        answer = await handle({ ...call, method, path: url.pathname, query: url.searchParams, headers: { ...(call.headers.authorization ? { authorization: call.headers.authorization } : {}), ...headers }, body: Buffer.from(rest.join('\r\n\r\n')) })
      }
      const body = answer.body === undefined ? '' : typeof answer.body === 'string' ? answer.body : answer.body instanceof Uint8Array ? Buffer.from(answer.body).toString('latin1') : JSON.stringify(answer.body)
      const id = part.headers['content-id']
      text += `--${line}\r\nContent-Type: application/http\r\n${id ? `Content-ID: ${id.replace(/^<?/, start => `${start}response-`)}\r\n` : ''}\r\nHTTP/1.1 ${answer.status} ${answer.status < 300 ? 'OK' : 'Error'}\r\nContent-Type: application/json; charset=UTF-8\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}\r\n`
    }
    return { status: 200, headers: { 'content-type': `multipart/mixed; boundary=${line}` }, body: `${text}--${line}--\r\n` }
  }

  return {
    handle,
    apis,
    refuse: (call, error) => shown(apiOf(call), error),
    tooMany: call => (apiOf(call)?.errors === 'state' ? quotaGone('requests per minute per user') : rateLimit('person')),
    reset() {
      sessions = new Map()
      arrives = null
      for (const api of apis) api.reset()
    },
  }
}

/** In the words of Gmail, Calendar and Drive. */
export const rateLimit = (who: 'project' | 'person', status = 403): GoogleError =>
  who === 'person'
    ? new GoogleError(status, 'userRateLimitExceeded', 'User Rate Limit Exceeded. Rate of requests for user exceed configured project quota, you may consider re-evaluating expected per-user traffic to the API and adjust project quota limits accordingly.', { domain: 'usageLimits' })
    : new GoogleError(status, 'rateLimitExceeded', 'Rate Limit Exceeded', { domain: 'usageLimits' })
/** In the words of Sheets, Docs, Slides and People. */
export const quotaGone = (what: string): GoogleError =>
  new GoogleError(429, 'rateLimitExceeded', `Quota exceeded for quota metric '${what}' of the service.`, { details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'RATE_LIMIT_EXCEEDED', domain: 'googleapis.com', metadata: { quota_limit: what, consumer: `projects/${DEV_GOOGLE.project}` } }] })
