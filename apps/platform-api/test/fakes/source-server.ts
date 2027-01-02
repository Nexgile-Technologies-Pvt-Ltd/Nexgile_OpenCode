/**
 * What the fakes of the document systems share (SRC-2.2, #895): one local HTTP server that answers for several hosts,
 * the failures a test can order, and a record of what was asked.
 *
 * The product answers under real host names (`https://graph.microsoft.com/...`); `fake-network.ts` (tests) and the local
 * stack send such a request here with the name in `x-fake-host`, so the addresses in an answer (`@odata.nextLink`,
 * `Location`) are the ones the real service would give. The server listens on 127.0.0.1 and calls nothing.
 *
 * `fail(match, fault)` orders a failure for the next matching request (or for `times` of them, after `skip` others):
 *
 * - `{ kind: 'status', status: 429, retryAfter: 120 }`: that status with the body the product documents for it
 *   (401, 403, 404, 410, 429, 503 and any other); `retryAfter` is a number of seconds or a date;
 * - `{ kind: 'slow', ms }`: the usual answer, later;
 * - `{ kind: 'cut' }`: the connection ends before the product gets the request, or after `afterBytes` bytes of the answer's
 *   body; `afterBytes: 0`: the product did what was asked, and nothing of its answer arrives.
 *
 * `seen` never holds a credential: how a request signed in is `bearer`, `basic`, `token` (Figma's own header) or `none`.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Readable } from 'node:stream'
import { makerWrittenDown } from '../../../../infra/dev/exchanges.ts'

export interface SourceRequest {
  method: string
  /** The host the product asked, lower case, with its port when it has one. */
  host: string
  url: URL
  headers: Record<string, string>
  body: Uint8Array
}

export interface SourceAnswer {
  status: number
  headers?: Record<string, string>
  /** An object is sent as JSON, a stream piece by piece: it is in no memory as a whole. */
  body?: string | Uint8Array | ReadableStream<Uint8Array> | object
}

export type SourceFault =
  | { kind: 'status'; status: number; retryAfter?: number | string; headers?: Record<string, string>; body?: object | string }
  | { kind: 'slow'; ms: number }
  | { kind: 'cut'; afterBytes?: number }

export interface FaultMatch {
  method?: string
  host?: string
  /** The path and query: a part of it, or a pattern. */
  path?: string | RegExp
  /** A pattern of what was sent: a call of GraphQL is known by its words only. */
  sent?: RegExp
  /** Matching requests answered as usual first (0). */
  skip?: number
  /** Requests it answers (1); `Infinity` until it is removed. */
  times?: number
}

export interface SeenRequest {
  at: number
  method: string
  host: string
  /** Path and query. */
  path: string
  signIn: 'bearer' | 'basic' | 'token' | 'none'
  userAgent: string
  /** The ids that a request of Git asks for. */
  wants?: string[]
  /** 0: the connection was cut. */
  status: number
}

/** One product: which hosts it answers for, its answers, and its documented body for a status. */
export interface SourceFake {
  /** Two products of one maker share a host: the path tells them apart. */
  answersFor(host: string, path?: string): boolean
  handle(request: SourceRequest): SourceAnswer | Promise<SourceAnswer>
  /** The answer of an ordered failure: the documented error body, and what goes with it (the new address of a 410). */
  failure(status: number, request: SourceRequest): SourceAnswer
}

export interface SourceServer {
  readonly port: number
  readonly url: string
  /** The last 20,000 requests, in order. */
  readonly seen: SeenRequest[]
  /** Every request since the start or `forget()`. */
  readonly requests: number
  /** Most requests answered at the same time since the start or `forget()`. */
  readonly mostAtOnce: number
  forget(): void
  /** Orders a failure; the function it answers takes it back. */
  fail(match: FaultMatch, fault: SourceFault): () => void
  /** Takes back every failure, or those that were ordered for this path. */
  clearFaults(path?: string): void
  /** Sends a request to the fake of the address's host, as `fake-network.ts` does; a redirect is not followed. */
  ask(address: string, init?: RequestInit): Promise<Response>
  stop(): Promise<void>
}

const SEEN_KEPT = 20_000

const signInOf = ({ authorization = '', 'x-figma-token': token }: Record<string, string>): SeenRequest['signIn'] => (/^bearer /i.test(authorization) ? 'bearer' : /^basic /i.test(authorization) ? 'basic' : token ? 'token' : 'none')

function matches(match: FaultMatch, request: SourceRequest): boolean {
  if (match.method && match.method.toUpperCase() !== request.method) return false
  if (match.host && match.host.toLowerCase() !== request.host) return false
  if (match.sent && !match.sent.test(new TextDecoder().decode(request.body))) return false
  const path = request.url.pathname + request.url.search
  return match.path === undefined || (typeof match.path === 'string' ? path.includes(match.path) : match.path.test(path))
}

async function bodyOf(request: IncomingMessage): Promise<Uint8Array> {
  const parts: Buffer[] = []
  for await (const part of request) parts.push(part as Buffer)
  return Buffer.concat(parts)
}

