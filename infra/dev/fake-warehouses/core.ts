/** What the three fakes with an HTTP interface have in common: the server, the faults that a test orders, and the list of questions. */
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface Call {
  method: string
  path: string
  query: URLSearchParams
  headers: IncomingMessage['headers']
  /** The body as text. */
  text: string
}

export interface Reply {
  status: number
  /** JSON, or a text as it stands. */
  body: unknown
  headers?: Record<string, string>
}

/** Ends the call with this answer, from wherever it is thrown. */
export class Refusal extends Error {
  constructor(readonly status: number, readonly body: unknown, readonly headers: Record<string, string> = {}) {
    super(typeof body === 'string' ? body : JSON.stringify(body))
  }
}

export const FAULTS = ['too_many', 'unavailable', 'broken', 'token_over', 'lost_answer', 'cut_off', 'no_answer', 'lost_page'] as const
export type Fault = (typeof FAULTS)[number]

export interface FaultOrder {
  fault: Fault
  /** For so many calls. */
  times: number
  /** Only for calls whose method, path or name of the operation (`x-amz-target`) hold this. */
  path?: string
}

/** A question as whoever pays for the warehouse sees it in its list. */
export interface AskedQuestion {
  id: string
  text: string
  /** The tag or the labels, as they were sent. */
  label: unknown
  user: string
  state: 'waiting' | 'running' | 'done' | 'failed' | 'canceled' | 'timeout'
  beganAt: number
  endedAt: number | null
  readBytes: number
}

/** The ports of the four warehouses, of the services of AWS and of DynamoDB, each so many after the one of the page (`../fake-warehouses.ts`). */
export const PORTS_AFTER_PAGE: readonly number[] = [1, 2, 3, 4, 5, 11]

export const isOver = ({ state }: Pick<AskedQuestion, 'state'>): boolean => state !== 'waiting' && state !== 'running'

export interface HttpFake {
  /** `http://127.0.0.1:<port>`. */
  url: string
  port: number
  /** Orders a fault for the next calls. */
  order(order: FaultOrder): void
  /** Takes every order back. */
  settle(): void
  /** The calls that came, the last 10,000 of them, without what signs them in. */
  calls: Array<{ method: string; path: string; query: string; body: string }>
  /** How many calls came, all of them. */
  called(): number
  close(): Promise<void>
}

const MOST_BODY = 16 * 1024 * 1024

export async function startHttp({ port = 0, answer, faultBody }: { port?: number; answer(call: Call): Promise<Reply>; faultBody(fault: 'too_many' | 'unavailable' | 'broken' | 'token_over'): Reply }): Promise<HttpFake> {
  const orders: FaultOrder[] = []
  const calls: HttpFake['calls'] = []
  let count = 0
  const takeFault = (call: Call): Fault | null => {
    const found = orders.find(({ path, times }) => times > 0 && (path === undefined || `${call.method} ${call.path}?${call.query} ${String(call.headers['x-amz-target'] ?? '')}`.includes(path)))
    if (!found) return null
    if (--found.times <= 0) orders.splice(orders.indexOf(found), 1)
    return found.fault
  }
  const server = createServer((request, response) => {
    void (async () => {
      const parts: Buffer[] = []
      let size = 0
      for await (const part of request) {
        size += (part as Buffer).length
        if (size > MOST_BODY) return void response.writeHead(413).end()
        parts.push(part as Buffer)
      }
      const url = new URL(request.url ?? '/', 'http://fake')
      const call: Call = { method: request.method ?? 'GET', path: url.pathname, query: url.searchParams, headers: request.headers, text: Buffer.concat(parts).toString('utf8') }
      calls.push({ method: call.method, path: call.path, query: String(call.query), body: call.text })
      count++
      if (calls.length > 10_000) calls.shift()
      const fault = takeFault(call)
      if (fault === 'no_answer') return
      // the line breaks while it works, and it goes on
      if (fault === 'cut_off') setTimeout(() => request.socket.destroy(), 150)
      let reply: Reply
      if (fault === 'too_many' || fault === 'unavailable' || fault === 'broken' || fault === 'token_over') reply = faultBody(fault)
      else if (fault === 'lost_page') reply = { status: 200, body: '{"data": [' }
      else {
        try {
          reply = await answer(call)
        } catch (error) {
          if (!(error instanceof Refusal)) throw error
          reply = { status: error.status, body: error.body, headers: error.headers }
        }
      }
      // the work was done, and nobody hears of it
      if (fault === 'lost_answer') return void request.socket.destroy()
      const text = typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body)
      response.writeHead(reply.status, { 'content-type': 'application/json', ...reply.headers }).end(text)
    })().catch((error: unknown) => {
      console.error('made-up service:', error)
      if (!response.headersSent) response.writeHead(599, { 'content-type': 'text/plain' }).end(`The fake failed: ${(error as Error).stack}`)
    })
  })
  server.on('clientError', (_, socket) => socket.destroy())
  // a port that is taken is an error that somebody reads, and not a start that never ends
  await new Promise<void>((resolve, reject) => void server.once('error', reject).listen(port, '127.0.0.1', () => { server.off('error', reject); resolve() }))
  const { port: found } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${found}`,
    port: found,
    order: (order) => void orders.push({ ...order }),
    settle: () => void orders.splice(0),
    calls,
    called: () => count,
    async close() {
      server.closeAllConnections()
      await new Promise((resolve) => server.close(resolve))
    },
  }
}

/** The body as a JSON object with no other fields than these, or a refusal. */
export function fieldsOf(call: Call, known: readonly string[], refuse: (message: string) => Refusal): Record<string, unknown> {
  if (!/^application\/json\b/i.test(call.headers['content-type'] ?? '')) throw refuse('The body has to be application/json.')
  let body: unknown
  try {
    body = JSON.parse(call.text)
  } catch {
    throw refuse('The body is no JSON.')
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw refuse('The body is no object.')
  const other = Object.keys(body).find((name) => !known.includes(name))
  if (other !== undefined) throw refuse(`Unknown name "${other}": Cannot find field.`)
  return body as Record<string, unknown>
}

export const pause = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms) })
export const isText = (value: unknown): value is string => typeof value === 'string'
