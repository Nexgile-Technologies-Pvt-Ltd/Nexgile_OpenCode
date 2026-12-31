/**
 * The web app page's Content Security Policy and HTTP headers (WEB-10).
 *
 * One builder for every server the app runs behind: `csp-plugin.ts` writes the production set to
 * `dist/_headers.json` for the CDN (OPS-02) and for `web:serve` (`scripts/serve-dist.ts`), and sends
 * the development set from the Vite dev server. The development set (`dev: true`) is never written
 * to `_headers.json`.
 *
 * `_headers.json` maps a path pattern to headers. Every pattern that matches a path applies, in the
 * file's order, and a later pattern's value replaces an earlier one's for the same header name:
 * `/*` gives every response the document headers, and `/assets/*` then replaces `Cache-Control` for
 * the hashed files. The policy is on every response, so a worker loaded from `/assets/` gets it from
 * its own response (a worker's policy comes from its script's response, HTML standard "workers")
 * and a shell route served as `index.html` has it whatever the CDN's rewrite rules are.
 *
 * Only platform-api sets cookies: nothing here ever sets one.
 */

export interface WebSecurityOptions {
  /** NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN (WEB-13). */
  framesOrigin: string
  /** `'sha256-…'` of each inline `<script>` in the built index.html (quotes added here). */
  inlineScriptHashes: string[]
  /** Origin of NEXGILE_WEB_PUBLIC_SENTRY_DSN, only when it is set (WEB-01 step 8). */
  sentryOrigin?: string
  /**
   * NEXGILE_WEB_PUBLIC_OBJECT_STORAGE_ORIGIN, the same origin as PLT-17's
   * OBJECT_STORAGE_PUBLIC_ENDPOINT: signed uploads and previews of large files (WEB-14).
   */
  objectStorageOrigin?: string
  /**
   * NEXGILE_WEB_PUBLIC_PREVIEWS_ADDRESS, the same address as platform-api's PLATFORM_PREVIEWS_ADDRESS: the names below it may be shown inside the app. That
   * is the editor of a workspace (SHW-6), the only one of them that lets itself be framed.
   */
  previewsAddress?: string
  /** HSTS and upgrade-insecure-requests: only a build served over https. */
  production: boolean
  /** The Vite dev server's looser policy (React Refresh's inline preamble, HMR). */
  dev?: boolean
}

/**
 * Every powerful feature the app does not use is off; the ones it uses are for its own origin. The editor of a workspace (`previews`: SHW-6) copies, pastes
 * and fills the screen too: a frame gets what its page has only.
 */
export const webPermissionsPolicy = (previews?: string) => [
  'camera=()',
  'geolocation=()',
  'payment=()',
  'usb=()',
  'serial=()',
  'hid=()',
  'bluetooth=()',
  'midi=()',
  'display-capture=()',
  // Voice input (useVoiceDictation.ts), terminal paste (TerminalPanel.tsx), full screen (ArtifactView.tsx)
  'microphone=(self)',
  ...['clipboard-read', 'clipboard-write', 'fullscreen'].map(feature => `${feature}=(self${previews ? ` "${previews}"` : ''})`),
].join(', ')

export const HSTS = 'max-age=31536000; includeSubDomains'
export const DOCUMENT_CACHE_CONTROL = 'no-cache'
export const ASSET_CACHE_CONTROL = 'public, max-age=31536000, immutable'

/** The feedback button's files (BTN-2, build/feedback-button.ts), the only ones that other people's pages load. */
export const FEEDBACK_BUTTON_PATH = '/button/'
/**
 * Any page may load and read them, which its integrity check needs. They hold nothing but our script, and no cookie goes with
 * such a request. Each has its version in its name and never changes.
 */
export const FEEDBACK_BUTTON_HEADERS: Readonly<Record<string, string>> = {
  'Access-Control-Allow-Origin': '*',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'Cache-Control': ASSET_CACHE_CONTROL,
}

/**
 * EVR-3: the empty page inside the app whose worker runs the speech model (src/dictation/engine.ts), and the scripts of that worker. The policy isolates them
 * from other sites, for which Chrome and Edge let them share memory between processors; other browsers ignore it. The page holds no data.
 */
