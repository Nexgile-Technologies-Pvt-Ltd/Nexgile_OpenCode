/**
 * An HTML page with its own files put inside it (WEB-09 step 6), for hosts that cannot serve the
 * page's folder to its frame. The desktop app answers a preview's relative files through a
 * read-only folder grant (`nexgile-preview://<grant>/`, ART-05). A browser has no such scheme: the
 * page is drawn on the frames origin (WEB-13) with no network, so its stylesheets, scripts, images,
 * media and fonts are read through the host and written into the page itself, as `<style>`,
 * inline `<script>` and `data:` URLs.
 *
 * Only relative references are followed, and they are refused by their spelling, as the desktop
 * grant refuses them: absolute paths and URLs, anything resolving above the page's folder (also
 * when spelled `%2e%2e` or with Windows separators), and any path part starting with `.` (hidden
 * files, `.env`). A module script's own `import` of another file is not rewritten (a page drawn
 * from one document cannot hold several modules); it is listed as skipped instead. Everything
 * skipped is listed with its reason, and its reference is taken out so the frame asks for nothing.
 *
 * Limits: no file over `fileBytes`, and no more than `totalBytes` read for one page
 * (`previewAssetBudget`), so the page still fits one frame document (`MAX_FRAME_HTML_LENGTH`).
 * Sizes are asked first, all at once, and the budget is shared out in document order, so the same
 * page always skips the same files; the bytes are then read in parallel.
 *
 * Browser only: the page is parsed with `DOMParser` (an inert document, so none of its scripts run
 * and none of its images load while it is rewritten).
 */
import { MAX_FRAME_HTML_LENGTH } from '@nexgile/shared/artifacts/frame-protocol'

/** Why a reference of the page was not put into it. */
export type PreviewSkipReason = 'outside_folder' | 'hidden' | 'missing' | 'too_large' | 'module_import'

export interface PreviewAssetSkip {
  /** The reference as the page (or its stylesheet or script) spells it. */
  ref: string
  reason: PreviewSkipReason
}

/** How the page's files are read: paths are absolute, in the page's folder. */
export interface PreviewAssetReader {
  /** The size in bytes of the regular file at `path`, or null when there is none (missing, a folder, refused). */
  size(path: string): Promise<number | null>
  /** The file's bytes, or null when it is gone. May throw an error whose `code` is `file_too_large`. */
  read(path: string): Promise<Uint8Array | null>
}

export interface PreviewAssetLimits {
  /** At most this many bytes read for the whole page. */
  totalBytes: number
  /** No single file larger than this. */
  fileBytes: number
}

export interface InlinedPreview {
  /** The page with its files inside it (the page as given when there was nothing to put in). */
  html: string
  /** How many references now carry their file. */
  inlined: number
  /** Each reference left out, once per spelling and reason, in document order. */
  skipped: PreviewAssetSkip[]
}

/** The most a preview reads for its files: WEB-13's frame document limit. */
export const PREVIEW_ASSETS_TOTAL_BYTES = 20 * 1024 * 1024

/** How deep stylesheets may `@import` each other. */
const MAX_IMPORT_DEPTH = 8

/** How many sizes or reads are asked at once. */
const CONCURRENCY = 8

/** Room kept in the frame document for what `prepareHtmlPreview` adds (policy, base, scripts). */
const FRAME_HEADROOM = 64 * 1024

/**
 * The bytes a page of `pageLength` characters may read so that, written as base64 (4 characters
 * for 3 bytes), the result still fits a frame document of `frameLength` characters.
 */
export function previewAssetBudget(pageLength: number, frameLength: number = MAX_FRAME_HTML_LENGTH): number {
  const room = Math.max(0, frameLength - pageLength - FRAME_HEADROOM)
  return Math.min(PREVIEW_ASSETS_TOTAL_BYTES, Math.floor((room * 3) / 4))
}

// ---------------------------------------------------------------------------------------------
// References
// ---------------------------------------------------------------------------------------------

/** What a reference is to the preview. */
export type PreviewRef =
  /** Not a file of the folder, and nothing to read: `data:`, `blob:`, `about:`, `kit:`, `#part`, empty. */
  | { kind: 'keep' }
  | { kind: 'skip'; reason: 'outside_folder' | 'hidden' | 'missing' }
  /** A file of the page's folder: its path in the folder, parts joined with `/`. */
  | { kind: 'file'; path: string }

