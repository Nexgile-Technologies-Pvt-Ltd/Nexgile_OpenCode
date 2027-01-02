/**
 * The Console (apps/agent-console): static files that the Runtime serves beside its routes. Its pages are made in the browser, so every
 * address of a page gets the same document. All files are read once at the start: a page and its code belong together,
 * also while somebody puts another version into the folder.
 */
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import type { TalkSettings, WindowSettings } from '@nexgile/agent-spec/public-window'
import type { CodeFiles, ConsoleBuilds } from './console-builds.ts'

/** Where `vite build` writes it. In the image, the two apps lie beside each other as they do here. */
export const CONSOLE_FOLDER = resolve(import.meta.dir, '../../agent-console/dist')

/**
 * The page loads nothing from another host, runs no script that is written into a document but the one that its build has put there, by its sum
 * (`@nexgile/ui/first-files`), and cannot be put into another page.
 */
export const consolePolicy = (own: readonly string[] = []): string => [
  "default-src 'none'",
  `script-src ${["'self'", ...own].join(' ')}`,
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

/** The sums of the scripts in a document of the build, as a policy names them. */
const ownScripts = (document: string): string[] => [...document.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(([, lines]) => `'sha256-${createHash('sha256').update(lines!).digest('base64')}'`)

const PERMISSIONS = 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), display-capture=()'
const pageHeaders = (own: readonly string[]): Record<string, string> => ({
  'content-type': 'text/html; charset=utf-8',
  // Asked for each time, so that a new version comes with the next page
  'cache-control': 'no-cache',
  'content-security-policy': consolePolicy(own),
  'cross-origin-opener-policy': 'same-origin',
  'permissions-policy': PERMISSIONS,
})

/** The page on which people without an account talk (docs/agents/public-agents.md). A window of it may stand only in `site`, and only there the browser draws it. */
const talkHeaders = (site: string | null, own: readonly string[]): Record<string, string> => ({
  'content-type': 'text/html; charset=utf-8',
  // it says whether the agent is open at this moment
  'cache-control': 'no-store',
  'content-security-policy': [
    "default-src 'none'", `script-src ${["'self'", ...own].join(' ')}`, "style-src 'self'", 'img-src data:', "connect-src 'self'", "base-uri 'self'", "form-action 'none'", `frame-ancestors ${site ?? "'none'"}`,
    "require-trusted-types-for 'script'", "trusted-types 'none'",
  ].join('; '),
  'permissions-policy': PERMISSIONS,
  // people may find the page itself with a search engine, and never the window without its website around it
  'x-robots-tag': site === null ? 'all' : 'noindex',
  // a website that lets in nothing without this word can have the window too
  ...(site === null ? { 'cross-origin-opener-policy': 'same-origin' } : { 'cross-origin-embedder-policy': 'require-corp', 'cross-origin-resource-policy': 'cross-origin' }),
})
/** The line of script on a website. It is the same for everybody, and a browser asks again after a minute whether the agent is still open. */
const SCRIPT_HEADERS = {
  'cache-control': 'public, max-age=60, stale-while-revalidate=600, stale-if-error=86400',
  'cross-origin-resource-policy': 'cross-origin',
  'access-control-allow-origin': '*',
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

/** What people without an account open. */
export interface VisitorPages {
  /** `site`: the website around a window. */
  talk(request: Request, given: { settings: TalkSettings; language: string; title: string }): Response
  /** With the settings in it. */
  script(settings: WindowSettings): (request: Request) => Response
}

export interface ConsoleFiles {
  /** Null: this Console was built before there were such pages. */
  readonly visitors: VisitorPages | null
  /** Names the files of this build. A page that was opened with another one is old. */
  readonly build: string
  /** The files in `assets/`, for the programs of other versions beside this one. */
  readonly code: CodeFiles
  /** The answer to a `GET` below the address of the Runtime; null when the Console has none and wants none. */
  answer(request: Request, path: string): Response | null
  /** The answer to a `GET` for a file of the Console of another version (`console-builds.ts`); null when there is none. */
  answerOfOther(request: Request, path: string): Promise<Response | null>
}

const hash = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex')
const escaped = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')

function fileOf(bytes: Uint8Array<ArrayBuffer>, type: string): ConsoleFile {
  const zipped = Bun.gzipSync(bytes, { level: 9 })
  return { bytes, zipped: zipped.byteLength < bytes.byteLength * 0.95 ? zipped : null, type, etag: `"${hash(bytes).slice(0, 32)}"` }
}

const OF_VISITORS = ['/talk.html', '/window.js']
/** JSON that can stand in a script and in an attribute. */
const asJson = (value: unknown): string => JSON.stringify(value).replace(/[<\u2028\u2029]/g, (sign) => `\\u${sign.charCodeAt(0).toString(16).padStart(4, '0')}`)

/** Null when nobody built the Console. `basePath`: the path of the Runtime's address, `/agents`, or an empty text. */
export function openConsole(folder: string, options: { basePath: string; version: string; builds?: Pick<ConsoleBuilds, 'find'> | null }): ConsoleFiles | null {
  if (!existsSync(join(folder, 'index.html'))) return null
  const document = readFileSync(join(folder, 'index.html'), 'utf8')
  const files = new Map<string, ConsoleFile>()
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath, entry.name)
    const name = path.slice(resolve(folder).length).replaceAll('\\', '/')
    const type = TYPES[extname(name)]
    // What the browser never asks for, such as source maps, is not served
    if (type && ![...OF_VISITORS, '/index.html'].includes(name)) files.set(name, fileOf(new Uint8Array(readFileSync(path)), type))
  }
  const build = `${options.version}-${hash([document, ...[...files.keys()].sort()].join('\n')).slice(0, 12)}`
  const base = '<base href="/">'
  const meta = '<meta name="runtime-build" content="">'
  if (!document.includes(base) || !document.includes(meta)) throw new Error(`The document of the Console in ${folder} has no place for the address of the Runtime`)
  const page = fileOf(
    new TextEncoder().encode(document.replace(base, () => `<base href="${escaped(options.basePath)}/">`).replace(meta, () => `<meta name="runtime-build" content="${escaped(build)}">`)),
    TYPES['.html']!,
  )
  const headersOfPage = pageHeaders(ownScripts(document))

  const send = (request: Request, { bytes, zipped, type, etag }: ConsoleFile, headers: Record<string, string>, status = 200): Response => {
    const zips = zipped !== null && /(?:^|,)\s*gzip\s*(?:,|;\s*q=(?!0(?:\.0*)?\s*(?:,|$))|$)/i.test(request.headers.get('accept-encoding') ?? '')
    const all = { 'content-type': type, etag: zips ? etag.replace(/"$/, '-gz"') : etag, vary: 'accept-encoding', ...headers }
    const known = request.headers.get('if-none-match')?.split(',').some((one) => one.trim().replace(/^W\//, '') === all.etag)
    if (known && status === 200) return new Response(null, { status: 304, headers: all })
    const body = zips ? zipped! : bytes
    return new Response(request.method === 'HEAD' ? null : body, { status, headers: { ...all, 'content-length': String(body.byteLength), ...(zips ? { 'content-encoding': 'gzip' } : {}) } })
  }

  const [talkPage, script] = OF_VISITORS.map((name) => (existsSync(join(folder, name)) ? readFileSync(join(folder, name), 'utf8') : null))
  const [settingsOfTalk, titleOfTalk, languageOfTalk] = ['<meta name="talk" content="">', '<title>Talk</title>', '<html lang="en">']
  if (talkPage && ![base, settingsOfTalk, titleOfTalk, languageOfTalk].every((place) => talkPage.includes(place))) throw new Error(`The page of the talk in ${folder} has no place for what the Runtime writes into it`)
  // of the file, and not of what an area has written into it
  const ownOfTalk = ownScripts(talkPage ?? '')
  const visitors: VisitorPages | null = talkPage && script ? {
    talk(request, { settings, language, title }) {
      const html = talkPage.replace(base, () => `<base href="${escaped(options.basePath)}/">`).replace(settingsOfTalk, () => `<meta name="talk" content="${escaped(asJson(settings))}">`)
        .replace(titleOfTalk, () => `<title>${escaped(title)}</title>`).replace(languageOfTalk, () => `<html lang="${language}">`)
      return new Response(request.method === 'HEAD' ? null : html, { headers: talkHeaders(settings.site, ownOfTalk) })
    },
    script(settings) {
      const file = fileOf(new TextEncoder().encode(script.replace('WINDOW_SETTINGS', () => asJson(settings))), TYPES['.js']!)
      return (request) => send(request, file, SCRIPT_HEADERS)
    },
  } : null

  // the names in assets/ have a hash of their content in them
  const forEver = { 'cache-control': 'public, max-age=31536000, immutable' }
  const code = new Map([...files].filter(([name]) => name.startsWith('/assets/')).map(([name, { bytes, zipped, type, etag }]) => [name, { type, etag, bytes: zipped ?? bytes, isZipped: zipped !== null }]))

  return {
    build,
    code,
    visitors,
    async answerOfOther(request, path) {
      const file = (await options.builds?.find(path)) ?? null
      return file && send(request, { type: file.type, etag: file.etag, ...(file.isZipped ? { bytes: Bun.gunzipSync(file.bytes), zipped: file.bytes } : { bytes: file.bytes, zipped: null }) }, forEver)
    },
    answer(request, path) {
      const file = files.get(path)
      if (file) return send(request, file, path.startsWith('/assets/') ? forEver : { 'cache-control': 'no-cache' })
      // A page of an older version asks for its code: an answer with a document would look like broken code
      if (/^\/(?:api|health|assets)(?:\/|$)/.test(path)) return null
      // `placeOf` in apps/agent-console/src/state/address.ts has the same five
      if (/^\/?$|^\/areas\/|^\/work(?:\/|$)|^\/answer\/|^\/signed-in$/.test(path)) return send(request, page, headersOfPage)
      // Somebody with a browser reads there that this page does not exist, and a program reads it as from every route
      return request.headers.get('accept')?.includes('text/html') ? send(request, page, headersOfPage, 404) : null
    },
  }
}
