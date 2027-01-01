/**
 * One reading of a website, from its first pages to the last one it may take. Each page is saved by itself with the addresses that it leads to, so another program goes on with
 * the next one where this one has ended. Few clicks come first: what is far away is left out when there are more pages than the source may take.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { createHash } from 'node:crypto'
import type { Clock, JsonObject } from '../contracts/index.ts'
import { type Files, nameOfPage } from '../files/index.ts'
import type { InsideRules } from '../http/index.ts'
import {
  beginPages, type FileGiver, type FoundLink, getBase, getSource, type HeldReading, holdReading, type HowRead, keepReadFiles, type KnownPage, type NextPage, nextPages, pagesBesideBase, type ReadingRow, type SavedPage, savePage, type SourceRow, type Store, StoreError, takePagesAgain,
} from '../store/index.ts'
import { hasRoute, isTaken, withoutRoute } from './addresses.ts'
import { eachAtOnce, type Ended, endingOf, GivenUp, LONGEST_READING_MS, LONGEST_REST_MS, Rest, Taken, type Work } from './ending.ts'
import { AT_ONCE } from './gates.ts'
import { type BrowsersForPages, InBrowser, NoBrowser, type Opened } from './in-browser.ts'
import { keepFile } from './keep-file.ts'
import { type Document, lookAtPage } from './look.ts'
import type { PageReader } from './page-reader.ts'
import type { Got, SiteParts, SiteSignIn } from './site.ts'
import { canBeRead, Site } from './site.ts'
import { addressesOf, type WebsiteSettings, websiteOf } from './settings.ts'

/** So many pages of a source are on their way to the same moment, over all of its hosts. */
const MOST_WAYS = 6
const PAGES_AT_ONCE = 50
/** So many times in a row the site has not answered as it should. Then it is left alone. */
const MOST_ERRORS = 10
/** A site that asks for a short pause gets it in the middle of the reading. */
const SHORT_REST_MS = 60_000
const MOST_BUSY = 3
const KEEP_FILES_EVERY_MS = 600_000
const KEEP_FILES_MS = 86_400_000
/** Until somebody looks again whether a browser is free, or whether there is one now. */
const NEXT_BROWSER_MS = 60_000
/** The same page for every address behind `#/` is fetched once. */
const MOST_SHELLS = 5

export interface WebsiteParts extends SiteParts {
  store: Store
  clock: Pick<Clock, 'now' | 'waitUntil'>
  files: Pick<Files, 'begin' | 'receive' | 'drop'>
  reader: PageReader
  /** The hosts of the own network that sources of this area may read. */
  insideOf(areaId: string): InsideRules
  /** What a connection of the area signs in with. Null: the area has no such connection, or it signs in in another way. */
  signInOf(areaId: string, connection: string): Promise<SiteSignIn | null>
  /** For pages that show their text only after their scripts have run. Null: there are none. */
  browsers?: BrowsersForPages | null
}

export const readWebsite = (parts: WebsiteParts, work: Work): Promise<Ended> => endingOf(parts, work, () => new WebsiteReading(parts, work).run())

const sha256 = (...texts: Array<string | Uint8Array>): string => {
  const hash = createHash('sha256')
  for (const text of texts) hash.update(text).update('\0')
  return hash.digest('hex').slice(0, 40)
}
/** One that is not a break of the site: it has answered, and it says something about this page only. */
const isOfTheSite = (got: Got): boolean => got.kind === 'no' && got.how === 'broken' && !['other_site', 'loop', 'host_inside', 'host_never', 'host_refused'].includes(got.why)

class WebsiteReading {
  private source!: SourceRow
  private site!: Site
  private settings!: WebsiteSettings
  private browser: InBrowser | null = null
  /** There was no browser. Until this moment nobody asks for one again. */
  private noBrowserUntil = 0
  private readonly shells = new Map<string, Promise<Got>>()
  private takes!: (url: URL) => boolean
  private addresses!: ReturnType<typeof addressesOf>
  private most = 0
  private depth = 0
  /** Addresses that got no good answer, one after the other. */
  private lost: string[] = []
  private keptAt = 0
  private readonly giver: FileGiver

  constructor(private readonly parts: WebsiteParts, private readonly work: Work) {
    this.giver = { kind: 'connection', id: `source:${work.reading.source}` }
  }