/** Schemes whose URLs stay as they are: they read nothing from the folder or the network. */
const KEPT_SCHEMES = new Set(['data', 'blob', 'about', 'kit', 'mailto', 'tel', 'javascript'])

/** Decode each run of `%XX` that is valid UTF-8; anything else stays as written (as a browser does). */
function percentDecode(value: string): string {
  return value.replace(/(?:%[0-9a-fA-F]{2})+/g, run => {
    try {
      return decodeURIComponent(run)
    } catch {
      return run
    }
  })
}

/**
 * Where `ref` points, from the folder part `dir` (`''` for the page's own folder, else parts joined
 * with `/`). Refused by spelling: absolute (`/x`, `\\server`, `C:\x`, any URL with a scheme other
 * than the kept ones), above the page's folder after `.`/`..` and percent-decoding (`%2e%2e`,
 * `..\x`, `%2f`), and hidden (any part of the result starting with `.`).
 */
export function resolvePreviewRef(ref: string, dir = ''): PreviewRef {
  // The URL parser drops tabs and newlines anywhere, and spaces at either end
  const value = ref.replace(/[\t\n\r]/g, '').trim()
  if (value === '' || value.startsWith('#')) return { kind: 'keep' }
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(value)
  if (scheme) return KEPT_SCHEMES.has(scheme[1]!.toLowerCase()) ? { kind: 'keep' } : { kind: 'skip', reason: 'outside_folder' }
  if (/^[\\/]/.test(value)) return { kind: 'skip', reason: 'outside_folder' }

  const decoded = percentDecode(value.split(/[?#]/)[0]!)
  if (decoded.includes('\0')) return { kind: 'skip', reason: 'missing' }
  if (/^[\\/]/.test(decoded) || /^[a-zA-Z]:/.test(decoded)) return { kind: 'skip', reason: 'outside_folder' }

  const parts = dir ? dir.split('/') : []
  for (const part of decoded.split(/[\\/]/)) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (parts.length === 0) return { kind: 'skip', reason: 'outside_folder' }
      parts.pop()
      continue
    }
    parts.push(part)
  }
  if (parts.length === 0) return { kind: 'skip', reason: 'missing' }
  if (parts.some(part => part.startsWith('.'))) return { kind: 'skip', reason: 'hidden' }
  return { kind: 'file', path: parts.join('/') }
}

/** The folder part of a file's path in the folder (`'css'` for `css/site.css`, `''` for `site.css`). */
export function previewDirOf(path: string): string {
  const at = path.lastIndexOf('/')
  return at < 0 ? '' : path.slice(0, at)
}

/** The absolute path of `path` (in the folder) inside `folder`, with the folder's own separator. */
export function joinPreviewPath(folder: string, path: string): string {
  const separator = folder.includes('/') || !folder.includes('\\') ? '/' : '\\'
  const base = folder.replace(/[\\/]+$/, '')
  return `${base}${separator}${path.split('/').join(separator)}`
}

// ---------------------------------------------------------------------------------------------
// Types and data URLs
// ---------------------------------------------------------------------------------------------

const MIME_TYPES: Record<string, string> = {
  apng: 'image/apng',
  avif: 'image/avif',
  bmp: 'image/bmp',
  css: 'text/css',
  cur: 'image/x-icon',
  eot: 'application/vnd.ms-fontobject',
  flac: 'audio/flac',
  gif: 'image/gif',
  ico: 'image/x-icon',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  js: 'text/javascript',
  json: 'application/json',
  m4a: 'audio/mp4',
  mjs: 'text/javascript',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
  oga: 'audio/ogg',
  ogg: 'audio/ogg',
  ogv: 'video/ogg',
  opus: 'audio/ogg',
  otf: 'font/otf',
  png: 'image/png',
  svg: 'image/svg+xml',
  ttf: 'font/ttf',
  txt: 'text/plain',
  vtt: 'text/vtt',
  wav: 'audio/wav',
  weba: 'audio/webm',
  webm: 'video/webm',
  webp: 'image/webp',
  woff: 'font/woff',
  woff2: 'font/woff2',
}

/** The media type of a file from its extension (`application/octet-stream` when unknown). */
export function previewMimeType(path: string): string {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase()
  return (ext && MIME_TYPES[ext]) || 'application/octet-stream'
}

function base64Of(bytes: Uint8Array): string {
  let binary = ''
  const CHUNK = 0x8000
  for (let at = 0; at < bytes.length; at += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(at, at + CHUNK))
  }
  return btoa(binary)
}

