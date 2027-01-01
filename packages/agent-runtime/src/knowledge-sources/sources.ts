/**
 * The sources of a knowledge base, for people and for programs with a key (KBS-6): what is read, how often, and what came of it. The reading itself is in `keeper.ts`.
 *
 * Whoever may change the documents of a base sees its sources, reads them now and pauses them. Its owner and the administrators say which ones there are.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { createHash } from 'node:crypto'
import { cronProblem } from '@nexgile/agent-spec/schema'
import { isSelector } from '@nexgile/file-readers/web-page'
import type { Clock, JsonObject } from '../contracts/index.ts'
import { type InsideRules, wayTo } from '../http/index.ts'
import { baseFor, BaseRefused, standsOutside } from '../knowledge-bases/allowed.ts'
import { actorOf, madeByOf } from '../knowledge-bases/of-version.ts'
import { type Asker, type BaseRights, NOBODY, readerOf } from '../knowledge-bases/rights.ts'
import { ONLY_HERE, readAsThere, type RightsThere } from '../knowledge-bases/there.ts'
import { addAreaEvent } from '../record/index.ts'
import type { OpensSystems } from './document-system.ts'
import type { OutsideOfBases } from '../search/index.ts'
import {
  addChange, addSource, type AreaTx, askWatchAgain, type BaseRow, basesOfConnection, broughtByReadings, countPages, deleteSource, endReading, getArea, getOpenReading, getSource, listPages, listReadings, listSources, namesOfSource, type NewsNow, newsNow, openReading, pauseSource, type PageFilter, type ReadingRow, type ReportedPage, setReadersOfSource, setSource,
  type SourceNow, type SourceRow, sourcesNow, type Store, tendNews, type SourceOfDocument, takePagesAgain, titlesOfSources, whereDocumentsComeFrom,
} from '../store/index.ts'
import { isPattern, pageAddress } from './addresses.ts'
import { Choosing, type GivenSystem, type PlacesThere, titleOfPlace, usualRepeat } from './choosing.ts'
import type { WhyNoBrowser } from './in-browser.ts'
import { newsView, type SourceNewsView } from './news-view.ts'
import { hostsToAsk, nextReading } from './keeper.ts'
import { addressesOf, DEEPEST, LONGEST_SELECTOR, MOST_PAGES, MOST_PATTERNS, MOST_PLACES, MOST_STARTS, saidOfWebsite, USUAL_WEBSITE, WAYS_TO_READ, type WebsiteSettings, websiteOf } from './settings.ts'
import type { SiteSignIn } from './site.ts'
import { isSystem, systemOf, type SystemSource } from './there.ts'
import { type PageTries, type TriedPage, tryPage } from './try-page.ts'
import { whyNoBrowser } from './words.ts'

export const MOST_SOURCES = 20
/** So many pages of an area are tried at the same moment. The readings want the browsers too. */
export const MOST_TRIES = 2
const LONGEST_TITLE = 200
/** Every night at two, when few people look at the site. */
export const USUAL_REPEAT = '0 2 * * *'

export interface GivenWebsite extends Partial<WebsiteSettings> {
  start: readonly string[]
  /** Left out: the name of its first host. */
  title?: string
  /** Five fields of a schedule in the time zone of the area, no more often than once in an hour. Null: only when somebody asks for it. */
  repeats?: string | null
}
/** What only a source of a document system has. */
export interface AtOnce {
  /** What changes there is taken over within minutes, beside its schedule. Left out: it is. */
  atOnce?: boolean
}

/** What is left out stays as it is. */
export interface ChangedSource extends Partial<GivenWebsite>, AtOnce {
  /** Of a source that reads a document system, in the place of the pages of a website. */
  system?: Partial<Pick<GivenSystem, 'connection' | 'place' | 'rights'>>
}

/** Where a source of a document system reads, and whose rights hold there. */
export type SystemView = Pick<SystemSource, 'connection' | 'place' | 'placeKind' | 'names' | 'url' | 'rights'>

export interface SourceView extends Omit<SourceRow, 'settings' | 'fromNew' | 'messageId' | 'readings' | 'rightsFrom'>, Omit<SourceNow, 'source'> {
  /** Null: it reads a document system. */
  website: WebsiteSettings | null
  /** Null: it reads a website. */
  system: SystemView | null
  /** How it hears of what is new there. Null: it reads a website. */
  news: SourceNewsView | null
  /** Names what somebody can say with `set`. Whoever sends it along changes nothing that they have not seen. */
  seen: string
  may: Pick<BaseRights, 'change' | 'set'>
}

export interface Report {
  pages: ReportedPage[]
  /** How many pages of the whole report are in each group, whatever somebody looks for. */
  groups: Record<string, number>
  /** With what looks like an order to a model. */
  marked: number
  /** So many fit what somebody looks for. */
  count: number
  /** The address after which more of them come. Null: these are the last ones. */
  next: string | null
}