  private inArea<T>(name: string, run: Parameters<Store['inArea']>[1]): Promise<T> {
    return this.parts.store.inArea(this.work.areaId, run, name) as Promise<T>
  }

  async run(): Promise<void> {
    const { areaId, reading, signal } = this.work
    const source = await this.inArea<SourceRow | null>('sources.get', (tx) => getSource(tx, reading.source))
    if (!source) throw new Taken()
    this.source = source
    const settings = websiteOf(source.settings)
    const signIn = settings.connection === null ? null : await this.parts.signInOf(areaId, settings.connection)
    if (settings.connection !== null && signIn === null) throw new GivenUp('connection', settings.connection)
    const withRoutes = settings.read !== 'plain'
    this.settings = settings
    this.addresses = addressesOf(settings.start, withRoutes)
    const { hosts } = this.addresses
    this.takes = (url) => hosts.has(url.host) && (withRoutes || !hasRoute(url.href)) && canBeRead(url, settings.files) && isTaken(settings, url)
    this.most = settings.most
    this.depth = settings.depth
    this.site = new Site(this.parts, { hosts, inside: this.parts.insideOf(areaId), files: settings.files, signIn, places: new Set(settings.places), isStopped: this.work.isStopped })
    this.browser = await this.browserFor(settings)
    try {
      await this.readPages(settings, hosts.size)
    } finally {
      await this.browser?.close()
    }
  }

  private async readPages(settings: WebsiteSettings, hosts: number): Promise<void> {
    const { source, work: { reading, signal } } = this
    await this.begin(settings.start)
    for (;;) {
      signal.throwIfAborted()
      const now = this.parts.clock.now().getTime()
      if (now - reading.begunAt.getTime() > LONGEST_READING_MS) throw new GivenUp('too_long', null)
      if (now - this.keptAt > KEEP_FILES_EVERY_MS) {
        this.keptAt = now
        await this.inArea('sources.keep_files', async (tx) => {
          if (!(await holdReading(tx, this.work.held, this.work.until()))) throw new Taken()
          await keepReadFiles(tx, source.id, new Date(now + KEEP_FILES_MS))
        })
      }
      const pages = await this.inArea<NextPage[]>('sources.next', (tx) => nextPages(tx, source.id, reading.number, PAGES_AT_ONCE))
      if (pages.length === 0) return
      await this.readAll(pages, Math.min(MOST_WAYS, AT_ONCE * hosts))
      if (pages[0]!.turn === 0) await this.isThere()
    }
  }

  /** The first pages, and those of before: also one to which no page leads any more is there until the site says something else. */
  private async begin(start: readonly string[]): Promise<void> {
    const { source, work: { reading } } = this
    await this.inArea('sources.begin', async (tx) => {
      const base = await getBase(tx, source.base, { holds: true })
      if (!base || !(await holdReading(tx, this.work.held, this.work.until()))) throw new Taken()
      if ((await nextPages(tx, source.id, reading.number, 1)).length > 0) return
      const known = await pagesBesideBase(tx, base, source)
      // another program had it already, and only the end of it is missing
      if (known.some(({ asked }) => asked === reading.number)) return
      // somebody has gone back to a version with it, or its owner has refused that it goes
      await takePagesAgain(tx, source.id, known.filter(({ hasDocument, isLeftOut }) => hasDocument && isLeftOut).map(({ address }) => address))
      const starts = [...new Set(start.flatMap((one) => this.addresses.asWritten(one)?.href ?? []))]
      const again = known
        .filter((page) => (page.hasDocument || page.isLeftOut || !['gone', 'left_out', null].includes(page.result)) && page.depth <= this.depth && !starts.includes(page.address) && this.takes(new URL(page.address)))
        .toSorted((a, b) => Number(b.hasDocument) - Number(a.hasDocument) || a.depth - b.depth || a.place - b.place)
        .slice(0, Math.max(0, this.most - starts.length))
      // without the pages to which it leads, a page is asked for as a whole
      const isKnown = ({ mark, stands, hasLinks, depth }: Pick<KnownPage, 'mark' | 'stands' | 'hasLinks' | 'depth'>) => !reading.fromNew && mark !== null && stands === mark && (hasLinks || depth >= this.depth)
      const byAddress = new Map(known.map((page) => [page.address, page]))
      const first = starts.slice(0, this.most).map((address) => ({ address, isKnown: byAddress.has(address) && isKnown(byAddress.get(address)!) }))
      await beginPages(tx, source.id, reading.number, { starts: first, again: again.map((page) => ({ address: page.address, isKnown: isKnown(page) })) })
    })
  }

