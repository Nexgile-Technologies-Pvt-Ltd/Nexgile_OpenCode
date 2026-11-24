/**
 * Reading and inlining the bundled artifact kit (ART-09, #242). Node-only (fs, crypto): subpath
 * `@nexgile/shared/artifacts/kit`; the browser-safe names and lists are in `kit-catalog.ts`.
 *
 * - `createArtifactKitStore(root)` reads only what the kit's `manifest.json` lists, and only bytes whose
 *   sha256 equals the manifest's: a file that was changed on disk is refused (`integrity`), never served.
 *   The desktop app's `kit:` protocol serves from it (apps/electron `main/artifact-kit-protocol.ts`).
 * - `inlineArtifactKit(html, read)` puts every kit file a page names into the page itself (a script as an
 *   inline script, a stylesheet as an inline style, a font as a `data:` URI), for exports (ART-36) and any
 *   viewer that has no `kit:` protocol: the result works offline anywhere.
 *
 * Ported from the Coding Agent (AR-8, #1099, branch feat/artifacts: `src/services/artifact-kit/artifactKit.ts`),
 * with the integrity check this issue adds.
 *
 * WHAT A PAGE MAY WRITE
 *  - `<script src="kit:chart.js"></script>`: inlined in place (`async`, `defer` and `type` are dropped).
 *  - `<link rel="stylesheet" href="kit:fonts/fraunces.css">`: inlined, its fonts as `data:` URIs. Any other
 *    `<link>` to a kit file (a preload) is dropped: the stylesheet brings the font.
 *  - In a `<style>`: `@import "kit:kit.css";` and `url(kit:fonts/x.woff2)`.
 * A name the kit does not have is left as written, so the frame's policy blocks it. A file loaded twice is
 * put in once. A page with `<pre class="mermaid">` that loads no Mermaid gets the kit's, started on load.
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import {
  ARTIFACT_KIT_SCHEME,
  isSafeKitPath,
  kitFileOf,
  validateArtifactKitManifest,
  type ArtifactKitManifest,
  type ArtifactKitManifestEntry,
} from './kit-catalog.ts'
import { getBundledAssetsDir } from '../utils/paths.ts'

export { kitFileOf } from './kit-catalog.ts'

/** The kit's manifest file, at the kit's root. */
export const ARTIFACT_KIT_MANIFEST = 'manifest.json'

/** What a page reads from the kit: the file's path as the manifest spells it, and its bytes. */
export interface KitFile {
  file: string
  bytes: Buffer
}

/** Looks a kit path up, case-insensitively; undefined for anything the kit will not give. */
export type KitReader = (file: string) => Promise<KitFile | undefined>

export type KitReadFailure = 'no-kit' | 'not-listed' | 'missing' | 'integrity'

export type KitReadResult =
  | { ok: true; file: string; bytes: Buffer; entry: ArtifactKitManifestEntry }
  | { ok: false; file: string; reason: KitReadFailure; message: string }

export interface ArtifactKitStore {
  /** The kit's root folder, or undefined when none was found. */
  readonly root: string | undefined
  /** The manifest, read and validated once; undefined when missing or invalid. */
  manifest(): Promise<ArtifactKitManifest | undefined>
  /** One file, checked against the manifest's sha256. */
  read(file: string): Promise<KitReadResult>
}

/** The file on disk for kit path `file` in the kit at `root`, by the platform's own rules. */
export function kitFilePath(root: string, file: string, rules: Pick<typeof path, 'join'> = path): string {
  return rules.join(root, ...file.split('/'))
}

/** sha256 of bytes, hex. */
export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/** The first candidate folder that holds a kit manifest, or undefined. */
export function locateArtifactKit(candidates: readonly string[], exists: (file: string) => boolean = existsSync): string | undefined {
  return candidates.find(candidate => {
    try {
      return exists(path.join(candidate, ARTIFACT_KIT_MANIFEST))
    } catch {
      return false
    }
  })
}

/**
 * A store over the kit in `root`. It reads the manifest once, serves only the files it lists (looked up
 * case-insensitively by their safe path), and checks each file's sha256 before handing it out: a file
 * that fails is refused every time it is asked for, with a message that says so.
 */