export async function serveSources(fakes: readonly SourceFake[], options: { port?: number; hostname?: string; now?: () => number } = {}): Promise<SourceServer> {
  const now = options.now ?? Date.now
  const faults: Array<{ match: FaultMatch; fault: SourceFault; skip: number; left: number }> = []
  const seen: SeenRequest[] = []
  let requests = 0
  let open = 0
  let mostAtOnce = 0

  /** The failure ordered for this request, which it uses up. */
  function faultFor(request: SourceRequest): SourceFault | null {
    for (const f of faults) {
      if (f.left <= 0 || !matches(f.match, request)) continue
      if (f.skip > 0) {
        f.skip--
        continue
      }
      f.left--
      return f.fault
    }
    return null
  }

  async function answer(incoming: IncomingMessage, response: ServerResponse): Promise<void> {
    const headers: Record<string, string> = {}
    for (const [name, value] of Object.entries(incoming.headers)) headers[name] = Array.isArray(value) ? value.join(', ') : (value ?? '')
    const host = (headers['x-fake-host'] ?? headers.host ?? '').toLowerCase()
    const request: SourceRequest = { method: incoming.method ?? 'GET', host, url: new URL(incoming.url ?? '/', `https://${host || 'localhost'}`), headers, body: await bodyOf(incoming) }
    const entry: SeenRequest = { at: now(), method: request.method, host, path: request.url.pathname + request.url.search, signIn: signInOf(headers), userAgent: headers['user-agent'] ?? '', status: 0 }
    if (request.url.pathname.endsWith('/git-upload-pack')) entry.wants = [...Buffer.from(request.body).toString('latin1').matchAll(/want ([0-9a-f]{40})/g)].map((m) => m[1]!)
    requests++
    seen.push(entry)
    if (seen.length > SEEN_KEPT) seen.splice(0, seen.length - SEEN_KEPT)

    const fake = fakes.find((f) => f.answersFor(host, request.url.pathname)) ?? (fakes.length === 1 && !headers['x-fake-host'] ? fakes[0] : undefined)
    const fault = faultFor(request)
    if (fault?.kind === 'cut' && fault.afterBytes === undefined) return void incoming.socket.destroy()
    if (fault?.kind === 'slow') await Bun.sleep(fault.ms)
    if (response.destroyed) return
    let result: SourceAnswer
    if (!fake) result = { status: 502, body: { message: `no fake answers for ${host}` } }
    else if (fault?.kind === 'status') {
      const usual = fake.failure(fault.status, request)
      result = {
        status: fault.status,
        headers: { ...usual.headers, ...fault.headers, ...(fault.retryAfter === undefined ? {} : { 'retry-after': String(fault.retryAfter) }) },
        body: fault.body ?? usual.body,
      }
    } else {
      result = await fake.handle(request)
      makerWrittenDown(request, result)
    }

    if (result.body instanceof ReadableStream) {
      entry.status = result.status
      response.writeHead(result.status, { connection: 'close', ...result.headers })
      const body = Readable.fromWeb(result.body as unknown as Parameters<typeof Readable.fromWeb>[0])
      // whoever has read enough goes away in the middle
      response.on('close', () => body.destroy())
      body.on('error', () => response.destroy())
      return void body.pipe(response)
    }
    const json = result.body !== undefined && typeof result.body === 'object' && !(result.body instanceof Uint8Array)
    const bytes = json ? Buffer.from(JSON.stringify(result.body)) : Buffer.from((result.body as string | Uint8Array | undefined) ?? '')
    // each request has a connection of its own: a client sends a request again by itself when a used one is cut
    const out: Record<string, string> = { connection: 'close', ...(json ? { 'content-type': 'application/json; charset=utf-8' } : {}), ...result.headers }
    if (result.status !== 204 && result.status !== 304) out['content-length'] = String(bytes.byteLength)
    if (fault?.kind === 'cut') {
      if (fault.afterBytes === 0) return void incoming.socket.destroy()
      response.writeHead(result.status, out)
      response.write(bytes.subarray(0, fault.afterBytes), () => response.destroy())
      return
    }
    entry.status = result.status
    response.writeHead(result.status, out)
    response.end(request.method === 'HEAD' ? undefined : bytes)
  }

  const server = createServer((incoming, response) => {
    open++
    mostAtOnce = Math.max(mostAtOnce, open)
    response.once('close', () => {
      open--
    })
    answer(incoming, response).catch((error: unknown) => {
      if (response.destroyed) return
      if (!response.headersSent) response.writeHead(500, { 'content-type': 'text/plain' })
      response.end(`the fake failed: ${(error as Error).message}`)
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port ?? 0, options.hostname ?? '127.0.0.1', () => resolve())
  })
  const port = (server.address() as AddressInfo).port

  return {
    port,
    url: `http://127.0.0.1:${port}`,
    seen,
    get requests() {
      return requests
    },
    get mostAtOnce() {
      return mostAtOnce
    },
    forget() {
      seen.length = 0
      requests = 0
      mostAtOnce = open
    },
    fail(match, fault) {
      const order = { match, fault, skip: match.skip ?? 0, left: match.times ?? 1 }
      faults.push(order)
      return () => {
        order.left = 0
      }
    },
    clearFaults(path) {
      for (let i = faults.length - 1; i >= 0; i--) if (path === undefined || faults[i]!.match.path === path) faults.splice(i, 1)
    },
    ask(address, init = {}) {
      const to = new URL(address)
      const headers = new Headers(init.headers)
      headers.set('x-fake-host', to.host)
      return fetch(`http://127.0.0.1:${port}${to.pathname}${to.search}`, { redirect: 'manual', ...init, headers })
    },
    async stop() {
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}

/** A page of `size` items from `start`, and where the next one starts (null: none). */
export function pageOf<T>(items: readonly T[], start: number, size: number): { page: T[]; next: number | null } {
  const page = items.slice(start, start + size)
  return { page, next: start + size < items.length ? start + size : null }
}

/** The number in a query parameter, held between `min` and `max`; `fallback` when it is missing or no number. */
export function countOf(value: string | null, fallback: number, max: number, min = 1): number {
  const n = Number(value)
  return value === null || value === '' || !Number.isFinite(n) ? fallback : Math.min(max, Math.max(min, Math.floor(n)))
}
