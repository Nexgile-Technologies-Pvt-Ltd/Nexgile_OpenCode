#!/usr/bin/env bun
/**
 * The made-up web of the agent stack (CNX-10, #2018; port 4158): four services that search, and a few sites whose names end in `.example.test`.
 * No machine on the internet has such a name, so the sites are reached through this program as a proxy, as a company reaches the internet through
 * its own. It opens each line to them with a certificate of an authority that it made itself. Any other host is refused, and stands in the log:
 * whoever reads there `0 outside` knows that nothing went past the list of an area.
 *
 *   /brave  /tavily  /anthropic/v1  /openai/v1   the searches, each with the shape of the real one
 *   CONNECT customs.example.test:443             the sites, through the proxy
 *   GET    /healthz          { "ok": true, "name": "fake-web" }
 *   GET    /_dev             what is here, as a page in a browser: the keys, the sites, the last requests
 *   GET    /_dev/requests    what was asked of the sites and the searches, in its order, and what was refused
 *   DELETE /_dev/requests    forgets them
 *   POST   /_dev/faults      { "service": "brave", "fault": "busy", "times": 2 } for the next searches
 *   DELETE /_dev/faults      everything works again
 *   GET    /_dev/authority   the certificate of the authority, for "certificates" of the network
 *
 * Usage: bun infra/dev/fake-web.ts [--port 4158] [--keep <folder>]
 * With `--keep` the authority stays the same over starts: `authority.pem` in the folder is its certificate.
 */
import { createPrivateKey, createPublicKey, X509Certificate } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage } from 'node:http'
import { type AddressInfo, connect, type Socket } from 'node:net'
import { join } from 'node:path'
import { createCertificateDer, derToPem, newRsaKeyPair } from './certificates.ts'
import { escaped, type WebAnswer } from './fake-web/core.ts'
import { isHere, listed, OUTSIDE } from './fake-web/pages.ts'
import { HOSTS, KEYS, MODELS, SEARCH_AT, SEARCH_FAULTS, SEARCH_NAMES, type SearchFault, type SearchName } from './fake-web/searches.ts'
import { createMadeUpWeb, type MadeUpWeb, type SeenRequest } from './fake-web/world.ts'
import { refuseOutsideDevelopment } from './guard.ts'

export const FAKE_WEB_PORT = 4158
const PORT_VARIABLE = 'NEXGILE_DEV_MADE_UP_WEB_PORT'
const HOST = '127.0.0.1'
const DAY = 86_400_000
const MOST_BODY = 256 * 1024
const MOST_SEEN = 2_000
/** The names that the certificate of the sites is for. */
const NAMES = ['example.test', '*.example.test', '*.post.example.test']

export interface Authority { certificate: string; key: string }

function newAuthority(): Authority {
  const { publicKey, privateKey } = newRsaKeyPair()
  const certificate = createCertificateDer({ ...issuerOf(publicKey), signingKey: privateKey, notBefore: new Date(Date.now() - DAY), notAfter: new Date(Date.now() + 730 * DAY), isCa: true })
  return { certificate: derToPem(certificate), key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string }
}
const issuerOf = (publicKey: ReturnType<typeof newRsaKeyPair>['publicKey']) => ({ commonName: 'Made-up web of the local stack', organization: 'Nexgile development', publicKey })

/** The one of the folder, as long as it holds for another month. */
export function authorityIn(folder: string): Authority {
  const [certificateAt, keyAt] = [join(folder, 'authority.pem'), join(folder, 'authority.key')]
  if (existsSync(certificateAt) && existsSync(keyAt)) {
    const kept = { certificate: readFileSync(certificateAt, 'utf8'), key: readFileSync(keyAt, 'utf8') }
    if (Date.parse(new X509Certificate(kept.certificate).validTo) > Date.now() + 30 * DAY) return kept
  }
  const made = newAuthority()
  mkdirSync(folder, { recursive: true })
  writeFileSync(keyAt, made.key, { mode: 0o600 })
  writeFileSync(certificateAt, made.certificate)
  return made
}

function certificateOfSites({ key: given }: Authority): { cert: string; key: string } {
  const signingKey = createPrivateKey(given)
  const { publicKey, privateKey } = newRsaKeyPair()
  const issuer = issuerOf(createPublicKey(signingKey))
  const certificate = createCertificateDer({ commonName: NAMES[0]!, organization: 'Nexgile development', publicKey, signingKey, issuer, notBefore: new Date(Date.now() - DAY), notAfter: new Date(Date.now() + 90 * DAY), isCa: false, dnsNames: NAMES })
  return { cert: derToPem(certificate), key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string }
}