export const DICTATION_ENGINE_PAGE = '/dictation-engine.html'
const ISOLATED = { 'Document-Isolation-Policy': 'isolate-and-require-corp' }
export const DICTATION_ENGINE_HEADERS: Readonly<Record<string, string>> = {
  ...ISOLATED,
  'Content-Security-Policy': "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
  'X-Frame-Options': 'SAMEORIGIN',
}
/** The worker's own script, and the one that ONNX Runtime starts for each further processor. */
export const DICTATION_ENGINE_SCRIPTS = ['/assets/speech-model.worker-*', '/assets/ort-wasm-simd-threaded.asyncify-*'] as const

/** `sha256-…` → `'sha256-…'`; a value already quoted stays as it is. Anything else is refused. */
function hashSource(hash: string): string {
  const bare = hash.replace(/^'|'$/g, '')
  if (!/^sha(256|384|512)-[A-Za-z0-9+/]+={0,2}$/.test(bare)) throw new Error(`Not a CSP hash source: ${JSON.stringify(hash)}`)
  return `'${bare}'`
}

/** An `http(s)` origin with no path, or an error naming the option. */
function origin(value: string, name: string): string {
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new Error(`${name}: ${JSON.stringify(value)} is not an origin`)
  }
  if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || parsed.origin !== value.replace(/\/+$/, '')) {
    throw new Error(`${name}: ${JSON.stringify(value)} is not an origin (scheme, host and port only, such as https://frames.example.com)`)
  }
  return parsed.origin
}

/** Every name below the address of the previews, as a policy writes it: `https://*.previews.example.net`. */
function namesBelow(address: string): string {
  const { protocol, host } = new URL(origin(address, 'previewsAddress'))
  return `${protocol}//*.${host}`
}

