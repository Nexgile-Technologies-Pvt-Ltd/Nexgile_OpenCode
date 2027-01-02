/**
 * `bun run web:serve` (WEB-10): the built web app as production serves it, with the headers of
 * `dist/_headers.json`, so the security tests and OPS-01's `bun run cloud:dev --web=dist` see what
 * the CDN sends (OPS-02).
 *
 *   the app origin (NEXGILE_WEB_PORT, 5180)
 *     platform paths (`isPlatformPath`: /api with its WebSocket, /mcp, the OAuth metadata
 *     documents)                 proxied to platform-api with Origin, Cookie and Sec-Fetch-*
 *                                unchanged; never the shell
 *     a file of apps/web/dist    the file, with the headers its path gets from _headers.json
 *     any other GET or HEAD      index.html (a shell route), with the same headers; a path with a
 *                                file extension or under /assets/ or /button/ that is not a file is a 404
 *   the frames origin (NEXGILE_FRAMES_PORT, 5181), when apps/web/dist-frames exists (WEB-13's
 *   build): its files with the headers of dist-frames/_headers.json, anything else a 404
 *
 *   NEXGILE_WEB_PORT            5180
 *   NEXGILE_FRAMES_PORT         5181
 *   NEXGILE_WEB_PLATFORM_URL    http://127.0.0.1:4100   platform-api, as the Vite config reads it
 *
 * `bun run web:serve --tests` serves `apps/web/dist-tests` in place of `dist`: the build for the browser tests
 * (`bun run web:build:tests`, build/guards.ts).
 *
 * Build files, the bundle report, source maps and dot files (but /.well-known/security.txt, as the
 * CDN) are never served. Nothing here sets a cookie: only platform-api does, through the proxy.
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import type { Server, ServerWebSocket } from 'bun'
import { isPlatformPath } from '../build/dev-proxy'
import { TESTS_DIST } from '../build/guards'
import { FEEDBACK_BUTTON_PATH, headersForPath, webCommonHeaders, type HeadersTable } from '../build/security-headers'

export const DIST_DIR = resolve(import.meta.dir, '..', 'dist')
export const DIST_FRAMES_DIR = resolve(import.meta.dir, '..', 'dist-frames')

/** Files of a build that are not part of the site. */
const NEVER_SERVED = new Set(['/_headers.json', '/bundle-report.json'])
/**
 * RFC 9116's file (OPS-05), the one dot path served, as the CDN serves it from the app's bucket (cdn-static-site's
 * `DOT_PATHS_SERVED`, launch check G06); the rest of /.well-known/ is platform-api's (`isPlatformPath`).
 */
export const DOT_PATHS_SERVED: ReadonlySet<string> = new Set(['/.well-known/security.txt'])

