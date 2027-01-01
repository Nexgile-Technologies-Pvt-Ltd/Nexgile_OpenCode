/**
 * Asks a site for its pages, as a guest who keeps the rules of the house:
 *
 * - It says who it is, reads robots.txt first and keeps it (`robots.ts`), and asks for no more than two pages at once (`gates.ts`).
 * - It asks only the hosts of the source. A page that leads somewhere else is answered with that address, and nobody goes there by itself.
 * - Before each call it looks at where the name of the host leads (`wayTo`): into the own network only where the settings allow it.
 * - What signs in goes only to the addresses below the one of its connection.
 */
import { startOf as textStart } from '@nexgile/agent-spec/cut'
import { pause } from '../clock/index.ts'
import type { Clock, PartGiven, PartWanted } from '../contracts/index.ts'
import { byWay, type Fetch, type InsideRules, wayTo } from '../http/index.ts'
import { codeOf } from '../telemetry/post.ts'
import { pageAddress } from './addresses.ts'
import { Taken } from './ending.ts'
import type { Gates } from './gates.ts'
import { EVERYTHING, MOST_OF_ROBOTS, PRODUCT, type Robots, robotsOf } from './robots.ts'

const MB = 1024 * 1024
/** Of HTML: 5 MB are more than a book. */
export const MOST_OF_PAGE = 5 * MB
export const MOST_OF_FILE = 50 * MB
const ANSWER_WITHIN_MS = 30_000
const PAGE_WITHIN_MS = 60_000
const FILE_WITHIN_MS = 300_000
const MOST_LEADS = 5
/** Of a script or of data that a page asks for. */
const MOST_OF_PART = 12 * MB
/** The line can be gone for a moment. */
const ONCE_MORE_AFTER_MS = 2_000
export const USER_AGENT = `${PRODUCT}/1.0 (reads pages for a knowledge base)`

export interface SiteRules {
  /** With their ports: `help.example.com`, `intranet.example.com:8443`. No other one is asked. */
  hosts: ReadonlySet<string>
  inside: InsideRules
  /** Files behind links are taken too, beside pages. */
  files: boolean
  signIn: SiteSignIn | null
  /** Further hosts from which a page may take its scripts and its data when a browser opens it. No page is read there. */
  places?: ReadonlySet<string>
  /** Somebody has stopped the area. It is asked when a page has its turn, because a site can want minutes between two of them. */
  isStopped?(): Promise<boolean>
}

export interface SiteSignIn {
  /** It is sent only to the addresses below this one. */
  isFor(address: string): boolean
  headers: Record<string, string>
}

/** What is known of a page since it was read. The site then answers only when it is another one. */
export interface Before {
  etag: string | null
  modified: string | null
}

export type SiteWhy =
  | 'robots' | 'ai_input' | 'robots_away' | 'noindex' | 'sign_in' | 'forbidden' | 'not_found' | 'status' | 'other_site' | 'loop' | 'timeout' | 'no_host' | 'host_inside' | 'host_never' | 'certificate' | 'proxy' | 'host_refused' | 'connection' | 'too_large' | 'type' | 'busy'

export type Got =
  | { kind: 'page' | 'file'; bytes: Uint8Array; type: string; charset: string | null; name: string | null; etag: string | null; modified: string | null; /** What a browser has to know of a page. */ headers: Record<string, string> }
  | { kind: 'same' }
  /** Another address of the source. */
  | { kind: 'moved'; to: string; status: number }
  | {
      kind: 'no'
      /**
       * - `closed`: the site does not want it read, or not by us
       * - `gone`: it is not there
       * - `broken`: there was no good answer. It can be there tomorrow
       * - `other`: there is something, and it is nothing to read
       * - `busy`: the site asks to come later
       */
      how: 'closed' | 'gone' | 'broken' | 'other' | 'busy'
      why: SiteWhy
      status: number | null
      leadsTo?: string
      /** So long the site wants to be left alone. */
      waitMs?: number | null
    }

type No = Extract<Got, { kind: 'no' }>
const no = (how: No['how'], why: SiteWhy, status: number | null = null, more: Pick<No, 'leadsTo' | 'waitMs'> = {}): No => ({ kind: 'no', how, why, status, ...more })

