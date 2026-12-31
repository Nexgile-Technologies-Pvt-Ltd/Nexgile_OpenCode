/**
 * `webSecurity()`, the Vite plugin of the app page's policy and headers (WEB-10).
 *
 * - `vite build`: after the files are written, checks `dist/index.html` and the CSS files, hashes
 *   every inline `<script>` and writes `dist/_headers.json` (`security-headers.ts`). The build fails
 *   when `index.html` has an inline event handler attribute, a `javascript:` URL, an element that
 *   loads from another origin (a `<script src>`, a `<link rel="stylesheet">`, …) or a
 *   `<meta http-equiv="Content-Security-Policy">` (the policy is a header only, so `frame-ancestors`
 *   works), and when a CSS file loads from another origin (`url(https://…)`, `@import`).
 * - `vite` (dev server): every response that is not a platform path (`isPlatformPath`) gets the
 *   development policy, which adds `'unsafe-inline' 'unsafe-eval'` to `script-src` (React
 *   Refresh's inline preamble, HMR) and `ws:` to `connect-src`. It is never written to a file.
 * - `vite preview`: the headers of `dist/_headers.json`, as `web:serve` sends them.
 *
 * Environment (the bundle's own `NEXGILE_WEB_PUBLIC_*` values, so the policy and the code agree):
 *   NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN          the frames origin (WEB-13), default http://127.0.0.1:5181;
 *                                             an https one makes a production build (HSTS,
 *                                             upgrade-insecure-requests)
 *   NEXGILE_WEB_PUBLIC_SENTRY_DSN             adds its origin to connect-src, only when set
 *   NEXGILE_WEB_PUBLIC_OBJECT_STORAGE_ORIGIN  adds object storage to img-src and connect-src (WEB-14)
 *   NEXGILE_WEB_PUBLIC_PREVIEWS_ADDRESS       lets the names below it be shown in a frame: the editor of a workspace (SHW-6)
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Plugin } from 'vite'
import { isPlatformPath } from './dev-proxy'
import { devHeadersForPath, headersForPath, sentryOriginOf, webHeadersTable, webSecurityHeaders, type HeadersTable, type WebSecurityOptions } from './security-headers'

/** The frames origin when none is set (`src/host/frames.ts`'s `DEV_FRAMES_ORIGIN`). */
export const DEFAULT_FRAMES_ORIGIN = 'http://127.0.0.1:5181'

export const HEADERS_FILE = '_headers.json'

type Env = Record<string, string | undefined>

