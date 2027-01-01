/**
 * The visitor's bar on the pages of an app (SHW-2, docs/cloud/previews.md): whose preview it is, what it shows, until when, and **Leave a comment here**.
 * The door puts one `<script>` into each page that a person opens (`Sec-Fetch-Dest: document`); a page inside a page, data and pictures stay as they are.
 * What the script does is in `browser/bar.js`.
 *
 * The page is not held back for it: only its beginning is read, up to the end of its `<head>`, and for `HEAD_WAIT_MS` at most. The bytes stay as the app
 * sent them, whatever their encoding, because only ASCII is looked for.
 *
 * An app with a content security policy gets the bar's own addresses added to it, and nothing else: its policy stays as strict for everything of its own.
 */
import { randomBytes } from 'node:crypto'
import type { AppLanguageCode } from '@nexgile/platform-client'
import { wordsIn } from '../../languages/texts.ts'
import barScript from './browser/bar.js' with { type: 'text' }
import { PREVIEW_PATHS } from './service.ts'

/** The most of a page that is read before it goes on. */
const HEAD_BYTES = 256 * 1024
/** An app that sends its page in pieces: so long the end of the head is waited for. */
const HEAD_WAIT_MS = 250

export const BAR_SCRIPT = `${PREVIEW_PATHS}/bar.js`
/** Changes with the script, so that a browser may keep it. */
export const BAR_VERSION = new Bun.CryptoHasher('sha256').update(barScript).digest('hex').slice(0, 12)
export const barScriptAnswer = (): Response => new Response(barScript, { headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'public, max-age=31536000, immutable', 'cross-origin-resource-policy': 'cross-origin', 'x-content-type-options': 'nosniff' } })

/** What the bar says and where it asks. It stands in the page, so nothing in it is a secret from the app. */
export interface BarAbout {
  /** Null: nobody knows their name any more. */
  maker: string | null
  branch: string | null
  commit: string | null
  /** ISO. */
  until: string
  /** Our own page about this address, for whoever cannot open it any more. */
  gone: string
  /** Null: this visitor writes no comments. */
  comments: { origin: string } | null
  language: AppLanguageCode
  /** Its texts in that language, with `{{name}}` where something is put in there. */
  words: Record<BarWord, string>
}

const BAR_WORDS = {
  of: 'web.preview.bar.of', ofOwner: 'web.preview.bar.ofOwner', at: 'web.preview.bar.at', commit: 'web.preview.bar.commit', until: 'web.preview.bar.until', today: 'web.preview.bar.today',
  comment: 'web.preview.bar.comment', whole: 'web.preview.bar.whole', cancel: 'common.cancel', hide: 'web.preview.bar.hide', show: 'web.preview.bar.show', name: 'web.preview.bar.name',
  over: 'web.preview.bar.over', open: 'web.preview.bar.open', press: 'web.preview.bar.press', pressHere: 'web.preview.bar.pressHere', choose: 'web.preview.bar.choose',
  card: 'web.preview.comment.title', signIn: 'web.preview.bar.signIn', noCard: 'web.preview.bar.noCard',
} as const
type BarWord = keyof typeof BAR_WORDS
/** What stands for a value that only the page knows: it is put in there. */
const LATER = { name: '{{name}}', branch: '{{branch}}', commit: '{{commit}}', day: '{{day}}', time: '{{time}}', what: '{{what}}', tag: '{{tag}}' }
/** The texts of `keys` for a script, which has no texts of its own. */
export function wordsFor<Word extends string>(language: AppLanguageCode, keys: Readonly<Record<Word, string>>): Record<Word, string> {
  const t = wordsIn(language)
  return Object.fromEntries(Object.entries<string>(keys).map(([word, key]) => [word, t(key, LATER)])) as Record<Word, string>
}
export const barWords = (language: AppLanguageCode): Pick<BarAbout, 'language' | 'words'> => ({ language, words: wordsFor(language, BAR_WORDS) })

/** A person opens a page of the app, in a tab of its own. */
export const isDocument = ({ method, headers }: Pick<Request, 'method' | 'headers'>): boolean => method === 'GET' && headers.get('sec-fetch-dest') === 'document'

/** So that the whole page comes, as it is: the bar has to go into it. */
export function askWhole(headers: Headers): void {
  headers.set('accept-encoding', 'identity')
  for (const name of ['if-none-match', 'if-modified-since', 'if-range', 'range']) headers.delete(name)
}

export function takesBar({ headers }: Pick<Response, 'headers'>): boolean {
  const type = headers.get('content-type') ?? ''
  return /^text\/html\b/i.test(type) && !/charset\s*=\s*"?utf-(?:16|32)/i.test(type) && !/^\s*attachment\b/i.test(headers.get('content-disposition') ?? '') && ['', 'identity'].includes(headers.get('content-encoding')?.trim().toLowerCase() ?? '')
}

