// The Cloudflare Worker in front of a Nexgile site on Fly.io (ADR 0015): the web app's host, the frames' host, or every
// host of the preview addresses (SHW-1, docs/cloud/previews.md), which passes everything on to platform-api.
//
// It answers the build's files the way apps/web/scripts/serve-dist.ts serves them (web:serve) and the CloudFront
// Functions of infra/tofu/modules/cdn-static-site/aws did, with the headers of the build's own `_headers.json`
// (scripts/__tests__/cloudflare-site-worker.test.ts compares the three). On the app's host it also passes the API's
// paths to platform-api on Fly.io, never cached, with the edge secret platform-api asks for (PLATFORM_EDGE_SECRET)
// and the caller's address as Cloudflare saw it.
//
// Settings (wrangler.jsonc of each site):
//   SITE          "app", "frames" or "previews"
//   ASSETS        the build folder as scripts/deploy/cloudflare-assets.ts left it, `_headers.json` included: the
//                 Worker reads it and never serves it. A file over Cloudflare's 25 MiB for one asset is there as
//                 parts under `__parts/`, listed in `_parts.json`: the Worker answers its path with the parts one
//                 after another. The previews have none.
//   API_ORIGIN    the app's host and the previews: https://<app>.fly.dev
//   EDGE_SECRET   the same, a Worker secret: the value of platform-api's PLATFORM_EDGE_SECRET
//   API_LIMITER   the app's host only: a rate limit binding, one count per caller address, and one of their own for each
//                 session or token behind it: a company's people come from one address, and three hundred open tabs
//                 alone ask some 1,200 times a minute
//   ADDRESS_LIMITER  beside it, and for the previews: all of one address together, signed in or not, so that made-up
//                 sessions gain little

/** A table of the build: path pattern to header names and values (apps/web/build/security-headers.ts). */
export type HeadersTable = Record<string, Record<string, string>>

export interface Site {
  root: string
  fallback: string | null
  /** Response headers this host never sends, lower case. */
  removed: string[]
}

/** A file served from parts (`_parts.json`, written by scripts/deploy/cloudflare-assets.ts). */
export interface PartsEntry {
  size: number
  sha256: string
  type: string
  parts: string[]
}
export type PartsTable = Record<string, PartsEntry>

/** The part of Cloudflare's execution context the Worker uses. */
export interface Context {
  waitUntil(promise: Promise<unknown>): void
}

interface Limiter {
  limit(options: { key: string }): Promise<{ success: boolean }>
}

/** What Cloudflare gives the Worker (wrangler.jsonc). */
export interface Env {
  SITE: string
  /** The previews have none. */
  ASSETS?: { fetch(request: Request): Promise<Response> }
  API_ORIGIN?: string
  EDGE_SECRET?: string
  API_LIMITER?: Limiter
  ADDRESS_LIMITER?: Limiter
}

/** Of a site with files. */
type StaticEnv = Env & Required<Pick<Env, 'ASSETS'>>

export const SITES: Record<string, Site> = {
  // root: what `/` serves. fallback: what a shell route of the app (/o/<org>/...) serves; the frames have none.
  app: { root: '/index.html', fallback: '/index.html', removed: [] },
  // Nothing on the frames' origin ever sets a cookie (WEB-13).
  frames: { root: '/frame.html', fallback: null, removed: ['set-cookie'] },
}

export const EDGE_SECRET_HEADER = 'X-Nexgile-Edge-Secret'
/** The host that a visitor of a preview asked for: platform-api believes it together with the edge secret (SHW-1). */
export const PREVIEW_HOST_HEADER = 'X-Nexgile-Preview-Host'
/** OPS-13 step 5, as api-service's `edge` output gave it to the CDN on AWS: the largest request body, in bytes. */
export const MAX_BODY_BYTES = 50 * 1024 * 1024
const ASSET_CACHE_CONTROL = 'public, max-age=31536000, immutable'
const DOCUMENT_CACHE_CONTROL = 'no-cache'
const NEVER_SERVED = ['/_headers.json', '/_parts.json', '/bundle-report.json']
// The parts of a file over the asset limit: served as that file, never by their own names.
const PARTS_PREFIX = '/__parts/'
// RFC 9116's file is the one dot path the app's host serves from the build (launch check G06).
const DOT_PATHS_SERVED = ['/.well-known/security.txt']

/** `/api/*`, `/mcp` and `/.well-known/*` except security.txt go to platform-api (the CDN contract's api_routes). */
export function isApiPath(pathname: string): boolean {
  if (pathname === '/mcp' || pathname.startsWith('/api/')) return true
  return pathname.startsWith('/.well-known/') && !DOT_PATHS_SERVED.includes(pathname)
}