  /** Without one of its first pages, nobody knows whether the others are gone or only the way to them. */
  private async isThere(): Promise<void> {
    const { source, work: { reading } } = this
    const all = await this.inArea<Awaited<ReturnType<typeof pagesBesideBase>>>('sources.starts', async (tx) => {
      const base = await getBase(tx, source.base)
      if (!base) throw new Taken()
      return pagesBesideBase(tx, base, source)
    })
    const why = noStartOf(all.filter(({ asked, depth }) => depth === 0 && asked === reading.number))
    if (why !== null) throw why === 'no_browser' ? new GivenUp(why, null) : new GivenUp('no_answer', why)
  }

  private readAll(pages: NextPage[], ways: number): Promise<void> {
    return eachAtOnce(pages, ways, this.work.signal, async (page, signal) => {
      if (await this.work.isStopped()) throw new Taken()
      await this.read(page, signal)
    })
  }

  // --- One page -----------------------------------------------------------------------------------------------------------------------------

  private async read(page: NextPage, signal: AbortSignal): Promise<void> {
    const from = performance.now()
    const got = await this.ask(page, signal)
    if (isOfTheSite(got)) {
      this.lost.push(page.address)
      if (this.lost.length >= MOST_ERRORS) {
        // a part of a site can be broken for months, and all the others are there
        if (!(await this.site.answers(page.address, signal))) throw new Rest('no_answer', got.kind === 'no' ? (got.status === null ? got.why : String(got.status)) : null, null, this.lost)
        this.lost = []
      }
    } else this.lost = []
    const { saved, links, isAll } = await this.savedOf(page, got, signal, () => Math.round(performance.now() - from))
    const { store } = this.parts
    const { areaId, held, until } = this.work
    const keep = (what: SavedPage, to: FoundLink[]) => store.inArea(areaId, (tx) => savePage(tx, held, page.address, what, { links: to, isAll, most: this.most, deepest: this.depth, until: until() }), 'sources.page')
    let isIn = false
    try {
      isIn = await keep(saved, links)
    } catch (err) {
      // the database cannot keep what the page says. The others of the site do not wait for that
      if (!isOfTheValues(err)) throw err
      if (await keep({ said: 'other', why: 'unreadable', status: saved.status }, [])) return void (saved.text?.file && (await this.parts.files.drop(areaId, saved.text.file, this.giver)))
    } finally {
      if (!isIn && saved.text?.file) await this.parts.files.drop(areaId, saved.text.file, this.giver).catch(() => {})
    }
    if (!isIn) throw new Taken()
  }

  private async ask({ address, before, turn, way }: NextPage, signal: AbortSignal): Promise<Got> {
    if (hasRoute(address)) return this.shellOf(address, signal)
    // a first page comes whole each time: from there the way goes to pages that are new. And of a page that is empty without its scripts the site only knows that the empty one is the same
    return this.asked(address, turn === 0 || way === 'browser' || this.settings.read === 'browser' ? null : before, signal)
  }

  private async asked(address: string, before: NextPage['before'], signal: AbortSignal): Promise<Got> {
    for (let tries = 1; ; tries++) {
      const got = await this.site.get(address, before, signal)
      if (got.kind !== 'no' || got.how !== 'busy') return got
      this.leaveAlone(address, got, tries)
    }
  }

  /** The site has asked for a pause. A short one is made here, and with a long one the reading rests. */
  private leaveAlone(address: string, { waitMs: said, status }: { waitMs?: number | null; status: number | null }, tries: number): void {
    const waitMs = said ?? 5_000 * 4 ** (tries - 1)
    this.parts.gates.rest(new URL(address).host, Math.min(waitMs, LONGEST_REST_MS))
    if (waitMs > SHORT_REST_MS || tries === MOST_BUSY) throw new Rest('busy', String(status), waitMs, this.lost)
  }

