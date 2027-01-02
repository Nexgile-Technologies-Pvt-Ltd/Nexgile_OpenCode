/**
 * Fetches one page of the web. Whoever asks says which hosts may be opened, and each address on the way is held against that: the first one,
 * and every other one to which the page sends on. An address inside of the company's network is refused, unless somebody has named its host.
 * Nothing goes along that says who asks: no cookie, no name, no sign-in.
 */
import { whyHeldBack } from '../http/broken.ts'
import { type Fetch, type LookUp, lookUp, type Reach, whereItLeads } from '../http/index.ts'

/**
 * - `no_address`: it is not the address of a page
 * - `not_allowed`: its site is not on the list, or the page leads to one that is not
 * - `inside`: it lies in the network of the company
 * - `not_encrypted`: it begins with "http:"
 * - `unknown`: there is no such site
 * - `moved_too_often`
 * - `not_found`, `needs_sign_in`, `not_given`: the site says no, for now or for good
 * - `busy`, `away`: another try may bring it
 * - `other_kind`: it is a picture, a film or a program
 */
export const PAGE_REFUSALS = ['no_address', 'not_allowed', 'inside', 'not_encrypted', 'unknown', 'moved_too_often', 'not_found', 'needs_sign_in', 'not_given', 'busy', 'away', 'other_kind'] as const
export type PageRefusal = (typeof PAGE_REFUSALS)[number]

/** Why there is no page. The message is for a person and for an agent, and quotes nothing that the page says. */
export class PageFailure extends Error {
  constructor(
    readonly code: PageRefusal,
    message: string,
    /** Seconds until the site wants to be asked again. */
    readonly waitSeconds: number | null = null,
  ) {
    super(message)
    this.name = 'PageFailure'
  }
}

export interface PageAccess {
  /** `Network.fetch` of the program: with its proxy and the company's certificates. */
  fetch: Fetch
  /** Whether this host may be opened. In small letters, without a port. */
  isAllowed(host: string): boolean
  /** Hosts inside of the company that may be opened when they are allowed. */
  reach: Reach
  ask?: LookUp
  /** After so many bytes the rest is left out. */
  mostBytes?: number
  /** After this time, what is there then is taken. A page without a beginning is `away`. */
  withinMs?: number
}
export interface FetchedPage {
  /** Where the page is in the end. */
  address: string
  /** Without its parameters: `text/html`. */
  type: string
  charset: string | null
  bytes: Uint8Array
  /** Only its beginning is here. */
  isCut: boolean
}

export const MOST_PAGE_BYTES = 5 * 1024 * 1024
export const PAGE_WITHIN_MS = 15_000
const MOST_HOPS = 5
const MOST_ADDRESS = 4_000
const WHO = 'Nexgile-Agents/1.0'
const TAKEN = 'text/html, application/xhtml+xml, application/pdf, text/plain, text/markdown, application/vnd.openxmlformats-officedocument.wordprocessingml.document;q=0.9, */*;q=0.1'
/** What nobody can read as a text, whatever is in it. */
const NO_TEXT = /^(?:image|audio|video|font|model)\/|^application\/(?:x-msdownload|vnd\.android\.package-archive|x-apple-diskimage|x-iso9660-image|x-sh|java-archive|wasm)$/i

/** The address of a page as it is asked for, or the reason against it. What stands behind "#" stays in the browser. */
export function pageAddress(text: string): URL {
  const at = text.length > MOST_ADDRESS ? null : URL.parse(text.trim())
  if (!at || (at.protocol !== 'https:' && at.protocol !== 'http:') || at.hostname === '') throw new PageFailure('no_address', 'This is not the address of a page. One begins with "https://".')
  if (at.username !== '' || at.password !== '') throw new PageFailure('no_address', 'A name or a password stands in this address. Pages are read without a sign-in.')
  at.hash = ''
  return at
}

const NOT_OUTSIDE = {
  inside: (host: string) => new PageFailure('inside', `"${host}" leads into the network of the company, and the settings do not say that it may be opened.`),
  never: (host: string) => new PageFailure('inside', `"${host}" leads to a place that the Runtime never opens.`),
  not_encrypted: (host: string) => new PageFailure('not_encrypted', `The page on "${host}" is not encrypted ("http:"), so anybody on the way could change what it says. It was not opened.`),
  unknown: (host: string) => new PageFailure('unknown', `There is no site "${host}".`),
} as const

/** Whether a page may be opened. It rejects with the reason, and asks nobody but the service for names. */
export async function holdAddress(at: URL, { isAllowed, reach, ask = lookUp }: Pick<PageAccess, 'isAllowed' | 'reach' | 'ask'>, from: string | null = null): Promise<void> {
  const host = at.hostname.replace(/\.$/, '')
  if (!isAllowed(host)) throw new PageFailure('not_allowed', from === null ? `The site "${host}" is not on the list of the sites that may be opened.` : `The page on "${from}" sends on to "${host}", which is not on the list of the sites that may be opened. It was not followed.`)
  const why = await whereItLeads(at.href, reach, ask)
  if (why !== null) throw NOT_OUTSIDE[why](host)
}