/** One line of what came in. */
export interface CameIn extends ReadingRow {
  /** One of the documents. Null: it has none, or whoever asks may not read it there. */
  title: string | null
  /** What became of it. Null: only rights have changed. */
  what: 'put' | 'remove' | null
  /** From the first change there, or from the first notice, to the end of the reading. Null: nobody knows when it was changed. */
  foundAfterMs: number | null
}

export interface SourcesParts {
  store: Store
  clock: Pick<Clock, 'now'>
  /** Which bases are searched in an index of the company. */
  outside?: Pick<OutsideOfBases, 'of'>
  insideOf(areaId: string): InsideRules
  signInOf(areaId: string, connection: string): Promise<SiteSignIn | null>
  /** The document systems that sources can read, and who may read there. Null: there are none. */
  documents?: { systems: OpensSystems; rights: RightsThere; /** Under which address people and systems reach this Runtime. */ origin?: string } | null
  /** For "Try it with one page", and for sources that open pages in a browser. Null, or left out: neither of them is there. */
  pages?: (PageTries & { isStopped(areaId: string): Promise<boolean> }) | null
  /** There is a reading to begin, or one has ended. */
  ring(): void
  /** There is a change to be read. */
  onChange(): void
}

export class KnowledgeSources {
  private readonly choosing: Choosing | null
  private readonly there: RightsThere
  /** So many pages are tried now, for each area. */
  private readonly tries = new Map<string, number>()

  constructor(private readonly parts: SourcesParts) {
    this.there = parts.documents?.rights ?? ONLY_HERE
    this.choosing = parts.documents ? new Choosing(parts.documents.systems) : null
  }

  /** The bases that read something with this connection, for whoever wants to take it away. */
  async basesOf(areaId: string, connection: string): Promise<Array<{ id: string; title: string }>> {
    const bases = await this.parts.store.inArea(areaId, (tx) => basesOfConnection(tx, connection), 'sources.of_connection')
    return bases.map(({ id, title }) => ({ id, title }))
  }

  /** The titles of these bases, by the names of the connections. */
  async basesByConnection(areaId: string): Promise<Map<string, string[]>> {
    const bases = await this.parts.store.inArea(areaId, (tx) => basesOfConnection(tx, null), 'sources.of_connections')
    return new Map(Map.groupBy(bases, ({ connection }) => connection).entries().map(([name, some]) => [name, some.map(({ title }) => title)]))
  }

  /** The oldest first. */
  list(areaId: string, asker: Asker, base: string): Promise<SourceView[]> {
    return this.parts.store.inArea(areaId, async (tx) => {
      const { base: row, may } = await baseFor(tx, asker, base, 'change')
      const now = new Map((await sourcesNow(tx, row)).map((one) => [one.source, one]))
      const news = new Map((await newsNow(tx, base)).map((one) => [one.source, one]))
      return (await listSources(tx, base)).map((source) => this.viewOf(source, now.get(source.id)!, news.get(source.id), may))
    }, 'sources.list')
  }

  /** Where these documents of bases come from, by their names. */
  ofDocuments(areaId: string, documents: ReadonlyArray<{ name: string; source: string }>): Promise<Map<string, SourceOfDocument>> {
    return documents.length === 0 ? Promise.resolve(new Map()) : this.parts.store.inArea(areaId, (tx) => whereDocumentsComeFrom(tx, documents), 'sources.of_documents')
  }

  /** What the sources with these numbers are called, for whoever sees a version that one has brought. One that is deleted is not among them. */
  titles(areaId: string, ids: readonly string[]): Promise<Map<string, string>> {
    return ids.length === 0 ? Promise.resolve(new Map()) : this.parts.store.inArea(areaId, (tx) => titlesOfSources(tx, ids), 'sources.titles')
  }

  get(areaId: string, asker: Asker, base: string, id: string): Promise<SourceView> {
    return this.parts.store.inArea(areaId, (tx) => this.view(tx, asker, base, id), 'sources.view')
  }

  private async view(tx: AreaTx, asker: Asker, base: string, id: string): Promise<SourceView> {
    const { base: row, may } = await baseFor(tx, asker, base, 'change')
    const source = await sourceOf(tx, base, id)
    return this.viewOf(source, (await sourcesNow(tx, row)).find((one) => one.source === id)!, (await newsNow(tx, base)).find((one) => one.source === id), may)
  }
  private viewOf(source: SourceRow, now: SourceNow, news: NewsNow | undefined, may: BaseRights): SourceView {
    return { ...viewOf(source, now, may), news: isSystem(source.kind) ? newsView(source, news, this.parts.documents?.origin ?? null) : null }
  }

  /** What an administrator can choose from in a document system: with `within` what is in one place, and else what there is at the top. */
  async places(areaId: string, asker: Asker, base: string, asked: { connection: string; within?: string | null; page?: string | null; words?: string | undefined; signal?: AbortSignal | undefined }): Promise<PlacesThere> {
    await this.parts.store.inArea(areaId, (tx) => baseFor(tx, asker, base, 'set'), 'sources.may_choose')
    return this.chooser(asker).places(areaId, asked)
  }