export function createArtifactKitStore(root: string | undefined): ArtifactKitStore {
  let manifest: Promise<ArtifactKitManifest | undefined> | undefined
  let byName: Promise<Map<string, ArtifactKitManifestEntry>> | undefined
  const reads = new Map<string, Promise<KitReadResult>>()

  const loadManifest = () =>
    (manifest ??= root
      ? fs
          .readFile(path.join(root, ARTIFACT_KIT_MANIFEST), 'utf8')
          .then(text => {
            const parsed = JSON.parse(text) as ArtifactKitManifest
            return validateArtifactKitManifest(parsed).length === 0 ? parsed : undefined
          })
          .catch(() => undefined)
      : Promise.resolve(undefined))

  const names = () =>
    (byName ??= loadManifest().then(
      found => new Map((found?.files ?? []).filter(entry => isSafeKitPath(entry.file)).map(entry => [entry.file.toLowerCase(), entry])),
    ))

  const readOnce = async (entry: ArtifactKitManifestEntry): Promise<KitReadResult> => {
    let bytes: Buffer
    try {
      bytes = await fs.readFile(kitFilePath(root!, entry.file))
    } catch {
      return { ok: false, file: entry.file, reason: 'missing', message: `${ARTIFACT_KIT_SCHEME}${entry.file} is listed in the kit but its file is missing` }
    }
    const found = sha256Hex(bytes)
    if (found !== entry.sha256) {
      return {
        ok: false,
        file: entry.file,
        reason: 'integrity',
        message: `${ARTIFACT_KIT_SCHEME}${entry.file} failed its integrity check (sha256 ${found.slice(0, 12)}… is not the manifest's ${entry.sha256.slice(0, 12)}…); it was not loaded`,
      }
    }
    return { ok: true, file: entry.file, bytes, entry }
  }

  return {
    root,
    manifest: loadManifest,
    async read(file) {
      if (!root || !(await loadManifest())) {
        return { ok: false, file, reason: 'no-kit', message: 'The artifact kit is not installed with this app' }
      }
      const entry = isSafeKitPath(file) ? (await names()).get(file.toLowerCase()) : undefined
      if (!entry) {
        return { ok: false, file, reason: 'not-listed', message: `${ARTIFACT_KIT_SCHEME}${file} is not in the artifact kit` }
      }
      let result = reads.get(entry.file)
      if (!result) {
        result = readOnce(entry)
        reads.set(entry.file, result)
      }
      return result
    },
  }
}

let bundled: ArtifactKitStore | undefined

/**
 * The kit this app ships, `<resources>/artifact-kit` (`getBundledAssetsDir`), found once.
 * `NEXGILE_ARTIFACT_KIT_DIR` points it at another copy (the e2e test that tampers with a file).
 */
export function bundledArtifactKitStore(): ArtifactKitStore {
  return (bundled ??= createArtifactKitStore(process.env.NEXGILE_ARTIFACT_KIT_DIR || getBundledAssetsDir('artifact-kit')))
}

/** The store as the inliner reads it; failures go to `onProblem` (a log) and read as "not in the kit". */
export function kitReaderOf(store: ArtifactKitStore, onProblem?: (failure: Extract<KitReadResult, { ok: false }>) => void): KitReader {
  return async file => {
    const result = await store.read(file)
    if (result.ok) return { file: result.file, bytes: result.bytes }
    if (result.reason !== 'not-listed') onProblem?.(result)
    return undefined
  }
}

/**
 * True when `text`, put between `<script>` and `</script>`, ends exactly at that end tag: the HTML parser's
 * script-data states (HTML §13.2.5.4 onward), reduced to what decides where a script ends.
 */
export function scriptDataIsSafe(text: string): boolean {
  const lower = text.toLowerCase()
  const tagEndsAt = (at: number) => /[\t\n\f\r />]/.test(lower.charAt(at))
  let state: 'data' | 'escaped' | 'double' = 'data'
  let dashes = 0

  for (let at = 0; at < lower.length; at++) {
    const char = lower[at]

    if (state === 'data') {
      if (lower.startsWith('</script', at) && tagEndsAt(at + 8)) return false
      if (lower.startsWith('<!--', at)) {
        state = 'escaped'
        dashes = 2
        at += 3
      }
      continue
    }

    if (char === '-') {
      dashes++
      continue
    }
    if (char === '>' && dashes >= 2) {
      state = 'data'
      dashes = 0
      continue
    }
    dashes = 0

    if (state === 'escaped') {
      if (lower.startsWith('</script', at) && tagEndsAt(at + 8)) return false
      if (lower.startsWith('<script', at) && tagEndsAt(at + 7)) {
        state = 'double'
        at += 6
      }
    } else if (lower.startsWith('</script', at) && tagEndsAt(at + 8)) {
      state = 'escaped'
      at += 7
    }
  }

  return state !== 'double'
}