// web:serve's namesFile: letters and digits behind the last dot of the last segment, none for a leading dot alone. A link in a
// chat takes the full stop of its sentence along, and that is a page of the app.
function hasExtension(pathname: string): boolean {
  const segments = pathname.split('/').filter((s) => s !== '')
  const base = segments[segments.length - 1] ?? ''
  return base.lastIndexOf('.') > 0 && /\.[A-Za-z0-9]+$/.test(base)
}

/**
 * The build file a decoded path serves, or null for a 404 that no file can change: build files (`_headers.json`, the
 * bundle report, the parts of a large file), source maps, dot files and folders, and paths with a backslash or NUL
 * are never served, even if a deploy left one in the build.
 */
export function fileFor(site: Site, pathname: string): string | null {
  if (pathname === '/') return site.root
  const dotPath = pathname.split('/').some((s) => s.charAt(0) === '.')
  // A shell route (web:serve: a page of an organisation, whose last part may be a name like `Basket.Service`, or no extension; not under
  // /assets/ or /button/, no dot segment).
  if (site.fallback !== null && (pathname.startsWith('/o/') || !hasExtension(pathname)) && !pathname.startsWith('/assets/') && !pathname.startsWith('/button/') && !dotPath) return site.fallback
  if (NEVER_SERVED.includes(pathname) || pathname.startsWith(PARTS_PREFIX) || pathname.endsWith('.map') || /[\\\0]/.test(pathname)) return null
  if (dotPath && !DOT_PATHS_SERVED.includes(pathname)) return null
  return pathname
}

/** headerPatternMatches of apps/web/build/security-headers.ts: `*` is any run of characters, slashes too. */
export function matches(pattern: string, pathname: string): boolean {
  const parts = pattern.split('*')
  if (parts.length === 1) return pattern === pathname
  const first = parts[0] as string
  const last = parts[parts.length - 1] as string
  if (pathname.length < first.length + last.length) return false
  if (!pathname.startsWith(first) || !pathname.endsWith(last)) return false
  let at = first.length
  const end = pathname.length - last.length
  for (let i = 1; i < parts.length - 1; i++) {
    const part = parts[i] as string
    const found = pathname.indexOf(part, at)
    if (found < 0 || found + part.length > end) return false
    at = found + part.length
  }
  return true
}

/** headersForPath: every pattern that matches applies, in the file's order; a later value replaces an earlier one. */
export function headersFor(table: HeadersTable, pathname: string): [string, string][] {
  const merged = new Map<string, [string, string]>()
  for (const [pattern, headers] of Object.entries(table)) {
    if (!matches(pattern, pathname)) continue
    for (const [name, value] of Object.entries(headers)) merged.set(name.toLowerCase(), [name, String(value)])
  }
  return [...merged.values()]
}

// One reading per isolate: a deploy starts new isolates, so a table is never older than the files beside it.
let tablesOfIsolate: { headers: HeadersTable; parts: PartsTable } | null = null
async function tables(env: StaticEnv, origin: string): Promise<{ headers: HeadersTable; parts: PartsTable }> {
  if (tablesOfIsolate !== null) return tablesOfIsolate
  const [headersAnswer, partsAnswer] = await Promise.all([
    env.ASSETS.fetch(new Request(new URL('/_headers.json', origin).href)),
    env.ASSETS.fetch(new Request(new URL('/_parts.json', origin).href)),
  ])
  if (headersAnswer.status !== 200) throw new Error(`_headers.json is not in the build (status ${headersAnswer.status})`)
  const headers = (await headersAnswer.json()) as unknown
  if (headers === null || typeof headers !== 'object' || Array.isArray(headers)) throw new Error('_headers.json is not a table')
  // A build with no file over the limit has no _parts.json.
  let parts: unknown = {}
  if (partsAnswer.status === 200) parts = await partsAnswer.json()
  else if (partsAnswer.status !== 404) throw new Error(`_parts.json could not be read (status ${partsAnswer.status})`)
  if (parts === null || typeof parts !== 'object' || Array.isArray(parts)) throw new Error('_parts.json is not a table')
  for (const entry of Object.values(parts as PartsTable)) {
    const ok = entry !== null && typeof entry === 'object' && Number.isSafeInteger(entry.size) && /^[0-9a-f]{64}$/.test(entry.sha256) && typeof entry.type === 'string' &&
      Array.isArray(entry.parts) && entry.parts.length > 0 && entry.parts.every((part) => typeof part === 'string' && part.startsWith(PARTS_PREFIX))
    if (!ok) throw new Error('_parts.json has an entry that is not a file in parts')
  }
  tablesOfIsolate = { headers: headers as HeadersTable, parts: parts as PartsTable }
  return tablesOfIsolate
}

/** For tests: a new isolate. */
export function forgetHeadersTable(): void {
  tablesOfIsolate = null
}