  /** The account of such a connection sees what nobody has shown to this one. */
  private chooser(asker: Asker): Choosing {
    if (!asker.roles.has('administrator')) throw new BaseRefused('not_allowed', 'Only an administrator chooses what a source reads in a document system: the account of the connection sees more there than each person may.')
    if (!this.choosing) throw new BaseRefused('system_wrong', 'This Runtime reads no document systems.')
    return this.choosing
  }

  /** Why no source of this area can open pages in a browser. Null: they can. */
  async withoutBrowser(areaId: string): Promise<WhyNoBrowser | null> {
    const browsers = this.parts.pages?.browsers
    return browsers ? browsers.missing(areaId) : 'no_service'
  }

  /**
   * Reads one page as a source with these settings would, and shows what it takes. `source`: what is left out is as in this one. Nothing is kept of it
   * but a line in the record: who has tried which website.
   */
  async tryPage(areaId: string, asker: Asker, base: string, { address, source: id = null, ...given }: Partial<Omit<GivenWebsite, 'title' | 'repeats'>> & { address: string; source?: string | null }, signal: AbortSignal): Promise<TriedPage> {
    const { pages, store, clock } = this.parts
    if (!pages) throw new BaseRefused('no_browser', 'This Runtime tries no pages.')
    const old = await store.inArea(areaId, async (tx) => {
      await baseFor(tx, asker, base, 'set')
      const source = id === null ? null : await sourceOf(tx, base, id)
      if (source && isSystem(source.kind)) throw new BaseRefused('bad_source', 'This source reads a document system. Only a page of a website can be tried.')
      return source && websiteOf(source.settings)
    }, 'sources.may_try')
    if (await pages.isStopped(areaId)) throw new BaseRefused('area_stopped', 'This area is stopped, so no website is asked for it.')
    const website = await this.checked(areaId, asker, { ...USUAL_WEBSITE, start: [address], ...old, ...given }, old)
    const addresses = addressesOf(website.start, website.read !== 'plain')
    const url = asTyped(address, website.read !== 'plain')
    const page = url && addresses.asWritten(url.href)
    if (!page || !addresses.hosts.has(page.host)) throw new BaseRefused('bad_source', `"${address}" is no page of this source. Take one of ${[...addresses.hosts].join(', ')}.`)
    const signIn = website.connection === null ? null : await this.parts.signInOf(areaId, website.connection)
    if (website.connection !== null && signIn === null) throw new BaseRefused('bad_sign_in', `The connection "${website.connection}" is not there, or its secret cannot be used.`)
    const going = this.tries.get(areaId) ?? 0
    if (going >= MOST_TRIES) throw new BaseRefused('too_many_tries', `This area tries ${MOST_TRIES} pages already. Wait until one of them is there.`)
    this.tries.set(areaId, going + 1)
    try {
      await store.inArea(areaId, (tx) => addAreaEvent(tx, clock, { type: 'base.source_tried', v: 1, actor: actorOf(madeByOf(asker)), details: { base, ...(id !== null && { source: id }), host: page.host, read: website.read, connection: website.connection } }), 'sources.tried')
      return await tryPage(pages, { areaId, address: page.href, settings: website, inside: this.parts.insideOf(areaId), signIn }, signal)
    } finally {
      this.tries.set(areaId, this.tries.get(areaId)! - 1)
    }
  }

  /** A website. It is read at once, and then as often as it says. */
  async add(areaId: string, asker: Asker, base: string, given: GivenWebsite): Promise<SourceView> {
    await this.mayAdd(areaId, asker, base)
    const website = await this.checked(areaId, asker, { ...USUAL_WEBSITE, ...given }, null)
    const said = saidOf({ title: given.title ?? new URL(website.start[0]!).host, repeats: given.repeats === undefined ? USUAL_REPEAT : given.repeats })
    const isTwin = ({ kind, settings }: SourceRow) => !isSystem(kind) && JSON.stringify(websiteOf(settings).start) === JSON.stringify(website.start)
    return this.keep(areaId, asker, base, { kind: 'website', settings: website as unknown as JsonObject, ...said, atOnce: true }, (others) => others.find(isTwin), 'has the same first pages')
  }

  /** A folder, a drive or a space of a document system, with the rights that its documents have there. */
  async addSystem(areaId: string, asker: Asker, base: string, given: GivenSystem & AtOnce): Promise<SourceView> {
    await this.mayAdd(areaId, asker, base)
    const { kind, source } = await this.chooser(asker).choose(areaId, given)
    const said = saidOf({ title: given.title ?? titleOfPlace(source, LONGEST_TITLE), repeats: given.repeats === undefined ? usualRepeat(kind) : given.repeats })
    const isTwin = (other: SourceRow) => other.kind === kind && systemOf(other.settings).place === source.place
    return this.keep(areaId, asker, base, { kind, settings: source as unknown as JsonObject, ...said, atOnce: given.atOnce ?? true }, (others) => others.find(isTwin), 'reads the same place')
  }