const FONT_TYPES: Record<string, string> = {
  woff2: 'font/woff2',
  woff: 'font/woff',
  ttf: 'font/ttf',
  otf: 'font/otf',
}

/** The media type a kit file is served with. */
export function kitContentType(file: string): string {
  const extension = extensionOf(file)
  // .mjs: the app libraries (ART-66), ES modules the app compiler reads
  if (extension === 'js' || extension === 'mjs') return 'text/javascript; charset=utf-8'
  if (extension === 'css') return 'text/css; charset=utf-8'
  // .d.ts: the types of @nexgile/ui for apps (ART-69), read by the app guide
  if (extension === 'txt' || extension === 'ts') return 'text/plain; charset=utf-8'
  if (extension === 'json') return 'application/json; charset=utf-8'
  return FONT_TYPES[extension] ?? 'application/octet-stream'
}

const extensionOf = (file: string) => file.slice(file.lastIndexOf('.') + 1).toLowerCase()

const escapeAttribute = (text: string) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

/** The value of attribute `name` in a tag's attribute text, or undefined. */
function attributeOf(attributes: string, name: string): string | undefined {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\`]+))`, 'i').exec(attributes)
  return match ? (match[1] ?? match[2] ?? match[3]) : undefined
}

/** A CSS `url()` value, unquoted. */
const URL_VALUE = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)/gi

