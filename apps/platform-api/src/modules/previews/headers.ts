/**
 * What an app behind a preview address gets of a visitor's request, and what the visitor gets of its answer (SHW-1). The app runs as it does on its
 * developer's machine: it believes that it is asked at `http://localhost:<port>`, so that its checks of the host, its redirects and its cookies work
 * without a setting. The way in and out translates between that and the address.
 *
 * To the app:
 * - `Host` is `localhost:<port>` (the runner writes it). An `Origin` or `Referer` of the address becomes the one of the app.
 * - `X-Forwarded-Proto`, `-Host` and `-Port` say the address, for an app that builds links. They are left out of a request with an `Origin` header:
 *   there frameworks compare `Origin` with the host, and take the forwarded one when there is one.
 * - Never: our pass, whatever the visitor sent under `X-Nexgile-*`, `X-Forwarded-*` or the names of the servers between, and the visitor's network
 *   address. An app learns who somebody is only from `X-Nexgile-Visitor`, and only when that is switched on for the address.
 *
 * To the visitor:
 * - An address of the app in `Location` and a few other headers becomes the preview's.
 * - Cookies count for this address alone: a `Domain` is taken out, and none can replace our pass.
 * - What would work beyond this address is taken away: `Clear-Site-Data: "cookies"` empties the whole site, `Alt-Svc` and `Strict-Transport-Security`
 *   are not the app's to say.
 */
import { PREVIEW_CALL_TOKEN_HEADER, PREVIEW_CALL_WITHOUT_HEADER } from '@nexgile/platform-client/internal'

/** The signed name of the visitor (`visitor-token.ts`). */
export const VISITOR_HEADER = 'x-nexgile-visitor'
/** The address of the preview, for an app that wants to know that it is shown behind one. */
export const PREVIEW_HEADER = 'x-nexgile-preview-address'

/** Headers of one connection. */
const HOP = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'expect'])
/**
 * Of the servers between the visitor and us: the visitor's network address and place, and what they say to each other. Also what a company's own
 * front door says of whom it has let in, its name and its token: an installation for one customer may stand behind one.
 */
const BETWEEN = new Set(['host', 'content-length', 'forwarded', 'via', 'x-real-ip', 'x-client-ip', 'x-cluster-client-ip', 'true-client-ip', 'client-ip', 'cdn-loop', 'x-request-id', 'x-original-host', 'fly-client-ip', 'fly-region', 'fly-forwarded-port', 'fly-forwarded-proto', 'fly-forwarded-ssl', 'fly-request-id', 'fly-traceparent', 'fly-tracestate', 'x-amz-cf-id', 'x-amzn-trace-id', 'x-fd-healthprobe', 'fastly-client-ip', 'incap-client-ip', 'x-envoy-external-address', 'x-original-forwarded-for', 'x-originating-ip', 'x-appgw-trace-id', 'remote-user', 'x-goog-iap-jwt-assertion', 'traceparent', 'tracestate', 'baggage'])
const BEGIN = ['cf-', 'cloudfront-', 'x-azure-', 'x-nexgile-', 'x-forwarded-', 'x-remote-', 'x-amzn-oidc-', 'x-ms-client-principal', 'x-ms-token-', 'x-auth-request-', 'x-goog-authenticated-user-']
const isBetween = (name: string): boolean => HOP.has(name) || BETWEEN.has(name) || BEGIN.some((one) => name.startsWith(one))

/** Of a WebSocket's handshake: our own client writes these. */
const HANDSHAKE = new Set(['sec-websocket-key', 'sec-websocket-version', 'sec-websocket-extensions', 'sec-websocket-protocol', 'sec-websocket-accept'])

/** Headers that `fetch` adds by itself when they are not there; the runner takes them out again. */
const ADDED_BY_FETCH = ['accept', 'accept-encoding', 'user-agent'] as const

export interface AppRequest {
  /** The address: `https://brave-otter-41.previews.example.net`. */
  origin: string
  port: number
  /** The name of our cookie. */
  passCookie: string
  /** The token for the runner. */
  token: string
  visitor?: string
}

/** The cookies without ours; null: none is left. */
export function cookiesForApp(header: string | null, passCookie: string): string | null {
  const theirs = (header ?? '').split(';').map((one) => one.trim()).filter((one) => one !== '' && one.split('=')[0]!.trim() !== passCookie)
  return theirs.length > 0 ? theirs.join('; ') : null
}

export function toApp(from: Headers, of: AppRequest, kind: 'http' | 'socket'): Headers {
  const own = `http://localhost:${of.port}`
  const out = new Headers()
  for (const [name, value] of from) if (!isBetween(name) && !(kind === 'socket' && HANDSHAKE.has(name))) out.append(name, value)
  // Not every server can read a body whose length nobody told
  const length = from.get('content-length')
  if (kind === 'http' && length !== null && /^\d{1,15}$/.test(length)) out.set('content-length', length)
  const cookies = cookiesForApp(from.get('cookie'), of.passCookie)
  if (cookies === null) out.delete('cookie')
  else out.set('cookie', cookies)
  const origin = from.get('origin')
  if (origin === of.origin) out.set('origin', own)
  const referer = from.get('referer')
  if (referer !== null) {
    // Whoever sent them here, such as our own sign-in, is not the app's to know
    if (referer === of.origin || referer.startsWith(`${of.origin}/`)) out.set('referer', own + referer.slice(of.origin.length))
    else out.delete('referer')
  }
  if (origin === null) {
    const { protocol, host, port } = new URL(of.origin)
    out.set('x-forwarded-proto', protocol.slice(0, -1))
    out.set('x-forwarded-host', host)
    out.set('x-forwarded-port', port || (protocol === 'https:' ? '443' : '80'))
  }
  out.set(PREVIEW_HEADER, of.origin)
  if (of.visitor !== undefined) out.set(VISITOR_HEADER, of.visitor)
  out.set(PREVIEW_CALL_TOKEN_HEADER, of.token)
  const without = ADDED_BY_FETCH.filter((name) => !from.has(name))
  if (without.length > 0) out.set(PREVIEW_CALL_WITHOUT_HEADER, without.join(', '))
  // `fetch` would ask for a compression that the visitor did not ask for
  if (!from.has('accept-encoding') && kind === 'http') out.set('accept-encoding', 'identity')
  return out
}