  private async mayAdd(areaId: string, asker: Asker, base: string): Promise<void> {
    await this.parts.store.inArea(areaId, (tx) => baseFor(tx, asker, base, 'set'), 'sources.may_add')
    const index = this.parts.outside?.of(areaId, base)
    if (index) throw standsOutside(index, 'What a source reads would be found by nobody.')
  }

  private async keep(areaId: string, asker: Asker, base: string, { kind, settings, title, repeats, atOnce }: Pick<SourceRow, 'kind' | 'settings' | 'title' | 'repeats' | 'atOnce'>, twinOf: (others: readonly SourceRow[]) => SourceRow | undefined, isTwin: string): Promise<SourceView> {
    const { store, clock } = this.parts
    const id = Bun.randomUUIDv7()
    await store.inArea(areaId, async (tx) => {
      await baseFor(tx, asker, base, 'set', { holds: true })
      const others = await listSources(tx, base)
      if (others.length >= MOST_SOURCES) throw new BaseRefused('too_many_sources', `This knowledge base has ${MOST_SOURCES} sources, and there can be no more.`)
      const twin = twinOf(others)
      if (twin) throw new BaseRefused('source_exists', `The source "${twin.title}" of this knowledge base ${isTwin}. Change that one.`)
      const at = clock.now()
      const { timeZone } = (await getArea(tx))!
      await addSource(tx, { id, base, kind, title, settings, repeats, atOnce, timeZone, nextAt: nextReading({ repeats, pausedAt: null }, timeZone, at), madeBy: madeByOf(asker) }, at)
      if (isSystem(kind)) await tendNews(tx, id, at)
      await openReading(tx, { id, kind, fromNew: true }, { askedBy: madeByOf(asker), hosts: hostsToAsk({ id, kind, settings }) }, at)
      await addAreaEvent(tx, clock, { type: 'base.source_added', v: 1, actor: actorOf(madeByOf(asker)), details: { base, source: id, kind, ...recorded({ kind, settings, repeats, atOnce }) } })
    }, 'sources.add')
    this.parts.ring()
    return this.get(areaId, asker, base, id)
  }

  /**
   * Changes what is named. With other pages or another place, a reading that goes on is ended, and a new one begins at once. `seen`: what this one has
   * looked at. When somebody else has changed it meanwhile, nothing is changed. Where all of it is so already nobody is refused: a request whose answer
   * got lost is sent again.
   */
  async set(areaId: string, asker: Asker, base: string, id: string, changed: ChangedSource, { seen }: { seen?: string } = {}): Promise<SourceView> {
    const { store, clock } = this.parts
    const before = await store.inArea(areaId, async (tx) => {
      await baseFor(tx, asker, base, 'set')
      return sourceOf(tx, base, id)
    }, 'sources.may_set')
    const { title: _title, repeats: _repeats, atOnce: _atOnce, ...content } = changed
    if (changed.atOnce !== undefined && !isSystem(before.kind)) throw new BaseRefused('bad_source', 'This source reads a website, and no website says what has changed. It is read by its schedule.')
    const { kind, settings } = isSystem(before.kind) ? await this.otherPlace(areaId, asker, before, content) : await this.otherPages(areaId, asker, before, content)
    await store.inArea(areaId, async (tx) => {
      const { base: row } = await baseFor(tx, asker, base, 'set', { holds: true })
      const source = await sourceOf(tx, base, id, { holds: true })
      const { title, repeats } = saidOf({ title: changed.title ?? source.title, repeats: changed.repeats === undefined ? source.repeats : changed.repeats })
      // what a program of before has written has no word of what is new since, and means the usual
      const isOtherContent = !Bun.deepEquals(isSystem(kind) ? settings : websiteOf(settings), isSystem(kind) ? source.settings : websiteOf(source.settings))
      const atOnce = changed.atOnce ?? source.atOnce
      if (!isOtherContent && title === source.title && repeats === source.repeats && atOnce === source.atOnce) return
      if (seen !== undefined && seen !== tokenOf(source)) throw new BaseRefused('changed', 'Somebody else has changed this source since you have opened it. Look at it once more, and then change it.')
      if (tokenOf(source) !== tokenOf(before)) throw new BaseRefused('changed', 'Somebody else has changed this source at the same moment. Look at it once more, and then change it.')
      if (isOtherContent && isSystem(kind)) {
        const twin = (await listSources(tx, base)).find((other) => other.id !== id && other.kind === kind && systemOf(other.settings).place === systemOf(settings).place)
        if (twin) throw new BaseRefused('source_exists', `The source "${twin.title}" of this knowledge base reads the same place. Change that one.`)
      }
      const at = clock.now()
      const { timeZone } = (await getArea(tx))!
      const nextAt = repeats === source.repeats ? source.nextAt : nextReading({ repeats, pausedAt: source.pausedAt }, timeZone, at)
      await setSource(tx, id, { title, settings, repeats, atOnce, timeZone, nextAt }, { isOtherContent }, at)
      if (isSystem(kind) && (isOtherContent || repeats !== source.repeats || atOnce !== source.atOnce)) await tendNews(tx, id, at)
      if (isOtherContent) {
        const open = await getOpenReading(tx, id)
        if (open) await endReading(tx, id, open.number, { state: 'stopped', why: 'changed' }, at)
        // from this moment on the rights of the system hold, and nobody has asked for them yet
        if (isSystem(kind) && systemOf(settings).rights === 'there' && systemOf(before.settings).rights === 'base') await setReadersOfSource(tx, row, id, [NOBODY])
        // whoever has paused it does not want that it goes on by itself
        if (source.pausedAt === null) await openReading(tx, { id, kind, fromNew: true }, { askedBy: madeByOf(asker), hosts: hostsToAsk({ id, kind, settings }) }, at)
      }
      if (isOtherContent || repeats !== source.repeats || atOnce !== source.atOnce) await addAreaEvent(tx, clock, { type: 'base.source_changed', v: 1, actor: actorOf(madeByOf(asker)), details: { base, source: id, before: recorded(source), after: recorded({ kind, settings, repeats, atOnce }) } })
    }, 'sources.set')
    this.parts.ring()
    return this.get(areaId, asker, base, id)
  }

