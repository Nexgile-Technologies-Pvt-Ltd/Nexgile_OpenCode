/**
 * The pages and files of Open in browser (`artifact-web-server.ts`), with no Electron import so it
 * is unit-tested under bun. Modelled on the Coding Agent's `WebUiServer` and
 * `artifactViewerServer` (AR-17):
 *
 *  - The link carries the token once (`/t/<token>/w/<workspace>/artifact/<id>[/<n>]`). It is traded
 *    for an HttpOnly, SameSite=Strict cookie and the page moves on to an address without it.
 *    Only as a page load, never as an image or a fetch, and not as a redirect: a SameSite=Strict
 *    cookie set in answer to a navigation another program started is not sent on its redirects.
 *  - Every other address needs the cookie, and is refused to requests another site or another
 *    port of this computer starts (`Sec-Fetch-Site`). A page opened from elsewhere asks again
 *    itself, same-origin, once.
 *  - The page runs only the app's own scripts (`/assets/`, from the renderer's build), and cannot
 *    be framed.
 *  - The kit (`/kit/<file>`) is the one exception: the creation's frame (sandboxed, an origin of
 *    its own) loads it without the cookie. It is the bundled, read-only libraries and fonts every
 *    page may name, checked against the kit's manifest (`answerKitRequest`), nothing of the person's.
 *  - The WebSocket must come from this very origin (`isArtifactWebUpgradeAllowed`).
 */

import * as crypto from 'node:crypto'
import { promises as fs } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { extname, join, normalize, sep } from 'node:path'
import {
  ARTIFACT_WEB_KIT_PATH,
  ARTIFACT_WEB_PAGE,
  ARTIFACT_WEB_PATH,
  ARTIFACT_WEB_SOCKET_PATH,
  artifactWebPagePath,
  parseArtifactWebSignIn,
} from '@nexgile/app-ui/shared/artifact-web'
import { artifactWindowQuery } from '@nexgile/app-ui/shared/artifact-window'

export interface ArtifactWebHttpOptions {
  /** The server's token: in the link once, in the cookie after that */
  token: string
  /** The cookie's name (`artifactWebCookieName(port)`), known once the server listens */
  cookieName(): string
  /** The renderer's build (`dist/renderer`): the page and its `/assets/` */
  rendererDir: string
  /** A workspace the app has: the link names one */
  hasWorkspace(workspaceId: string): boolean
  /** One kit file, as the app's `kit:` protocol answers it (`answerKitRequest`) */
  kit(file: string, method: string): Promise<Response>
  log?(line: string): void
}

/** Headers on everything the server sends (as the Coding Agent's `BASE_HEADERS`) */
export const ARTIFACT_WEB_BASE_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Resource-Policy': 'same-origin',
}

/**
 * The page's policy: the app's own scripts and styles, the creation's frames (which inherit it,
 * and add their own, `withArtifactFramePolicy`), the WebSocket back to this server, the fonts the
 * app uses. Nothing else from the network.
 */
export const ARTIFACT_WEB_PAGE_CSP = [
  "default-src 'self'",
  // Inline: a creation's own code runs in its srcdoc frame, which inherits this policy
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "img-src 'self' data: blob:",
  "font-src 'self' data: https://fonts.gstatic.com",
  "media-src 'self' data: blob:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "frame-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ')

/** The short pages the server answers itself (signing in, a refusal) */
const MESSAGE_PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'"

/** Marks the one same-origin retry of a page opened from elsewhere, so it never loops */
const AGAIN_PARAM = 'again'

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.txt': 'text/plain; charset=utf-8',
}

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!)
}

/** Whether `given` is the token, compared in constant time */
export function sameToken(given: string | undefined, token: string): boolean {
  if (!given) return false
  const a = Buffer.from(given)
  const b = Buffer.from(token)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

/** Cookie `name` of a `Cookie` header, decoded */
export function readCookie(header: string | null | undefined, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const index = part.indexOf('=')
    if (index > 0 && part.slice(0, index).trim() === name) {
      try {
        return decodeURIComponent(part.slice(index + 1).trim())
      } catch {
        return undefined
      }
    }
  }
  return undefined
}

/** A top-level page load: not an image, a script, a fetch or a frame. Old browsers say nothing, and pass. */
export function isPageNavigation(req: Pick<IncomingMessage, 'headers'>): boolean {
  const mode = req.headers['sec-fetch-mode']
  const dest = req.headers['sec-fetch-dest']
  return (mode === undefined || mode === 'navigate') && (dest === undefined || dest === 'document')
}

