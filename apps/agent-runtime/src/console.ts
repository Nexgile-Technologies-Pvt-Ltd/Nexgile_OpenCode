/**
 * The Console (apps/agent-console): static files that the Runtime serves beside its routes. Its pages are made in the browser, so every
 * address of a page gets the same document. All files are read once at the start: a page and its code belong together,
 * also while somebody puts another version into the folder.
 */
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'

/** Where `vite build` writes it. In the image, the two apps lie beside each other as they do here. */
export const CONSOLE_FOLDER = resolve(import.meta.dir, '../../agent-console/dist')

/** The page loads nothing from another host, runs no script that is written into a document, and cannot be put into another page. */
export const CONSOLE_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  // a page that an agent has made beside a conversation: that answer has a policy of its own, with `sandbox` and without any address (docs/agents/sheets.md#pages)
  "frame-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "require-trusted-types-for 'script'",
  "trusted-types 'none'",
].join('; ')

const PAGE_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  // Asked for each time, so that a new version comes with the next page
  'cache-control': 'no-cache',
  'content-security-policy': CONSOLE_POLICY,
  'cross-origin-opener-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), display-capture=()',
}

const TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
}

interface ConsoleFile {
  bytes: Uint8Array<ArrayBuffer>
  /** Null when it does not become smaller. */
  zipped: Uint8Array<ArrayBuffer> | null
  type: string
  etag: string
}

export interface ConsoleFiles {
  /** Names the files of this build. A page that was opened with another one is old. */
  readonly build: string
  /** The answer to a `GET` below the address of the Runtime; null when the Console has none and wants none. */
  answer(request: Request, path: string): Response | null
}

const hash = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex')
const escaped = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')

function fileOf(bytes: Uint8Array<ArrayBuffer>, type: string): ConsoleFile {
  const zipped = Bun.gzipSync(bytes, { level: 9 })
  return { bytes, zipped: zipped.byteLength < bytes.byteLength * 0.95 ? zipped : null, type, etag: `"${hash(bytes).slice(0, 32)}"` }
}

/** Null when nobody built the Console. `basePath`: the path of the Runtime's address, `/agents`, or an empty text. */
export function openConsole(folder: string, options: { basePath: string; version: string }): ConsoleFiles | null {
  if (!existsSync(join(folder, 'index.html'))) return null
  const document = readFileSync(join(folder, 'index.html'), 'utf8')
  const files = new Map<string, ConsoleFile>()
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath, entry.name)
    const name = path.slice(resolve(folder).length).replaceAll('\\', '/')
    const type = TYPES[extname(name)]
    // What the browser never asks for, such as source maps, is not served
    if (type && name !== '/index.html') files.set(name, fileOf(new Uint8Array(readFileSync(path)), type))
  }
  const build = `${options.version}-${hash([document, ...[...files.keys()].sort()].join('\n')).slice(0, 12)}`
  const base = '<base href="/">'
  const meta = '<meta name="runtime-build" content="">'
  if (!document.includes(base) || !document.includes(meta)) throw new Error(`The document of the Console in ${folder} has no place for the address of the Runtime`)
  const page = fileOf(
    new TextEncoder().encode(document.replace(base, () => `<base href="${escaped(options.basePath)}/">`).replace(meta, () => `<meta name="runtime-build" content="${escaped(build)}">`)),
    TYPES['.html']!,
  )

  const send = (request: Request, { bytes, zipped, type, etag }: ConsoleFile, headers: Record<string, string>, status = 200): Response => {
    const zips = zipped !== null && /(?:^|,)\s*gzip\s*(?:,|;\s*q=(?!0(?:\.0*)?\s*(?:,|$))|$)/i.test(request.headers.get('accept-encoding') ?? '')
    const all = { 'content-type': type, etag: zips ? etag.replace(/"$/, '-gz"') : etag, vary: 'accept-encoding', ...headers }
    const known = request.headers.get('if-none-match')?.split(',').some((one) => one.trim().replace(/^W\//, '') === all.etag)
    if (known && status === 200) return new Response(null, { status: 304, headers: all })
    const body = zips ? zipped! : bytes
    return new Response(request.method === 'HEAD' ? null : body, { status, headers: { ...all, 'content-length': String(body.byteLength), ...(zips ? { 'content-encoding': 'gzip' } : {}) } })
  }

  return {
    build,
    answer(request, path) {
      const file = files.get(path)
      // The names in assets/ have the hash of their content in them
      if (file) return send(request, file, { 'cache-control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' })
      // A page of an older version asks for its code: an answer with a document would look like broken code
      if (/^\/(?:api|health|assets)(?:\/|$)/.test(path)) return null
      // `placeOf` in apps/agent-console/src/state/address.ts has the same five
      if (/^\/?$|^\/areas\/|^\/work(?:\/|$)|^\/answer\/|^\/signed-in$/.test(path)) return send(request, page, PAGE_HEADERS)
      // Somebody with a browser reads there that this page does not exist, and a program reads it as from every route
      return request.headers.get('accept')?.includes('text/html') ? send(request, page, PAGE_HEADERS, 404) : null
    },
  }
}
