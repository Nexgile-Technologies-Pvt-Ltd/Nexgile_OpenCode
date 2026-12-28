/** A server of a made-up company that checks texts, and an Open Policy Agent, each with every fault that a server can have (SAF-7). */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { CheckRequest, OpaInput } from '@nexgile/agent-spec/company-checks'
import { checkSignature } from '../triggers/signature.ts'

export const COMPANY_SECRET = 'made-up-secret-of-the-export-control'

/** `html`: a page with the status 200. `half`: the line ends in the middle of the answer. `slow`: so many milliseconds before it answers. */
export type ServerFault = 'html' | 'half' | 'empty' | 'not_utf8' | 'far_too_long' | 'gone' | 'redirect' | { status: number } | { slow: number } | { body: string }

export interface CompanyServer<Asked> {
  url: string
  /** Every request with a right signature, in the order in which they came. */
  readonly asked: Asked[]
  readonly headers: Headers[]
  /** So many requests get the fault; then it is well again. */
  fails(fault: ServerFault, times?: number): void
  stop(): Promise<void>
}

async function serve<Asked>(read: (request: IncomingMessage, body: string) => Asked | null, answer: (asked: Asked) => object | Promise<object>): Promise<CompanyServer<Asked>> {
  const asked: Asked[] = []
  const headers: Headers[] = []
  let fault: { is: ServerFault; left: number } | null = null
  const reply = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const parts: Buffer[] = []
    for await (const part of request) parts.push(part as Buffer)
    const given = read(request, Buffer.concat(parts).toString())
    if (given === null) return void response.writeHead(401).end('no')
    asked.push(given)
    headers.push(new Headers(request.headers as Record<string, string>))
    const now = fault && fault.left > 0 ? fault.is : null
    if (fault) fault.left--
    const send = (body: string | Buffer, status = 200, type = 'application/json') => void response.writeHead(status, { 'content-type': type }).end(body)
    if (now === 'html') return send('<!DOCTYPE html><title>Sign in</title>', 200, 'text/html')
    if (now === 'empty') return send('')
    if (now === 'not_utf8') return send(Buffer.from([0x7b, 0x22, 0xff, 0xfe]))
    if (now === 'far_too_long') return send(`{"decision":"go_on","more":"${'x'.repeat(2 * 1024 * 1024)}"}`)
    if (now === 'redirect') return void response.writeHead(302, { location: '/elsewhere' }).end()
    if (now === 'gone') return void response.destroy()
    if (now !== null && typeof now === 'object' && 'body' in now) return send(now.body)
    if (now !== null && typeof now === 'object' && 'slow' in now) await new Promise((done) => setTimeout(done, now.slow))
    const text = JSON.stringify(await answer(given))
    if (now === 'half') {
      // it promises all of it, and the line ends before
      response.writeHead(200, { 'content-length': Buffer.byteLength(text) })
      return void response.write(text.slice(0, text.length / 2), () => response.destroy())
    }
    send(text, now !== null && 'status' in now ? now.status : 200)
  }
  const server = createServer((request, response) => void reply(request, response).catch(() => response.writeHead(599).end('the made-up server has a mistake')))
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    asked,
    headers,
    fails: (is, times = Number.POSITIVE_INFINITY) => void (fault = { is, left: times }),
    stop: async () => {
      if (!server.listening) return
      server.closeAllConnections()
      await new Promise((done) => server.close(done))
    },
  }
}

/** Answers as `docs/agents/company-checks.md` says it. A request without a right signature gets 401 and is not in `asked`. */
export const companyServer = (answer: (request: CheckRequest) => object | Promise<object>, { now = () => new Date(), secret = COMPANY_SECRET }: { now?: () => Date; secret?: string } = {}): Promise<CompanyServer<CheckRequest>> =>
  serve((request, body) => {
    const [id, timestamp, signature] = ['webhook-id', 'webhook-timestamp', 'webhook-signature'].map((name) => String(request.headers[name] ?? '')) as [string, string, string]
    return request.method === 'POST' && checkSignature({ id, timestamp, signature, body: Buffer.from(body) }, [Buffer.from(secret)], now()) === 'right' ? (JSON.parse(body) as CheckRequest) : null
  }, answer)

export interface OpaAsked {
  path: string
  input: OpaInput
}
/** An Open Policy Agent with one bundle. `decide` gives the `result` of a rule; undefined: no rule holds, and OPA leaves it out. */
export const opaServer = (decide: (asked: OpaAsked) => unknown, { revision = 'r7' as string | null, token = null as string | null } = {}): Promise<CompanyServer<OpaAsked>> =>
  serve((request, body) => {
    const url = new URL(request.url!, 'http://opa.test')
    if (token !== null && request.headers.authorization !== `Bearer ${token}`) return null
    if (request.method !== 'POST' || !url.pathname.startsWith('/v1/data/') || url.searchParams.get('provenance') !== 'true') return null
    return { path: url.pathname.slice('/v1/data/'.length), input: (JSON.parse(body) as { input: OpaInput }).input }
  }, (asked) => {
    const result = decide(asked)
    return { ...(result !== undefined && { result }), provenance: { version: '1.2.0', bundles: revision === null ? {} : { company: { revision } } }, decision_id: '4ca636c1' }
  })