  private async otherPages(areaId: string, asker: Asker, { kind, settings }: SourceRow, { system, ...pages }: ChangedSource): Promise<Pick<SourceRow, 'kind' | 'settings'>> {
    if (system !== undefined) throw new BaseRefused('bad_source', 'This source reads a website. It has no place in a document system.')
    const old = websiteOf(settings)
    return { kind, settings: (await this.checked(areaId, asker, { ...old, ...pages }, old)) as unknown as JsonObject }
  }

  /** The documents keep their names, so it stays with its system. */
  private async otherPlace(areaId: string, asker: Asker, { kind, settings }: SourceRow, { system = {}, ...pages }: ChangedSource): Promise<Pick<SourceRow, 'kind' | 'settings'>> {
    if (Object.values(pages).some((one) => one !== undefined)) throw new BaseRefused('bad_source', 'This source reads a place in a document system. It has no pages of a website.')
    const old = systemOf(settings)
    const wanted = { connection: system.connection ?? old.connection, place: system.place ?? old.place, rights: system.rights ?? old.rights }
    if (wanted.connection === old.connection && wanted.place === old.place && wanted.rights === old.rights) return { kind, settings }
    const chosen = await this.chooser(asker).choose(areaId, wanted)
    if (chosen.kind !== kind) throw new BaseRefused('bad_source', `The connection "${wanted.connection}" is one to another system. Add another source for it.`)
    return { kind, settings: chosen.source as unknown as JsonObject }
  }

  /** `documents` "go": everything that it has brought is taken out with one change, which can be undone like any other one. "stay": nobody keeps it up to date any more. */
  async remove(areaId: string, asker: Asker, base: string, id: string, documents: 'go' | 'stay'): Promise<{ change: number | null }> {
    const { store, clock } = this.parts
    const change = await store.inArea(areaId, async (tx) => {
      const { base: row } = await baseFor(tx, asker, base, 'set', { holds: true })
      const { kind, settings } = await sourceOf(tx, base, id, { holds: true })
      // nobody would ask any more who may read them, so nobody could
      if (documents === 'stay' && isSystem(kind) && systemOf(settings).rights === 'there') throw new BaseRefused('rights_there', 'These documents have the rights of the system that they come from, and nobody would keep them up to date. Take the documents out with the source, or first let everybody read them who searches in this knowledge base.')
      const at = clock.now()
      const names = documents === 'go' ? await namesOfSource(tx, row, id) : []
      const number = names.length === 0 ? null : await addChange(tx, base, madeByOf(asker), names.map((name) => ({ what: 'remove' as const, name })), at)
      await deleteSource(tx, id)
      await addAreaEvent(tx, clock, { type: 'base.source_deleted', v: 1, actor: actorOf(madeByOf(asker)), details: { base, source: id, documents, ...(number !== null && { change: number }) } })
      return number
    }, 'sources.remove')
    this.parts.ring()
    if (change !== null) this.parts.onChange()
    return { change }
  }

  /** Now, also while it is paused. When it is being read already, that reading is the answer. */
  async read(areaId: string, asker: Asker, base: string, id: string): Promise<SourceView> {
    const { store, clock } = this.parts
    await store.inArea(areaId, async (tx) => {
      await baseFor(tx, asker, base, 'change')
      const source = await sourceOf(tx, base, id, { holds: true })
      await openReading(tx, source, { askedBy: madeByOf(asker), hosts: hostsToAsk(source) }, clock.now())
    }, 'sources.read')
    this.parts.ring()
    return this.get(areaId, asker, base, id)
  }