export async function fetchPage(address: string, access: PageAccess, signal: AbortSignal): Promise<FetchedPage> {
  const { fetch, mostBytes = MOST_PAGE_BYTES, withinMs = PAGE_WITHIN_MS } = access
  const late = AbortSignal.timeout(withinMs)
  const until = AbortSignal.any([signal, late])
  let at = pageAddress(address)
  for (let hops = 0, from: string | null = null; ; hops++) {
    await holdAddress(at, access, from)
    signal.throwIfAborted()
    const response = await fetch(at.href, { method: 'GET', headers: { accept: TAKEN, 'user-agent': WHO, 'accept-language': '*' }, redirect: 'manual', credentials: 'omit', signal: until }).catch((error: unknown) => {
      signal.throwIfAborted()
      throw new PageFailure('away', late.aborted ? `"${at.hostname}" gave no answer in ${Math.round(withinMs / 1000)} seconds.` : (whyHeldBack(error, `"${at.hostname}"`) ?? `"${at.hostname}" cannot be reached now${wordOf(error)}.`))
    })
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel().catch(() => undefined)
      const place = response.headers.get('location')
      const next = place === null ? null : URL.parse(place, at.href)
      if (!next) throw new PageFailure('not_given', `"${at.hostname}" sends on, and does not say where to.`)
      if (hops === MOST_HOPS) throw new PageFailure('moved_too_often', `"${at.hostname}" sends on from page to page without an end.`)
      from = at.hostname
      at = pageAddress(next.href)
      continue
    }
    const failure = refusalOf(response, at.hostname)
    if (failure) {
      await response.body?.cancel().catch(() => undefined)
      throw failure
    }
    const [type = '', ...more] = (response.headers.get('content-type') ?? 'text/html').split(';').map((one) => one.trim())
    const charset = more.find((one) => /^charset=/i.test(one))?.slice(8).replace(/^"|"$/g, '').toLowerCase() ?? null
    if (NO_TEXT.test(type)) {
      await response.body?.cancel().catch(() => undefined)
      throw new PageFailure('other_kind', `There is no text at this address, but a file of the kind "${/^[\w.+-]+\/[\w.+-]+$/.test(type) ? type : 'unknown'}".`)
    }
    const { bytes, isCut } = await beginningOf(response, mostBytes, late, signal)
    if (bytes.length === 0 && isCut) throw new PageFailure('away', `"${at.hostname}" gave no page in ${Math.round(withinMs / 1000)} seconds.`)
    return { address: at.href, type: type.toLowerCase(), charset, bytes, isCut }
  }
}

/** A certificate that is wrong is no line that is gone: another try brings nothing. */
const wordOf = (error: unknown): string => (/cert|self.signed|ssl|tls/i.test(`${(error as { code?: unknown }).code ?? ''} ${error instanceof Error ? error.message : ''}`) ? ': its certificate is not right' : '')

function refusalOf({ status, headers }: Response, host: string): PageFailure | null {
  if (status >= 200 && status < 300 && status !== 204 && status !== 205) return null
  if (status === 404 || status === 410) return new PageFailure('not_found', `There is no such page on "${host}" (${status}).`)
  if (status === 401 || status === 407) return new PageFailure('needs_sign_in', `"${host}" shows this page only after a sign-in (${status}). Pages are read without one.`)
  if (status === 429 || status === 503) {
    const wait = Number(headers.get('retry-after'))
    return new PageFailure('busy', `"${host}" takes no more questions for now (${status}).`, Number.isFinite(wait) && wait > 0 ? wait : null)
  }
  if (status >= 500) return new PageFailure('away', `"${host}" has a problem of its own now (${status}).`)
  return new PageFailure('not_given', `"${host}" does not give this page out (${status}).`)
}

/** The first bytes. A page that never ends, or comes drop by drop, gives what is there when its time is over. */
async function beginningOf(response: Response, most: number, late: AbortSignal, signal: AbortSignal): Promise<{ bytes: Uint8Array; isCut: boolean }> {
  const pieces: Uint8Array[] = []
  let length = 0
  let isCut = false
  const reader = response.body?.getReader()
  if (!reader) return { bytes: new Uint8Array(), isCut }
  // a line that nobody tells of the end goes on
  const stop = () => void reader.cancel().catch(() => undefined)
  for (const one of [late, signal]) one.addEventListener('abort', stop, { once: true })
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      const room = most - length
      pieces.push(value.length > room ? value.subarray(0, room) : value)
      length += Math.min(value.length, room)
      if (value.length > room) {
        isCut = true
        break
      }
    }
  } catch {
    signal.throwIfAborted()
    // the line broke, or the time is over
    isCut = true
  } finally {
    for (const one of [late, signal]) one.removeEventListener('abort', stop)
    await reader.cancel().catch(() => undefined)
  }
  signal.throwIfAborted()
  if (late.aborted) isCut = true
  const bytes = new Uint8Array(length)
  let at = 0
  for (const piece of pieces) {
    bytes.set(piece, at)
    at += piece.length
  }
  return { bytes, isCut }
}

/** The text of a page. What the page says about its letters counts when its server says nothing. */
export function textOfPage({ bytes, charset }: Pick<FetchedPage, 'bytes' | 'charset'>): string {
  const named = charset ?? /<meta[^>]{0,200}charset\s*=\s*["']?\s*([\w-]{2,40})/i.exec(new TextDecoder('latin1').decode(bytes.subarray(0, 2048)))?.[1]?.toLowerCase() ?? 'utf-8'
  try {
    return new TextDecoder(named as 'utf-8').decode(bytes)
  } catch {
    return new TextDecoder().decode(bytes)
  }
}