function dataUrlOf(path: string, bytes: Uint8Array): string {
  return `data:${previewMimeType(path)};base64,${base64Of(bytes)}`
}

const utf8 = new TextDecoder('utf-8')

function textOf(bytes: Uint8Array): string {
  // A BOM would otherwise land in the middle of the page
  return utf8.decode(bytes).replace(/^\uFEFF/, '')
}

// ---------------------------------------------------------------------------------------------
// srcset and module imports
// ---------------------------------------------------------------------------------------------

export interface SrcsetCandidate {
  url: string
  /** `2x`, `600w`, or `''`. */
  descriptor: string
}

/** A `srcset` value's candidates, split the way the HTML spec does (URLs may hold commas, as `data:` ones do). */
export function parseSrcset(value: string): SrcsetCandidate[] {
  const candidates: SrcsetCandidate[] = []
  let at = 0
  const isSpace = (char: string | undefined) => char === ' ' || char === '\t' || char === '\n' || char === '\r' || char === '\f'
  while (at < value.length) {
    while (at < value.length && (isSpace(value[at]) || value[at] === ',')) at++
    if (at >= value.length) break
    const start = at
    while (at < value.length && !isSpace(value[at])) at++
    let url = value.slice(start, at)
    let descriptor = ''
    if (url.endsWith(',')) {
      url = url.replace(/,+$/, '')
    } else {
      const end = value.indexOf(',', at)
      descriptor = value.slice(at, end < 0 ? value.length : end).trim()
      at = end < 0 ? value.length : end + 1
    }
    if (url) candidates.push({ url, descriptor })
  }
  return candidates
}

function serializeSrcset(candidates: SrcsetCandidate[]): string {
  return candidates.map(({ url, descriptor }) => (descriptor ? `${url} ${descriptor}` : url)).join(', ')
}

/**
 * The relative specifiers a module's `import` and `export … from` statements and `import()` calls
 * name (`./x.js`, `../lib/y.js`): files a single page cannot carry.
 */