/** Cloudflare's stream of a known length, which gives the answer its Content-Length; elsewhere (tests) a plain one. */
function passThrough(size: number): { readable: ReadableStream<Uint8Array>; writable: WritableStream<Uint8Array> } {
  const Fixed = (globalThis as { FixedLengthStream?: new (size: number) => { readable: ReadableStream<Uint8Array>; writable: WritableStream<Uint8Array> } }).FixedLengthStream
  return Fixed ? new Fixed(size) : new TransformStream<Uint8Array, Uint8Array>()
}

/** A file kept as parts: the parts one after another, piped by the runtime, with the file's own type and an ETag of its hash. */
async function serveParts(request: Request, env: StaticEnv, ctx: Context | undefined, origin: string, entry: PartsEntry, cacheControl: string): Promise<Response> {
  const method = request.method.toUpperCase()
  const etag = `"${entry.sha256.slice(0, 32)}"`
  const headers = new Headers({ 'Content-Type': entry.type, ETag: etag, 'Cache-Control': cacheControl })
  if (request.headers.get('If-None-Match') === etag) return new Response(null, { status: 304, headers })
  const part = (path: string) => env.ASSETS.fetch(new Request(new URL(path, origin).href))
  // The first part before the answer starts: a build without it is a 404, not half a file.
  const first = await part(entry.parts[0] as string)
  if (first.status !== 200 || first.body === null) return plain(404, 'Not found')
  if (method === 'HEAD') {
    await first.body.cancel()
    return new Response(null, { status: 200, headers })
  }
  const { readable, writable } = passThrough(entry.size)
  const pump = (async () => {
    try {
      await (first.body as ReadableStream<Uint8Array>).pipeTo(writable, { preventClose: true })
      for (const path of entry.parts.slice(1)) {
        const next = await part(path)
        if (next.status !== 200 || next.body === null) throw new Error('a part of the file is missing')
        await (next.body as ReadableStream<Uint8Array>).pipeTo(writable, { preventClose: true })
      }
      await writable.close()
    } catch (err) {
      // The reader gets an error, never a short file that looks whole.
      await writable.abort(err).catch(() => {})
    }
  })()
  ctx?.waitUntil(pump)
  return new Response(readable, { status: 200, headers })
}

function plain(status: number, text: string, headers: Record<string, string> = {}): Response {
  return new Response(`${text}\n`, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': DOCUMENT_CACHE_CONTROL, ...headers } })
}

function apiError(status: number, code: string, message: string, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ error: { code, message } }), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  })
}

async function serveStatic(request: Request, env: StaticEnv, ctx: Context | undefined, site: Site, url: URL): Promise<Response> {
  const method = request.method.toUpperCase()
  let table: HeadersTable
  let parts: PartsTable
  try {
    ;({ headers: table, parts } = await tables(env, url.origin))
  } catch {
    // Never a document without its security headers.
    return plain(503, 'The site is not ready')
  }
  const finish = (response: Response): Response => {
    for (const [name, value] of headersFor(table, url.pathname)) response.headers.set(name, value)
    for (const name of site.removed) response.headers.delete(name)
    // A refusal is never kept: the table gives /assets/* a year, which is for a file, not for a 404 in its place.
    if (response.status !== 200 && response.status !== 304) response.headers.set('Cache-Control', DOCUMENT_CACHE_CONTROL)
    return response
  }
  let pathname: string
  try {
    pathname = decodeURIComponent(url.pathname)
  } catch {
    return finish(plain(400, 'Bad request'))
  }
  if (method !== 'GET' && method !== 'HEAD') return finish(plain(405, 'Read-only', { Allow: 'GET, HEAD' }))
  const file = fileFor(site, pathname)
  if (file === null) return finish(plain(404, 'Not found'))
  const cacheControl = file.startsWith('/assets/') ? ASSET_CACHE_CONTROL : DOCUMENT_CACHE_CONTROL
  const inParts = Object.hasOwn(parts, file) ? parts[file] : undefined
  if (inParts) return finish(await serveParts(request, env, ctx, url.origin, inParts, cacheControl))

  const asked = new URL(url.origin)
  asked.pathname = file
  const conditional = new Headers()
  const etag = request.headers.get('If-None-Match')
  if (etag !== null) conditional.set('If-None-Match', etag)
  const found = await env.ASSETS.fetch(new Request(asked.href, { method, headers: conditional }))
  if (found.status !== 200 && found.status !== 304) return finish(plain(404, 'Not found'))

  const headers = new Headers()
  for (const name of ['Content-Type', 'ETag']) {
    const value = found.headers.get(name)
    if (value !== null) headers.set(name, value)
  }
  headers.set('Cache-Control', cacheControl)
  return finish(new Response(found.status === 304 || method === 'HEAD' ? null : found.body, { status: found.status, headers }))
}