  /** Nothing is read any more until somebody says so. A reading that goes on ends, and the texts of before stay. */
  async pause(areaId: string, asker: Asker, base: string, id: string, isPaused: boolean): Promise<SourceView> {
    const { store, clock } = this.parts
    await store.inArea(areaId, async (tx) => {
      await baseFor(tx, asker, base, 'change', { holds: true })
      const source = await sourceOf(tx, base, id, { holds: true })
      const at = clock.now()
      const open = isPaused ? await getOpenReading(tx, id) : null
      if (open) await endReading(tx, id, open.number, { state: 'stopped', why: 'paused' }, at)
      if ((source.pausedAt !== null) === isPaused) return
      const { timeZone } = (await getArea(tx))!
      await pauseSource(tx, id, isPaused ? asker.id : null, isPaused ? null : nextReading({ ...source, pausedAt: null }, timeZone, at), at)
      if (isSystem(source.kind)) await tendNews(tx, id, at)
      await addAreaEvent(tx, clock, { type: isPaused ? 'base.source_paused' : 'base.source_resumed', v: 1, actor: actorOf(madeByOf(asker)), details: { base, source: id } })
    }, 'sources.pause')
    this.parts.ring()
    return this.get(areaId, asker, base, id)
  }

  /** Whoever looks after a base sees how many documents there are, and the names of those that they may read there. Null: all of them. */
  private async readerThere(tx: AreaTx, asker: Asker, base: BaseRow, { kind, settings }: SourceRow): Promise<readonly string[] | null> {
    if (!isSystem(kind) || systemOf(settings).rights === 'base') return null
    return this.there.namesOf(tx, base, readerOf(asker))
  }

  /** What the last reading has found, page by page. */
  async report(areaId: string, asker: Asker, base: string, id: string, { after = null, limit = 50, ...filter }: PageFilter & { after?: string | null; limit?: number } = {}): Promise<Report> {
    const read = () => this.parts.store.inArea(areaId, async (tx) => {
      const { base: row } = await baseFor(tx, asker, base, 'change')
      const reader = await this.readerThere(tx, asker, row, await sourceOf(tx, base, id))
      const { groups, marked } = await countPages(tx, id)
      const found = await countPages(tx, id, { ...filter, reader })
      // one more than wanted says whether there are others
      const pages = await listPages(tx, id, { ...filter, reader, after, limit: limit + 1 })
      const hasMore = pages.length > limit
      return { pages: hasMore ? pages.slice(0, limit) : pages, next: hasMore ? pages[limit - 1]!.address : null, groups, marked, count: Object.values(found.groups).reduce((sum, one) => sum + one, 0) }
    }, 'sources.report')
    const { found, closed } = await readAsThere(this.there, areaId, base, read, ({ pages }) => pages.map(({ address }) => address))
    const pages = found.pages.filter(({ address }) => !closed.has(address))
    return { ...found, pages, count: found.count - (found.pages.length - pages.length) }
  }

  /** The newest first, below `after`. */
  readings(areaId: string, asker: Asker, base: string, id: string, { after = null, limit }: { after?: number | null; limit?: number } = {}): Promise<ReadingRow[]> {
    return this.parts.store.inArea(areaId, async (tx) => {
      await baseFor(tx, asker, base, 'change')
      await sourceOf(tx, base, id)
      return listReadings(tx, id, { before: after, ...(limit !== undefined && { limit }) })
    }, 'sources.readings')
  }

  /** What came in: only the readings that have brought something, or have seen other rights, the newest first. A title comes along when whoever asks may read the document there. */
  async cameIn(areaId: string, asker: Asker, base: string, id: string, { after = null, limit }: { after?: number | null; limit?: number } = {}): Promise<CameIn[]> {
    const read = () => this.parts.store.inArea(areaId, async (tx) => {
      const { base: row } = await baseFor(tx, asker, base, 'change')
      const reader = await this.readerThere(tx, asker, row, await sourceOf(tx, base, id))
      const readings = await listReadings(tx, id, { before: after, isNews: true, ...(limit !== undefined && { limit }) })
      const brought = await broughtByReadings(tx, row, id, readings.map(({ number }) => number), reader)
      return readings.map((reading) => ({ reading, brought: brought.get(reading.number)! }))
    }, 'sources.came_in')
    const namesOf = (all: Awaited<ReturnType<typeof read>>) => all.flatMap(({ brought: { name, title } }) => (name !== null && title !== null ? [name] : []))
    const { found, closed } = await readAsThere(this.there, areaId, base, read, namesOf)
    return found.map(({ reading, brought: { name, title, what, since } }) => ({
      ...reading, what, title: name !== null && closed.has(name) ? null : title, foundAfterMs: since === null || reading.endedAt === null ? null : Math.max(0, reading.endedAt.getTime() - since.getTime()),
    }))
  }

  /** Somebody wants to know now whether notices arrive: the system is asked for them once more. */
  async askAgain(areaId: string, asker: Asker, base: string, id: string): Promise<SourceView> {
    await this.parts.store.inArea(areaId, async (tx) => {
      await baseFor(tx, asker, base, 'change')
      const { kind } = await sourceOf(tx, base, id)
      if (!isSystem(kind)) throw new BaseRefused('bad_source', 'This source reads a website, and no website sends notices.')
      await askWatchAgain(tx, id, this.parts.clock.now())
    }, 'sources.ask_again')
    this.parts.ring()
    return this.get(areaId, asker, base, id)
  }