/** The policy options for this environment; `inlineScriptHashes` is filled in by the build. */
export function webSecurityOptionsFromEnv(env: Env, mode: { dev: boolean }): WebSecurityOptions {
  const framesOrigin = (env.NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN?.trim() || DEFAULT_FRAMES_ORIGIN).replace(/\/+$/, '')
  if (!/^https?:\/\/[^/\s"';]+$/.test(framesOrigin)) {
    // The bundle would fall back to the development origin (webFramesOrigin) and frames would never load
    throw new Error(`NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN: ${JSON.stringify(framesOrigin)} is not an origin (scheme, host and port only)`)
  }
  const objectStorageOrigin = env.NEXGILE_WEB_PUBLIC_OBJECT_STORAGE_ORIGIN?.trim().replace(/\/+$/, '') || undefined
  return {
    framesOrigin,
    inlineScriptHashes: [],
    sentryOrigin: sentryOriginOf(env.NEXGILE_WEB_PUBLIC_SENTRY_DSN),
    objectStorageOrigin,
    previewsAddress: env.NEXGILE_WEB_PUBLIC_PREVIEWS_ADDRESS?.trim().replace(/\/+$/, '') || undefined,
    production: framesOrigin.startsWith('https:'),
    dev: mode.dev,
  }
}

// --- index.html ------------------------------------------------------------------------------

const ATTRIBUTE = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
// A slash between attributes separates them as a blank does (`<svg/onload=x>`, the HTML tokenizer)
const TAG = /<([a-zA-Z][^\s/>]*)((?:[\s/]+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)[\s/]*>/g
const RAW_TEXT = /<(script|style)\b((?:[\s/]+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)[\s/]*>([\s\S]*?)<\/\1\s*>/gi

const decode = (value: string) =>
  value
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);?/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&colon;/gi, ':')
    .replace(/&tab;|&newline;/gi, '')
    .replace(/&amp;/gi, '&')

function attributesOf(source: string): Array<{ name: string; value: string }> {
  const found: Array<{ name: string; value: string }> = []
  for (const match of source.matchAll(ATTRIBUTE)) {
    found.push({ name: match[1]!.toLowerCase(), value: decode(match[2] ?? match[3] ?? match[4] ?? '') })
  }
  return found
}

/** A URL that leaves the page's origin: a scheme other than `data:`/`blob:`, or `//host`. */
export function isExternalUrl(value: string): boolean {
  const url = value.replace(/[\u0000- ]+/g, '')
  return /^\/\//.test(url) || (/^[a-z][a-z0-9+.-]*:/i.test(url) && !/^(data|blob):/i.test(url))
}

/** `javascript:` in any case, with blanks, entities or control characters in between. */
export function isScriptUrl(value: string): boolean {
  return /^javascript:/i.test(decode(value).replace(/[\u0000- ]+/g, ''))
}

const URL_ATTRIBUTES = new Set(['src', 'href', 'srcset', 'data', 'action', 'formaction', 'poster', 'background', 'xlink:href'])

export interface IndexHtmlReport {
  /** The text of each inline `<script>`, exactly as in the file (what the browser hashes). */
  inlineScripts: string[]
  /** Why the file may not be served under the policy; empty when it may. */
  problems: string[]
}

export function inspectIndexHtml(html: string): IndexHtmlReport {
  const withoutComments = html.replace(/<!--[\s\S]*?-->/g, '')
  const inlineScripts: string[] = []
  const problems: string[] = []

  // Raw text first: a script's or a style's text is not markup
  for (const match of withoutComments.matchAll(RAW_TEXT)) {
    const tag = match[1]!.toLowerCase()
    const attributes = attributesOf(match[2] ?? '')
    const text = match[3] ?? ''
    if (tag === 'script') {
      if (!attributes.some(attribute => attribute.name === 'src')) inlineScripts.push(text)
    } else {
      for (const url of cssExternalUrls(text)) problems.push(`an inline <style> loads ${url} from another origin`)
    }
  }
  const markup = withoutComments.replace(RAW_TEXT, (_whole, tag: string, attributes: string) => `<${tag}${attributes}></${tag}>`)

  for (const match of markup.matchAll(TAG)) {
    const tag = match[1]!.toLowerCase()
    for (const { name, value } of attributesOf(match[2] ?? '')) {
      if (/^on/.test(name)) problems.push(`<${tag} ${name}=…> is an inline event handler: the policy allows no inline script`)
      if (URL_ATTRIBUTES.has(name)) {
        if (isScriptUrl(value)) problems.push(`<${tag} ${name}="${value}"> is a javascript: URL`)
        else if (tag !== 'a' && value.split(',').some(part => isExternalUrl(part.trim()))) {
          problems.push(`<${tag} ${name}="${value}"> loads from another origin: the app page requests no third-party host`)
        }
      }
      if (tag === 'meta' && name === 'http-equiv' && /^\s*content-security-policy(-report-only)?\s*$/i.test(value)) {
        problems.push('<meta http-equiv="Content-Security-Policy"> in index.html: the policy is sent as a header only (frame-ancestors needs it)')
      }
      if (tag === 'meta' && name === 'http-equiv' && /^\s*refresh\s*$/i.test(value)) problems.push('<meta http-equiv="refresh"> in index.html')
      if (tag === 'base') problems.push('<base> in index.html: base-uri is \'none\'')
    }
  }
  return { inlineScripts, problems }
}

/** `'sha256-…'` sources of the inline scripts (the quotes are added by the policy builder). */
export function inlineScriptHashes(html: string): string[] {
  return [...new Set(inspectIndexHtml(html).inlineScripts.map(text => `sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}`))]
}

/** The `url(…)` and `@import` targets of a stylesheet that are on another origin. */
export function cssExternalUrls(css: string): string[] {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const found: string[] = []
  for (const match of withoutComments.matchAll(/url\(\s*(['"]?)([^'")]*)\1\s*\)/gi)) {
    if (isExternalUrl(match[2]!.trim())) found.push(match[2]!.trim())
  }
  for (const match of withoutComments.matchAll(/@import\s+(['"])([^'"]*)\1/gi)) {
    if (isExternalUrl(match[2]!.trim())) found.push(match[2]!.trim())
  }
  return found
}

// --- the plugin ------------------------------------------------------------------------------

export interface WebSecurityPluginOptions {
  /** The environment the policy is built from; Vite's resolved `NEXGILE_WEB_PUBLIC_*` values by default. */
  env?: Env
}

export function webSecurity(pluginOptions: WebSecurityPluginOptions = {}): Plugin {
  let env: Env = {}
  let outDir = 'dist'
  return {
    name: 'nexgile:web-security',
    configResolved(config) {
      // Vite's own NEXGILE_WEB_PUBLIC_* values (process environment and .env files): what the bundle reads
      env = pluginOptions.env ?? (config.env as Env)
      outDir = config.build.outDir
      // Fail at start on a bad value, in every command
      webSecurityOptionsFromEnv(env, { dev: config.command === 'serve' })
    },
    configureServer(server) {
      const headers = webSecurityHeaders(webSecurityOptionsFromEnv(env, { dev: true }))
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url ?? '/').split(/[?#]/)[0]!
        if (!isPlatformPath(pathname)) for (const [name, value] of Object.entries({ ...headers, ...devHeadersForPath(pathname) })) res.setHeader(name, value)
        next()
      })
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = join(outDir, HEADERS_FILE)
        const pathname = (req.url ?? '/').split(/[?#]/)[0]!
        if (!isPlatformPath(pathname) && existsSync(file)) {
          const table = JSON.parse(readFileSync(file, 'utf8')) as HeadersTable
          for (const [name, value] of Object.entries(headersForPath(table, pathname))) res.setHeader(name, value)
        }
        next()
      })
    },
    writeBundle(options, bundle) {
      const dir = options.dir ?? outDir
      const htmlAsset = bundle['index.html']
      const html = htmlAsset?.type === 'asset' ? String(htmlAsset.source) : readFileSync(join(dir, 'index.html'), 'utf8')
      const report = inspectIndexHtml(html)
      for (const item of Object.values(bundle)) {
        if (item.type !== 'asset' || !item.fileName.endsWith('.css')) continue
        for (const url of cssExternalUrls(String(item.source))) report.problems.push(`${item.fileName} loads ${url} from another origin`)
      }
      if (report.problems.length > 0) {
        this.error(`index.html and its stylesheets cannot be served under the app's policy (WEB-10):\n  ${report.problems.join('\n  ')}`)
      }
      const options_ = webSecurityOptionsFromEnv(env, { dev: false })
      options_.inlineScriptHashes = inlineScriptHashes(html)
      writeFileSync(join(dir, HEADERS_FILE), `${JSON.stringify(webHeadersTable(options_), null, 2)}\n`)
    },
  }
}
