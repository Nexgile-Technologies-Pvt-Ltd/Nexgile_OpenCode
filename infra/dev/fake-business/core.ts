/**
 * What the made-up business systems share (AFD-5, #1357): a call and its answer, the faults a test can order, and money.
 *
 * A system does its work in `handle`, at once and in memory. So the server can do the work without sending the answer
 * (`lost_answer`), later than the answer (`late`) or a second time (`twice`), and `GET /_dev/state` always shows what
 * was really done. `handle` reads the time only from the call: the same calls in the same order give the same state.
 */

export const SYSTEM_NAMES = ['ledgerly', 'servicely', 'yardly', 'filely'] as const
export type SystemName = (typeof SYSTEM_NAMES)[number]

export interface Call {
  system: SystemName
  /** Upper case. */
  method: string
  /** The path below the system's own, with the leading slash, as it was sent (not decoded). */
  path: string
  /** The whole path of the request as it was sent, with the one of the system. A signature covers this one: `/yardly` and `/yardly/` are two. */
  sentPath: string
  query: URLSearchParams
  /** Names in lower case. */
  headers: Record<string, string>
  body: Uint8Array
  /** The moment the system works on the call. For the fault `late` that is later than the answer. */
  now: Date
  /** Where the system is reached, without a slash at the end: `http://127.0.0.1:4151/ledgerly`. */
  base: string
  /** Of a call over TLS that showed a certificate: its fingerprint. Only one of the system's own authority comes so far. */
  certificate?: string
}

export interface Answer {
  status: number
  headers?: Record<string, string>
  /** A string and bytes are sent as they are. Anything else is sent as JSON; a bigint becomes a number with all its digits. */
  body?: unknown
}

export interface MadeUpSystem {
  readonly name: SystemName
  /** Does the work and gives the answer. */
  handle(call: Call): Answer
  /** The answer of an ordered failure, in the system's own shape for errors. */
  failure(status: number, message: string): Answer
  /** Everything that is in it now. */
  state(): unknown
  /** Back to what it starts with. */
  reset(): void
}

/** A state to start with that a system cannot have. */
export class BadStart extends Error {}

/** JSON text of a value. A bigint is written as a bare number, which `JSON.stringify` refuses to do. */
export function toJson(value: unknown): string {
  const text = JSON.stringify(value, (_key, v: unknown) => (typeof v === 'bigint' ? `\u0001${v}\u0001` : v))
  return (text ?? 'null').replace(/"\\u0001(-?\d+)\\u0001"/g, '$1')
}

// ── Faults ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export const FAULT_KINDS = ['slow', 'lost_answer', 'late', 'twice', 'error_500', 'limit_429', 'wrong_shape'] as const
export type FaultKind = (typeof FAULT_KINDS)[number]

/** What each fault does to the work and to the answer. `GET /_dev` and docs/agents/local-stack.md show this table. */
export const FAULTS: Readonly<Record<FaultKind, { work: string; answer: string }>> = {
  slow: { work: 'done once, when the call arrives', answer: 'the usual one, after `ms` milliseconds' },
  lost_answer: { work: 'done once', answer: 'none: the connection is closed' },
  late: { work: 'done once, `after_ms` milliseconds later (5000 when it is not given)', answer: '504 at once' },
  twice: { work: 'done twice, as if the call arrived two times', answer: 'the usual one of the first time' },
  error_500: { work: 'not done', answer: '500' },
  limit_429: { work: 'not done', answer: '429 with Retry-After: `retry_after` seconds (2 when it is not given)' },
  wrong_shape: { work: 'done once', answer: '200 with a body of another shape: `as` is json (the default), text or broken_json' },
}

export const WRONG_SHAPES = ['json', 'text', 'broken_json'] as const
export type WrongShape = (typeof WRONG_SHAPES)[number]

export const LATE_AFTER_MS = 5000
export const RETRY_AFTER_SECONDS = 2
export const MOST_FAULT_TIMES = 100_000
export const LONGEST_FAULT_MS = 600_000