// ── the content security policy ──────────────────────────────────────────────

export interface BarNeeds {
  nonce: string
  /** The address itself: `https://brave-otter-41.previews.example.net`. */
  origin: string
  /** Null: no comments. */
  frame: string | null
}

const SOURCES_THAT_NAME = /^'(?:nonce-|sha(?:256|384|512)-|strict-dynamic')/i

/** One policy with what the bar needs. */
function openOne(policy: string, { nonce, origin, frame }: BarNeeds): string {
  const directives = policy.split(';').map((one) => one.trim()).filter(Boolean).map((one) => {
    const [name = '', ...sources] = one.split(/\s+/)
    return { name: name.toLowerCase(), sources }
  })
  const of = (...names: string[]) => names.map((name) => directives.find((one) => one.name === name)).find((one) => one !== undefined)
  // The first of these directives that is there decides; what the bar needs is said in one of its own, beside the sources that held before
  const add = (name: string, before: ReturnType<typeof of>, source: string): void => {
    if (!before) return
    const sources = [...before.sources.filter((one) => one.toLowerCase() !== "'none'"), source]
    const own = directives.find((one) => one.name === name)
    if (own) own.sources = sources
    else directives.push({ name, sources })
  }
  const script = of('script-src-elem', 'script-src', 'default-src')
  add('script-src-elem', script, script?.sources.some((one) => SOURCES_THAT_NAME.test(one)) ? `'nonce-${nonce}'` : `${origin}${BAR_SCRIPT}`)
  add('connect-src', of('connect-src', 'default-src'), `${origin}${PREVIEW_PATHS}/`)
  if (frame !== null) {
    // The way to the frame begins at the address itself
    const before = of('frame-src', 'child-src', 'default-src')
    add('frame-src', before, `${origin}${PREVIEW_PATHS}/`)
    add('frame-src', of('frame-src'), `${frame}/`)
  }
  return directives.map(({ name, sources }) => [name, ...sources].join(' ')).join('; ')
}

/** A header can hold several, between commas: each of them counts. */
export const openPolicy = (policies: string, needs: BarNeeds): string => policies.split(',').map((one) => (one.trim() === '' ? one : openOne(one, needs))).join(', ')

// ── the page ─────────────────────────────────────────────────────────────────

const RAW_TEXT = new Set(['script', 'style', 'title', 'noscript', 'template', 'textarea'])
/** What may stand in a head. The first other element begins the body. */
const IN_HEAD = new Set(['meta', 'link', 'base', ...RAW_TEXT])
const TAG = /^<\/?([a-zA-Z][^\s/>]*)(?:"[^"]*"|'[^']*'|[^'">])*>/
const ATTRIBUTE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g