/**
 * Whose count a request is: the session or the token it carries, hashed, within the caller's address; the address alone
 * without one, or while nothing counts all of an address together. platform-api alone knows whether it is a real one.
 */
async function countedAs(request: Request, caller: string, addressCounted: boolean): Promise<string> {
  const session = /(?:^|;\s*)__Host-nexgile_session=([^;]+)/.exec(request.headers.get('Cookie') ?? '')?.[1]
  const credential = session ?? request.headers.get('Authorization')
  if (!credential || !addressCounted) return caller
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(credential)))
  return `${caller}|${Array.from(hash.subarray(0, 16), (byte) => byte.toString(16).padStart(2, '0')).join('')}`
}

/** Everything of a preview's host goes to platform-api, whose door asks who it is, counts and limits (SHW-1). */
async function passToPreviews(request: Request, env: Env, url: URL): Promise<Response> {
  if (!env.EDGE_SECRET || !env.API_ORIGIN) return plain(503, 'The previews are not ready')
  const caller = request.headers.get('CF-Connecting-IP') ?? ''
  if (env.ADDRESS_LIMITER && caller !== '' && !(await env.ADDRESS_LIMITER.limit({ key: caller })).success) return plain(429, 'Too many requests. Try again in a minute.', { 'Retry-After': '60' })
  const upstream = new Request(new URL(url.pathname + url.search, env.API_ORIGIN).href, request)
  if (caller !== '') upstream.headers.set('X-Forwarded-For', caller)
  else upstream.headers.delete('X-Forwarded-For')
  upstream.headers.set(EDGE_SECRET_HEADER, env.EDGE_SECRET)
  upstream.headers.set(PREVIEW_HOST_HEADER, url.host)
  try {
    // Every preview has the same address behind the edge, so its cache would give the script of one app to another
    return await fetch(upstream, { cache: 'no-store' })
  } catch {
    return plain(502, 'The service could not be reached. Try again in a moment.')
  }
}

async function passToApi(request: Request, env: Env, url: URL): Promise<Response> {
  if (!env.EDGE_SECRET || !env.API_ORIGIN) return apiError(503, 'unavailable', 'The edge is not configured.')
  // Cloudflare sets CF-Connecting-IP itself: a caller cannot write it.
  const caller = request.headers.get('CF-Connecting-IP') ?? ''
  if (env.API_LIMITER && caller !== '') {
    const own = await env.API_LIMITER.limit({ key: await countedAs(request, caller, env.ADDRESS_LIMITER !== undefined) })
    const all = env.ADDRESS_LIMITER ? await env.ADDRESS_LIMITER.limit({ key: caller }) : own
    if (!own.success || !all.success) return apiError(429, 'rate_limited', 'Too many requests. Try again in a minute.', { 'Retry-After': '60' })
  }
  const length = Number(request.headers.get('Content-Length') ?? '0')
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) return apiError(413, 'payload_too_large', 'The request body is too large.')

  // The request as it came (method, body, Cookie, Origin, Sec-Fetch-*, a WebSocket upgrade), redirects not followed.
  const upstream = new Request(new URL(url.pathname + url.search, env.API_ORIGIN).href, request)
  // platform-api counts proxies from the right of X-Forwarded-For (PLATFORM_TRUST_PROXY_HOPS): what the caller wrote
  // there is dropped, and the one address Cloudflare saw takes its place.
  if (caller !== '') upstream.headers.set('X-Forwarded-For', caller)
  else upstream.headers.delete('X-Forwarded-For')
  upstream.headers.set(EDGE_SECRET_HEADER, env.EDGE_SECRET)
  // On this host it is always the platform itself, whatever a caller wrote
  upstream.headers.delete(PREVIEW_HOST_HEADER)
  try {
    return await fetch(upstream)
  } catch {
    // platform-api did not answer (a deploy, a stopped Machine): an error of the API's own shape, never the edge's page.
    return apiError(502, 'unavailable', 'The service could not be reached. Try again in a moment.')
  }
}

export default {
  async fetch(request: Request, env: Env, ctx?: Context): Promise<Response> {
    const site = SITES[env.SITE]
    if (!site && env.SITE !== 'previews') return plain(500, 'SITE is not set')
    const url = new URL(request.url)
    if (url.protocol === 'http:') {
      url.protocol = 'https:'
      return Response.redirect(url.toString(), 301)
    }
    if (!site) return passToPreviews(request, env, url)
    if (env.SITE === 'app' && isApiPath(url.pathname)) return passToApi(request, env, url)
    const { ASSETS } = env
    if (!ASSETS) return plain(500, 'ASSETS is not bound')
    return serveStatic(request, { ...env, ASSETS }, ctx, site, url)
  },
}