/** Request headers a proxy does not pass on (hop-by-hop, RFC 9110 §7.6.1), and Host (the upstream's own). */
const HOP_BY_HOP = ['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'te', 'trailer', 'upgrade', 'host', 'proxy-authorization', 'proxy-authenticate']

/** What the browser's WebSocket handshake carries that the gateway reads (PLT-08): passed as they came. */
const WEBSOCKET_PASSED = ['origin', 'cookie', 'user-agent', 'sec-fetch-site', 'sec-fetch-mode', 'sec-fetch-dest', 'sec-fetch-user', 'accept-language', 'x-request-id']

export interface StaticSite {
  dir: string
  table: HeadersTable
  /** Unknown paths that look like routes get `index.html` (the app); the frames site has none. */
  spaFallback: boolean
  /** Files with another text than on the disk, by their path: the names of an installation (infra/single-customer/names.ts). */
  texts?: ReadonlyMap<string, string>
}

export function loadSite(dir: string, spaFallback: boolean, texts?: ReadonlyMap<string, string>): StaticSite {
  const file = join(dir, '_headers.json')
  if (!existsSync(file)) throw new Error(`${file} is missing: run \`bun run web:build\` first`)
  return { dir: resolve(dir), table: JSON.parse(texts?.get(resolve(file)) ?? readFileSync(file, 'utf8')) as HeadersTable, spaFallback, ...(texts ? { texts } : {}) }
}

function plain(status: number, text: string, site: StaticSite, pathname: string, extra: Record<string, string> = {}): Response {
  return new Response(text, {
    status,
    headers: { ...headersForPath(site.table, pathname), 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache', ...extra },
  })
}

/** The file a decoded path names inside the site, or null when it is outside it or not allowed. */
export function siteFile(site: StaticSite, pathname: string): string | null {
  if (NEVER_SERVED.has(pathname) || pathname.endsWith('.map')) return null
  const segments = pathname.split('/')
  // No dot files or folders (.vite/manifest.json) but security.txt, no `..`, no backslash or NUL
  if ((!DOT_PATHS_SERVED.has(pathname) && segments.some(segment => segment.startsWith('.'))) || /[\\\0]/.test(pathname)) return null
  const file = resolve(site.dir, `.${pathname}`)
  if (file !== site.dir && !file.startsWith(site.dir + sep)) return null
  return file
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

/**
 * Whether the last part of a path names a file: letters and digits behind its last full stop. A link in a chat often takes the full stop of
 * the sentence along (`/o/acme/specs/SHOP.`): that is a page of the app, which finds the address that was meant (`src/shell/sent-link.ts`).
 */
export const namesFile = (pathname: string): boolean => /[^/]\.[A-Za-z0-9]+\/*$/.test(pathname)
/** The pages of an organisation. The build has nothing there, and a name that people gave may look like a file: `…/design/components/Basket.Service`. */
export const ORG_PAGES = '/o/'

/** The answer of the static part of a site to a GET or HEAD (or any other method). */
export function answerStatic(site: StaticSite, request: Request): Response {
  const url = new URL(request.url)
  const method = request.method.toUpperCase()
  let pathname: string
  try {
    pathname = decodeURIComponent(url.pathname)
  } catch {
    return plain(400, 'Bad request', site, '/')
  }
  if (method !== 'GET' && method !== 'HEAD') return plain(405, 'Read-only', site, url.pathname, { Allow: 'GET, HEAD' })

  const named = pathname === '/' ? (site.spaFallback ? '/index.html' : null) : pathname
  const file = named ? siteFile(site, named) : null
  let served: { file: string; headersPath: string } | null = file && isFile(file) ? { file, headersPath: url.pathname } : null
  if (!served) {
    // A shell route: a page of an organisation, or no file extension; not under /assets/ or /button/
    const route = site.spaFallback && (pathname.startsWith(ORG_PAGES) || !namesFile(pathname)) && !pathname.startsWith('/assets/') && !pathname.startsWith(FEEDBACK_BUTTON_PATH) && !pathname.split('/').some(segment => segment.startsWith('.'))
    if (!route) return plain(404, 'Not found', site, url.pathname)
    served = { file: join(site.dir, 'index.html'), headersPath: url.pathname }
  }
  const onDisk = Bun.file(served.file)
  const body = site.texts?.get(served.file) ?? onDisk
  const headers: Record<string, string> = {
    'Content-Type': onDisk.type || 'application/octet-stream',
    ...headersForPath(site.table, served.headersPath),
  }
  return new Response(method === 'HEAD' ? null : body, { status: 200, headers })
}

/** The platform's answer to an HTTP request, through the proxy (Origin, Cookie, Sec-Fetch-* as they came). */
export async function proxyHttp(request: Request, platformUrl: string): Promise<Response> {
  const url = new URL(request.url)
  const target = new URL(url.pathname + url.search, platformUrl)
  const headers = new Headers(request.headers)
  for (const name of HOP_BY_HOP) headers.delete(name)
  const method = request.method.toUpperCase()
  try {
    const upstream = await fetch(target, {
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' ? undefined : await request.arrayBuffer(),
      redirect: 'manual',
      // The body as platform-api sent it, encoded or not, with its own Content-Encoding
      decompress: false,
    } as RequestInit)
    const answer = new Headers(upstream.headers)
    for (const name of ['connection', 'keep-alive', 'transfer-encoding']) answer.delete(name)
    return new Response(method === 'HEAD' ? null : upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: answer })
  } catch (error) {
    // the page only says that it did not work: the reason is here
    console.error(`[serve-dist] ${method} ${url.pathname}: ${String(error)}`)
    return new Response(JSON.stringify({ error: { code: 'platform_unavailable', message: 'platform-api did not answer' } }), {
      status: 502,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
    })
  }
}

interface SocketData {
  upstream: WebSocket
  /** The browser's socket once its handshake is done; until then the upstream's messages wait in `pending`. */
  socket: ServerWebSocket<SocketData> | null
  pending: Array<string | ArrayBuffer>
  /** The upstream closed before the browser's socket opened. */
  closed: { code: number; reason: string } | null
}

/** A close code a server may send (1005, 1006 and 1015 are for reports only). */
export function sendableCode(code: number): number {
  if (code === 1000 || (code >= 3000 && code <= 4999)) return code
  if (code >= 1001 && code <= 1014 && ![1004, 1005, 1006].includes(code)) return code
  return 1011
}

/**
 * The status a refused upstream handshake answered, read from the message of Bun's WebSocket client
 * error ("… failed: Expected 101 status code: 401"); 502 when the platform gave none (unreachable).
 */
export function refusedHandshakeStatus(message: string | undefined): number {
  const status = Number(/Expected 101 status code: (\d{3})\b/.exec(message ?? '')?.[1])
  return status >= 400 && status <= 599 ? status : 502
}

/**
 * The WebSocket proxy: the upstream handshake first, and the browser's only once it succeeded, so
 * a refused upstream (PLT-08's Origin check) is a refused handshake here too, never an `open`. The
 * refusal keeps the platform's status (401, 403, 404, 409, 429), as the production edge passes it
 * on: a browser never sees it, but OPS-12's isolation cases and OPS-15's internal pass read it.
 */
async function proxyWebSocket(request: Request, server: Server<SocketData>, platformUrl: string): Promise<Response | undefined> {
  const url = new URL(request.url)
  const target = new URL(url.pathname + url.search, platformUrl)
  target.protocol = target.protocol === 'https:' ? 'wss:' : 'ws:'
  const headers: Record<string, string> = {}
  for (const name of WEBSOCKET_PASSED) {
    const value = request.headers.get(name)
    if (value !== null) headers[name] = value
  }
  const protocols = (request.headers.get('sec-websocket-protocol') ?? '').split(',').map(p => p.trim()).filter(Boolean)
  // Bun's client takes headers (Origin and Cookie included), unlike a browser's
  const upstream = new WebSocket(target.href, { headers, protocols } as unknown as string[])
  upstream.binaryType = 'arraybuffer'
  const data: SocketData = { upstream, socket: null, pending: [], closed: null }
  upstream.addEventListener('message', event => {
    const payload = event.data as string | ArrayBuffer
    if (data.socket) data.socket.send(payload)
    else data.pending.push(payload)
  })
  let refusal: string | undefined
  const opened = await new Promise<boolean>(settle => {
    upstream.addEventListener('open', () => settle(true), { once: true })
    upstream.addEventListener('error', event => {
      refusal = (event as ErrorEvent).message
      settle(false)
    }, { once: true })
    upstream.addEventListener('close', () => settle(false), { once: true })
  })
  if (!opened) {
    return new Response('The platform refused the WebSocket', { status: refusedHandshakeStatus(refusal), headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' } })
  }
  upstream.addEventListener('close', event => {
    if (data.socket) data.socket.close(sendableCode(event.code), event.reason)
    else data.closed = { code: event.code, reason: event.reason }
  })
  const upgraded = server.upgrade(request, { data, headers: upstream.protocol ? { 'Sec-WebSocket-Protocol': upstream.protocol } : undefined })
  if (!upgraded) {
    upstream.close(1011)
    return new Response('Upgrade failed', { status: 400 })
  }
  return undefined
}

const websocketHandlers = {
  open(ws: ServerWebSocket<SocketData>) {
    for (const message of ws.data.pending.splice(0)) ws.send(message)
    if (ws.data.closed) ws.close(sendableCode(ws.data.closed.code), ws.data.closed.reason)
    else ws.data.socket = ws
  },
  message(ws: ServerWebSocket<SocketData>, message: string | Buffer<ArrayBuffer>) {
    if (ws.data.upstream.readyState === WebSocket.OPEN) ws.data.upstream.send(message)
  },
  close(ws: ServerWebSocket<SocketData>, code: number, reason: string) {
    ws.data.socket = null
    const { upstream } = ws.data
    if (upstream.readyState !== WebSocket.OPEN && upstream.readyState !== WebSocket.CONNECTING) return
    // A client may close with 1000 or 3000 to 4999 only (WHATWG WebSockets); a browser's 1001 becomes 1000
    try {
      upstream.close(code === 1000 || (code >= 3000 && code <= 4999) ? code : 1000, reason)
    } catch {
      upstream.close()
    }
  },
}

export interface ServeDistOptions {
  distDir?: string
  /** The frames site; left out when the folder does not exist. */
  framesDir?: string | null
  platformUrl: string
  hostname?: string
  /** 0 picks a free port (tests). */
  port: number
  framesPort?: number
}

export interface ServeDist {
  url: string
  framesUrl: string | null
  stop(): Promise<void>
}

/** Seconds without data before the app origin's server ends a connection: Bun's most (the proxied event streams). */
export const SERVE_DIST_IDLE_TIMEOUT_S = 255

export function startServeDist(options: ServeDistOptions): ServeDist {
  const hostname = options.hostname ?? '127.0.0.1'
  const app = loadSite(options.distDir ?? DIST_DIR, true)
  const framesDir = options.framesDir === undefined ? DIST_FRAMES_DIR : options.framesDir
  const frames = framesDir && existsSync(join(framesDir, '_headers.json')) ? loadSite(framesDir, false) : null

  const server = Bun.serve<SocketData, never>({
    hostname,
    port: options.port,
    // Bun ends a connection after 10 s without data by default, which cut platform-api's event streams (notifications,
    // a project's events) in the middle of a quiet spell, and the browser logged ERR_INCOMPLETE_CHUNKED_ENCODING and
    // reconnected. Bun's longest, as platform-api allows (its idleTimeoutSeconds).
    idleTimeout: SERVE_DIST_IDLE_TIMEOUT_S,
    async fetch(request, srv) {
      const { pathname } = new URL(request.url)
      if (isPlatformPath(pathname)) {
        if (request.headers.get('upgrade')?.toLowerCase() === 'websocket') return proxyWebSocket(request, srv, options.platformUrl)
        return proxyHttp(request, options.platformUrl)
      }
      return answerStatic(app, request)
    },
    websocket: websocketHandlers,
    error() {
      return new Response('Internal error', { status: 500, headers: { ...webCommonHeaders({ production: false }), 'Content-Type': 'text/plain; charset=utf-8' } })
    },
  })
  const framesServer = frames
    ? Bun.serve({ hostname, port: options.framesPort ?? 0, fetch: request => answerStatic(frames, request) })
    : null
  return {
    url: `http://${hostname}:${server.port}`,
    framesUrl: framesServer ? `http://${hostname}:${framesServer.port}` : null,
    async stop() {
      server.stop(true)
      framesServer?.stop(true)
    },
  }
}

/** The frames origin a build's policy names in `frame-src` (to compare with the one served). */
export function builtFramesOrigin(table: HeadersTable): string | null {
  const csp = table['/*']?.['Content-Security-Policy'] ?? ''
  return /(?:^|;\s*)frame-src\s+([^\s;]+)/.exec(csp)?.[1] ?? null
}

/** The build to serve: `dist`, or with `--tests` the one for the browser tests. Throws with the command to run when it was not built yet. */
export function servedFolder(args: string[], app = resolve(DIST_DIR, '..')): { folder: string; distDir: string } {
  const isForTests = args.includes('--tests')
  const folder = isForTests ? TESTS_DIST : 'dist'
  const distDir = join(app, folder)
  if (!existsSync(distDir)) throw new Error(`apps/web/${folder} is missing: run \`bun run ${isForTests ? 'web:build:tests' : 'web:build'}\` first`)
  return { folder, distDir }
}

if (import.meta.main) {
  const port = Number(process.env.NEXGILE_WEB_PORT || 5180)
  const framesPort = Number(process.env.NEXGILE_FRAMES_PORT || 5181)
  const platformUrl = process.env.NEXGILE_WEB_PLATFORM_URL || 'http://127.0.0.1:4100'
  try {
    const { folder, distDir } = servedFolder(process.argv.slice(2))
    const built = builtFramesOrigin(loadSite(distDir, true).table)
    const served = `http://127.0.0.1:${framesPort}`
    if (existsSync(DIST_FRAMES_DIR) && built && built.startsWith('http://127.0.0.1:') && built !== served) {
      throw new Error(`apps/web/${folder} was built for the frames origin ${built}, and the frames are served on ${served}: build again with NEXGILE_FRAMES_PORT=${framesPort} (or NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN=${served})`)
    }
    const running = startServeDist({ port, framesPort, platformUrl, distDir })
    console.log(`✓ web:serve: ${running.url.replace('127.0.0.1', 'localhost')} (apps/web/${folder}, platform ${platformUrl})${running.framesUrl ? `, frames ${running.framesUrl} (apps/web/dist-frames)` : ', no frames site (apps/web/dist-frames is missing)'}`)
    const stop = () => void running.stop().then(() => process.exit(0))
    process.on('SIGINT', stop)
    process.on('SIGTERM', stop)
  } catch (error) {
    console.error(`✗ web:serve: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}
