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
    const key = `${exchange.method} ${exchange.url} ${exchange.status} ${exchange.asked === undefined ? '' : Bun.hash(JSON.stringify(exchange.asked))}`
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