const PAGES = new Set(['text/html', 'application/xhtml+xml'])
const FILES: Readonly<Record<string, string>> = {
  'application/pdf': '.pdf', 'text/plain': '.txt', 'text/markdown': '.md', 'text/csv': '.csv', 'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx', 'application/vnd.oasis.opendocument.text': '.odt',
}
const NAMED_FILE = /\.(?:pdf|txt|md|csv|docx?|xlsx|pptx|odt)$/i
/** An address that says by its end that nobody reads there: it is not asked. */
const NOTHING_TO_READ = /\.(?:png|jpe?g|gif|webp|svgz?|ico|bmp|avif|heic|tiff?|css|m?js|json|xml|rss|atom|map|woff2?|ttf|otf|eot|mp[34]|m4[av]|webm|og[agv]|mov|avi|wav|flac|zip|gz|tgz|bz2|xz|7z|rar|tar|dmg|exe|msi|pkg|deb|rpm|apk|iso|bin|ics|vcf|eps|psd|ai|jar|wasm)$/i
/** Whether it is worth to ask for it at all. */
export const canBeRead = ({ pathname }: URL, files: boolean): boolean => !NOTHING_TO_READ.test(pathname) && (files || !NAMED_FILE.test(pathname))

/** "example.com" and "www.example.com" are one site, and most lead from the one to the other. */
export function hostsOf(starts: readonly string[]): Set<string> {
  return new Set(starts.flatMap((start) => {
    const { host, hostname } = new URL(start)
    return /^[\d.]+$|^\[|^[^.]+$/.test(hostname) ? [host] : [host, host.startsWith('www.') ? host.slice(4) : `www.${host}`]
  }))
}

export interface SiteParts {
  fetch: Fetch
  gates: Gates
  clock: Pick<Clock, 'now' | 'waitUntil'>
  /** Tests: other times than the usual ones. */
  answerWithinMs?: number
  onceMoreAfterMs?: number
}

/**
 * What came of a part that a page has asked for. `why`: it was not asked for, or gave no answer. `waitMs`: the site wants to be left alone, for so
 * long or for a while.
 */
export type SitePart = { given: Omit<PartGiven, 'number'>; why: SiteWhy | 'changes' | null; host: string; waitMs?: number | null }

interface Answer {
  response: Response
  /** Ends when the time is over that a page may take. */
  time: AbortSignal
}

/** Everything that one reading asks of its hosts. */
export class Site {
  private readonly robots = new Map<string, Promise<Robots | No>>()

  constructor(private readonly parts: SiteParts, private readonly rules: SiteRules) {}

  /** `address` in the way in which `pageAddress` writes it. Rejects only when the signal ends it, and with `Taken` when somebody has stopped the area. */
  async get(address: string, before: Before | null, signal: AbortSignal): Promise<Got> {
    const url = new URL(address)
    if (!this.rules.hosts.has(url.host)) return no('closed', 'other_site', null, { leadsTo: address })
    const robots = await this.robotsOf(url, signal)
    if ('kind' in robots) return robots
    if (!robots.mayRead(url)) return no('closed', 'robots')
    if (robots.isNotForModels) return no('closed', 'ai_input')
    const more = before === null ? {} : { ...(before.etag !== null && { 'if-none-match': before.etag }), ...(before.modified !== null && { 'if-modified-since': before.modified }) }
    return this.asked(url, { accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5', ...more }, signal, (answer) => this.taken(url, before, answer))
  }

  /**
   * A script, data or a frame for a page that is open in a browser. The same rules hold as for a page: only hosts of the source, and those that somebody
   * has named for its parts; what robots.txt closes stays closed; each one waits for its turn. Nothing is asked that could change something at the site.
   */
  async part({ address, kind, method, headers, body }: PartWanted, signal: AbortSignal): Promise<SitePart> {
    const not = (why: SitePart['why'], host = '', more: Pick<SitePart, 'waitMs'> = {}): SitePart => ({ given: { status: null, headers: {}, bytes: '' }, why, host, ...more })
    let url = URL.parse(address)
    if (!url || address.length > 8_000) return not('status')
    if (method !== 'GET' && !(method === 'POST' && isQuestion(body))) return not('changes', url.host)
    const asked = { ...Object.fromEntries(Object.entries(headers).filter(([name]) => MAY_BE_ASKED_WITH.test(name) && !NOT_ASKED_WITH.test(name))) }
    for (let leads = 0; leads <= MOST_LEADS; leads++) {
      const at: URL = url
      const isOwn = this.rules.hosts.has(at.host)
      if ((at.protocol !== 'https:' && at.protocol !== 'http:') || !(isOwn || this.rules.places?.has(at.host))) return not('other_site', at.host)
      const robots = await this.robotsOf(at, signal)
      if ('kind' in robots) return not(robots.why, at.host, robots.how === 'busy' ? { waitMs: robots.waitMs ?? null } : {})
      if (!robots.mayRead(at)) return not('robots', at.host)
      if (robots.isNotForModels && (kind === 'data' || kind === 'frame' || kind === 'page')) return not('ai_input', at.host)
      let part: SitePart | null = null
      // the first question alone has the words of the page with it: whoever is led on asks for what stands there
      const init = method === 'POST' && leads === 0 ? { method, body } : {}
      const got = await this.asked(at, asked, signal, async ({ response }) => {
        const { status } = response
        if ([301, 302, 303, 307, 308].includes(status)) return this.ledTo(at, response, true)
        if ((status === 429 || status === 503) && isOwn) return no('busy', 'busy', status, { waitMs: waitOf(response.headers.get('retry-after'), this.parts.clock.now()) })
        const bytes = await wholeOf(response, MOST_OF_PART)
        if (bytes === null) return no('other', 'too_large', status)
        part = { given: { status, headers: headersOf(response.headers), bytes: Buffer.from(bytes).toString('base64') }, why: null, host: at.host }
        return { kind: 'same' }
      }, init)
      if (part !== null) return part
      if (got.kind === 'no') return not(got.why, at.host, got.how === 'busy' ? { waitMs: got.waitMs ?? null } : {})
      if (got.kind !== 'moved') return not('status', at.host)
      url = new URL(got.to)
    }
    return not('loop', url.host)
  }

  /** So long this site wants to be left alone between two answers. */
  pauseOf(address: string): number {
    return this.parts.gates.pauseOf(new URL(address).host)
  }

  /** Whether the site of this address says anything at all just now. */
  async answers(address: string, signal: AbortSignal): Promise<boolean> {
    const url = new URL(address)
    this.robots.delete(url.origin)
    return !('kind' in (await this.robotsOf(url, signal)))
  }

  /** One call when it is the turn of this host. Without an answer it is made once more: the line can be gone for a moment. */
  private async asked(url: URL, headers: Record<string, string>, signal: AbortSignal, take: (answer: Answer) => Promise<Got>, init: Asked = {}): Promise<Got> {
    const { gates, clock, onceMoreAfterMs = ONCE_MORE_AFTER_MS } = this.parts
    for (let tries = 1; ; tries++) {
      const got = await gates.through(url.host, signal, async () => {
        if (await this.rules.isStopped?.()) throw new Taken()
        return this.call(url, headers, signal, take, init)
      })
      const isLost = got.kind === 'no' && got.how === 'broken' && got.status === null && (got.why === 'connection' || got.why === 'no_host')
      if (!isLost || tries === 2) return got
      await pause(clock, onceMoreAfterMs, signal)
    }
  }

  private async call(url: URL, headers: Record<string, string>, signal: AbortSignal, take: (answer: Answer) => Promise<Got>, init: Asked): Promise<Got> {
    const { fetch, answerWithinMs = ANSWER_WITHIN_MS } = this.parts
    // of the own network, nothing but the website itself is there for its scripts
    const inside = this.rules.hosts.has(url.host) ? this.rules.inside : { ...this.rules.inside, insideHosts: [] }
    const way = await wayTo(url, inside)
    if (way.kind === 'closed') return no('broken', way.why === 'unknown' ? 'no_host' : way.why === 'inside' ? 'host_inside' : 'host_never')
    const over = new AbortController()
    const timer = setTimeout(() => over.abort(), answerWithinMs)
    const time = AbortSignal.any([over.signal, AbortSignal.timeout(this.rules.files ? FILE_WITHIN_MS : PAGE_WITHIN_MS)])
    const { signIn } = this.rules
    let response: Response | null = null
    try {
      response = await fetch(way.url, byWay(way, {
        ...init,
        headers: { ...headers, ...(signIn?.isFor(url.href) && signIn.headers), 'user-agent': USER_AGENT },
        // the next address is looked at like the first one
        redirect: 'manual',
        signal: AbortSignal.any([signal, time]),
      }))
      clearTimeout(timer)
      return await take({ response, time })
    } catch (err) {
      signal.throwIfAborted()
      const code = codeOf(err)
      return no('broken', time.aborted ? 'timeout' : code === 'certificate' || code === 'proxy' || code === 'host_refused' ? code : 'connection', response?.status ?? null)
    } finally {
      clearTimeout(timer)
      // what nobody has read to its end holds the line
      await response?.body?.cancel().catch(() => {})
    }
  }

  private async taken(url: URL, before: Before | null, { response }: Answer): Promise<Got> {
    const { status, headers } = response
    if (status === 304 && before !== null) return { kind: 'same' }
    if ([301, 302, 303, 307, 308].includes(status)) return this.ledTo(url, response)
    if (status === 401 || status === 407) return no('closed', 'sign_in', status)
    if (status === 403 || status === 451) return no('closed', 'forbidden', status)
    if (status === 404 || status === 410) return no('gone', 'not_found', status)
    if (status === 429 || status === 503) return no('busy', 'busy', status, { waitMs: waitOf(headers.get('retry-after'), this.parts.clock.now()) })
    if (status !== 200 && status !== 203) return no('broken', 'status', status)
    const [type = '', ...params] = (headers.get('content-type') ?? '').split(';').map((one) => one.trim())
    const kind = kindOf(type.toLowerCase(), url)
    if (kind === null || (kind.is === 'file' && !this.rules.files)) return no('other', 'type', status)
    // "noindex" can stand in the head of the answer too, and for a file only there
    if (isNoIndex(headers.get('x-robots-tag'))) return no('closed', 'noindex', status)
    const most = kind.is === 'page' ? MOST_OF_PAGE : MOST_OF_FILE
    if (Number(headers.get('content-length') ?? 0) > most) return no('other', 'too_large', status)
    const bytes = await wholeOf(response, most)
    if (bytes === null) return no('other', 'too_large', status)
    const charset = params.map((one) => /^charset\s*=\s*"?([^"]+)"?$/i.exec(one)?.[1]).find((one) => one !== undefined) ?? null
    return { kind: kind.is, bytes, type: kind.type, charset, name: kind.is === 'file' ? nameOf(url, kind.type) : null, etag: short(headers.get('etag')), modified: short(headers.get('last-modified')), headers: headersOf(headers) }
  }

  /** `isPart`: nobody reads a page there, so its address stays as it is. */
  private ledTo(url: URL, { status, headers }: Response, isPart = false): Got {
    const written = headers.get('location') ?? ''
    const to = isPart ? URL.parse(written, url.href) : pageAddress(written, url)
    if (to === null) return no('broken', 'status', status)
    // a sign-in page, or one that only counts who comes by: the same address once more
    if (to.href === url.href) return no('broken', 'loop', status)
    return isPart || this.rules.hosts.has(to.host) ? { kind: 'moved', to: to.href, status } : no('broken', 'other_site', status, { leadsTo: to.href })
  }

  // --- robots.txt ---------------------------------------------------------------------------------------------------------------------------

  private robotsOf(url: URL, signal: AbortSignal): Promise<Robots | No> {
    let known = this.robots.get(url.origin)
    if (!known) {
      known = this.readRobots(url, signal)
      this.robots.set(url.origin, known)
      known.then((said) => 'kind' in said && this.robots.delete(url.origin), () => this.robots.delete(url.origin))
    }
    return known
  }

  /** Without the file, everything may be read. Without an answer nobody knows what the site wants, so nothing of it is read (RFC 9309, 2.3.1.4). */
  private async readRobots(of: URL, signal: AbortSignal): Promise<Robots | No> {
    let url = new URL('/robots.txt', of)
    let text: string | null = null
    for (let leads = 0; leads <= MOST_LEADS; leads++) {
      const got = await this.asked(url, { accept: 'text/plain,*/*;q=0.5' }, signal, async ({ response }) => {
        const { status } = response
        if ([301, 302, 303, 307, 308].includes(status)) return this.ledTo(url, response)
        if (status === 429 || status === 503) return no('busy', 'busy', status, { waitMs: waitOf(response.headers.get('retry-after'), this.parts.clock.now()) })
        if (status >= 500) return no('broken', 'status', status)
        if (status !== 200) return { kind: 'same' }
        text = new TextDecoder().decode(await startOf(response, MOST_OF_ROBOTS))
        return { kind: 'same' }
      })
      if (got.kind !== 'moved') {
        if (got.kind === 'no') return got.how === 'busy' || got.status === null ? got : no('broken', 'robots_away', got.status)
        break
      }
      url = new URL(got.to)
      if (leads === MOST_LEADS) return EVERYTHING
    }
    const robots = text === null ? EVERYTHING : robotsOf(text)
    this.parts.gates.keepPause(of.host, robots.pauseMs)
    return robots
  }
}

/** What makes one call different from the others. */
type Asked = Pick<RequestInit, 'method' | 'body'>

/** What a script may say with its question. Who asks, and from where, says the Runtime. */
const MAY_BE_ASKED_WITH = /^[a-z0-9-]{1,100}$/
const NOT_ASKED_WITH = /^(?:host|connection|content-length|transfer-encoding|user-agent|accept-encoding|te|trailer|upgrade|keep-alive|expect|via|forwarded|x-forwarded-.*|x-real-ip|proxy-.*|sec-.*|if-.*|range)$/
/** What a browser has to know of an answer. The Runtime has taken it apart already, so its length and its coding are other ones. */
const NOT_GIVEN = new Set(['content-length', 'content-encoding', 'transfer-encoding', 'connection', 'keep-alive', 'www-authenticate', 'proxy-authenticate'])
function headersOf(headers: Headers): Record<string, string> {
  const cookies = headers.getSetCookie()
  const all = [...headers].filter(([name, value]) => name !== 'set-cookie' && !NOT_GIVEN.has(name) && value.length <= 20_000)
  return { ...Object.fromEntries(all), ...(cookies.length > 0 && { 'set-cookie': cookies.slice(0, 50).join('\n') }) }
}

/** A question in the form that many sites ask with GraphQL (https://graphql.org/learn/serving-over-http/). It changes nothing, although it is sent as a POST. */
function isQuestion(body: string | null): boolean {
  let given: unknown
  try {
    given = JSON.parse(body ?? '')
  } catch {
    return false
  }
  const all = Array.isArray(given) ? given : [given]
  return all.length > 0 && all.every((one: { query?: unknown } | null) => typeof one?.query === 'string' && ASKS.test(one.query) && !CHANGES.test(one.query.replace(IN_IT, ' ')))
}
const ASKS = /^(?:\s|#[^\n]*(?:\n|$)|,)*(?:query\b|fragment\b|\{)/
const CHANGES = /(?:^|\})(?:\s|,)*(?:mutation|subscription)\b/
/** Texts and remarks: a word in them does nothing. */
const IN_IT = /"""[^]*?"""|"(?:[^"\\\n]|\\.)*"|#[^\n]*/g

