/**
 * Writes down what our tests ask the made-up Git hosts and what these answer, so that `scripts/real-apis.ts` can hold both against the descriptions that the
 * real hosts publish (#2305). Off unless `NEXGILE_WRITE_EXCHANGES` names a folder. Only for made-up hosts: everything here is made up, the keys too.
 */
import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

export interface Exchange {
  host: string
  method: string
  /** Path and query as they were asked. */
  url: string
  asked?: unknown
  /** The question came as a form: each value is a text, whatever it stands for. */
  isForm?: true
  status: number
  answered?: unknown
}

/** The same call is written this many times at most: a page asks for some things every few seconds. */
const TIMES = 3
/** A longer text is a file or a patch and has no fields to look at. */
const MOST_CHARS = 2_000_000

const jsonOf = async (from: { headers: { get(name: string): string | null }; text(): Promise<string> }): Promise<unknown> => {
  if (!/\bjson\b/.test(from.headers.get('content-type') ?? '')) return undefined
  const text = await from.text().catch(() => '')
  if (!text || text.length > MOST_CHARS) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** The pen of one host; null while nothing is to be written. */
function penOf(host: string): ((exchange: Omit<Exchange, 'host'>) => void) | null {
  const folder = process.env.NEXGILE_WRITE_EXCHANGES
  if (!folder) return null
  mkdirSync(folder, { recursive: true })
  const file = join(folder, `${host}-${process.pid}.jsonl`)
  const seen = new Map<string, number>()
  return (exchange) => {
    const said = exchange.method === 'SENDS' ? exchange.answered : exchange.asked
    const key = `${exchange.method} ${exchange.url} ${exchange.status} ${said === undefined ? '' : Bun.hash(JSON.stringify(said))}`
    const times = (seen.get(key) ?? 0) + 1
    seen.set(key, times)
    if (times <= TIMES) appendFileSync(file, `${JSON.stringify({ host, ...exchange })}\n`)
  }
}

/** What a server answers with, itself, or also written down. */
export function writtenDown<S extends unknown[], R extends Response | undefined>(host: string, handle: (req: Request, ...server: S) => R | Promise<R>): (req: Request, ...server: S) => R | Promise<R> {
  const write = penOf(host)
  if (!write) return handle
  return async (req, ...server) => {
    const asked = req.method === 'GET' ? undefined : await jsonOf(req.clone())
    const res = await handle(req, ...server)
    const { pathname, search } = new URL(req.url)
    if (!res || pathname.startsWith('/_dev/') || pathname.includes('.git/')) return res
    write({ method: req.method, url: `${pathname}${search}`, ...(asked === undefined ? {} : { asked }), status: res.status, answered: await jsonOf(res.clone()) })
    return res
  }
}

/** Writes down what a made-up host sends by itself: `event` as in the header, and what it says. */
export function sendsWrittenDown(host: string): (event: string, body: string) => void {
  const write = penOf(host)
  return (event, body) => write?.({ method: 'SENDS', url: event, status: 0, answered: plain(body) })
}

/** Writes down what one of the services of `fake-apps.ts` is asked and answers; null while nothing is to be written. */
export function callsWrittenDown(service: string): ((call: { method: string; host: string; path: string; search: string; headers: Record<string, string>; body: Uint8Array }, answer: { status: number; body?: unknown }) => void) | null {
  const write = penOf(service)
  if (!write) return null
  return ({ method, host, path, search, headers, body }, answer) => {
    const isForm = (headers['content-type'] ?? '').startsWith('application/x-www-form-urlencoded')
    const asked = body.byteLength === 0 ? undefined : isForm ? Object.fromEntries(new URLSearchParams(new TextDecoder().decode(body))) : plain(body)
    write({ method, url: `${host}${path}${search ? `?${search.replace(/^\?/, '')}` : ''}`, ...(asked === undefined ? {} : { asked }), ...(isForm ? { isForm } : {}), status: answer.status, answered: plain(answer.body) })
  }
}

/** The makers whose services many tests reach through one made-up network (`source-server.ts`); the Git hosts write for themselves. */
const MAKERS: readonly (readonly [RegExp, string])[] = [
  [/^slack\.com\/api\//, 'slack'], [/^smba\.trafficmanager\.net\//, 'teams'], [/^graph\.microsoft\.com\//, 'microsoft'], [/^[\w-]+\.googleapis\.com\//, 'google'],
  [/^api\.notion\.com\//, 'notion'], [/^api\.figma\.com\//, 'figma'], [/\/wiki\/(?:api\/v2|rest\/api)\//, 'confluence'],
]
const makerPens = new Map<string, ReturnType<typeof callsWrittenDown>>()

/** Writes down a call of that network, where it is one of these makers. */
export function makerWrittenDown(request: { host: string; url: URL; method: string; headers: Record<string, string>; body: Uint8Array }, answer: { status: number; body?: unknown }): void {
  if (!process.env.NEXGILE_WRITE_EXCHANGES) return
  const maker = MAKERS.find(([is]) => is.test(`${request.host}${request.url.pathname}`))?.[1]
  if (!maker) return
  if (!makerPens.has(maker)) makerPens.set(maker, callsWrittenDown(maker))
  makerPens.get(maker)?.({ method: request.method, host: request.host, path: request.url.pathname, search: request.url.search, headers: request.headers, body: request.body }, answer)
}

interface InPlace {
  handle(request: { method: string; url: URL; host?: string; body?: unknown }): unknown
}
const plain = (body: unknown): unknown => {
  const text = body instanceof Uint8Array ? new TextDecoder().decode(body) : body
  if (typeof text !== 'string') return text instanceof ReadableStream ? undefined : text
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** The same for a made-up host that the tests call in their own process. */
export function writtenInPlace<F extends InPlace>(host: string, fake: F): F {
  const write = penOf(host)
  if (!write) return fake
  const handle = fake.handle.bind(fake)
  fake.handle = async (request) => {
    const answer = (await handle(request)) as { status: number; body?: unknown }
    const asked = plain(request.body)
    write({ method: request.method, url: `${request.url.host}${request.url.pathname}${request.url.search}`, ...(asked === undefined ? {} : { asked }), status: answer.status, answered: plain(answer.body) })
    return answer
  }
  return fake
}