export interface FakeWeb {
  /** The address of the proxy, and of what stands under its own name. */
  url: string
  web: MadeUpWeb
  /** Hosts that somebody wanted to reach through it and that are none of its own, in their order. */
  refused: string[]
  authority: Authority
  close(): Promise<void>
}

/** With `port` 0 it takes a free one. */
export async function startFakeWeb({ port = 0, authority = newAuthority(), web = createMadeUpWeb() }: { port?: number; authority?: Authority; web?: MadeUpWeb } = {}): Promise<FakeWeb> {
  const refused: string[] = []
  const refuse = (host: string): void => {
    refused.push(host.slice(0, 300))
    if (refused.length > MOST_SEEN) refused.shift()
  }
  const lines = new Set<Socket>()

  // the sites themselves: a line ends here with the certificate for all of them, and the header says which one is meant
  const sites = Bun.serve({
    port: 0,
    hostname: HOST,
    idleTimeout: 60,
    tls: certificateOfSites(authority),
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      const host = (request.headers.get('host') ?? '').toLowerCase().replace(/:\d+$/, '')
      const given = web.answer({ method: request.method, host, path: pathname + search, headers: Object.fromEntries(request.headers), body: (await request.text()).slice(0, MOST_BODY) })
      while (web.seen.length > MOST_SEEN) web.seen.shift()
      return given ? new Response(given.body === '' ? null : given.body, { status: given.status, headers: given.headers }) : new Response(null, { status: 421 })
    },
  })

  const own = async (method: string, path: string, headers: Readonly<Record<string, string>>, body: string): Promise<WebAnswer> => {
    const service = SEARCH_NAMES.find((name) => path.startsWith(`/${name}/`))
    if (service) return web.answer({ method, host: HOSTS[service], path: path.slice(service.length + 1), headers, body })!
    const { pathname } = new URL(path, 'http://here')
    const json = (status: number, value: unknown): WebAnswer => ({ status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify(value) })
    switch (`${method} ${pathname}`) {
      case 'GET /healthz': return json(200, { ok: true, name: 'fake-web' })
      case 'GET /_dev/authority': return { status: 200, headers: { 'content-type': 'application/x-pem-file' }, body: authority.certificate }
      case 'GET /_dev/requests': return json(200, { requests: web.seen.map(({ method: how, host, path: where }) => ({ method: how, host, path: where })), refused, outside: outsideOf(web.seen, refused) })
      case 'DELETE /_dev/requests':
        web.seen.length = 0
        refused.length = 0
        return json(200, { requests: [], refused: [] })
      case 'POST /_dev/faults': {
        const { service: at, fault, times = 1 } = (() => { try { return JSON.parse(body) as Record<string, unknown> } catch { return {} as Record<string, unknown> } })()
        if (!SEARCH_NAMES.includes(at as SearchName) || !SEARCH_FAULTS.includes(fault as SearchFault) || typeof times !== 'number') return json(400, { error: `{ "service": one of ${SEARCH_NAMES.join(', ')}, "fault": one of ${SEARCH_FAULTS.join(', ')}, "times": a number }` })
        web.searches.order(at as SearchName, fault as SearchFault, times)
        return json(200, { ordered: true })
      }
      case 'DELETE /_dev/faults':
        web.searches.settle()
        return json(200, { ordered: false })
      case 'GET /_dev': return { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }, body: pageOf(web, refused) }
      default: return json(404, { error: 'There is nothing at this address. GET /_dev says what there is.' })
    }
  }

  const server = createServer((request, response) => {
    void (async () => {
      const body = await textOf(request)
      if (body === null) return void response.writeHead(413, { connection: 'close' }).end()
      const headers = Object.fromEntries(Object.entries(request.headers).map(([name, value]) => [name, String(value)]))
      const asked = request.url ?? '/'
      // a program that uses it as its proxy writes the whole address of a page without encryption
      if (/^https?:\/\//i.test(asked)) {
        const { hostname, pathname, search } = new URL(asked)
        if (!isHere(hostname)) {
          refuse(hostname)
          return void response.writeHead(403).end('This proxy knows only the made-up web.')
        }
        web.seen.push({ method: request.method ?? 'GET', host: hostname, path: pathname + search, body })
        return void response.writeHead(301, { location: `https://${hostname}${pathname}${search}` }).end()
      }
      // no page of another address may order something here
      const isOrder = request.method !== 'GET' && asked.startsWith('/_dev')
      if (isOrder && request.method === 'POST' && headers['content-type']?.split(';')[0] !== 'application/json') return void response.writeHead(415).end()
      const given = await own(request.method ?? 'GET', asked, headers, body)
      response.writeHead(given.status, given.headers).end(given.body as string)
    })().catch((error: unknown) => {
      console.error('[fake-web]', error)
      if (!response.headersSent) response.writeHead(500).end()
    })
  })
  server.on('connect', (request, socket) => {
    const line = socket as Socket
    lines.add(line)
    line.on('close', () => lines.delete(line))
    line.on('error', () => line.destroy())
    const [host = '', at] = (request.url ?? '').toLowerCase().split(/:(?=\d+$)/) as [string, string?]
    if (!isHere(host) || host === 'inside.example.test' || at !== '443') {
      refuse(request.url ?? '')
      return void line.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
    }
    if (host === 'gone.example.test') return void line.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
    const onwards = connect(sites.port!, HOST, () => {
      line.write('HTTP/1.1 200 Connection established\r\n\r\n')
      line.pipe(onwards).pipe(line)
    })
    onwards.on('error', () => line.destroy())
    onwards.on('close', () => line.destroy())
    line.on('close', () => onwards.destroy())
  })
  try {
    await new Promise<void>((resolve, reject) => server.once('error', reject).listen(port, HOST, resolve))
  } catch (error) {
    await sites.stop(true)
    throw error
  }
  return {
    url: `http://${HOST}:${(server.address() as AddressInfo).port}`,
    web,
    refused,
    authority,
    async close() {
      for (const line of lines) line.destroy()
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      await sites.stop(true)
    },
  }
}