/** `reference` resolved against the folder of kit file `from`, or undefined when it leaves the kit or names a scheme. */
function resolveInKit(from: string, reference: string): string | undefined {
  if (/^[a-z][a-z0-9+.-]*:/i.test(reference) || reference.startsWith('/') || reference.startsWith('#')) {
    return undefined
  }
  const parts = from.split('/').slice(0, -1)
  for (const part of reference.split(/[?#]/)[0]!.split('/')) {
    if (part === '..') {
      if (!parts.pop()) return undefined
    } else if (part && part !== '.') {
      parts.push(part)
    }
  }
  return parts.join('/')
}

/** The top-level comma-separated items of a CSS value: commas inside parentheses or quotes do not split. */
function splitList(value: string): string[] {
  const items: string[] = []
  let depth = 0
  let quote = ''
  let start = 0
  for (let at = 0; at < value.length; at++) {
    const char = value[at]
    if (quote) {
      if (char === quote) quote = ''
    } else if (char === '"' || char === "'") {
      quote = char
    } else if (char === '(') {
      depth++
    } else if (char === ')') {
      depth = Math.max(0, depth - 1)
    } else if (char === ',' && depth === 0) {
      items.push(value.slice(start, at))
      start = at + 1
    }
  }
  items.push(value.slice(start))
  return items
}

/** The kit's Mermaid, as the manifest spells it. */
const KIT_MERMAID = 'mermaid.js'
/** An element of class `mermaid`: a diagram's source (`<pre class="mermaid">`). */
const MERMAID_ELEMENT =
  /<[a-z][a-z0-9-]*\s[^>]*?\bclass\s*=\s*(?:"(?:[^"]*\s)?mermaid(?:\s[^"]*)?"|'(?:[^']*\s)?mermaid(?:\s[^']*)?'|mermaid(?=[\s>/]))/i
/** Marks the scripts added for a page that loads no Mermaid of its own. */
export const NATIVE_MERMAID_ATTRIBUTE = 'data-nx-native-mermaid'
/** Starts the added Mermaid on load, in the theme the page shows: the viewer's `data-theme`, else the system's. */
const NATIVE_MERMAID_START =
  `<script ${NATIVE_MERMAID_ATTRIBUTE}>(function () { try {` +
  ` var root = document.documentElement, theme = root && root.getAttribute("data-theme");` +
  ` var dark = theme ? theme === "dark" : !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);` +
  ` mermaid.initialize({ startOnLoad: true, securityLevel: "strict", theme: dark ? "dark" : "default" })` +
  ` } catch (failed) {} })()</script>`

/** A loader shared by one inlining pass, so each file is read once. */
function passLoader(read: KitReader) {
  const files = new Map<string, Promise<KitFile | undefined>>()
  const load = (file: string): Promise<KitFile | undefined> => {
    const key = file.toLowerCase()
    if (!files.has(key)) files.set(key, read(file))
    return files.get(key)!
  }
  const dataUri = async (file: string): Promise<string | undefined> => {
    const type = FONT_TYPES[extensionOf(file)]
    const found = type ? await load(file) : undefined
    return found && type ? `data:${type};base64,${found.bytes.toString('base64')}` : undefined
  }
  /**
   * `url(...)` values in `css` replaced by what `resolve` makes of each. In a kit stylesheet
   * (`dropUnplaced`), a font source it cannot place is left out of its `src:` list (KaTeX's .woff and .ttf:
   * the kit holds the .woff2 only), so the browser never asks for it.
   */
  const rewriteUrls = async (css: string, resolve: (reference: string) => Promise<string | undefined>, dropUnplaced: boolean) => {
    const replaced = new Map<string, string | undefined>()
    for (const match of css.matchAll(URL_VALUE)) {
      const reference = match[1] ?? match[2] ?? match[3] ?? ''
      if (!replaced.has(reference)) replaced.set(reference, await resolve(reference))
    }
    const swap = (text: string) =>
      text.replace(URL_VALUE, (whole, a?: string, b?: string, c?: string) => {
        const uri = replaced.get(a ?? b ?? c ?? '')
        return uri ? `url("${uri}")` : whole
      })
    if (!dropUnplaced) return swap(css)
    return swap(
      css.replace(/(\bsrc\s*:\s*)([^;}]+)/gi, (_whole, head: string, list: string) => {
        const kept = splitList(list).filter(item => {
          const found = [...item.matchAll(URL_VALUE)][0]
          return !found || replaced.get(found[1] ?? found[2] ?? found[3] ?? '') !== undefined
        })
        return kept.length ? head + kept.map(item => item.trim()).join(', ') : ''
      }),
    )
  }
  const stylesheets = new Map<string, Promise<string | undefined>>()
  /** A kit stylesheet's text, its fonts as `data:` URIs; undefined when the kit has no such stylesheet. */
  const stylesheet = (file: string): Promise<string | undefined> => {
    const key = file.toLowerCase()
    if (!stylesheets.has(key)) {
      stylesheets.set(
        key,
        (async () => {
          const found = extensionOf(file) === 'css' ? await load(file) : undefined
          if (!found) return undefined
          return rewriteUrls(
            found.bytes.toString('utf8').replace(/\/\*#\s*sourceMappingURL=[^*]*\*\//g, ''),
            async reference => {
              const target = kitFileOf(reference) ?? resolveInKit(found.file, reference)
              return target ? dataUri(target) : undefined
            },
            true,
          )
        })(),
      )
    }
    return stylesheets.get(key)!
  }
  const script = async (file: string): Promise<{ file: string; text: string } | undefined> => {
    const found = extensionOf(file) === 'js' ? await load(file) : undefined
    if (!found) return undefined
    const text = found.bytes
      .toString('utf8')
      .replace(/^\/\/[#@]\s*sourceMappingURL=.*$/gm, '')
      .replace(/<\/(script)/gi, '<\\/$1')
    return scriptDataIsSafe(text) ? { file: found.file, text } : undefined
  }
  return { load, dataUri, rewriteUrls, stylesheet, script }
}

/**
 * A kit stylesheet as one self-contained text: its fonts (and any kit file it names) as `data:` URIs, so it
 * needs no further request. The `kit:` protocol serves stylesheets this way. Undefined when the kit has no
 * such stylesheet.
 */
export async function kitStylesheetText(file: string, read: KitReader): Promise<string | undefined> {
  return passLoader(read).stylesheet(file)
}

/**
 * The page's text with every kit file it names put in place (see the note at the top), and the kit's
 * Mermaid after it when it holds a diagram's source and loads no Mermaid itself. Any other page is
 * returned as it is, unread.
 */
export async function inlineArtifactKit(html: string, read: KitReader): Promise<string> {
  if (!html.toLowerCase().includes(ARTIFACT_KIT_SCHEME) && !MERMAID_ELEMENT.test(html)) {
    return html
  }

  const { load, dataUri, rewriteUrls, stylesheet, script } = passLoader(read)

  /** A `<style>` block of the page: kit `@import`s expanded, kit `url()`s as data. */
  const pageCss = async (css: string): Promise<string> => {
    const imports: Array<[string, string | undefined, string]> = []
    for (const match of css.matchAll(/@import\s+(?:url\(\s*(["']?)([^"')]*)\1\s*\)|(["'])([^"']*)\3)\s*([^;]*);/gi)) {
      const file = kitFileOf(match[2] ?? match[4])
      if (file) imports.push([match[0], await stylesheet(file), match[5]!.trim()])
    }
    let text = css
    for (const [statement, sheet, media] of imports) {
      if (sheet !== undefined) text = text.replace(statement, () => (media ? `@media ${media} {\n${sheet}\n}` : sheet))
    }
    const done = await rewriteUrls(
      text,
      async reference => {
        const file = kitFileOf(reference)
        return file ? dataUri(file) : undefined
      },
      false,
    )
    return done.replace(/<\/(style)/gi, '<\\/$1')
  }

  // One pass over the page's elements, in order, so nothing inside a comment or another script is touched
  // and the first of two loads is the one kept.
  const ELEMENTS = /<!--[\s\S]*?-->|<script\b([^>]*)>([\s\S]*?)<\/script\s*>|<style\b([^>]*)>([\s\S]*?)<\/style\s*>|<link\b([^>]*)>/gi
  const inlined = new Set<string>()
  const once = (file: string, element: string) => {
    const key = file.toLowerCase()
    if (inlined.has(key)) return `<!-- kit:${file} is above -->`
    inlined.add(key)
    return element
  }
  let page = ''
  let last = 0
  // The page's markup outside its comments, scripts and styles: where a diagram's source can be.
  let markup = ''

  for (const match of html.matchAll(ELEMENTS)) {
    const [whole, scriptAttributes, , styleAttributes, styleText, linkAttributes] = match
    page += html.slice(last, match.index)
    markup += html.slice(last, match.index)
    last = match.index! + whole.length
    let element = whole

    if (scriptAttributes !== undefined) {
      const file = kitFileOf(attributeOf(scriptAttributes, 'src'))
      const found = file ? await script(file) : undefined
      if (found) element = once(found.file, `<script data-kit="${escapeAttribute(found.file)}">${found.text}</script>`)
    } else if (styleAttributes !== undefined) {
      if (/kit:/i.test(styleText!)) element = `<style${styleAttributes}>${await pageCss(styleText!)}</style>`
    } else if (linkAttributes !== undefined) {
      const file = kitFileOf(attributeOf(linkAttributes, 'href'))
      const rel = (attributeOf(linkAttributes, 'rel') ?? '').toLowerCase().split(/\s+/)
      if (file && !rel.includes('stylesheet')) {
        // A preload or another hint: the stylesheet that uses the file brings it.
        if (await load(file)) element = ''
      } else if (file) {
        const css = await stylesheet(file)
        const media = attributeOf(linkAttributes, 'media')
        if (css !== undefined) {
          element = once(
            file,
            `<style data-kit="${escapeAttribute(file)}"${media ? ` media="${escapeAttribute(media)}"` : ''}>` + `${css.replace(/<\/(style)/gi, '<\\/$1')}</style>`,
          )
        }
      }
    }

    page += element
  }

  markup += html.slice(last)
  page += html.slice(last)

  if (!inlined.has(KIT_MERMAID) && MERMAID_ELEMENT.test(markup)) {
    const mermaid = await script(KIT_MERMAID)
    if (mermaid) {
      page += `<script data-kit="${escapeAttribute(mermaid.file)}" ${NATIVE_MERMAID_ATTRIBUTE}>${mermaid.text}</script>` + NATIVE_MERMAID_START
    }
  }

  return page
}