function kindOf(type: string, url: URL): { is: 'page' | 'file'; type: string } | null {
  if (PAGES.has(type)) return { is: 'page', type }
  if (Object.hasOwn(FILES, type)) return { is: 'file', type }
  // a server that does not know its own files says so
  const ending = /\.[a-z0-9]+$/i.exec(url.pathname)?.[0].toLowerCase()
  const known = Object.entries(FILES).find(([, one]) => one === ending)?.[0]
  if ((type === '' || type === 'application/octet-stream') && known !== undefined) return { is: 'file', type: known }
  return type === '' ? { is: 'page', type: 'text/html' } : null
}

function nameOf({ pathname }: URL, type: string): string {
  const written = pathname.split('/').at(-1) ?? ''
  let name = written
  try {
    name = decodeURIComponent(written)
  } catch {
    // as it is written, then
  }
  name = textStart(name.replace(/[\p{Cc}/\\]+/gu, ' ').trim(), 150) || 'page'
  return name.toLowerCase().endsWith(FILES[type]!) ? name : name + FILES[type]!
}

const isNoIndex = (header: string | null): boolean =>
  (header ?? '').toLowerCase().split(/,(?=\s*[a-z-]+\s*:)/).some((part) => {
    const [, agent, said = ''] = /^\s*(?:([a-z-]+)\s*:)?(.*)$/s.exec(part) ?? []
    const isForUs = agent === undefined || agent === PRODUCT || ['unavailable_after', 'max-snippet', 'max-image-preview', 'max-video-preview'].includes(agent)
    return isForUs && said.split(',').some((one) => one.trim() === 'noindex' || one.trim() === 'none')
  })

/** Seconds, or a day and a time. */
function waitOf(header: string | null, now: Date): number | null {
  if (header === null) return null
  const seconds = Number(header)
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - now.getTime()
  return Number.isFinite(ms) && ms > 0 ? ms : null
}

/** One that is longer is no use the next time. */
const short = (header: string | null): string | null => (header !== null && header.length <= 500 && /^[\x20-\x7E]+$/.test(header) ? header : null)

/** Null: there are more. */
async function wholeOf(response: Response, most: number): Promise<Uint8Array | null> {
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of (response.body ?? []) as AsyncIterable<Uint8Array>) {
    size += part.length
    if (size > most) return null
    parts.push(part)
  }
  return Buffer.concat(parts)
}

async function startOf(response: Response, most: number): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of (response.body ?? []) as AsyncIterable<Uint8Array>) {
    parts.push(part)
    size += part.length
    if (size >= most) break
  }
  return Buffer.concat(parts).subarray(0, most)
}