  /** What the site gives for every address behind the `#` of a page. */
  private async shellOf(address: string, signal: AbortSignal): Promise<Got> {
    const plain = withoutRoute(address)
    let shell = this.shells.get(plain)
    if (!shell) {
      shell = this.asked(plain, null, signal)
      this.shells.set(plain, shell)
      if (this.shells.size > MOST_SHELLS) this.shells.delete(this.shells.keys().next().value!)
      shell.then(({ kind }) => kind === 'no' && this.shells.delete(plain), () => this.shells.delete(plain))
    }
    const got = await shell
    // whoever is led on keeps what stands behind the "#"
    return got.kind === 'moved' ? { ...got, to: withoutRoute(got.to) + new URL(address).hash } : got
  }

  // --- In a browser -------------------------------------------------------------------------------------------------------------------------

  private async browserFor({ read, waitsFor, most }: WebsiteSettings): Promise<InBrowser | null> {
    if (read === 'plain') return null
    const { parts: { browsers }, work: { areaId } } = this
    const missing = browsers ? await browsers.missing(areaId) : 'no_service'
    if (browsers && (missing === null || missing === 'away')) return new InBrowser({ readers: browsers.readers, language: null }, this.site, { waitsFor, most }, `${areaId}/${this.source.id}`)
    // the others are read, and each page that needs one says so in the report
    if (read === 'browser') throw new GivenUp('no_browser', missing)
    return null
  }

  /** Null: there is no browser now. */
  private async open(address: string, document: Document, signal: AbortSignal): Promise<Opened | null> {
    if (!this.browser || performance.now() < this.noBrowserUntil) return null
    for (let tries = 1; ; tries++) {
      try {
        const opened = await this.browser.open(address, document, signal)
        if (opened.kind !== 'no' || opened.how !== 'busy') return opened
        this.leaveAlone(address, opened, tries)
      } catch (err) {
        if (!(err instanceof NoBrowser)) throw err
        // the others who read a website have them all, and one of them will end
        if (err.isBusy) throw new Rest('no_browser', null, NEXT_BROWSER_MS, this.lost, false)
        if (this.settings.read === 'browser') throw new Rest('no_browser', null, null, this.lost)
        this.noBrowserUntil = performance.now() + NEXT_BROWSER_MS
        return null
      }
    }
  }

  // --- What came of it ----------------------------------------------------------------------------------------------------------------------

  private async savedOf(page: NextPage, got: Got, signal: AbortSignal, tookMs: () => number): Promise<{ saved: SavedPage; links: FoundLink[]; isAll?: boolean }> {
    const { address, depth, isLeftOut, before } = page
    const url = new URL(address)
    if (got.kind === 'no') return { saved: { said: got.how === 'busy' ? 'broken' : got.how, why: got.why, status: got.status, leadsTo: got.leadsTo ?? null }, links: [] }
    const plain: HowRead = { way: 'plain', ms: tookMs() }
    if (got.kind === 'same') return { saved: { said: 'same', status: 304, how: plain }, links: [] }
    if (got.kind === 'moved') return this.ledTo(page, got.to, got.status)
    const takes = this.takes(url) && !isLeftOut
    const said = { etag: got.etag, modified: got.modified }
    if (got.kind === 'file') {
      const digest = sha256(got.bytes)
      const mark = sha256(digest, got.name!)
      const file = !takes || before?.mark === mark ? null : await this.keep(got.name!, got.type, got.bytes)
      if (typeof file === 'object' && file !== null) return { saved: { said: 'other', why: file.why, status: 200, how: plain }, links: [] }
      return { saved: { said: 'page', status: 200, how: plain, text: { ...said, title: isLeftOut ? null : got.name, canonical: null, digest, mark, changedOn: dateOf(got.modified), file, marks: [], about: { isFile: true } } }, links: [] }
    }

    const { how, seen, end } = await lookAtPage({ reader: this.parts.reader, settings: this.settings, addresses: this.addresses, open: (...one) => this.open(...one), tookMs }, address, got, signal)
    if (end.kind === 'moved') return this.ledTo(page, end.to, 200, how)
    if (!seen) return { saved: { ...(end as Extract<typeof end, { kind: 'no' }>), how }, links: [] }
    const read = seen
    const found = read.isEnd ? [] : read.links
    const canonical = read.canonical === null ? null : (this.addresses.asWritten(read.canonical)?.href ?? null)
    // the address that it calls its own is as near as itself, and most pages have a link to it too
    const own = canonical === null || canonical === address ? [] : this.linksOf([canonical], depth)
    const links = [...own, ...this.linksOf(found, depth + 1).filter((link) => own.every((one) => one.address !== link.address))]
    const isAll = depth < this.depth || found.length === 0
    if (end.kind === 'no') return { saved: { said: end.said, why: end.why, status: end.status, leadsTo: end.leadsTo ?? null, how }, links }
    const digest = sha256(read.text.normalize('NFC').replace(/\s+/g, ' '))
    const title = read.title ?? titleOf(url)
    const mark = sha256(digest, title)
    // the first line of a file can say what the document is called, and which fields it has. A site does not say that
    const file = !takes || before?.mark === mark ? null : await this.keep(nameOfPage(title), 'text/markdown', new TextEncoder().encode(read.text.startsWith('---') ? `\n${read.text}` : read.text))
    if (typeof file === 'object' && file !== null) return { saved: { said: 'other', why: file.why, status: 200, how }, links }
    const madeOn = dateOf(read.madeOn)
    const about = { notes: read.notes, noticed: read.noticed, anchors: read.anchors, ...(madeOn && { madeAt: madeOn.toISOString() }) } as unknown as JsonObject
    const known = { ...said, canonical, digest, mark, changedOn: dateOf(read.changedOn) ?? dateOf(got.modified), file }
    // of what somebody has taken out, nothing is kept that a person can read
    return { saved: { said: 'page', status: 200, how, text: isLeftOut ? { ...known, title: null, marks: [], about: {} } : { ...known, title, marks: read.marks, about } }, links, isAll }
  }

