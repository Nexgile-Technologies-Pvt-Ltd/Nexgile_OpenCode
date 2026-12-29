/** For Node and Bun: a `fetch` that goes through a proxy with a name and a password, and trusts the authority of a company. A browser does both by itself. */
import { request as plainRequest } from 'node:http'
import { Agent, type AgentOptions, request } from 'node:https'
import { type Duplex, Readable } from 'node:stream'
import { connect, rootCertificates } from 'node:tls'
import type { Fetch } from './line.ts'

export interface Way {
  /** `http://name:password@proxy.acme.example:3128`. In Bun, what stands in the variable NO_PROXY is asked without it all the same. */
  proxy?: string
  /** Certificates (PEM) that are trusted besides those that Node knows. */
  ca?: string
}

/** `new Runtime({ fetch: overProxy({ proxy, ca }) })` */
export function overProxy({ proxy, ca }: Way): Fetch {
  const trusted = ca === undefined ? undefined : [...rootCertificates, ca]
  if ('bun' in process.versions) return (address, init) => fetch(address, { ...init, ...(proxy !== undefined && { proxy }), ...(trusted && { tls: { ca: trusted } }) } as RequestInit)
  const way = proxy === undefined ? null : new URL(proxy)
  const proof: Record<string, string> = way === null || way.username === '' ? {} : { 'proxy-authorization': `Basic ${Buffer.from(`${decodeURIComponent(way.username)}:${decodeURIComponent(way.password)}`).toString('base64')}` }

  class Tunnel extends Agent {
    override createConnection(options: AgentOptions & { host?: string; port?: number }, done: (error: Error | null, socket: Duplex) => void): Duplex | null | undefined {
      if (way === null) return super.createConnection(options, done)
      const [to, fail] = [`${options.host}:${options.port}`, (error: Error) => done(error, undefined as unknown as Duplex)]
      const asked = plainRequest({ host: way.hostname, port: way.port || 80, method: 'CONNECT', path: to, headers: { host: to, ...proof }, agent: false })
      asked.on('connect', ({ statusCode }, socket) => {
        if (statusCode !== 200) return fail(new Error(`The proxy has answered ${statusCode}`))
        const secure = connect({ socket, servername: options.host, ca: options.ca }, () => done(null, secure))
        secure.once('error', fail)
      })
      asked.on('error', fail).end()
      return undefined
    }
  }
  const agent = new Tunnel({ keepAlive: true, ...(trusted && { ca: trusted }) })

  return async (address, { method, headers, body, signal }) => {
    const url = new URL(address)
    const sent = body === undefined || body === null ? undefined : Buffer.from(await new Response(body).arrayBuffer())
    return await new Promise<Response>((resolve, reject) => {
      const options = { method, signal: signal ?? undefined, headers: { ...(headers as Record<string, string>), ...(sent && { 'content-length': String(sent.byteLength) }) } }
      const asked = url.protocol === 'https:'
        ? request(url, { ...options, agent })
        : way === null ? plainRequest(url, options) : plainRequest({ ...options, host: way.hostname, port: way.port || 80, path: address, headers: { ...options.headers, host: url.host, ...proof } })
      asked.on('response', (answer) => {
        const status = answer.statusCode!
        const given = Object.entries(answer.headers).flatMap(([name, value]) => (value === undefined ? [] : [[name, String(value)] as [string, string]]))
        resolve(new Response([204, 304].includes(status) ? null : (Readable.toWeb(answer) as unknown as ReadableStream<Uint8Array>), { status, headers: given }))
      })
      asked.on('error', reject).end(sent)
    })
  }
}
