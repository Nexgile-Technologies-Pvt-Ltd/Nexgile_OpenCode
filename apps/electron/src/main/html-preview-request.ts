/**
 * The `nexgile-preview:` protocol's answers (ART-05, #238), with no Electron import so they are
 * unit-tested under bun. `html-preview-protocol.ts` registers them.
 *
 * A page the agent wrote is previewed in a sandboxed frame whose `<base>` is
 * `nexgile-preview://<grant>/`, so its stylesheet, images, scripts and fonts load from the page's own
 * folder. A grant names one folder (`HtmlPreviewGrants.grant`, a random 32-hex token): a request is
 * answered only with a regular file inside that folder, found through its real path, so `..`, an
 * absolute path, an encoded separator or a link that leads out of the folder names nothing. Hidden
 * files and folders (`.env`, `.git/…`) are never served. GET and HEAD only; nothing is written.
 */
import { randomBytes } from 'node:crypto'
import { realpathSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { extname, isAbsolute, join, relative, sep } from 'node:path'

export const HTML_PREVIEW_SCHEME = 'nexgile-preview'

/** The largest file a preview loads (a page's video or image is far smaller). */
export const HTML_PREVIEW_MAX_FILE_BYTES = 50 * 1024 * 1024

/** How many folders stay granted; the oldest grant goes first. */
export const HTML_PREVIEW_MAX_GRANTS = 64

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.bmp': 'image/bmp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
}

export function htmlPreviewContentType(file: string): string {
  return TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream'
}

/** Whether `child` is `root` itself or inside it (both real paths). */
function inside(root: string, child: string): boolean {
  const rel = relative(root, child)
  return rel === '' || (!!rel && !rel.startsWith('..') && !isAbsolute(rel))
}

/** The folders previews may load from, by grant. One per folder, at most `HTML_PREVIEW_MAX_GRANTS`. */
export class HtmlPreviewGrants {
  private readonly byToken = new Map<string, string>()
  private readonly byFolder = new Map<string, string>()

  /** A grant for `folder` (an existing directory), the same one each time; throws for anything else. */
  grant(folder: string): string {
    if (typeof folder !== 'string' || !isAbsolute(folder)) throw new Error('A preview folder must be an absolute path')
    const root = realpathSync(folder)
    if (!statSync(root).isDirectory()) throw new Error(`${folder} is not a folder`)
    const known = this.byFolder.get(root)
    if (known) {
      // Most recently used last, so it is the last to go.
      this.byToken.delete(known)
      this.byToken.set(known, root)
      return known
    }
    const token = randomBytes(16).toString('hex')
    this.byToken.set(token, root)
    this.byFolder.set(root, token)
    while (this.byToken.size > HTML_PREVIEW_MAX_GRANTS) {
      const [oldest, oldestRoot] = this.byToken.entries().next().value as [string, string]
      this.byToken.delete(oldest)
      this.byFolder.delete(oldestRoot)
    }
    return token
  }

  rootOf(token: string): string | undefined {
    return this.byToken.get(token)
  }
}

/**
 * The file a request names inside its grant's folder (a real path), or why it names none.
 * `nexgile-preview://<grant>/css/site.css` → `<folder>/css/site.css`.
 */
export function resolveHtmlPreviewRequest(url: string, grants: HtmlPreviewGrants): { file: string } | { refused: string } {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return { refused: 'not an address' }
  }
  if (parsed.protocol !== `${HTML_PREVIEW_SCHEME}:`) return { refused: 'not a preview address' }
  const root = grants.rootOf(parsed.hostname)
  if (!root) return { refused: 'no such preview folder' }
  const segments: string[] = []
  for (const raw of parsed.pathname.split('/')) {
    if (!raw) continue
    let segment: string
    try {
      segment = decodeURIComponent(raw)
    } catch {
      return { refused: 'a badly encoded path' }
    }
    // The URL parser already folded `..`; an encoded one, a separator or a NUL is refused here.
    if (segment === '.' || segment === '..' || /[\\/\0]/.test(segment) || /^[A-Za-z]:/.test(segment)) {
      return { refused: 'a path that leaves the folder' }
    }
    if (segment.startsWith('.')) return { refused: 'a hidden file' }
    segments.push(segment)
  }
  if (segments.length === 0) return { refused: 'no file named' }
  let real: string
  try {
    real = realpathSync(join(root, ...segments))
  } catch {
    return { refused: 'no such file' }
  }
  if (!inside(root, real)) return { refused: 'a path that leaves the folder' }
  if (relative(root, real).split(sep).some(part => part.startsWith('.'))) return { refused: 'a hidden file' }
  return { file: real }
}

const HEADERS = {
  // The preview frame has its own opaque origin: fonts and module scripts need CORS.
  'Access-Control-Allow-Origin': '*',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
}

export interface HtmlPreviewLog {
  warn(message: string): void
}

export async function answerHtmlPreviewRequest(
  request: { url: string; method?: string },
  grants: HtmlPreviewGrants,
  log?: HtmlPreviewLog,
): Promise<Response> {
  if (request.method && request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Previews are read-only', { status: 405, headers: HEADERS })
  }
  const found = resolveHtmlPreviewRequest(request.url, grants)
  if ('refused' in found) {
    log?.warn(`[html-preview] refused ${request.url.slice(0, 200)}: ${found.refused}`)
    return new Response('Not found', { status: 404, headers: HEADERS })
  }
  let info
  try {
    info = statSync(found.file)
  } catch {
    return new Response('Not found', { status: 404, headers: HEADERS })
  }
  if (!info.isFile()) return new Response('Not found', { status: 404, headers: HEADERS })
  if (info.size > HTML_PREVIEW_MAX_FILE_BYTES) return new Response('Too large', { status: 413, headers: HEADERS })
  const headers = { ...HEADERS, 'Content-Type': htmlPreviewContentType(found.file), 'Content-Length': String(info.size) }
  if (request.method === 'HEAD') return new Response(null, { status: 200, headers })
  return new Response(new Uint8Array(await readFile(found.file)), { status: 200, headers })
}