  /** A page whose document somebody has taken out comes with the next reading again. */
  async takeAgain(areaId: string, asker: Asker, base: string, id: string, address: string): Promise<void> {
    await this.parts.store.inArea(areaId, async (tx) => {
      const { base: row } = await baseFor(tx, asker, base, 'change')
      const source = await sourceOf(tx, base, id, { holds: true })
      const { groups } = await countPages(tx, id, { address, reader: await this.readerThere(tx, asker, row, source) })
      if (Object.keys(groups).length === 0 || (await takePagesAgain(tx, id, [address])).length === 0) throw new BaseRefused('not_there', 'Nobody has taken out this page.')
      await openReading(tx, source, { askedBy: madeByOf(asker), hosts: hostsToAsk(source) }, this.parts.clock.now())
    }, 'sources.take_again')
    this.parts.ring()
  }

  // --- What somebody has written ------------------------------------------------------------------------------------------------------------

  /** `before`: a connection that is there already stays, whoever changes something else. */
  private async checked(areaId: string, asker: Asker, { start, take, leave, depth, most, files, connection, read, waitsFor, leavesOut, places }: WebsiteSettings, before: WebsiteSettings | null): Promise<WebsiteSettings> {
    const wrong = (message: string) => new BaseRefused('bad_source', message)
    const starts = start.map((one) => {
      const url = asTyped(one, read !== 'plain')
      if (!url || !one.trim() || (!url.hostname.includes('.') && url.hostname !== 'localhost' && !url.hostname.startsWith('['))) throw wrong(`"${one}" is no address of a website. Write one such as https://help.example.com/.`)
      return url
    })
    const all = [...new Set(starts.map(({ href }) => href))]
    if (all.length === 0) throw wrong('Say with which page the reading begins, such as https://help.example.com/.')
    if (all.length > MOST_STARTS) throw wrong(`There can be ${MOST_STARTS} first pages. Take a page that leads to the others.`)
    const known = new Set((before?.start ?? []).map((one) => new URL(one).host))
    for (const url of starts) {
      if (known.has(url.host)) continue
      const way = await wayTo(url, this.parts.insideOf(areaId))
      if (way.kind === 'open' || way.why === 'unknown') continue
      throw way.why === 'never' ? new BaseRefused('host_never', `"${url.host}" leads to a place that the Runtime never asks.`) : new BaseRefused('host_inside', `"${url.host}" is in your own network. Whoever runs the installation allows that: connectionHosts: [${url.hostname}] of this area in the settings of the Runtime.`)
    }
    const patterns = (list: readonly string[]) => [...new Set(list.map((one) => one.trim()).filter((one) => one !== ''))]
    const [taken, left] = [patterns(take), patterns(leave)]
    for (const list of [taken, left]) {
      if (list.length > MOST_PATTERNS) throw wrong(`There can be ${MOST_PATTERNS} of these. A "*" stands for anything, as in /guides/*.`)
      const odd = list.find((one) => !isPattern(one) || one.length > 500)
      if (odd !== undefined) throw wrong(`"${odd}" names no pages. Begin with "/", as in /guides/*, where "*" stands for anything.`)
    }
    if (!Number.isInteger(depth) || depth < 0 || depth > DEEPEST) throw wrong(`Say with a number from 0 to ${DEEPEST} how many clicks away a page may be.`)
    if (!Number.isInteger(most) || most < 1 || most > MOST_PAGES) throw wrong(`Say with a number from 1 to ${MOST_PAGES.toLocaleString('en-US')} how many pages may be read.`)
    if (connection !== null && connection !== (before?.connection ?? null)) {
      // what a connection may see is for whoever looks after the area, and its texts are for everybody who searches in the base
      if (!asker.roles.has('administrator')) throw new BaseRefused('not_allowed', 'Only an administrator lets a source sign in with a connection: whoever searches in the base reads what stands behind it.')
      const signIn = await this.parts.signInOf(areaId, connection)
      if (signIn === null) throw new BaseRefused('bad_sign_in', `There is no connection "${connection}" that signs in with a header, a key or a name and a password.`)
      if (!starts.some(({ href }) => signIn.isFor(href.endsWith('/') ? `${href}a` : href))) throw new BaseRefused('bad_sign_in', `The sign-in of the connection "${connection}" is for another site than these first pages.`)
    }
    if (!WAYS_TO_READ.includes(read)) throw wrong(`Say how the pages are read with one of ${WAYS_TO_READ.join(', ')}.`)
    if (read !== 'plain' && read !== (before?.read ?? 'plain')) {
      const missing = await this.withoutBrowser(areaId)
      if (missing !== null) throw new BaseRefused('no_browser', `Pages cannot be opened in a browser here. ${whyNoBrowser(missing)}`)
    }
    const selector = (text: string | null): string | null => {
      const said = text?.trim() ?? ''
      if (said !== '' && (said.length > LONGEST_SELECTOR || !isSelector(said))) throw wrong(`"${startOf(said, 100)}" names no element. Write it as a style sheet does, such as main article or .cookie, and with a comma between several of them.`)
      return said === '' ? null : said
    }
    return { start: all, take: taken, leave: left, depth, most, files, connection, read, waitsFor: selector(waitsFor), leavesOut: selector(leavesOut), places: await this.placesOf(areaId, places, before) }
  }

