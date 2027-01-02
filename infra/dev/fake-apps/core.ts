/**
 * What the made-up outside services share (BAS-3, #1982): a call and its answer, the people, the faults that a test can
 * order, what the services send to an app, and the log of both ways.
 *
 * **Where a service is reached.** Every fake answers for the real host names of its vendor. The host is the first part of
 * the path: `https://slack.com/api/chat.postMessage` is `http://127.0.0.1:4154/slack.com/api/chat.postMessage` here. So who
 * knows the vendor's address knows the made-up one, and an address in an answer (a next page, a place to upload to) is one
 * of the fake that can be called as it stands.
 *
 * A service does its work in `handle`, at once and in memory. So the server can do the work without sending the answer
 * (`lost_answer`) or a second time (`twice`), and `GET /_dev/state` always shows what was really done.
 */
import { createHash } from 'node:crypto'
import type { Duplex } from 'node:stream'
import type { IncomingMessage } from 'node:http'
import { isRecord } from '../fake-business/core.ts'

export { basicOf, bearerOf, isRecord, jsonOf, WRONG_SHAPES, wrongShape, type WrongShape } from '../fake-business/core.ts'
import type { WrongShape } from '../fake-business/core.ts'

export const SERVICE_NAMES = ['sign_in', 'slack', 'telegram', 'discord', 'teams', 'microsoft', 'google', 'a2a', 'todoist', 'zendesk', 'hubspot', 'freshdesk', 'intercom', 'salesforce', 'dynamics', 'sap', 'stripe', 'shopify', 'workday', 'successfactors', 'jira', 'jira_data_center', 'confluence', 'confluence_data_center', 'github', 'github_enterprise_server', 'linear', 'asana', 'trello', 'clickup', 'notion', 'calendly', 'box', 'dropbox', 'docusign', 'google_maps', 'linkedin', 'apollo', 'x', 'instagram', 'instantly', 'arxiv', 'hacker_news', 'n8n', 'contentful', 'algolia'] as const
export type ServiceName = (typeof SERVICE_NAMES)[number]

export interface AppCall {
  service: ServiceName
  /** The vendor's host, such as `slack.com`. */
  host: string
  /** Upper case. */
  method: string
  /** The path below the host, with the leading slash, as it was sent (not decoded). */
  path: string
  query: URLSearchParams
  /** What stands behind "?", as it was sent: some systems give brackets and commas there a meaning of their own. */
  search: string
  /** Names in lower case. */
  headers: Record<string, string>
  body: Uint8Array
  /** The fault `small_pages`: a page of a list has at most so many entries, whatever the call asks for. */
  pageSize: number | null
}

export interface Answer {
  status: number
  headers?: Record<string, string>
  /** A string or bytes are sent as they are, anything else as JSON. */
  body?: unknown
  /** Sent piece by piece until it ends, in place of `body`: events of a server (SSE). `cut` breaks the connection off. */
  stream?: (out: { write(text: string): void; cut(): void; closed: Promise<void> }) => Promise<void>
}

/** A command under `POST /_dev/<service>/<name>`. */
export interface Command {
  takes: string
  run(input: Record<string, unknown>): unknown
}

/** A statement of the vendor's documents that the fake holds: what is refused, and where that is written. */
export interface Refusal {
  what: string
  answer: string
  document: string
}