/** One order of `POST /_dev/faults`: a fault for the next `times` calls that match. */
export interface FaultOrder {
  id: number
  fault: FaultKind
  /** How many calls it was ordered for. */
  times: number
  /** How many of them are still to come. */
  left: number
  /** Only calls to this system. */
  system?: SystemName
  /** Only calls with this method. */
  method?: string
  /** Only calls whose path below the system's own contains this text. */
  path?: string
  /** Only calls with this whole path, where `{name}` stands for any one part of it: `/invoices/{id}`. */
  pattern?: string
  ms?: number
  after_ms?: number
  retry_after?: number
  as?: WrongShape
}

/** A fault for one certain call, chosen by the program that started the systems. */
export type FaultForCall = Pick<FaultOrder, 'fault' | 'ms' | 'after_ms' | 'retry_after' | 'as'>

export class BadOrder extends Error {}

const ORDER_FIELDS = ['fault', 'times', 'system', 'method', 'path', 'pattern', 'ms', 'after_ms', 'retry_after', 'as'] as const

function wholeNumber(value: unknown, name: string, least: number, most: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < least || value > most) throw new BadOrder(`${name} is a whole number from ${least} to ${most}`)
  return value
}

/** Reads the body of `POST /_dev/faults`. A field it does not know is an error, so a spelling mistake orders nothing. */
export function readFaultOrder(input: unknown, id: number): FaultOrder {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) throw new BadOrder('the body is a JSON object such as { "fault": "lost_answer", "times": 1 }')
  const given = input as Record<string, unknown>
  const unknown = Object.keys(given).filter(key => !(ORDER_FIELDS as readonly string[]).includes(key))
  if (unknown.length > 0) throw new BadOrder(`unknown field ${unknown.map(key => JSON.stringify(key)).join(', ')}: the fields are ${ORDER_FIELDS.join(', ')}`)
  const fault = given.fault
  if (typeof fault !== 'string' || !(FAULT_KINDS as readonly string[]).includes(fault)) throw new BadOrder(`fault is one of ${FAULT_KINDS.join(', ')}`)
  const kind = fault as FaultKind
  const times = given.times === undefined ? 1 : wholeNumber(given.times, 'times', 1, MOST_FAULT_TIMES)
  const order: FaultOrder = { id, fault: kind, times, left: times }
  if (given.system !== undefined) {
    if (typeof given.system !== 'string' || !(SYSTEM_NAMES as readonly string[]).includes(given.system)) throw new BadOrder(`system is one of ${SYSTEM_NAMES.join(', ')}`)
    order.system = given.system as SystemName
  }
  if (given.method !== undefined) {
    if (typeof given.method !== 'string' || !/^[A-Za-z]{3,7}$/.test(given.method)) throw new BadOrder('method is a method of HTTP such as POST')
    order.method = given.method.toUpperCase()
  }
  if (given.path !== undefined) {
    if (typeof given.path !== 'string' || given.path === '' || given.path.length > 200) throw new BadOrder('path is a part of a path such as /refunds, at most 200 characters')
    order.path = given.path
  }
  if (given.pattern !== undefined) {
    if (typeof given.pattern !== 'string' || !/^\/[^?#]{0,499}$/.test(given.pattern)) throw new BadOrder('pattern is a whole path such as /invoices/{id}, at most 500 characters')
    order.pattern = given.pattern
  }
  const only = (field: 'ms' | 'after_ms' | 'retry_after' | 'as', forKind: FaultKind) => {
    if (given[field] !== undefined && kind !== forKind) throw new BadOrder(`${field} goes with the fault ${forKind} only`)
  }
  only('ms', 'slow')
  only('after_ms', 'late')
  only('retry_after', 'limit_429')
  only('as', 'wrong_shape')
  if (kind === 'slow') order.ms = wholeNumber(given.ms, 'ms (how long the answer of the fault slow waits)', 0, LONGEST_FAULT_MS)
  if (kind === 'late') order.after_ms = given.after_ms === undefined ? LATE_AFTER_MS : wholeNumber(given.after_ms, 'after_ms', 0, LONGEST_FAULT_MS)
  if (kind === 'limit_429') order.retry_after = given.retry_after === undefined ? RETRY_AFTER_SECONDS : wholeNumber(given.retry_after, 'retry_after', 0, 86_400)
  if (kind === 'wrong_shape') {
    if (given.as !== undefined && (typeof given.as !== 'string' || !(WRONG_SHAPES as readonly string[]).includes(given.as))) throw new BadOrder(`as is one of ${WRONG_SHAPES.join(', ')}`)
    order.as = (given.as as WrongShape | undefined) ?? 'json'
  }
  return order
}

/** `{name}` takes everything up to the next slash. */
const isLike = (path: string, pattern: string): boolean => new RegExp(`^${pattern.split(/\{[^{}/]*\}/).map(text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^/]+')}$`).test(path)

/** The orders that wait, oldest first. A call uses up one count of the first order that matches it. */
export class FaultQueue {
  private orders: FaultOrder[] = []
  private nextId = 1

  order(input: unknown): FaultOrder {
    const order = readFaultOrder(input, this.nextId)
    this.nextId++
    this.orders.push(order)
    return { ...order }
  }

  /** The fault for this call, or null. */
  take(call: Pick<Call, 'system' | 'method' | 'path'>): FaultOrder | null {
    for (const order of this.orders) {
      if (order.left <= 0) continue
      if (order.system !== undefined && order.system !== call.system) continue
      if (order.method !== undefined && order.method !== call.method) continue
      if (order.path !== undefined && !call.path.includes(order.path)) continue
      if (order.pattern !== undefined && !isLike(call.path, order.pattern)) continue
      order.left--
      const taken = { ...order }
      this.orders = this.orders.filter(o => o.left > 0)
      return taken
    }
    return null
  }

  waiting(): FaultOrder[] {
    return this.orders.map(order => ({ ...order }))
  }

  /** Takes back every order; the answer is how many there were. */
  clear(): number {
    const count = this.orders.length
    this.orders = []
    return count
  }
}

/** The body of the fault `wrong_shape`. None of the three is what a description promises. */
export function wrongShape(as: WrongShape): { contentType: string; body: string } {
  if (as === 'text') return { contentType: 'text/html; charset=utf-8', body: '<html><body><h1>It works</h1><p>The request was served.</p></body></html>' }
  if (as === 'broken_json') return { contentType: 'application/json; charset=utf-8', body: '{"result": {"id": "cut-in-the-mid' }
  return { contentType: 'application/json; charset=utf-8', body: '{"unexpected":{"shape":true},"items":"not a list"}' }
}

// ── Money ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** An amount as the systems take it: digits, a point and two digits, such as "120.00". Never a number. */
export const MONEY_PATTERN = /^(0|[1-9]\d{0,8})\.\d{2}$/

/** The amount in hundredths, or null when the text is not an amount. */
export function cents(amount: unknown): number | null {
  if (typeof amount !== 'string' || !MONEY_PATTERN.test(amount)) return null
  const [whole, part] = amount.split('.') as [string, string]
  return Number(whole) * 100 + Number(part)
}

export function money(hundredths: number): string {
  const sign = hundredths < 0 ? '-' : ''
  const value = Math.abs(hundredths)
  return `${sign}${Math.floor(value / 100)}.${String(value % 100).padStart(2, '0')}`
}

// ── Small helpers of the systems ────────────────────────────────────────────────────────────────────────────────────

/** The JSON of a body, or `undefined` when it is not JSON. An empty body is `null`. */
export function jsonOf(body: Uint8Array): unknown {
  if (body.byteLength === 0) return null
  try {
    return JSON.parse(Buffer.from(body).toString('utf8')) as unknown
  } catch {
    return undefined
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** User and password of `Authorization: Basic`, or null. */
export function basicOf(authorization: string | undefined): { user: string; password: string } | null {
  const m = /^basic\s+([A-Za-z0-9+/=]+)$/i.exec(authorization ?? '')
  if (!m) return null
  const text = Buffer.from(m[1] as string, 'base64').toString('utf8')
  const at = text.indexOf(':')
  return at < 0 ? null : { user: text.slice(0, at), password: text.slice(at + 1) }
}

export function bearerOf(authorization: string | undefined): string | null {
  return /^bearer\s+(\S+)$/i.exec(authorization ?? '')?.[1] ?? null
}