const attributesOf = (tag: string): Map<string, string> => {
  const found = new Map<string, string>()
  for (const [, name, double, single, bare] of tag.slice(1).replace(/^[^\s/>]+/, '').matchAll(ATTRIBUTE)) if (name && !found.has(name.toLowerCase())) found.set(name.toLowerCase(), double ?? single ?? bare ?? '')
  return found
}
const ENTITIES: Record<string, string> = { '&amp;': '&', '&quot;': '"', '&#39;': "'", '&#x27;': "'", '&apos;': "'", '&lt;': '<', '&gt;': '>' }
const plainText = (text: string): string => text.replace(/&(?:amp|quot|apos|lt|gt|#39|#x27);/gi, (one) => ENTITIES[one.toLowerCase()] ?? one)
const inAttribute = (text: string): string => text.replace(/[&"<>]/g, (char) => `&#${char.charCodeAt(0)};`)

export interface PageStart {
  /** Where the script goes: behind what says how the page is written. */
  at: number
  /** Policies that the page itself says (`<meta http-equiv>`), and where each tag stands. */
  policies: Array<{ from: number; to: number; policy: string }>
  /** More of the page has to come before this is sure. */
  isOpen: boolean
}

/** Reads the beginning of a page, whose bytes are given as characters (latin1). */
export function pageStart(html: string): PageStart {
  const found: PageStart = { at: 0, policies: [], isOpen: true }
  let at = html.startsWith('\u00ef\u00bb\u00bf') ? 3 : 0
  found.at = at
  while (at < html.length) {
    const rest = html.slice(at, at + 4)
    if (/^\s/.test(rest)) {
      at++
      continue
    }
    if (rest[0] !== '<') break
    if (rest.length < 4 && html.length - at < 4) return found
    if (rest === '<!--') {
      const end = html.indexOf('-->', at + 4)
      if (end === -1) return found
      at = end + 3
      continue
    }
    if (rest[1] === '!' || rest[1] === '?') {
      const end = html.indexOf('>', at)
      if (end === -1) return found
      at = end + 1
      found.at = at
      continue
    }
    const tag = TAG.exec(html.slice(at, at + 64 * 1024))
    if (!tag) {
      if (html.indexOf('>', at) === -1 || !/^<\/?[a-zA-Z]/.test(rest)) {
        if (!/^<\/?[a-zA-Z]/.test(rest)) break
        return found
      }
      break
    }
    const name = tag[1]!.toLowerCase()
    const end = at + tag[0].length
    if (rest[1] === '/') break
    if (name === 'html' || name === 'head') {
      at = found.at = end
      continue
    }
    if (!IN_HEAD.has(name)) break
    if (name === 'meta') {
      const attributes = attributesOf(tag[0])
      const says = attributes.get('http-equiv')?.toLowerCase()
      // A browser looks for it in the first 1,024 bytes only
      if ((attributes.has('charset') || says === 'content-type') && end <= 1_024) found.at = end
      if (says === 'content-security-policy') found.policies.push({ from: at, to: end, policy: plainText(attributes.get('content') ?? '') })
    }
    at = end
    if (RAW_TEXT.has(name)) {
      const close = html.slice(at).search(new RegExp(`</${name}[\\s/>]`, 'i'))
      if (close === -1) return found
      const over = html.indexOf('>', at + close)
      if (over === -1) return found
      at = over + 1
    }
  }
  if (at < html.length) found.isOpen = false
  return found
}

function withBar(html: string, { at, policies }: PageStart, tag: string, needs: BarNeeds): string {
  let out = ''
  let from = 0
  const changes = [{ from: at, to: at, text: tag }, ...policies.map((one) => ({ from: one.from, to: one.to, text: `<meta http-equiv="Content-Security-Policy" content="${inAttribute(openOne(one.policy, needs))}">` }))].sort((a, b) => a.from - b.from)
  for (const change of changes) {
    out += html.slice(from, change.from) + change.text
    from = change.to
  }
  return out + html.slice(from)
}

/** The page with the bar's script in it, byte for byte the same otherwise. */
export function pageWithBar(body: ReadableStream<Uint8Array>, about: BarAbout, needs: BarNeeds): ReadableStream<Uint8Array> {
  // In ASCII: how the page is written is the app's to say
  const said = [...JSON.stringify(about)].map((char) => (char.codePointAt(0)! > 126 ? `&#${char.codePointAt(0)};` : inAttribute(char))).join('')
  const tag = `<script async nonce="${needs.nonce}" src="${needs.origin}${BAR_SCRIPT}?${BAR_VERSION}" data-nexgile="${said}"></script>`
  let held: Buffer | null = Buffer.alloc(0)
  let timer: ReturnType<typeof setTimeout> | undefined
  const go = (controller: TransformStreamDefaultController<Uint8Array>, start?: PageStart): void => {
    if (held === null) return
    clearTimeout(timer)
    const html = held.toString('latin1')
    held = null
    controller.enqueue(Buffer.from(withBar(html, start ?? pageStart(html), tag, needs), 'latin1'))
  }
  return body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      if (held === null) return controller.enqueue(chunk)
      held = Buffer.concat([held, chunk])
      // The marks of UTF-16: nothing of ours can be put between its characters
      if (held.length >= 2 && ((held[0] === 0xfe && held[1] === 0xff) || (held[0] === 0xff && held[1] === 0xfe))) {
        const all = held
        held = null
        return controller.enqueue(all)
      }
      const start = pageStart(held.toString('latin1'))
      if (!start.isOpen || held.length >= HEAD_BYTES) return go(controller, start)
      timer ??= setTimeout(() => {
        try {
          go(controller)
        } catch {
          // the visitor left
        }
      }, HEAD_WAIT_MS)
    },
    flush: (controller) => go(controller),
  }))
}

/** The headers of a page that got the bar: its length and its marks are another one's now. */
export function headersWithBar(headers: Headers, needs: BarNeeds): void {
  for (const name of ['content-length', 'etag', 'last-modified', 'accept-ranges', 'content-md5', 'digest', 'content-digest', 'repr-digest']) headers.delete(name)
  if (!/\bno-store\b/i.test(headers.get('cache-control') ?? '')) headers.set('cache-control', 'private, no-cache')
  for (const name of ['content-security-policy', 'content-security-policy-report-only']) {
    const policy = headers.get(name)
    if (policy !== null) headers.set(name, openPolicy(policy, needs))
  }
}

export const newNonce = (): string => randomBytes(16).toString('base64')