export function relativeModuleImports(code: string): string[] {
  const found: string[] = []
  const pattern = /(?:\bimport\s*(?:[\w*{}\s,$]+?\s*from\s*)?|\bexport\s*[\w*{}\s,$]*?\s*from\s*|\bimport\s*\(\s*)(["'])(\.{1,2}\/[^"'\n]*)\1/g
  for (const match of code.matchAll(pattern)) {
    if (!found.includes(match[2]!)) found.push(match[2]!)
  }
  return found
}

/** A script's text made safe inside `<script>…</script>`: it cannot end the element or open a comment. */
function scriptText(code: string): string {
  const text = code.replace(/<\/(script)/gi, '<\\/$1')
  // `<!--` then `<script` would keep the element open past its end tag. Only then is `<!--` spelled
  // `<\!--` (same meaning in a string or a regular expression; an HTML-like comment would break,
  // which is why it is not done always).
  return /<!--/.test(text) && /<script/i.test(text) ? text.replace(/<!--/g, '<\\!--') : text
}

/** What an external script's attributes mean only for loading it. */
const DROPPED_SCRIPT_ATTRIBUTES = new Set(['src', 'integrity', 'crossorigin', 'async', 'defer', 'charset', 'referrerpolicy', 'fetchpriority'])

// ---------------------------------------------------------------------------------------------
// Reading, with the budget
// ---------------------------------------------------------------------------------------------

type Loaded = { ok: true; bytes: Uint8Array } | { ok: false; reason: 'missing' | 'too_large' }

async function eachLimited<T>(items: T[], work: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  const worker = async () => {
    while (next < items.length) await work(items[next++]!)
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker))
}

function isTooLarge(error: unknown): boolean {
  return !!error && typeof error === 'object' && (error as { code?: unknown }).code === 'file_too_large'
}

class AssetStore {
  private readonly loads = new Map<string, Promise<Loaded>>()
  private used = 0

  constructor(
    private readonly folder: string,
    private readonly reader: PreviewAssetReader,
    private readonly limits: PreviewAssetLimits,
  ) {}

  /**
   * Asks the sizes of every path not asked yet, all at once, shares the budget out in the given
   * order, then reads the ones that fit, in parallel.
   */
  async prefetch(paths: string[]): Promise<void> {
    const fresh = [...new Set(paths)].filter(path => !this.loads.has(path))
    if (fresh.length === 0) return
    const sizes = new Map<string, number | null>()
    await eachLimited(fresh, async path => {
      sizes.set(path, await this.reader.size(joinPreviewPath(this.folder, path)).catch(() => null))
    })
    const allowed: Array<{ path: string; size: number }> = []
    for (const path of fresh) {
      const size = sizes.get(path) ?? null
      if (size === null) this.loads.set(path, Promise.resolve({ ok: false, reason: 'missing' }))
      else if (size > this.limits.fileBytes || this.used + size > this.limits.totalBytes) {
        this.loads.set(path, Promise.resolve({ ok: false, reason: 'too_large' }))
      } else {
        this.used += size
        allowed.push({ path, size })
      }
    }
    const settled = new Map<string, (loaded: Loaded) => void>()
    for (const { path } of allowed) this.loads.set(path, new Promise<Loaded>(resolve => settled.set(path, resolve)))
    await eachLimited(allowed, async ({ path, size }) => {
      settled.get(path)!(await this.readOne(path, size))
    })
  }

  private async readOne(path: string, size: number): Promise<Loaded> {
    try {
      const bytes = await this.reader.read(joinPreviewPath(this.folder, path))
      if (!bytes) {
        this.used -= size
        return { ok: false, reason: 'missing' }
      }
      // The file changed between its size and its read: hold it to the same limits
      const grown = bytes.length - size
      if (bytes.length > this.limits.fileBytes || this.used + grown > this.limits.totalBytes) {
        this.used -= size
        return { ok: false, reason: 'too_large' }
      }
      this.used += grown
      return { ok: true, bytes }
    } catch (error) {
      this.used -= size
      return { ok: false, reason: isTooLarge(error) ? 'too_large' : 'missing' }
    }
  }

  async load(path: string): Promise<Loaded> {
    if (!this.loads.has(path)) await this.prefetch([path])
    return this.loads.get(path)!
  }
}

// ---------------------------------------------------------------------------------------------
// The rewrite
// ---------------------------------------------------------------------------------------------

/**
 * A CSS token: a comment or a string (left alone), an `@import` rule, or a `url(…)`. Comments and
 * strings come first so a `url(` inside them is not taken for one.
 */
const CSS_TOKENS =
  /\/\*[\s\S]*?(?:\*\/|$)|@import\s+(?:url\(\s*(?:"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|([^)\s]*))\s*\)|"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)')([^;{}]*)(?:;|$)|\burl\(\s*(?:"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|([^)'"\s]*))\s*\)|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/gi

/** A CSS string or URL's value without its escapes (`\(` → `(`, `\26 ` → `&`). */
function cssUnescape(value: string): string {
  return value.replace(/\\(?:([0-9a-fA-F]{1,6})\s?|(\n)|(.))/g, (_, hex: string | undefined, newline: string | undefined, char: string | undefined) => {
    if (hex) {
      const code = parseInt(hex, 16)
      return code === 0 || code > 0x10ffff ? '\uFFFD' : String.fromCodePoint(code)
    }
    return newline ? '' : (char ?? '')
  })
}

/** The block an `@import`'s conditions (`screen`, `layer(x)`, `supports(…)`) put its sheet in. */
function wrapImported(css: string, conditions: string): string {
  let rest = conditions.trim()
  const wrappers: string[] = []
  const layer = /^layer(?:\(([^)]*)\))?\s*/i.exec(rest)
  if (layer) {
    wrappers.push(`@layer${layer[1] ? ` ${layer[1].trim()}` : ''}`)
    rest = rest.slice(layer[0].length)
  }
  const supports = /^supports\(((?:[^()]|\([^()]*\))*)\)\s*/i.exec(rest)
  if (supports) {
    const condition = supports[1]!.trim()
    wrappers.push(`@supports ${condition.startsWith('(') ? condition : `(${condition})`}`)
    rest = rest.slice(supports[0].length)
  }
  if (rest.trim()) wrappers.push(`@media ${rest.trim()}`)
  return wrappers.reduceRight((inner, wrapper) => `${wrapper} {\n${inner}\n}`, css)
}

/** The files a stylesheet names (its `url(…)`s and `@import`s), as folder paths. */
function cssFiles(css: string, dir: string): string[] {
  const paths: string[] = []
  for (const match of css.matchAll(CSS_TOKENS)) {
    const raw = match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5] ?? match[7] ?? match[8] ?? match[9]
    if (raw === undefined) continue
    const target = resolvePreviewRef(cssUnescape(raw), dir)
    if (target.kind === 'file') paths.push(target.path)
  }
  return paths
}

/** An empty `data:` URL: what a left-out `url(…)` becomes, so the frame asks for nothing. */
const EMPTY_URL = 'url("data:,")'

class Inliner {
  readonly skipped: PreviewAssetSkip[] = []
  inlined = 0
  changed = false
  private readonly skippedKeys = new Set<string>()
  private readonly dataUrls = new Map<string, string>()

  constructor(readonly store: AssetStore) {}

  skip(ref: string, reason: PreviewSkipReason): void {
    this.changed = true
    const key = `${reason}\u0000${ref}`
    if (this.skippedKeys.has(key)) return
    this.skippedKeys.add(key)
    this.skipped.push({ ref, reason })
  }

  /** The `data:` URL for a reference, or null when it was left out (and listed). Kept references come back as written. */
  async dataUrl(ref: string, dir: string): Promise<string | null> {
    const target = resolvePreviewRef(ref, dir)
    if (target.kind === 'keep') return ref
    if (target.kind === 'skip') {
      this.skip(ref, target.reason)
      return null
    }
    const loaded = await this.store.load(target.path)
    if (!loaded.ok) {
      this.skip(ref, loaded.reason)
      return null
    }
    let url = this.dataUrls.get(target.path)
    if (!url) {
      url = dataUrlOf(target.path, loaded.bytes)
      this.dataUrls.set(target.path, url)
    }
    this.inlined++
    this.changed = true
    return url
  }

  /** The text of a file a reference names, or null when it was left out (and listed). */
  async text(ref: string, dir: string): Promise<{ text: string; path: string } | null | 'keep'> {
    const target = resolvePreviewRef(ref, dir)
    if (target.kind === 'keep') return 'keep'
    if (target.kind === 'skip') {
      this.skip(ref, target.reason)
      return null
    }
    const loaded = await this.store.load(target.path)
    if (!loaded.ok) {
      this.skip(ref, loaded.reason)
      return null
    }
    this.inlined++
    this.changed = true
    return { text: textOf(loaded.bytes), path: target.path }
  }

  /**
   * A stylesheet with its `url(…)`s as `data:` URLs and its `@import`ed sheets put in front of it
   * (each inside the `@media`, `@supports` or `@layer` block its import named), relative to `dir`.
   * `chain` holds the sheets being imported, so a cycle stops; `@charset` goes (it is only valid
   * first in a file).
   */
  async css(css: string, dir: string, chain: string[] = []): Promise<string> {
    await this.store.prefetch(cssFiles(css, dir))
    const kept: string[] = []
    const pulled: string[] = []
    const pieces: string[] = []
    let last = 0
    for (const match of css.matchAll(CSS_TOKENS)) {
      const [token] = match
      const at = match.index!
      const importRef = match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5]
      const urlRef = match[7] ?? match[8] ?? match[9]
      if (importRef === undefined && urlRef === undefined) continue
      pieces.push(css.slice(last, at))
      last = at + token.length
      if (importRef !== undefined) {
        const ref = cssUnescape(importRef)
        const target = resolvePreviewRef(ref, dir)
        if (target.kind === 'keep') {
          kept.push(token)
          continue
        }
        if (target.kind === 'file' && (chain.includes(target.path) || chain.length >= MAX_IMPORT_DEPTH)) {
          this.changed = true
          continue
        }
        const sheet = await this.text(ref, dir)
        if (sheet && sheet !== 'keep') {
          pulled.push(wrapImported(await this.css(sheet.text, previewDirOf(sheet.path), [...chain, sheet.path]), match[6] ?? ''))
        }
        continue
      }
      const url = await this.dataUrl(cssUnescape(urlRef!), dir)
      pieces.push(url === null ? EMPTY_URL : url === cssUnescape(urlRef!) ? token : `url("${url}")`)
    }
    pieces.push(css.slice(last))
    const rest = pieces.join('').replace(/^\s*@charset\s+(?:"[^"]*"|'[^']*')\s*;/i, '')
    if (kept.length === 0 && pulled.length === 0) return rest
    this.changed = true
    return [...kept, ...pulled, rest].join('\n')
  }

  /** A `srcset` with each candidate's file as a `data:` URL; candidates left out are dropped. */
  async srcset(value: string, dir: string): Promise<string> {
    const candidates: SrcsetCandidate[] = []
    for (const candidate of parseSrcset(value)) {
      const url = await this.dataUrl(candidate.url, dir)
      if (url !== null) candidates.push({ ...candidate, url })
    }
    return serializeSrcset(candidates)
  }
}

/** Attributes of each element that name one file. */
const URL_ATTRIBUTES: Record<string, string[]> = {
  img: ['src'],
  source: ['src'],
  video: ['src', 'poster'],
  audio: ['src'],
  track: ['src'],
  input: ['src'],
  image: ['href', 'xlink:href'],
}

/** The files the page itself names (not those its stylesheets name), in document order, for the first batch of sizes. */
function htmlLevelFiles(doc: Document, dir: string): string[] {
  const paths: string[] = []
  const add = (ref: string | null) => {
    if (ref === null) return
    const target = resolvePreviewRef(ref, dir)
    if (target.kind === 'file') paths.push(target.path)
  }
  for (const element of Array.from(doc.querySelectorAll('*'))) {
    if (element.closest('noscript')) continue
    const name = element.localName.toLowerCase()
    if (name === 'link' && isStylesheet(element)) add(element.getAttribute('href'))
    if (name === 'script') add(element.getAttribute('src'))
    for (const attribute of URL_ATTRIBUTES[name] ?? []) add(element.getAttribute(attribute))
    if ((name === 'img' || name === 'source') && element.hasAttribute('srcset')) {
      for (const candidate of parseSrcset(element.getAttribute('srcset')!)) add(candidate.url)
    }
    if (name === 'style') paths.push(...cssFiles(element.textContent ?? '', dir))
    const style = element.getAttribute('style')
    if (style !== null && /url\(/i.test(style)) paths.push(...cssFiles(style, dir))
  }
  return paths
}

function isStylesheet(link: Element): boolean {
  const rel = (link.getAttribute('rel') ?? '').toLowerCase().split(/\s+/)
  return rel.includes('stylesheet') && link.hasAttribute('href')
}

function doctypeOf(doc: Document): string {
  const type = doc.doctype
  if (!type) return ''
  if (type.publicId) return `<!DOCTYPE ${type.name} PUBLIC "${type.publicId}"${type.systemId ? ` "${type.systemId}"` : ''}>`
  if (type.systemId) return `<!DOCTYPE ${type.name} SYSTEM "${type.systemId}">`
  return `<!DOCTYPE ${type.name}>`
}

/**
 * `html` (a page in `folder`) with the files it names put inside it. See the file's comment for
 * what is followed and what is refused.
 */
export async function inlinePreviewAssets(
  html: string,
  folder: string,
  reader: PreviewAssetReader,
  limits: PreviewAssetLimits = { totalBytes: PREVIEW_ASSETS_TOTAL_BYTES, fileBytes: PREVIEW_ASSETS_TOTAL_BYTES },
): Promise<InlinedPreview> {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const inliner = new Inliner(new AssetStore(folder, reader, limits))

  // A page's own relative <base> moves where its references start. One outside the folder takes
  // them all out of it: nothing is read, and the base is listed.
  let dir = ''
  const base = doc.querySelector('base[href]')
  if (base) {
    const href = base.getAttribute('href')!
    const target = resolvePreviewRef(/[\\/]$/.test(href.trim()) ? `${href.trim()}_` : href, '')
    if (target.kind === 'skip' && target.reason !== 'missing') return { html, inlined: 0, skipped: [{ ref: href, reason: target.reason }] }
    if (target.kind !== 'keep') {
      dir = target.kind === 'file' ? previewDirOf(target.path) : ''
      base.removeAttribute('href')
      inliner.changed = true
    }
  }

  await inliner.store.prefetch(htmlLevelFiles(doc, dir))

  const deferred: HTMLScriptElement[] = []
  for (const element of Array.from(doc.querySelectorAll('*'))) {
    if (element.closest('noscript') || !element.isConnected) continue
    const name = element.localName.toLowerCase()

    if (name === 'link' && isStylesheet(element)) {
      if ((element.getAttribute('rel') ?? '').toLowerCase().split(/\s+/).includes('alternate')) continue
      const sheet = await inliner.text(element.getAttribute('href')!, dir)
      if (sheet === 'keep') continue
      if (sheet === null) {
        element.remove()
        continue
      }
      const style = doc.createElement('style')
      const media = element.getAttribute('media')
      if (media) style.setAttribute('media', media)
      style.textContent = await inliner.css(sheet.text, previewDirOf(sheet.path), [sheet.path])
      element.replaceWith(style)
      continue
    }

    if (name === 'script') {
      const script = element as HTMLScriptElement
      const isModule = (script.getAttribute('type') ?? '').trim().toLowerCase() === 'module'
      const src = script.getAttribute('src')
      if (src === null) {
        if (isModule) for (const specifier of relativeModuleImports(script.textContent ?? '')) inliner.skip(specifier, 'module_import')
        continue
      }
      const code = await inliner.text(src, dir)
      if (code === 'keep') continue
      if (code === null) {
        script.remove()
        continue
      }
      if (isModule) for (const specifier of relativeModuleImports(code.text)) inliner.skip(specifier, 'module_import')
      const inline = doc.createElement('script')
      for (const attribute of Array.from(script.attributes)) {
        if (!DROPPED_SCRIPT_ATTRIBUTES.has(attribute.name)) inline.setAttribute(attribute.name, attribute.value)
      }
      inline.textContent = scriptText(code.text)
      script.replaceWith(inline)
      // A classic script that waited for the page (defer, async) runs once it is parsed: put it at the end
      if (!isModule && (script.hasAttribute('defer') || script.hasAttribute('async'))) deferred.push(inline)
      continue
    }

    if (name === 'style') {
      const css = element.textContent ?? ''
      const next = await inliner.css(css, dir)
      if (next !== css) element.textContent = next
    }

    for (const attribute of URL_ATTRIBUTES[name] ?? []) {
      if (name === 'input' && (element.getAttribute('type') ?? '').toLowerCase() !== 'image') continue
      const value = element.getAttribute(attribute)
      if (value === null) continue
      const url = await inliner.dataUrl(value, dir)
      if (url === null) element.removeAttribute(attribute)
      else if (url !== value) element.setAttribute(attribute, url)
    }
    if ((name === 'img' || name === 'source') && element.hasAttribute('srcset')) {
      const value = element.getAttribute('srcset')!
      const next = await inliner.srcset(value, dir)
      if (next !== value) {
        if (next) element.setAttribute('srcset', next)
        else element.removeAttribute('srcset')
      }
    }
    const style = element.getAttribute('style')
    if (style !== null && /url\(/i.test(style)) {
      const next = await inliner.css(style, dir)
      if (next !== style) element.setAttribute('style', next)
    }
  }

  const body = doc.body ?? doc.documentElement
  for (const script of deferred) body.appendChild(script)

  if (!inliner.changed) return { html, inlined: 0, skipped: [] }
  return { html: `${doctypeOf(doc)}${doc.documentElement.outerHTML}`, inlined: inliner.inlined, skipped: inliner.skipped }
}