/** How often somebody reached, or wanted to reach, what no list of a test names. */
export const outsideOf = (seen: readonly SeenRequest[], refused: readonly string[]): number => seen.filter(({ host }) => host === OUTSIDE).length + refused.length

async function textOf(request: IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    size += (chunk as Buffer).length
    if (size > MOST_BODY) return null
    chunks.push(chunk as Buffer)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function pageOf(web: MadeUpWeb, refused: readonly string[]): string {
  const rows = (all: readonly string[][]): string => all.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join('')}</tr>`).join('')
  const code = (text: string): string => `<code>${escaped(text)}</code>`
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Made-up web</title><style>body{font:16px/1.5 system-ui;margin:2rem auto;max-width:60rem;padding:0 1rem}td{padding:.2rem .8rem .2rem 0;vertical-align:top;overflow-wrap:anywhere}</style></head><body>
<h1>Made-up web</h1><p>Sites that only this program has. Everything is made up, and nothing here reaches the internet. The sites are opened through this program as a proxy, with the authority of <a href="/_dev/authority">this certificate</a>.</p>
<h2>Searches</h2><table>${rows(SEARCH_NAMES.map((name) => [name, code(SEARCH_AT[name]), code(KEYS[name]), name in MODELS ? `with the model ${code(MODELS[name as keyof typeof MODELS])}` : '']))}</table>
<h2>Pages that a search finds</h2><table>${rows(listed().map(({ address, title }) => [escaped(title), code(address)]))}</table>
<h2>Asked last</h2><p>${web.seen.length} requests to sites and searches. Past the lists of the examples: ${outsideOf(web.seen, refused)}.</p><table>${rows([...web.seen].slice(-50).reverse().map(({ method, host, path }) => [method, code(host), code(path.slice(0, 200))]))}</table>
${refused.length === 0 ? '' : `<h2>Refused, because no such site is here</h2><table>${rows([...new Set(refused)].slice(-50).map((host) => [code(host)]))}</table>`}</body></html>`
}

/** `--port`, else the variable's, else 4158. */
export function parseArgs(argv: readonly string[], env: Readonly<Record<string, string | undefined>> = process.env): { port: number; keep: string | null } {
  let port = Number(env[PORT_VARIABLE] || FAKE_WEB_PORT)
  let keep: string | null = null
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--port') port = Number(argv[++i])
    else if (argv[i] === '--keep' && argv[i + 1]) keep = argv[++i]!
    else throw new Error(`unknown option ${String(argv[i]).slice(0, 40)}: the options are --port and --keep`)
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`--port ${port} is not a port number`)
  return { port, keep }
}

if (import.meta.main) {
  refuseOutsideDevelopment('fake-web')
  const { port, keep } = parseArgs(process.argv.slice(2))
  const web = await startFakeWeb({ port, ...(keep !== null && { authority: authorityIn(keep) }) })
  console.log(`[fake-web] listening on ${web.url}: the searches at /brave, /tavily, /anthropic and /openai, the sites through it as a proxy, and what was asked at ${web.url}/_dev`)
  const stop = () => void web.close().then(() => process.exit(0))
  // (the cast: the type settings that check this file know no signal names)
  const signals = process as unknown as { on(event: 'SIGINT' | 'SIGTERM', listener: () => void): void }
  signals.on('SIGINT', stop)
  signals.on('SIGTERM', stop)
}