export interface AppService {
  readonly name: ServiceName
  readonly label: string
  /** The vendor's hosts that it answers for. */
  readonly hosts: readonly string[]
  /** For a service that shares hosts with another one: whether this call is for it. */
  takes?(call: Pick<AppCall, 'host' | 'path' | 'query' | 'body'>): boolean
  /** The one of them to which a connection leads. Without it, a connection takes the address of the world and reaches every host below it. */
  readonly leadsTo?: string
  /** Its paths, with the host, that a pattern such as `/tasks/{task}` would take too, although they are something else: `api.todoist.com/api/v1/tasks/filter`. */
  readonly fixed?: readonly string[]
  handle(call: AppCall): Answer | Promise<Answer>
  /** The answer of an ordered failure, in the vendor's own shape. `token_ended`: also really ends the token of the call. */
  failure(kind: 'error_500' | 'limit_429' | 'token_ended', call: AppCall, retryAfter: number): Answer
  /** Somebody opens a WebSocket at one of its hosts. */
  upgrade?(request: IncomingMessage, socket: Duplex, head: Buffer, path: string, query: URLSearchParams): boolean
  /** Everything that is in it now, without a secret. */
  state(): unknown
  /** The made-up sign-ins to enter in an app. */
  signIns(): unknown
  /** What it follows, when that was read, and what it does not play. */
  readonly guide: { follows: readonly string[]; read: string; notPlayed: readonly string[]; refusals: readonly Refusal[] }
  readonly commands: Readonly<Record<string, Command>>
  /** Messages for the page `/_dev`, oldest first. */
  messages?(): readonly ShownMessage[]
  /** What it holds at the beginning of a world, in place of what it starts with. Throws `BadCommand`. Without it, a world begins with what people `did` there: its commands, one after the other. */
  begin?(start: unknown): void
  /** The access of a person as a sign-in service gives it, for a test that runs for this person: `{ access_token, refresh_token?, expires_in? }`. */
  account?(person: Person): Record<string, unknown>
  /** Back to what it starts with. */
  reset(): void
}

export interface ShownMessage {
  at: string
  /** Who said it: a person, or the app. */
  from: string
  place: string
  text: string
  more?: string
}

/** What a command cannot do. The text goes to the one who asked. */
export class BadCommand extends Error {}

// ── People ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Person {
  /** Such as `mia`. */
  key: string
  name: string
  email: string
  /** In the made-up company, or somebody from outside. */
  outside: boolean
}

/** The people of infra/dev/seed/users.json who are in the company Fabrikam, and two from outside. Nobody is real. */
export const PEOPLE: readonly Person[] = [
  ['olivia', 'Olivia Owner', 'owner@acme.test'],
  ['adam', 'Adam Admin', 'admin@acme.test'],
  ['eddie', 'Eddie Editor', 'editor@acme.test'],
  ['mia', 'Mia Member', 'member@acme.test'],
  ['victor', 'Victor Viewer', 'viewer@acme.test'],
  ['grace', 'Grace Globex Owner', 'owner@globex.test'],
  ['gus', 'Gus Globex Member', 'member@globex.test'],
  ['gina', 'Gina Globex Viewer', 'viewer@globex.test'],
  // In no area of the Runtime and in no organisation of Studio
  ['nora', 'Nora Nobody', 'nora@acme.test'],
  ['otto', 'Otto Outside', 'otto@northwind.test', true],
].map(([key, name, email, outside]) => ({ key, name, email, outside: outside === true }) as Person)

/** A person by key, address or name. */
export function personOf(value: unknown): Person {
  const asked = typeof value === 'string' ? value.trim().toLowerCase() : ''
  const found = PEOPLE.find(p => p.key === asked || p.email === asked || p.name.toLowerCase() === asked)
  if (!found) throw new BadCommand(`there is no person ${JSON.stringify(String(value).slice(0, 60))}: there is ${PEOPLE.map(p => p.key).join(', ')}`)
  return found
}

const hash = (text: string) => createHash('sha256').update(text).digest()

