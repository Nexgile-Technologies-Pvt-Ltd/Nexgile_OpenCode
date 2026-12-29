/**
 * One reading of a website, from its first pages to the last one it may take. Each page is saved by itself with the addresses that it leads to, so another program goes on with
 * the next one where this one has ended. Few clicks come first: what is far away is left out when there are more pages than the source may take.
 */
import { createHash } from 'node:crypto'
import type { Clock, JsonObject } from '../contracts/index.ts'
import type { Files } from '../files/index.ts'
import type { InsideRules } from '../http/index.ts'
import {
  beginPages, type FileGiver, type FoundLink, getBase, getSource, type HeldReading, holdReading, keepReadFiles, type KnownPage, type NextPage, nextPages, pagesBesideBase, type ReadingRow, restReading, type SavedPage, savePage, type SourceRow, type Store, StoreError, takePagesAgain,
} from '../store/index.ts'
import { isTaken } from './addresses.ts'
import { AT_ONCE } from './gates.ts'
import type { PageReader } from './page-reader.ts'
import type { Got, SiteParts, SiteSignIn } from './site.ts'
import { canBeRead, Site } from './site.ts'
import { addressesOf, websiteOf } from './settings.ts'

/** So many pages of a source are on their way to the same moment, over all of its hosts. */
const MOST_WAYS = 6
const PAGES_AT_ONCE = 50
/** So many times in a row the site has not answered as it should. Then it is left alone. */
const MOST_ERRORS = 10
/** A site that asks for a short pause gets it in the middle of the reading. */
const SHORT_REST_MS = 60_000
const LONGEST_REST_MS = 3_600_000
const MOST_BUSY = 3
export const RESTS_MS = [60_000, 300_000, 900_000] as const
const LONGEST_READING_MS = 86_400_000
const KEEP_FILES_EVERY_MS = 600_000
const KEEP_FILES_MS = 86_400_000
/** What stands beside the fields of a sign-in is the page. Fewer words are only the sign-in. */
const WORDS_BESIDE_A_SIGN_IN = 60

export interface WebsiteParts extends SiteParts {
  store: Store
  clock: Pick<Clock, 'now' | 'waitUntil'>
  files: Pick<Files, 'begin' | 'receive' | 'drop'>
  reader: PageReader
  /** The hosts of the own network that sources of this area may read. */
  insideOf(areaId: string): InsideRules
  /** What a connection of the area signs in with. Null: the area has no such connection, or it signs in in another way. */
  signInOf(areaId: string, connection: string): Promise<SiteSignIn | null>
}

/** How the reading has ended. `rest`: later there is more of it. */
export type Ended =
  | { kind: 'read' }
  /** `isPart`: something of it was read. */
  | { kind: 'given_up'; why: 'no_answer' | 'busy' | 'too_long' | 'connection' | 'no_room'; aboutWhy: string | null }
  | { kind: 'rest'; until: Date }
  | { kind: 'taken' }

class Rest extends Error {
  constructor(readonly why: 'busy' | 'no_answer', readonly aboutWhy: string | null, readonly ms: number | null, readonly again: readonly string[]) {
    super('The site is left alone for a while.')
  }
}
class GivenUp extends Error {
  constructor(readonly why: 'no_answer' | 'too_long' | 'connection' | 'no_room', readonly aboutWhy: string | null) {
    super('This reading cannot go on.')
  }
}
class Taken extends Error {}

export interface Work {
  areaId: string
  reading: ReadingRow
  held: HeldReading
  signal: AbortSignal
  until(): Date
  /** Somebody has stopped the area. */
  isStopped(): Promise<boolean>
}

export async function readWebsite(parts: WebsiteParts, work: Work): Promise<Ended> {
  try {
    await new WebsiteReading(parts, work).run()
    return { kind: 'read' }
  } catch (err) {
    work.signal.throwIfAborted()
    if (err instanceof Taken) return { kind: 'taken' }
    if (err instanceof GivenUp) return { kind: 'given_up', why: err.why, aboutWhy: err.aboutWhy }
    if (!(err instanceof Rest)) throw err
    if (work.reading.rests >= RESTS_MS.length) return { kind: 'given_up', why: err.why, aboutWhy: err.aboutWhy }
    const until = new Date(parts.clock.now().getTime() + Math.min(Math.max(err.ms ?? 0, RESTS_MS[work.reading.rests]!), LONGEST_REST_MS))
    await parts.store.inArea(work.areaId, (tx) => restReading(tx, work.held, until, err.again), 'sources.rest')
    return { kind: 'rest', until }
  }
}

const sha256 = (...texts: Array<string | Uint8Array>): string => {
  const hash = createHash('sha256')
  for (const text of texts) hash.update(text).update('\0')
  return hash.digest('hex').slice(0, 40)
}
/** One that is not a break of the site: it has answered, and it says something about this page only. */
const isOfTheSite = (got: Got): boolean => got.kind === 'no' && got.how === 'broken' && !['other_site', 'loop', 'host_inside', 'host_never'].includes(got.why)