  /** The page stands at another address. That one is as many clicks away. */
  private ledTo({ depth }: NextPage, to: string, status: number, how: HowRead | null = null): { saved: SavedPage; links: FoundLink[] } {
    const href = this.addresses.asWritten(to)?.href ?? to
    return { saved: { said: 'moved', status, leadsTo: href, how }, links: this.linksOf([href], depth) }
  }

  /** Those that the source takes. The way from a first page to the next one is gone also where it is not taken: there are the links to the others. */
  private linksOf(found: readonly string[], depth: number): FoundLink[] {
    if (depth > this.depth) return []
    const all = found.flatMap((link) => {
      const url = this.addresses.asWritten(link)
      return url && (this.takes(url) || (depth === 0 && this.addresses.hosts.has(url.host))) ? [url.href] : []
    })
    return [...new Set(all)].map((address) => ({ address, depth }))
  }

  /** Its number, or why the area does not take such a file. */
  private keep(name: string, type: string, bytes: Uint8Array): Promise<string | { why: string }> {
    return keepFile(this.parts.files, this.work.areaId, this.giver, { name, type, bytes })
  }
}

/** Why none of the first pages can be read, when that says nothing about the other pages. Null: one can, or the site says itself that they are not there or not for programs. */
export function noStartOf(starts: ReadonlyArray<{ said: string | null; why: string | null }>): string | null {
  const isLost = ({ said, why }: { said: string | null; why: string | null }) => said === 'broken' || (said === 'closed' && (why === 'sign_in' || why === 'forbidden'))
  return starts.length > 0 && starts.every(isLost) ? (starts[0]!.why ?? 'status') : null
}

/** What PostgreSQL says about what it was given, and not about itself: a character that no text can have, a number that is too large, the same row twice. It says so each time. */
const isOfTheValues = (err: unknown): boolean => err instanceof StoreError && /^(?:21|22|23|54)/.test(String((err.cause as { errno?: unknown } | null)?.errno ?? ''))

/** `https://help.example.com/guides/late-orders.html`: "late orders" */
function titleOf(url: URL): string {
  const last = (hasRoute(url.href) ? url.hash.replace(/^#!?|\?.*$/g, '') : url.pathname).split('/').filter((part) => part !== '').at(-1)
  if (last === undefined) return url.host
  let name = last
  try {
    name = decodeURIComponent(last)
  } catch {
    // as it is written, then
  }
  return startOf(name.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[-_+\p{Cc}]+/gu, ' ').trim(), 200) || url.host
}

/** What a site says about the day on which it has changed a page. One of tomorrow, or of before there were websites, says nothing. */
function dateOf(written: string | null): Date | null {
  if (written === null) return null
  const at = Date.parse(written)
  return at > Date.UTC(1990, 0) && at < Date.now() + 86_400_000 ? new Date(at) : null
}
