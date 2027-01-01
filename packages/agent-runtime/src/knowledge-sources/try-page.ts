/**
 * "Try it with one page" (KNW-3): reads one page of a website as the source would, and says what it takes and what a person sees there. Nothing of it comes
 * into the knowledge base. It goes through the same rules as a reading (robots.txt, the pace, the sign-in, the hosts), so it can be no way around them.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { type Clock } from '../contracts/index.ts'
import type { Fetch, InsideRules } from '../http/index.ts'
import type { HowRead } from '../store/index.ts'
import { hasRoute, withoutRoute } from './addresses.ts'
import type { Gates } from './gates.ts'
import { type BrowsersForPages, InBrowser, NoBrowser } from './in-browser.ts'
import { lookAtPage, wordsIn } from './look.ts'
import type { PageReader } from './page-reader.ts'
import { addressesOf, type WebsiteSettings } from './settings.ts'
import { Site, type SiteSignIn } from './site.ts'

/** A page can lead to another address, and that one to the next. */
const MOST_LEADS = 5
const LONGEST_TEXT = 60_000
const LONGEST_REST_MS = 60_000
export const TRY_MS = 110_000

export interface PageTries {
  clock: Clock
  fetch: Fetch
  /** The same as those of the readings: a try takes its turn in the same line. */
  gates: Gates
  reader: PageReader
  browsers: BrowsersForPages | null
}

export interface TriedPage {
  /** Where the text stands: the page may have led there. */
  address: string
  /** The addresses that led there, the first one first. */
  led: string[]
  how: HowRead | null
  /** Null: its text would be a document. */
  why: string | null
  status: number | null
  leadsTo: string | null
  title: string | null
  /** In Markdown, as a document would have it. */
  text: string
  words: number
  /** The text is longer than what is shown here. */
  isCut: boolean
  /** So many pages it leads to. */
  links: number
  marks: string[]
  /** What the browser saw first, as a JPEG in base64. Null: no browser was asked. */
  picture: string | null
}

export async function tryPage({ clock, fetch, gates, reader, browsers }: PageTries, { areaId, address, settings, inside, signIn }: { areaId: string; address: string; settings: WebsiteSettings; inside: InsideRules; signIn: SiteSignIn | null }, outer: AbortSignal): Promise<TriedPage> {
  const addresses = addressesOf(settings.start, settings.read !== 'plain')
  const site = new Site({ fetch, clock, gates }, { hosts: addresses.hosts, inside, files: settings.files, signIn, places: new Set(settings.places) })
  const browser = browsers && settings.read !== 'plain' && [null, 'away'].includes(await browsers.missing(areaId)) ? new InBrowser({ readers: browsers.readers, language: null }, site, { waitsFor: settings.waitsFor, most: settings.most }, `${areaId}/try`) : null
  const time = AbortSignal.timeout(TRY_MS)
  const signal = AbortSignal.any([outer, time])
  const from = performance.now()
  const found: TriedPage = { address, led: [], how: null, why: null, status: null, leadsTo: null, title: null, text: '', words: 0, isCut: false, links: 0, marks: [], picture: null }
  const no = (why: string, status: number | null = null, leadsTo: string | null = null): TriedPage => ({ ...found, why, status, leadsTo })
  try {
    for (let at = address; ; at = found.address) {
      const got = await site.get(withoutRoute(at), null, signal)
      if (got.kind === 'no') {
        if (got.how === 'busy') gates.rest(new URL(at).host, Math.min(got.waitMs ?? 5_000, LONGEST_REST_MS))
        return no(got.why, got.status, got.leadsTo ?? null)
      }
      if (got.kind === 'same') return no('status', 304)
      let to = got.kind === 'moved' ? withoutRoute(got.to) + (hasRoute(at) ? new URL(at).hash : '') : null
      if (got.kind === 'file') return no('is_file', 200)
      if (got.kind === 'page') {
        const { how, seen, end, picture } = await lookAtPage({
          reader, settings, addresses, tookMs: () => Math.round(performance.now() - from),
          open: async (page, document, over) => (browser === null ? null : browser.open(page, document, over, { withPicture: true })),
        }, at, got, signal)
        Object.assign(found, { how, picture })
        if (end.kind === 'no') return no(end.why, end.status, end.leadsTo ?? null)
        if (end.kind === 'moved') to = end.to
        else {
          const { title, text, links, marks } = end.read
          return { ...found, status: 200, title, text: startOf(text, LONGEST_TEXT), words: wordsIn(text), isCut: text.length > LONGEST_TEXT, links: seen?.links.length ?? links.length, marks }
        }
      }
      found.led.push(at)
      if (to === null || to === at || found.led.length > MOST_LEADS) return no('loop')
      found.address = addresses.asWritten(to)?.href ?? to
    }
  } catch (err) {
    // whoever has asked is gone, and nobody hears the answer
    outer.throwIfAborted()
    if (time.aborted) return no('timeout')
    if (err instanceof NoBrowser) return no(err.isBusy ? 'browser_busy' : 'no_browser')
    throw err
  } finally {
    await browser?.close()
  }
}