  /** Where a page may take its scripts from. Nothing of the own network is among them: what stands there would answer to every script of a website. */
  private async placesOf(areaId: string, places: readonly string[], before: WebsiteSettings | null): Promise<string[]> {
    const all = [...new Set(places.map((one) => one.trim()).filter((one) => one !== '').map((one) => {
      const url = asTyped(one)
      if (!url || !url.hostname.includes('.') || one.includes('*')) throw new BaseRefused('bad_source', `"${one}" is no place on the internet. Write one such as cdn.example.com.`)
      return url.host
    }))]
    if (all.length > MOST_PLACES) throw new BaseRefused('bad_source', `There can be ${MOST_PLACES} of these places.`)
    for (const host of all) {
      if (before?.places.includes(host)) continue
      const way = await wayTo(new URL(`https://${host}/`), { ...this.parts.insideOf(areaId), insideHosts: [] })
      if (way.kind === 'closed' && way.why !== 'unknown') throw new BaseRefused(way.why === 'never' ? 'host_never' : 'host_inside', `"${host}" is in your own network. A page may take its scripts from the internet only, and from its own website.`)
    }
    return all
  }
}

/** Whoever types "help.example.com" means the site. */
const asTyped = (text: string, withRoutes = false): URL | null => pageAddress(/^[a-z][a-z0-9+.-]*:/i.test(text.trim()) && !/^[^/]+:\d+(?:\/|$)/.test(text.trim()) ? text : `https://${text.trim()}`, undefined, withRoutes)

function saidOf({ title, repeats }: { title: string; repeats: string | null }): { title: string; repeats: string | null } {
  const name = title.trim()
  // as `cleanName` counts what the systems call their places: a picture such as 🚀 is one
  if (name === '' || [...name].length > LONGEST_TITLE) throw new BaseRefused('bad_source', `Give the source a name with 1 to ${LONGEST_TITLE} characters.`)
  if (repeats === null) return { title: name, repeats }
  const cron = repeats.trim().split(/\s+/).join(' ')
  const problem = cronProblem(cron)
  if (problem !== null) throw new BaseRefused('bad_source', `"${repeats}" is no schedule: ${problem}`)
  if (!/^\d{1,2} /.test(cron)) throw new BaseRefused('bad_source', 'A site is read once in an hour at the most. Begin the schedule with one minute, as in "0 2 * * *" for every night at two.')
  return { title: name, repeats: cron }
}

async function sourceOf(tx: AreaTx, base: string, id: string, options: { holds?: boolean } = {}): Promise<SourceRow> {
  const source = await getSource(tx, id, options)
  if (!source || source.base !== base) throw new BaseRefused('not_there', 'There is no such source in this knowledge base.')
  return source
}

function viewOf({ settings, fromNew: _new, messageId: _message, readings: _readings, rightsFrom: _from, ...row }: SourceRow, { source: _source, ...now }: SourceNow, { change, set }: BaseRights): Omit<SourceView, 'news'> {
  const { connection, place, placeKind, names, url, rights } = systemOf(settings)
  const system = isSystem(row.kind) ? { connection, place, placeKind, names, url, rights } : null
  return { ...row, ...now, website: system ? null : websiteOf(settings), system, seen: tokenOf({ ...row, settings }), may: { change, set } }
}
const tokenOf = ({ kind, title, settings, repeats, atOnce }: Pick<SourceRow, 'kind' | 'title' | 'settings' | 'repeats' | 'atOnce'>): string => createHash('sha256').update(JSON.stringify([title, isSystem(kind) ? settings : saidOfWebsite(settings), repeats, ...(atOnce ? [] : [atOnce])])).digest('hex').slice(0, 24)
/** The record keeps the hosts, and not each address: one can have the name of a person in it. For the same reason it has the id of a place, and not its name. */
function recorded({ kind, settings, repeats, atOnce }: Pick<SourceRow, 'kind' | 'settings' | 'repeats' | 'atOnce'>): JsonObject {
  if (isSystem(kind)) return (({ connection, place, rights }) => ({ connection, place, rights, repeats, atOnce }))(systemOf(settings))
  const website = websiteOf(settings)
  return { hosts: [...new Set(website.start.map((one) => new URL(one).host))], depth: website.depth, most: website.most, files: website.files, connection: website.connection, repeats, ...(website.read !== 'plain' && { read: website.read }), ...(website.waitsFor !== null && { waitsFor: website.waitsFor }), ...(website.leavesOut !== null && { leavesOut: website.leavesOut }), ...(website.places.length > 0 && { places: [...website.places] }) }
}