/**
 * What the person opened themselves (`none`), or this server's own page (`same-origin`). Another
 * site, and another port of this computer (`same-site`), is refused. Browsers too old to say are
 * let through; the cookie still applies to them.
 */
export function fromThisPage(req: Pick<IncomingMessage, 'headers'>): boolean {
  const site = req.headers['sec-fetch-site']
  return site === undefined || site === 'none' || site === 'same-origin'
}

/**
 * The WebSocket: only from a page on this very origin (browsers always send `Origin` on a
 * WebSocket handshake and never let a page set it; other localhost ports are "same-site", so
 * SameSite alone would let a dev server on :3000 in), on its one path, with the cookie.
 */
export function isArtifactWebUpgradeAllowed(req: Pick<IncomingMessage, 'headers' | 'url'>, cookieName: string, token: string): boolean {
  const path = (req.url ?? '').split('?')[0]
  if (path !== ARTIFACT_WEB_SOCKET_PATH) return false
  const origin = req.headers.origin
  if (!origin || !req.headers.host) return false
  let originHost: string
  try {
    const url = new URL(origin)
    if (url.protocol !== 'http:') return false
    originHost = url.host
  } catch {
    return false
  }
  if (originHost !== req.headers.host) return false
  const site = req.headers['sec-fetch-site']
  if (site !== undefined && site !== 'same-origin') return false
  return sameToken(readCookie(req.headers.cookie, cookieName), token)
}

