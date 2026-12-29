/**
 * Asks a site for its pages, as a guest who keeps the rules of the house:
 *
 * - It says who it is, reads robots.txt first and keeps it (`robots.ts`), and asks for no more than two pages at once (`gates.ts`).
 * - It asks only the hosts of the source. A page that leads somewhere else is answered with that address, and nobody goes there by itself.
 * - Before each call it looks at where the name of the host leads (`wayTo`): into the own network only where the settings allow it.
 * - What signs in goes only to the addresses below the one of its connection.
 */
import { pause } from '../clock/index.ts'
import type { Clock } from '../contracts/index.ts'
import { type Fetch, type InsideRules, wayTo } from '../http/index.ts'
import { codeOf } from '../telemetry/post.ts'
import { pageAddress } from './addresses.ts'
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
/** The line can be gone for a moment. */
const ONCE_MORE_AFTER_MS = 2_000
const USER_AGENT = `${PRODUCT}/1.0 (reads pages for a knowledge base)`

export interface SiteRules {
  /** With their ports: `help.example.com`, `intranet.example.com:8443`. No other one is asked. */
  hosts: ReadonlySet<string>
  inside: InsideRules
  /** Files behind links are taken too, beside pages. */
  files: boolean
  signIn: SiteSignIn | null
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
  | 'robots' | 'robots_away' | 'noindex' | 'sign_in' | 'forbidden' | 'not_found' | 'status' | 'other_site' | 'loop' | 'timeout' | 'no_host' | 'host_inside' | 'host_never' | 'certificate' | 'connection' | 'too_large' | 'type' | 'busy'

export type Got =
  | { kind: 'page' | 'file'; bytes: Uint8Array; type: string; charset: string | null; name: string | null; etag: string | null; modified: string | null }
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

interface Answer {
  response: Response
  /** Ends when the time is over that a page may take. */
  time: AbortSignal
}

/** Everything that one reading asks of its hosts. */
export class Site {
  private readonly robots = new Map<string, Promise<Robots | No>>()

  constructor(private readonly parts: SiteParts, private readonly rules: SiteRules) {}

  /** `address` in the way in which `pageAddress` writes it. Rejects only when the signal ends it. */
  async get(address: string, before: Before | null, signal: AbortSignal): Promise<Got> {
    const url = new URL(address)
    if (!this.rules.hosts.has(url.host)) return no('closed', 'other_site', null, { leadsTo: address })
    const robots = await this.robotsOf(url, signal)
    if ('kind' in robots) return robots
    if (!robots.mayRead(url)) return no('closed', 'robots')
    const more = before === null ? {} : { ...(before.etag !== null && { 'if-none-match': before.etag }), ...(before.modified !== null && { 'if-modified-since': before.modified }) }
    return this.asked(url, { accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5', ...more }, signal, (answer) => this.taken(url, before, answer))
  }

  /** Whether the site of this address says anything at all just now. */
  async answers(address: string, signal: AbortSignal): Promise<boolean> {
    const url = new URL(address)
    this.robots.delete(url.origin)
    return !('kind' in (await this.robotsOf(url, signal)))
  }

  /** One call when it is the turn of this host. Without an answer it is made once more: the line can be gone for a moment. */
  private async asked(url: URL, headers: Record<string, string>, signal: AbortSignal, take: (answer: Answer) => Promise<Got>): Promise<Got> {
    const { gates, clock, onceMoreAfterMs = ONCE_MORE_AFTER_MS } = this.parts
    for (let tries = 1; ; tries++) {
      const got = await gates.through(url.host, signal, () => this.call(url, headers, signal, take))
      const isLost = got.kind === 'no' && got.how === 'broken' && got.status === null && (got.why === 'connection' || got.why === 'no_host')
      if (!isLost || tries === 2) return got
      await pause(clock, onceMoreAfterMs, signal)
    }
  }

  private async call(url: URL, headers: Record<string, string>, signal: AbortSignal, take: (answer: Answer) => Promise<Got>): Promise<Got> {
    const { fetch, answerWithinMs = ANSWER_WITHIN_MS } = this.parts
    const way = await wayTo(url, this.rules.inside)
    if (way.kind === 'closed') return no('broken', way.why === 'unknown' ? 'no_host' : way.why === 'inside' ? 'host_inside' : 'host_never')
    const over = new AbortController()
    const timer = setTimeout(() => over.abort(), answerWithinMs)
    const time = AbortSignal.any([over.signal, AbortSignal.timeout(this.rules.files ? FILE_WITHIN_MS : PAGE_WITHIN_MS)])
    const { signIn } = this.rules
    let response: Response | null = null
    try {
      response = await fetch(way.url, {
        headers: { ...headers, ...(signIn?.isFor(url.href) && signIn.headers), ...way.init.headers, 'user-agent': USER_AGENT },
        // the next address is looked at like the first one
        redirect: 'manual',
        signal: AbortSignal.any([signal, time]),
        ...(way.init.tls && { tls: way.init.tls }), ...(way.init.proxy === false && { proxy: false }),
      } as RequestInit)
      clearTimeout(timer)
      return await take({ response, time })
    } catch (err) {
      signal.throwIfAborted()
      const code = codeOf(err)
      return no('broken', time.aborted ? 'timeout' : code === 'certificate' ? 'certificate' : 'connection', response?.status ?? null)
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
    return { kind: kind.is, bytes, type: kind.type, charset, name: kind.is === 'file' ? nameOf(url, kind.type) : null, etag: short(headers.get('etag')), modified: short(headers.get('last-modified')) }
  }

  private ledTo(url: URL, { status, headers }: Response): Got {
    const to = pageAddress(headers.get('location') ?? '', url)
    if (to === null) return no('broken', 'status', status)
    // a sign-in page, or one that only counts who comes by: the same address once more
    if (to.href === url.href) return no('broken', 'loop', status)
    return this.rules.hosts.has(to.host) ? { kind: 'moved', to: to.href, status } : no('broken', 'other_site', status, { leadsTo: to.href })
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
  name = name.replace(/[\p{Cc}/\\]+/gu, ' ').trim().slice(0, 150) || 'page'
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