const LOOPBACK = String.raw`(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|\[::\])`

/** The app's own address in a header's text becomes the preview's. */
export function addressesForVisitor(text: string, { origin, port }: Pick<AppRequest, 'origin' | 'port'>): string {
  const socketOrigin = origin.replace(/^http/, 'ws')
  return text
    .replace(new RegExp(`\\bhttps?://${LOOPBACK}:${port}(?![0-9])`, 'gi'), origin)
    .replace(new RegExp(`\\bwss?://${LOOPBACK}:${port}(?![0-9])`, 'gi'), socketOrigin)
}

/** An app that was told of the address by `X-Forwarded-Host` may write it with the wrong scheme. */
const sameHost = (text: string, origin: string): string => {
  const { host, protocol } = new URL(origin)
  return protocol === 'https:' && text.toLowerCase().startsWith(`http://${host}`) && !/[a-z0-9.:-]/i.test(text.charAt(`http://${host}`.length)) ? origin + text.slice(`http://${host}`.length) : text
}

const WITH_ADDRESSES = ['location', 'refresh', 'link', 'content-location', 'sourcemap', 'x-sourcemap', 'content-security-policy', 'content-security-policy-report-only', 'access-control-allow-origin', 'reporting-endpoints'] as const
const NOT_BACK = ['alt-svc', 'strict-transport-security', 'public-key-pins', 'nel', 'cdn-cache-control', 'cloudflare-cdn-cache-control', 'surrogate-control'] as const

/** One `Set-Cookie` of the app for the visitor; null: it is not given. */
export function cookieForVisitor(line: string, passCookie: string): string | null {
  // A cookie without a name comes back as its value alone: `=ours=x` would read as ours
  const name = line.replace(/^[\s=]+/, '').split(/[=;]/)[0]!.trim()
  // Our own name, with or without the prefix, is not the app's
  if (name === passCookie || name.replace(/^__Host-|^__Secure-/i, '') === passCookie.replace(/^__Host-/, '')) return null
  return line.split(';').filter((part, index) => index === 0 || !/^\s*domain\s*(?:=|$)/i.test(part)).join(';')
}

/** What an app may empty: what belongs to its own address, and not the cookies of the whole site, which our pass is one of. */
export function clearForVisitor(value: string): string | null {
  const kinds = [...value.matchAll(/"([^"]*)"/g)].map((match) => match[1]!.toLowerCase())
  const kept = new Set(kinds.flatMap((kind) => (kind === '*' ? ['cache', 'storage'] : kind === 'cookies' || kind === 'executioncontexts' || kind === 'clienthints' ? [] : [kind])))
  return kept.size > 0 ? [...kept].map((kind) => `"${kind}"`).join(', ') : null
}

export function toVisitor(from: Headers, of: Pick<AppRequest, 'origin' | 'port' | 'passCookie'>): Headers {
  const out = new Headers()
  for (const [name, value] of from) if (name !== 'set-cookie' && !HOP.has(name) && !name.startsWith('x-nexgile-') && !(NOT_BACK as readonly string[]).includes(name)) out.append(name, value)
  for (const name of WITH_ADDRESSES) {
    const value = out.get(name)
    if (value !== null) out.set(name, addressesForVisitor(name === 'location' ? sameHost(value, of.origin) : value, of))
  }
  const clear = out.get('clear-site-data')
  if (clear !== null) {
    const kept = clearForVisitor(clear)
    if (kept === null) out.delete('clear-site-data')
    else out.set('clear-site-data', kept)
  }
  for (const line of from.getSetCookie()) {
    const kept = cookieForVisitor(line, of.passCookie)
    if (kept !== null) out.append('set-cookie', kept)
  }
  // Two addresses never share a process or a `document.domain`, also while browsers count them as one site
  out.set('origin-agent-cluster', '?1')
  // It is for one person who signed in: nothing between keeps it
  out.set('cdn-cache-control', 'no-store')
  return out
}

/**
 * A request that a page of somewhere else sent with this browser's pass: another preview, our own site, any site. The browser says so itself. Only
 * following a link here is let through, which shows the page to the person and to nobody else.
 */
export function isFromElsewhere(request: Pick<Request, 'method' | 'headers'>, origin: string): boolean {
  const { headers, method } = request
  const from = headers.get('origin')
  if (from !== null && from !== origin) return true
  const site = headers.get('sec-fetch-site')
  if (site === null || site === 'same-origin' || site === 'none') return false
  const isLink = headers.get('sec-fetch-mode') === 'navigate' && headers.get('sec-fetch-dest') === 'document' && (method === 'GET' || method === 'HEAD')
  return !isLink
}