class WebsiteReading {
  private source!: SourceRow
  private site!: Site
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
    this.addresses = addressesOf(settings.start)
    const { hosts } = this.addresses
    this.takes = (url) => hosts.has(url.host) && canBeRead(url, settings.files) && isTaken(settings, url)
    this.most = settings.most
    this.depth = settings.depth
    this.site = new Site(this.parts, { hosts, inside: this.parts.insideOf(areaId), files: settings.files, signIn })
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
      await this.readAll(pages, Math.min(MOST_WAYS, AT_ONCE * hosts.size))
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
    const all = await this.inArea<Awaited<ReturnType<typeof pagesBesideBase>>>('sources.starts', async (tx) => pagesBesideBase(tx, (await getBase(tx, source.base))!, source))
    const why = noStartOf(all.filter(({ asked, depth }) => depth === 0 && asked === reading.number))
    if (why !== null) throw new GivenUp('no_answer', why)
  }

  private async readAll(pages: NextPage[], ways: number): Promise<void> {
    const over = new AbortController()
    const signal = AbortSignal.any([this.work.signal, over.signal])
    const waiting = [...pages]
    const ends = await Promise.allSettled(Array.from({ length: Math.min(ways, pages.length) }, async () => {
      try {
        for (let page = waiting.shift(); page && !signal.aborted; page = waiting.shift()) {
          if (await this.work.isStopped()) throw new Taken()
          await this.read(page, signal)
        }
      } catch (err) {
        over.abort()
        throw err
      }
    }))
    this.work.signal.throwIfAborted()
    // the first one that has said why, and not those that were ended by it
    const problem = ends.find((end) => end.status === 'rejected' && (end.reason instanceof Rest || end.reason instanceof GivenUp || end.reason instanceof Taken))
      ?? ends.find((end) => end.status === 'rejected' && (end.reason as Error | null)?.name !== 'AbortError')
    if (problem) throw (problem as PromiseRejectedResult).reason
  }

  // --- One page -----------------------------------------------------------------------------------------------------------------------------

  private async read(page: NextPage, signal: AbortSignal): Promise<void> {
    const got = await this.ask(page, signal)
    if (isOfTheSite(got)) {
      this.lost.push(page.address)
      if (this.lost.length >= MOST_ERRORS) {
        // a part of a site can be broken for months, and all the others are there
        if (!(await this.site.answers(page.address, signal))) throw new Rest('no_answer', got.kind === 'no' ? (got.status === null ? got.why : String(got.status)) : null, null, this.lost)
        this.lost = []
      }
    } else this.lost = []
    const { saved, links, isAll } = await this.savedOf(page, got, signal)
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

  private async ask({ address, before, turn }: NextPage, signal: AbortSignal): Promise<Got> {
    const { gates } = this.parts
    for (let tries = 1; ; tries++) {
      // a first page comes whole each time: from there the way goes to pages that are new
      const got = await this.site.get(address, turn === 0 ? null : before, signal)
      if (got.kind !== 'no' || got.how !== 'busy') return got
      const waitMs = got.waitMs ?? 5_000 * 4 ** (tries - 1)
      gates.rest(new URL(address).host, Math.min(waitMs, LONGEST_REST_MS))
      if (waitMs > SHORT_REST_MS || tries === MOST_BUSY) throw new Rest('busy', String(got.status), waitMs, this.lost)
    }
  }

  private async savedOf(page: NextPage, got: Got, signal: AbortSignal): Promise<{ saved: SavedPage; links: FoundLink[]; isAll?: boolean }> {
    const { address, depth, isLeftOut, before } = page
    const url = new URL(address)
    if (got.kind === 'no') return { saved: { said: got.how === 'busy' ? 'broken' : got.how, why: got.why, status: got.status, leadsTo: got.leadsTo ?? null }, links: [] }
    if (got.kind === 'same') return { saved: { said: 'same', status: 304 }, links: [] }
    if (got.kind === 'moved') return this.ledTo(page, got.to, got.status)
    const takes = this.takes(url) && !isLeftOut
    const said = { etag: got.etag, modified: got.modified }
    if (got.kind === 'file') {
      const digest = sha256(got.bytes)
      const mark = sha256(digest, got.name!)
      const file = !takes || before?.mark === mark ? null : await this.keep(got.name!, got.type, got.bytes)
      if (typeof file === 'object' && file !== null) return { saved: { said: 'other', why: file.why, status: 200 }, links: [] }
      return { saved: { said: 'page', status: 200, text: { ...said, title: isLeftOut ? null : got.name, canonical: null, digest, mark, changedOn: dateOf(got.modified), file, marks: [], about: { isFile: true } } }, links: [] }
    }

    const read = await this.parts.reader(got.bytes, { address, charset: got.charset }, signal)
    if (!read) return { saved: { said: 'other', why: 'unreadable', status: 200 }, links: [] }
    if (read.goesTo !== null && read.goesTo !== address) {
      const to = this.addresses.asWritten(read.goesTo)
      if (to && to.href !== address) return this.addresses.hosts.has(to.host) ? this.ledTo(page, to.href, 200) : { saved: { said: 'broken', why: 'other_site', status: 200, leadsTo: to.href }, links: [] }
    }
    const found = read.isEnd ? [] : read.links
    const links = this.linksOf(found, depth + 1)
    const canonical = read.canonical === null ? null : (this.addresses.asWritten(read.canonical)?.href ?? null)
    const isAll = depth < this.depth || found.length === 0
    if (canonical !== null && canonical !== address) links.unshift(...this.linksOf([canonical], depth))
    if (read.isClosed) return { saved: { said: 'closed', why: 'noindex', status: 200 }, links }
    const words = read.text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length
    if (read.asksForPassword && words < WORDS_BESIDE_A_SIGN_IN) return { saved: { said: 'closed', why: 'sign_in', status: 200 }, links }
    if (words === 0 || read.needsScripts) return { saved: { said: 'other', why: read.needsScripts ? 'scripts' : read.hasPictures ? 'pictures' : 'empty', status: 200 }, links }
    const digest = sha256(read.text.normalize('NFC').replace(/\s+/g, ' '))
    const title = read.title ?? titleOf(url)
    const mark = sha256(digest, title)
    // the first line of a file can say what the document is called, and which fields it has. A site does not say that
    const file = !takes || before?.mark === mark ? null : await this.keep('page.md', 'text/markdown', new TextEncoder().encode(read.text.startsWith('---') ? `\n${read.text}` : read.text))
    if (typeof file === 'object' && file !== null) return { saved: { said: 'other', why: file.why, status: 200 }, links }
    const about = { notes: read.notes, noticed: read.noticed, anchors: read.anchors } as unknown as JsonObject
    const known = { ...said, canonical, digest, mark, changedOn: dateOf(read.changedOn) ?? dateOf(got.modified), file }
    // of what somebody has taken out, nothing is kept that a person can read
    return { saved: { said: 'page', status: 200, text: isLeftOut ? { ...known, title: null, marks: [], about: {} } : { ...known, title, marks: read.marks, about } }, links, isAll }
  }

  /** The page stands at another address. That one is as many clicks away. */
  private ledTo({ depth }: NextPage, to: string, status: number): { saved: SavedPage; links: FoundLink[] } {
    const href = this.addresses.asWritten(to)?.href ?? to
    return { saved: { said: 'moved', status, leadsTo: href }, links: this.linksOf([href], depth) }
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
  private async keep(name: string, type: string, bytes: Uint8Array): Promise<string | { why: string }> {
    const { files } = this.parts
    const { areaId } = this.work
    const begun = await files.begin({ areaId, by: this.giver, name, type, size: bytes.length, forBase: 'source' })
    if (begun.kind === 'refused') {
      if (begun.reason === 'too_many_files' || begun.reason === 'area_full') throw new GivenUp('no_room', null)
      return { why: begun.reason === 'file_empty' ? 'empty' : begun.reason === 'file_too_large' ? 'too_large' : 'unreadable' }
    }
    try {
      const received = await files.receive({ areaId, id: begun.file.id, by: this.giver, from: 0, bytes: once(bytes) })
      if (received.kind === 'refused') throw new Error(`The file of a page was not taken: ${received.reason}`)
      return begun.file.id
    } catch (err) {
      await files.drop(areaId, begun.file.id, this.giver).catch(() => {})
      throw err
    }
  }
}

/** Why none of the first pages can be read, when that says nothing about the other pages. Null: one can, or the site says itself that they are not there or not for programs. */
export function noStartOf(starts: ReadonlyArray<{ said: string | null; why: string | null }>): string | null {
  const isLost = ({ said, why }: { said: string | null; why: string | null }) => said === 'broken' || (said === 'closed' && (why === 'sign_in' || why === 'forbidden'))
  return starts.length > 0 && starts.every(isLost) ? (starts[0]!.why ?? 'status') : null
}

/** What PostgreSQL says about a value: a character that no text can have, or a number that is too large. */
const isOfTheValues = (err: unknown): boolean => err instanceof StoreError && String((err.cause as { errno?: unknown } | null)?.errno ?? '').startsWith('22')

async function* once(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  yield bytes
}

/** `https://help.example.com/guides/late-orders.html`: "late orders" */
function titleOf(url: URL): string {
  const last = url.pathname.split('/').filter((part) => part !== '').at(-1)
  if (last === undefined) return url.host
  let name = last
  try {
    name = decodeURIComponent(last)
  } catch {
    // as it is written, then
  }
  return name.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[-_+\p{Cc}]+/gu, ' ').trim().slice(0, 200) || url.host
}

/** What a site says about the day on which it has changed a page. One of tomorrow, or of before there were websites, says nothing. */
function dateOf(written: string | null): Date | null {
  if (written === null) return null
  const at = Date.parse(written)
  return at > Date.UTC(1990, 0) && at < Date.now() + 86_400_000 ? new Date(at) : null
}