export function continuePage(target: string, message: string): string {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${escapeHtml(target)}">
<title>${escapeHtml(message)}</title>
<style>
  body { font: 13px -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; background: #181818; color: #9d9d9d; margin: 0; display: grid; place-items: center; min-height: 100vh; }
  @media (prefers-color-scheme: light) { body { background: #f8f8f8; color: #616161; } }
</style></head>
<body><p><a href="${escapeHtml(target)}" style="color:inherit">${escapeHtml(message)}</a></p></body></html>`
}

export function messagePage(title: string, message: string): string {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  body { font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; background: #181818; color: #cccccc; margin: 0; display: grid; place-items: center; min-height: 100vh; }
  main { max-width: 32rem; padding: 2rem; }
  h1 { font-size: 1.1rem; font-weight: 600; margin: 0 0 .5rem; }
  @media (prefers-color-scheme: light) { body { background: #f8f8f8; color: #3b3b3b; } }
</style></head>
<body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p></main></body></html>`
}

const TEXT = {
  opening: 'Opening the creation…',
  notFound: ['Not found', 'There is nothing at this address.'],
  notAllowed: ['Not allowed', 'Only the Nexgile Code page itself can use this address.'],
  linkOnly: ['Not allowed', 'This link opens only as a page.'],
  expired: ['This link has expired', 'Open the creation in the browser again from Nexgile Code.'],
  noWorkspace: ['Not found', 'The workspace of this creation is not open in Nexgile Code.'],
  noPage: ['Not available', 'This build of Nexgile Code has no browser view. Build the app and open it again.'],
} as const

/** The server's answer to every request that is not the WebSocket. */
export function createArtifactWebHttpHandler(options: ArtifactWebHttpOptions): (req: IncomingMessage, res: ServerResponse) => void {
  const log = options.log ?? (() => {})
  const rendererDir = normalize(options.rendererDir)

  function send(res: ServerResponse, status: number, headers: Record<string, string>, body?: string | Uint8Array, head = false): void {
    res.writeHead(status, { ...ARTIFACT_WEB_BASE_HEADERS, 'Cache-Control': 'no-store', ...headers })
    res.end(head ? undefined : body)
  }

  function sendPage(res: ServerResponse, status: number, [title, message]: readonly [string, string], head = false): void {
    send(res, status, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': MESSAGE_PAGE_CSP }, messagePage(title, message), head)
  }

  function sendContinue(res: ServerResponse, target: string, extra: Record<string, string> = {}, head = false): void {
    send(res, 200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': MESSAGE_PAGE_CSP, ...extra }, continuePage(target, TEXT.opening), head)
  }

  function authorized(req: IncomingMessage): boolean {
    return sameToken(readCookie(req.headers.cookie, options.cookieName()), options.token)
  }

  async function serveFile(res: ServerResponse, file: string, headers: Record<string, string>, head: boolean): Promise<boolean> {
    try {
      const bytes = await fs.readFile(file)
      send(res, 200, { 'Content-Type': CONTENT_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', ...headers }, bytes, head)
      return true
    } catch {
      return false
    }
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const method = req.method ?? 'GET'
    const head = method === 'HEAD'

    if (method !== 'GET' && method !== 'HEAD') {
      sendPage(res, 405, TEXT.notFound)
      return
    }

    // The bundled kit, for the creation's frame (an origin of its own: no cookie comes with it)
    if (url.pathname.startsWith(ARTIFACT_WEB_KIT_PATH)) {
      const file = url.pathname.slice(ARTIFACT_WEB_KIT_PATH.length)
      const answer = await options.kit(file, method)
      const headers: Record<string, string> = {}
      answer.headers.forEach((value, key) => { headers[key] = value })
      res.writeHead(answer.status, { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache', ...headers, 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' })
      res.end(head ? undefined : new Uint8Array(await answer.arrayBuffer()))
      return
    }

    // The link: signs in, then on to the creation
    const signIn = url.pathname.startsWith('/t/') ? parseArtifactWebSignIn(url.pathname) : null
    if (url.pathname.startsWith('/t/')) {
      if (!signIn) {
        sendPage(res, 404, TEXT.notFound, head)
        return
      }
      if (!isPageNavigation(req)) {
        sendPage(res, 403, TEXT.linkOnly, head)
        return
      }
      if (!sameToken(signIn.token, options.token)) {
        sendPage(res, 401, TEXT.expired, head)
        return
      }
      if (!options.hasWorkspace(signIn.workspaceId)) {
        sendPage(res, 404, TEXT.noWorkspace, head)
        return
      }
      sendContinue(res, artifactWebPagePath(artifactWindowQuery(signIn.workspaceId, signIn.target)), {
        'Set-Cookie': `${options.cookieName()}=${encodeURIComponent(options.token)}; Path=/; HttpOnly; SameSite=Strict`,
      }, head)
      return
    }

    if (!fromThisPage(req)) {
      // Opened from somewhere else (another site's link, some of the browser's own UI): its
      // SameSite=Strict cookie did not come along, so the page asks again itself, once
      if (isPageNavigation(req) && url.pathname === ARTIFACT_WEB_PATH && !url.searchParams.has(AGAIN_PARAM)) {
        sendContinue(res, `${url.pathname}${url.search ? `${url.search}&` : '?'}${AGAIN_PARAM}=1`, {}, head)
        return
      }
      sendPage(res, 403, TEXT.notAllowed, head)
      return
    }

    if (!authorized(req)) {
      sendPage(res, 401, TEXT.expired, head)
      return
    }

    if (url.pathname === ARTIFACT_WEB_PATH) {
      const served = await serveFile(res, join(rendererDir, ARTIFACT_WEB_PAGE), { 'Content-Security-Policy': ARTIFACT_WEB_PAGE_CSP }, head)
      if (!served) sendPage(res, 503, TEXT.noPage, head)
      return
    }

    // The page's scripts, styles and fonts: files of the renderer's build under assets/, nothing else
    if (url.pathname.startsWith('/assets/')) {
      let relative: string
      try {
        relative = decodeURIComponent(url.pathname.slice(1))
      } catch {
        sendPage(res, 404, TEXT.notFound, head)
        return
      }
      const file = normalize(join(rendererDir, relative))
      if (!file.startsWith(join(rendererDir, 'assets') + sep) || relative.includes('\0')) {
        sendPage(res, 404, TEXT.notFound, head)
        return
      }
      // Hashed names: a file never changes under its name
      if (!(await serveFile(res, file, { 'Cache-Control': 'private, max-age=31536000, immutable' }, head))) sendPage(res, 404, TEXT.notFound, head)
      return
    }

    sendPage(res, 404, TEXT.notFound, head)
  }

  return (req, res) => {
    void handle(req, res).catch(error => {
      log(`[artifact-web] request failed: ${error instanceof Error ? error.message : String(error)}`)
      if (!res.headersSent) sendPage(res, 500, ['Not available', 'Something went wrong. Open the creation again from Nexgile Code.'])
      else res.end()
    })
  }
}