/** An id in capitals and digits that is the same after each start, such as `U0B7K…` for `idOf('U0', 'mia')`. */
export const idOf = (prefix: string, of: string, length = 9): string => prefix + [...hash(`${prefix}/${of}`)].map(b => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('').slice(0, length)
/** A UUID (version 4 in its form) that is the same after each start. */
export function uuidOf(of: string): string {
  const hex = hash(of).toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}
/** A number of nine digits that is the same after each start. */
export const numberOf = (of: string): number => 100_000_000 + (hash(of).readUInt32BE(0) % 800_000_000)

// ── Input of commands ───────────────────────────────────────────────────────────────────────────────────────────────

export type Input = Record<string, unknown>

/** The text of a field of a command, or an error that names the field. */
export function textIn(input: Input, field: string): string
export function textIn(input: Input, field: string, usual: string): string
export function textIn(input: Input, field: string, usual?: string): string {
  const value = input[field] ?? usual
  if (typeof value !== 'string' || (value === '' && usual === undefined)) throw new BadCommand(`${field} is a text`)
  return value
}
export function listIn(input: Input, field: string): string[] {
  const value = input[field]
  if (!Array.isArray(value) || value.some(v => typeof v !== 'string')) throw new BadCommand(`${field} is a list of texts`)
  return value as string[]
}
/** Refuses a field that the command does not know, so a spelling mistake does nothing. */
export function onlyFields(input: Input, ...fields: string[]): void {
  const unknown = Object.keys(input).filter(key => !fields.includes(key))
  if (unknown.length > 0) throw new BadCommand(`unknown field ${unknown.map(key => JSON.stringify(key.slice(0, 40))).join(', ')}: the fields are ${fields.join(', ')}`)
}
/** `cid`: it belongs to the text of a mail, whose page names it as `cid:<this>`. */
export interface FileIn { name: string; type: string; bytes: Uint8Array; cid?: string }
/** `files`: `[{ "name": "a.txt", "text": "…" }]` or `{ "name", "base64", "type"?, "cid"? }`. */
export function filesIn(input: Input): FileIn[] {
  const value = input.files ?? []
  if (!Array.isArray(value)) throw new BadCommand('files is a list of { name, text } or { name, base64, type? }')
  return value.map((file: unknown) => {
    if (!isRecord(file) || typeof file.name !== 'string' || file.name === '' || (typeof file.text !== 'string') === (typeof file.base64 !== 'string')) throw new BadCommand('a file is { name, text } or { name, base64, type? }')
    return { name: file.name, type: typeof file.type === 'string' ? file.type : typeOf(file.name), bytes: typeof file.text === 'string' ? Buffer.from(file.text) : Buffer.from(file.base64 as string, 'base64'), ...(typeof file.cid === 'string' ? { cid: file.cid } : {}) }
  })
}
const TYPES: Record<string, string> = {
  txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', json: 'application/json', pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', zip: 'application/zip', html: 'text/html', eml: 'message/rfc822',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}
export const typeOf = (name: string): string => TYPES[/\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ''] ?? 'application/octet-stream'

// ── What an app sends ───────────────────────────────────────────────────────────────────────────────────────────────

const mediaType = (headers: Record<string, string>) => (headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase()
export { mediaType }

/** A part of `path` between slashes, decoded; the text as it is when it cannot be decoded. */
export function decoded(part: string): string {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}

const patterns = new Map<string, { names: string[]; test: RegExp }>()
/**
 * The path of a call held against `/v1/users/{user}/messages`: the named parts, decoded; null when it is another path. A `{+name}`
 * takes slashes too, a `{*name}` everything but a colon. `loose`: capitals and small letters are the same.
 */
export function partsOf(path: string, pattern: string, loose = false): Record<string, string> | null {
  const key = `${loose}/${pattern}`
  let known = patterns.get(key)
  if (!known) {
    const names: string[] = []
    const source = pattern.replace(/\{([+*]?)([a-zA-Z_]+)\}|[.*?^$()|[\]\\]/g, (all, kind: string | undefined, name: string | undefined) => {
      if (name === undefined) return `\\${all}`
      names.push(name)
      return kind === '+' ? '(.+)' : kind === '*' ? '([^:]+)' : '([^/]+)'
    })
    known = { names, test: new RegExp(`^${source}$`, loose ? 'i' : '') }
    patterns.set(key, known)
  }
  const found = known.test.exec(path)
  return found ? Object.fromEntries(known.names.map((name, i) => [name, decoded(found[i + 1]!)])) : null
}

export type FormValue = string | FileIn
/** The fields of a form, `application/x-www-form-urlencoded` or `multipart/form-data`; null for a body that is neither. */
export async function formOf(call: Pick<AppCall, 'headers' | 'body'>): Promise<Map<string, FormValue> | null> {
  const type = mediaType(call.headers)
  if (type === 'application/x-www-form-urlencoded') return new Map(new URLSearchParams(Buffer.from(call.body).toString('utf8')))
  if (type !== 'multipart/form-data') return null
  try {
    const form = await new Response(new Uint8Array(call.body), { headers: { 'content-type': call.headers['content-type']! } }).formData()
    const fields = new Map<string, FormValue>()
    for (const [key, value] of form as unknown as Iterable<[string, string | File]>) fields.set(key, typeof value === 'string' ? value : { name: value.name, type: value.type, bytes: new Uint8Array(await value.arrayBuffer()) })
    return fields
  } catch {
    return null
  }
}

// ── Faults ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Faults of an answer: something is wrong with what the app gets back when it calls the service. */
export const CALL_FAULTS = ['slow', 'lost_answer', 'twice', 'error_500', 'limit_429', 'token_ended', 'small_pages', 'wrong_shape'] as const
/** Faults of a message: something is wrong with what the service sends to the app. */
export const SEND_FAULTS = ['wrong_signature', 'old_signature', 'sent_twice'] as const
export const FAULT_KINDS = [...CALL_FAULTS, ...SEND_FAULTS] as const
export type FaultKind = (typeof FAULT_KINDS)[number]

export const FAULTS: Readonly<Record<FaultKind, { meets: 'a call of the app' | 'a message to the app'; what: string }>> = {
  slow: { meets: 'a call of the app', what: 'the work is done when the call arrives, the usual answer comes after `ms` milliseconds (5000 when it is not given)' },
  lost_answer: { meets: 'a call of the app', what: 'the work is done, and no answer comes: the connection is closed' },
  twice: { meets: 'a call of the app', what: 'the work is done twice, as if the call arrived two times; the answer is the one of the first time' },
  error_500: { meets: 'a call of the app', what: 'the work is not done, and the vendor says that it failed' },
  limit_429: { meets: 'a call of the app', what: 'the work is not done: 429 with Retry-After, `retry_after` seconds (2 when it is not given)' },
  token_ended: { meets: 'a call of the app', what: 'the token that the call carries ends now: this call and all later ones with it are refused, until the app gets a new one' },
  small_pages: { meets: 'a call of the app', what: 'a page of a list has at most `size` entries (1 when it is not given), whatever the call asks for' },
  wrong_shape: { meets: 'a call of the app', what: 'the work is done, and the answer is 200 with a body of another shape: `as` is json (the default), text or broken_json' },
  wrong_signature: { meets: 'a message to the app', what: 'the message is signed with another key' },
  old_signature: { meets: 'a message to the app', what: 'the message is signed as of ten minutes ago, as one that somebody kept and sends again' },
  sent_twice: { meets: 'a message to the app', what: 'the same message arrives two times' },
}

export interface FaultOrder {
  id: number
  fault: FaultKind
  /** How many calls or messages it was ordered for. */
  times: number
  /** How many of them are still to come. */
  left: number
  service?: ServiceName
  method?: string
  /** A part of `<host><path>` of a call, or of the kind of a message. */
  path?: string
  /** The whole path of a call, `/<host>/<path>`: `/api.todoist.com/api/v1/tasks/{task}`. */
  pattern?: string
  /** A part of the body of a call: with GraphQL, `mutation` stands in a change only. */
  says?: string
  ms?: number
  retry_after?: number
  size?: number
  as?: WrongShape
}

export class BadOrder extends Error {}

const FIELDS_OF: Partial<Record<FaultKind, 'ms' | 'retry_after' | 'size' | 'as'>> = { slow: 'ms', limit_429: 'retry_after', small_pages: 'size', wrong_shape: 'as' }
const ORDER_FIELDS = ['fault', 'times', 'service', 'system', 'method', 'path', 'pattern', 'says', 'ms', 'retry_after', 'size', 'as']

function whole(value: unknown, name: string, least: number, most: number, usual?: number): number {
  if (value === undefined && usual !== undefined) return usual
  if (typeof value !== 'number' || !Number.isInteger(value) || value < least || value > most) throw new BadOrder(`${name} is a whole number from ${least} to ${most}`)
  return value
}

/** Reads the body of `POST /_dev/faults`. A field it does not know is an error, so a spelling mistake orders nothing. */
export function readFaultOrder(input: unknown, id: number): FaultOrder {
  if (!isRecord(input)) throw new BadOrder('the body is a JSON object such as { "fault": "lost_answer", "service": "slack" }')
  const unknown = Object.keys(input).filter(key => !ORDER_FIELDS.includes(key))
  if (unknown.length > 0) throw new BadOrder(`unknown field ${unknown.map(key => JSON.stringify(key.slice(0, 40))).join(', ')}: the fields are ${ORDER_FIELDS.join(', ')}`)
  const fault = input.fault as FaultKind
  if (!FAULT_KINDS.includes(fault)) throw new BadOrder(`fault is one of ${FAULT_KINDS.join(', ')}`)
  const times = whole(input.times, 'times', 1, 100_000, 1)
  const order: FaultOrder = { id, fault, times, left: times }
  // the tests of a package say "system" (docs/agents/tests.md)
  const service = input.service ?? input.system
  if (service !== undefined) {
    if (!SERVICE_NAMES.includes(service as ServiceName)) throw new BadOrder(`service is one of ${SERVICE_NAMES.join(', ')}`)
    order.service = service as ServiceName
  }
  if (input.method !== undefined) {
    if (typeof input.method !== 'string' || !/^[A-Za-z]{3,7}$/.test(input.method)) throw new BadOrder('method is a method of HTTP such as POST')
    if (!CALL_FAULTS.includes(fault as never)) throw new BadOrder('method goes with a fault of a call of the app only')
    order.method = input.method.toUpperCase()
  }
  if (input.path !== undefined) {
    if (typeof input.path !== 'string' || input.path === '' || input.path.length > 200) throw new BadOrder('path is a part of the address such as /api/chat.postMessage, at most 200 characters')
    order.path = input.path
  }
  if (input.pattern !== undefined) {
    if (typeof input.pattern !== 'string' || !/^\/[^?#]{0,499}$/.test(input.pattern)) throw new BadOrder('pattern is a whole path such as /api.todoist.com/api/v1/tasks/{task}, at most 500 characters')
    if (!CALL_FAULTS.includes(fault as never)) throw new BadOrder('pattern goes with a fault of a call of the app only')
    order.pattern = input.pattern
  }
  if (input.says !== undefined) {
    if (typeof input.says !== 'string' || input.says === '' || input.says.length > 200) throw new BadOrder('says is a part of the body such as mutation, at most 200 characters')
    if (!CALL_FAULTS.includes(fault as never)) throw new BadOrder('says goes with a fault of a call of the app only')
    order.says = input.says
  }
  for (const [kind, field] of Object.entries(FIELDS_OF)) if (input[field] !== undefined && kind !== fault) throw new BadOrder(`${field} goes with the fault ${kind} only`)
  if (fault === 'slow') order.ms = whole(input.ms, 'ms (how long the answer waits)', 0, 600_000, 5000)
  if (fault === 'limit_429') order.retry_after = whole(input.retry_after, 'retry_after', 0, 86_400, 2)
  if (fault === 'small_pages') order.size = whole(input.size, 'size', 1, 10_000, 1)
  if (fault === 'wrong_shape') {
    const as = input.as ?? 'json'
    if (as !== 'json' && as !== 'text' && as !== 'broken_json') throw new BadOrder('as is one of json, text, broken_json')
    order.as = as
  }
  return order
}

/** The orders that wait, oldest first. A call or a message uses up one count of the first order that matches it. */
export class FaultQueue {
  private orders: FaultOrder[] = []
  private nextId = 1

  order(input: unknown): FaultOrder {
    const order = readFaultOrder(input, this.nextId++)
    this.orders.push(order)
    return { ...order }
  }

  /** `fixed`: the paths of the service that look like one with a part that can be anything, and are not. */
  take(way: 'call' | 'send', at: { service: ServiceName; method: string; path: string; fixed?: readonly string[] | undefined; body?: Uint8Array }): FaultOrder | null {
    const kinds: readonly FaultKind[] = way === 'call' ? CALL_FAULTS : SEND_FAULTS
    const isLike = (pattern: string) => (at.fixed?.includes(at.path) ? pattern === `/${at.path}` : partsOf(`/${at.path}`, pattern.replace(/\{[^{}/]*\}/g, '{part}')) !== null)
    const order = this.orders.find(o => kinds.includes(o.fault) && (o.service ?? at.service) === at.service && (o.method ?? at.method) === at.method && at.path.includes(o.path ?? '') && (o.says === undefined || Buffer.from(at.body ?? []).includes(o.says)) && (o.pattern === undefined || isLike(o.pattern)))
    if (!order) return null
    order.left--
    this.orders = this.orders.filter(o => o.left > 0)
    return { ...order }
  }

  waiting(): FaultOrder[] {
    return this.orders.map(order => ({ ...order }))
  }

  clear(): number {
    return this.orders.splice(0).length
  }
}

/** The limits of the vendors: so many at once, and then so many a second. A set of services can turn them off (`POST /_dev/limits`). */
export class Limits {
  on = true
  private readonly buckets = new Map<string, { left: number; at: number }>()
  constructor(private readonly now: () => Date) {}

  /** Null, or after how many seconds the next call may come. `units`: what the call costs, where a vendor counts units and not calls. */
  take(key: string, most: number, perSecond: number, units = 1): number | null {
    if (!this.on) return null
    const at = this.now().getTime()
    const bucket = this.buckets.get(key) ?? { left: most, at }
    const left = Math.min(most, bucket.left + ((at - bucket.at) / 1000) * perSecond)
    this.buckets.set(key, { left: left >= units ? left - units : left, at })
    return left >= units ? null : Math.max(1, Math.ceil((units - left) / perSecond))
  }
  clear(): void {
    this.buckets.clear()
  }
}

// ── What the services send ──────────────────────────────────────────────────────────────────────────────────────────

export type Signed = 'right' | 'wrong' | 'old'

/** A message of a service to the app. */
export interface Send {
  service: ServiceName
  /** What it is, such as `event_callback/message`. A fault matches a part of it. */
  kind: string
  /** Where it goes. */
  url: string
  /** A way of its own in place of a request to `url`, such as a socket that the app opened. */
  over?(body: string, attempt: number, why: string | null): Promise<SentAnswer>
  body: string
  /** When the proof lies in the body and not in a header: the body of one attempt, in place of `body`. */
  bodyOf?(signed: Signed): string
  /** The headers of one attempt. Each attempt is signed anew, as the vendors do. */
  headers(signed: Signed, attempt: number, why: string | null): Record<string, string>
  timeoutMs: number
  /** How long the service waits before each further attempt, in milliseconds. None: it does not try again. */
  again?: readonly number[]
  /** Which attempt this is, for a service that counts them itself. */
  attempt?: number
  /** Whether the answer is a success, where a vendor takes only some of 200 to 299 for one. */
  isGood?(answer: SentAnswer): boolean
  /** Whether an answer ends the attempts although it is no success. */
  stops?(answer: SentAnswer): boolean
}

export interface SentAnswer {
  /** 0: no answer came. */
  status: number
  headers: Record<string, string>
  body: string
  /** Why no answer came. */
  problem: 'timeout' | 'no_connection' | null
}

/** One entry of the log: a call of the app, or a message to it. It never holds a credential. */
export interface Entry {
  seq: number
  at: string
  way: 'call' | 'send'
  service: ServiceName
  /** `POST slack.com/api/chat.postMessage`, or the kind of a message. */
  what: string
  /** A call: how it signed in. A message: which attempt it is. */
  signIn?: 'bearer' | 'basic' | 'other' | 'none'
  attempt?: number
  fault: FaultKind | null
  /** How often the service did the work of a call: 0, 1, or 2 for the fault `twice`. */
  worked?: number
  /** 0: no answer. */
  status: number
}

/** What a service gets from the set of services that it belongs to. */
export interface Around {
  /** `http://127.0.0.1:4154`, or the address of a world. */
  base(): string
  /** Where a host of a vendor is reached here, without a slash at the end. */
  at(host: string): string
  now(): Date
  /** Sends a message to the app: the answer to the first attempt. Further attempts are made later, and `POST /_dev/settle` makes them at once. */
  send(message: Send): Promise<SentAnswer>
  /** Does something later, or when `POST /_dev/settle` asks for it. */
  later(run: () => unknown, ms: number): void
  service<T>(name: ServiceName): T
  readonly limits: Limits
  /** A number that no other call of this set got. */
  next(): number
}

/** Only an address of this machine gets something. The made-up services call nothing else. */
export function appAddress(value: unknown, field: string): string {
  const text = typeof value === 'string' ? value : ''
  if (!URL.canParse(text) || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(text).hostname) || !/^https?:$/.test(new URL(text).protocol)) throw new BadCommand(`${field} is an address of this machine, such as http://127.0.0.1:4150/channels/slack: the made-up services send nothing elsewhere`)
  return text
}
/** The real address `https://slack.com/api/x` as it is reached below `base`: `<base>/slack.com/api/x`. */
export function madeUpAddress(base: string, real: string): string {
  const url = new URL(real)
  return `${base}/${url.host}${url.pathname}${url.search}`
}