/** The app page's policy, one directive per entry of step 2's table, joined with `; `. */
export function webContentSecurityPolicy(o: WebSecurityOptions): string {
  const frames = origin(o.framesOrigin, 'framesOrigin')
  const kit = `${frames}/kit/`
  const sentry = o.sentryOrigin ? origin(o.sentryOrigin, 'sentryOrigin') : undefined
  const objects = o.objectStorageOrigin ? origin(o.objectStorageOrigin, 'objectStorageOrigin') : undefined
  const previews = o.previewsAddress ? namesBelow(o.previewsAddress) : undefined

  // No inline script and no eval in a build: only the hashed theme script, and WebAssembly for
  // Shiki and Oniguruma as on the desktop. In development a hash would switch 'unsafe-inline' off
  // (CSP Level 2), so the development policy lists none.
  const script = o.dev
    ? ["'self'", "'unsafe-inline'", "'unsafe-eval'", "'wasm-unsafe-eval'"]
    : ["'self'", "'wasm-unsafe-eval'", ...o.inlineScriptHashes.map(hashSource)]
  // 'self' covers the same-origin API and gateway WebSocket (CSP Level 3 matches ws/wss to 'self');
  // HMR's socket is added in development for browsers that do not
  const connect = ["'self'", kit, ...(sentry ? [sentry] : []), ...(objects ? [objects] : []), ...(o.dev ? ['ws:'] : [])]

  const directives = [
    "default-src 'self'",
    `script-src ${script.join(' ')}`,
    // React style attributes and the loader's <style>; styles cannot run code. The kit's own font
    // stylesheets (Fraunces, IBM Plex: `ensureArtifactFonts`, ART-12), linked from the frames origin's
    // kit as the desktop links them from kit: (WEB-13); the path keeps out the frames' content
    `style-src 'self' 'unsafe-inline' ${kit}`,
    `img-src 'self' data: blob: https:${objects ? ` ${objects}` : ''}`,
    `font-src 'self' data: ${kit}`,
    `connect-src ${connect.join(' ')}`,
    // Videos of documents play from object storage (EDT-3): the app's read route answers with a
    // redirect to a signed URL there, as images do
    `media-src 'self' data: blob:${objects ? ` ${objects}` : ''}`,
    "worker-src 'self' blob:",
    // 'self': the page of the speech model (DICTATION_ENGINE_PAGE), the only one of ours that lets itself be framed
    `frame-src ${frames} 'self'${previews ? ` ${previews}` : ''}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ]
  if (o.production && !o.dev) directives.push('upgrade-insecure-requests')
  return directives.join('; ')
}

/** The headers every response of the app's origin gets (assets and documents). */
export function webCommonHeaders(o: Pick<WebSecurityOptions, 'production' | 'dev'>): Record<string, string> {
  return {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'same-origin',
    ...(o.production && !o.dev ? { 'Strict-Transport-Security': HSTS } : {}),
  }
}

/** The headers of `index.html` and every shell route (step 3), the common ones included. */
export function webSecurityHeaders(o: WebSecurityOptions): Record<string, string> {
  return {
    ...webCommonHeaders(o),
    'Content-Security-Policy': webContentSecurityPolicy(o),
    // A popup the app opens (WEB-02's sign-in flows) keeps its opener; `same-origin` would cut it
    'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
    'X-Frame-Options': 'DENY',
    'Permissions-Policy': webPermissionsPolicy(o.previewsAddress ? namesBelow(o.previewsAddress) : undefined),
    'Cache-Control': DOCUMENT_CACHE_CONTROL,
  }
}

/** Path pattern → headers, in order (see the file comment): what `_headers.json` holds. */
export type HeadersTable = Record<string, Record<string, string>>

/** The production table written to `dist/_headers.json`. */
export function webHeadersTable(o: WebSecurityOptions): HeadersTable {
  if (o.dev) throw new Error('The development policy is never written to _headers.json')
  return {
    '/*': webSecurityHeaders(o),
    '/assets/*': { 'Cache-Control': ASSET_CACHE_CONTROL },
    // an exact path or one `*` at the end: the CDNs of Azure and Google Cloud match nothing else (infra/tofu/modules/cdn-static-site)
    [`${FEEDBACK_BUTTON_PATH}*`]: FEEDBACK_BUTTON_HEADERS,
    [DICTATION_ENGINE_PAGE]: DICTATION_ENGINE_HEADERS,
    ...Object.fromEntries(DICTATION_ENGINE_SCRIPTS.map(pattern => [pattern, ISOLATED])),
  }
}

/** What the Vite dev server adds to a path's headers: there, scripts have the names of their files. */
export function devHeadersForPath(pathname: string): Record<string, string> {
  if (pathname === DICTATION_ENGINE_PAGE) return { ...DICTATION_ENGINE_HEADERS }
  return /speech-model\.worker|ort-wasm-simd-threaded/.test(pathname) ? { ...ISOLATED } : {}
}

/**
 * Whether a `_headers.json` pattern matches a path: `*` matches any run of characters (slashes
 * too), everything else is literal, and the whole path must match.
 */
export function headerPatternMatches(pattern: string, pathname: string): boolean {
  const source = pattern.split('*').map(part => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')
  return new RegExp(`^${source}$`).test(pathname)
}

/**
 * The headers a path gets from a table: every matching pattern in order, a later value replacing
 * an earlier one for the same name (names compared without case).
 */
export function headersForPath(table: HeadersTable, pathname: string): Record<string, string> {
  const merged = new Map<string, [string, string]>()
  for (const [pattern, headers] of Object.entries(table)) {
    if (!headerPatternMatches(pattern, pathname)) continue
    for (const [name, value] of Object.entries(headers)) merged.set(name.toLowerCase(), [name, value])
  }
  return Object.fromEntries([...merged.values()])
}

/** The origin of a Sentry DSN (`https://<key>@o1.ingest.sentry.io/2` → `https://o1.ingest.sentry.io`). */
export function sentryOriginOf(dsn: string | undefined): string | undefined {
  const value = dsn?.trim()
  if (!value) return undefined
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new Error('NEXGILE_WEB_PUBLIC_SENTRY_DSN is not a URL')
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('NEXGILE_WEB_PUBLIC_SENTRY_DSN is not an http(s) URL')
  return parsed.origin
}
