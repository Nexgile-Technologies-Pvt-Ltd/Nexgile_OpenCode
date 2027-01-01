/**
 * What one page of a website says (KNW-3): its text as the website gives it, or as a browser shows it after its scripts have run. A reading and the button
 * "Try it with one page" both go through here, so whoever tries a page sees what the reading would take. Nothing is saved here.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import type { HowRead } from '../store/index.ts'
import { hasRoute, LONGEST_ADDRESS, withoutRoute } from './addresses.ts'
import { leftOut, type Opened } from './in-browser.ts'
import type { ReadPage } from './page.ts'
import type { PageReader } from './page-reader.ts'
import type { addressesOf, WebsiteSettings } from './settings.ts'
import type { Got } from './site.ts'

/** What stands beside the fields of a sign-in is the page. Fewer words are only the sign-in. */
const WORDS_BESIDE_A_SIGN_IN = 60
/** The same, when the page has no field for a password and only a button for the way in. */
const WORDS_OF_A_SIGN_IN = 12

export type Document = Extract<Got, { bytes: Uint8Array }>
export interface LookParts {
  reader: PageReader
  settings: Pick<WebsiteSettings, 'read' | 'waitsFor' | 'leavesOut'>
  addresses: ReturnType<typeof addressesOf>
  /** Null: there is no browser now. */
  open(address: string, document: Document, signal: AbortSignal): Promise<Opened | null>
  tookMs(): number
}
export interface LookedAt {
  how: HowRead
  /** What was read of it last. Its links count also where its text does not. Null: nobody could read it. */
  seen: ReadPage | null
  end:
    | { kind: 'text'; read: ReadPage }
    /** Another address of the same website. */
    | { kind: 'moved'; to: string }
    | { kind: 'no'; said: 'closed' | 'gone' | 'broken' | 'other'; why: string; status: number | null; leadsTo?: string }
  /** As the browser saw it, when somebody has asked for that. */
  picture: string | null
}

export const wordsIn = (text: string): number => text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length

/** Why a page is opened in a browser. Null: it has its text, or nobody shall read it. */
function whyBrowser(way: WebsiteSettings['read'], address: string, { text, isClosed, asksForPassword, hasAwaited, needsScripts, comesEmpty }: ReadPage): string | null {
  const words = wordsIn(text)
  if (way === 'plain' || isClosed || (asksForPassword && words < WORDS_BESIDE_A_SIGN_IN)) return null
  if (way === 'browser') return 'always'
  if (hasRoute(address)) return 'route'
  if (hasAwaited === false) return 'awaited'
  return needsScripts || comesEmpty ? (words === 0 ? 'empty' : 'few') : null
}

export async function lookAtPage({ reader, settings: { read: way, waitsFor, leavesOut }, addresses, open, tookMs }: LookParts, address: string, document: Document, signal: AbortSignal): Promise<LookedAt> {
  const withRoutes = way !== 'plain'
  const how: HowRead = { way: 'plain', ms: 0 }
  let picture: string | null = null
  const plain = await reader(document.bytes, { address, charset: document.charset, leavesOut, waitsFor: withRoutes ? waitsFor : null, withRoutes }, signal)
  const ended = (seen: ReadPage | null, end: LookedAt['end']): LookedAt => ({ how: { ...how, ms: tookMs() }, seen, end, picture })
  const no = (seen: ReadPage | null, said: 'closed' | 'gone' | 'broken' | 'other', why: string, status: number | null = 200, leadsTo?: string): LookedAt => ended(seen, { kind: 'no', said, why, status, ...(leadsTo !== undefined && { leadsTo }) })
  const led = (seen: ReadPage | null, written: string): LookedAt | null => {
    const to = addresses.asWritten(written)
    if (to?.href === address) return null
    return to && addresses.hosts.has(to.host) ? ended(seen, { kind: 'moved', to: to.href }) : no(seen, 'broken', 'other_site', 200, to?.href ?? startOf(written, LONGEST_ADDRESS))
  }
  if (!plain) return no(null, 'other', 'unreadable')
  if (plain.goesTo !== null && addresses.asWritten(plain.goesTo)) {
    const elsewhere = led(null, plain.goesTo)
    if (elsewhere) return elsewhere
  }

  let read = plain
  const why = /html/.test(document.type) ? whyBrowser(way, address, plain) : null
  if (why !== null) {
    const opened = await open(address, document, signal)
    Object.assign(how, { why, words: wordsIn(plain.text) } satisfies Partial<HowRead>)
    if (!opened) return no(plain, 'broken', 'no_browser')
    how.way = 'browser'
    if (opened.kind === 'moved') return led(plain, opened.to) ?? no(plain, 'broken', 'loop')
    if (opened.refused.length > 0) how.refused = opened.refused
    // nobody knows what a page says that did not come to its end
    if (opened.kind === 'no') return no(plain, opened.how === 'closed' || opened.how === 'gone' ? opened.how : 'broken', opened.why, opened.status)
    ;({ picture } = opened)
    if (!opened.isWhole) how.isWhole = false
    const shown = await reader(Buffer.from(opened.html), { address: withoutRoute(opened.address), charset: 'utf-8', leavesOut, withRoutes }, signal)
    if (!shown) return no(plain, 'other', 'unreadable')
    const words = wordsIn(shown.text)
    const lack = opened.lacks && leftOut(opened.lacks, shown.text)
    if (lack) return no(shown, lack.how, lack.why, lack.status)
    if (opened.asksToSignIn && words < WORDS_OF_A_SIGN_IN) return no(shown, 'closed', 'sign_in')
    if (words === 0 && opened.refused.length > 0) return no(shown, 'other', 'places')
    read = shown
  }
  if (read.isClosed) return no(read, 'closed', 'noindex')
  const words = wordsIn(read.text)
  if (read.asksForPassword && words < WORDS_BESIDE_A_SIGN_IN) return no(read, 'closed', 'sign_in')
  if (words === 0 || read.needsScripts) return no(read, 'other', read.needsScripts ? 'scripts' : read.hasPictures ? 'pictures' : 'empty')
  return ended(read, { kind: 'text', read })
}
