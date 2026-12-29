/**
 * The sources of a knowledge base, for people and for programs with a key (KBS-6): what is read, how often, and what came of it. The reading itself is in `keeper.ts`.
 *
 * Whoever may change the documents of a base sees its sources, reads them now and pauses them. Its owner and the administrators say which ones there are.
 */
import { createHash } from 'node:crypto'
import { cronProblem } from '@nexgile/agent-spec/schema'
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
  addChange, addSource, type AreaTx, type BaseRow, basesOfConnection, countPages, deleteSource, endReading, getArea, getOpenReading, getSource, listPages, listReadings, listSources, namesOfSource, openReading, pauseSource, type PageFilter, type ReadingRow, type ReportedPage, setReadersOfSource, setSource,
  type SourceNow, type SourceRow, sourcesNow, type Store, type SourceOfDocument, takePagesAgain, titlesOfSources, whereDocumentsComeFrom,
} from '../store/index.ts'
import { isPattern, pageAddress } from './addresses.ts'
import { Choosing, type GivenSystem, type PlacesThere, titleOfPlace, usualRepeat } from './choosing.ts'
import { hostsToAsk, nextReading } from './keeper.ts'
import { DEEPEST, MOST_PAGES, MOST_PATTERNS, MOST_STARTS, USUAL_WEBSITE, type WebsiteSettings, websiteOf } from './settings.ts'
import type { SiteSignIn } from './site.ts'
import { isSystem, systemOf, type SystemSource } from './there.ts'

export const MOST_SOURCES = 20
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

/** What is left out stays as it is. */
export interface ChangedSource extends Partial<GivenWebsite> {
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

export interface SourcesParts {
  store: Store
  clock: Pick<Clock, 'now'>
  /** Which bases are searched in an index of the company. */
  outside?: Pick<OutsideOfBases, 'of'>
  insideOf(areaId: string): InsideRules
  signInOf(areaId: string, connection: string): Promise<SiteSignIn | null>
  /** The document systems that sources can read, and who may read there. Null: there are none. */
  documents?: { systems: OpensSystems; rights: RightsThere } | null
  /** There is a reading to begin, or one has ended. */
  ring(): void
  /** There is a change to be read. */
  onChange(): void
}

export class KnowledgeSources {
  private readonly choosing: Choosing | null
  private readonly there: RightsThere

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
      return (await listSources(tx, base)).map((source) => viewOf(source, now.get(source.id)!, may))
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
    return viewOf(source, (await sourcesNow(tx, row)).find((one) => one.source === id)!, may)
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

  /** A website. It is read at once, and then as often as it says. */
  async add(areaId: string, asker: Asker, base: string, given: GivenWebsite): Promise<SourceView> {
    await this.mayAdd(areaId, asker, base)
    const website = await this.checked(areaId, asker, { ...USUAL_WEBSITE, ...given }, null)
    const said = saidOf({ title: given.title ?? new URL(website.start[0]!).host, repeats: given.repeats === undefined ? USUAL_REPEAT : given.repeats })
    const isTwin = ({ kind, settings }: SourceRow) => !isSystem(kind) && JSON.stringify(websiteOf(settings).start) === JSON.stringify(website.start)
    return this.keep(areaId, asker, base, { kind: 'website', settings: website as unknown as JsonObject, ...said }, (others) => others.find(isTwin), 'has the same first pages')
  }

  /** A folder, a drive or a space of a document system, with the rights that its documents have there. */
  async addSystem(areaId: string, asker: Asker, base: string, given: GivenSystem): Promise<SourceView> {
    await this.mayAdd(areaId, asker, base)
    const { kind, source } = await this.chooser(asker).choose(areaId, given)
    const said = saidOf({ title: given.title ?? titleOfPlace(source, LONGEST_TITLE), repeats: given.repeats === undefined ? usualRepeat(kind) : given.repeats })
    const isTwin = (other: SourceRow) => other.kind === kind && systemOf(other.settings).place === source.place
    return this.keep(areaId, asker, base, { kind, settings: source as unknown as JsonObject, ...said }, (others) => others.find(isTwin), 'reads the same place')
  }

  private async mayAdd(areaId: string, asker: Asker, base: string): Promise<void> {
    await this.parts.store.inArea(areaId, (tx) => baseFor(tx, asker, base, 'set'), 'sources.may_add')
    const index = this.parts.outside?.of(areaId, base)
    if (index) throw standsOutside(index, 'What a source reads would be found by nobody.')
  }

  private async keep(areaId: string, asker: Asker, base: string, { kind, settings, title, repeats }: Pick<SourceRow, 'kind' | 'settings' | 'title' | 'repeats'>, twinOf: (others: readonly SourceRow[]) => SourceRow | undefined, isTwin: string): Promise<SourceView> {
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
      await addSource(tx, { id, base, kind, title, settings, repeats, timeZone, nextAt: nextReading({ repeats, pausedAt: null }, timeZone, at), madeBy: madeByOf(asker) }, at)
      await openReading(tx, { id, kind, fromNew: true }, { askedBy: madeByOf(asker), hosts: hostsToAsk({ id, kind, settings }) }, at)
      await addAreaEvent(tx, clock, { type: 'base.source_added', v: 1, actor: actorOf(madeByOf(asker)), details: { base, source: id, kind, ...recorded({ kind, settings, repeats }) } })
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
    const { title: _title, repeats: _repeats, ...content } = changed
    const { kind, settings } = isSystem(before.kind) ? await this.otherPlace(areaId, asker, before, content) : await this.otherPages(areaId, asker, before, content)
    const isOther = await store.inArea(areaId, async (tx) => {
      const { base: row } = await baseFor(tx, asker, base, 'set', { holds: true })
      const source = await sourceOf(tx, base, id, { holds: true })
      const { title, repeats } = saidOf({ title: changed.title ?? source.title, repeats: changed.repeats === undefined ? source.repeats : changed.repeats })
      const isOtherContent = !Bun.deepEquals(settings, source.settings)
      if (!isOtherContent && title === source.title && repeats === source.repeats) return false
      if (seen !== undefined && seen !== tokenOf(source)) throw new BaseRefused('changed', 'Somebody else has changed this source since you have opened it. Look at it once more, and then change it.')
      if (tokenOf(source) !== tokenOf(before)) throw new BaseRefused('changed', 'Somebody else has changed this source at the same moment. Look at it once more, and then change it.')
      if (isOtherContent && isSystem(kind)) {
        const twin = (await listSources(tx, base)).find((other) => other.id !== id && other.kind === kind && systemOf(other.settings).place === systemOf(settings).place)
        if (twin) throw new BaseRefused('source_exists', `The source "${twin.title}" of this knowledge base reads the same place. Change that one.`)
      }
      const at = clock.now()
      const { timeZone } = (await getArea(tx))!
      const nextAt = repeats === source.repeats ? source.nextAt : nextReading({ repeats, pausedAt: source.pausedAt }, timeZone, at)
      await setSource(tx, id, { title, settings, repeats, timeZone, nextAt }, { isOtherContent }, at)
      if (isOtherContent) {
        const open = await getOpenReading(tx, id)
        if (open) await endReading(tx, id, open.number, { state: 'stopped', why: 'changed' }, at)
        // from this moment on the rights of the system hold, and nobody has asked for them yet
        if (isSystem(kind) && systemOf(settings).rights === 'there' && systemOf(before.settings).rights === 'base') await setReadersOfSource(tx, row, id, [NOBODY])
        // whoever has paused it does not want that it goes on by itself
        if (source.pausedAt === null) await openReading(tx, { id, kind, fromNew: true }, { askedBy: madeByOf(asker), hosts: hostsToAsk({ id, kind, settings }) }, at)
      }
      if (isOtherContent || repeats !== source.repeats) await addAreaEvent(tx, clock, { type: 'base.source_changed', v: 1, actor: actorOf(madeByOf(asker)), details: { base, source: id, before: recorded(source), after: recorded({ kind, settings, repeats }) } })
      return isOtherContent
    }, 'sources.set')
    if (isOther) this.parts.ring()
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
  private async checked(areaId: string, asker: Asker, { start, take, leave, depth, most, files, connection }: WebsiteSettings, before: WebsiteSettings | null): Promise<WebsiteSettings> {
    const wrong = (message: string) => new BaseRefused('bad_source', message)
    const starts = start.map((one) => {
      // whoever types "help.example.com" means the site
      const url = pageAddress(/^[a-z][a-z0-9+.-]*:/i.test(one.trim()) && !/^[^/]+:\d+(?:\/|$)/.test(one.trim()) ? one : `https://${one.trim()}`)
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
    return { start: all, take: taken, leave: left, depth, most, files, connection }
  }
}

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

function viewOf({ settings, fromNew: _new, messageId: _message, readings: _readings, rightsFrom: _from, ...row }: SourceRow, { source: _source, ...now }: SourceNow, { change, set }: BaseRights): SourceView {
  const { connection, place, placeKind, names, url, rights } = systemOf(settings)
  const system = isSystem(row.kind) ? { connection, place, placeKind, names, url, rights } : null
  return { ...row, ...now, website: system ? null : websiteOf(settings), system, seen: tokenOf({ ...row, settings }), may: { change, set } }
}
const tokenOf = ({ kind, title, settings, repeats }: Pick<SourceRow, 'kind' | 'title' | 'settings' | 'repeats'>): string => createHash('sha256').update(JSON.stringify([title, isSystem(kind) ? settings : websiteOf(settings), repeats])).digest('hex').slice(0, 24)
/** The record keeps the hosts, and not each address: one can have the name of a person in it. For the same reason it has the id of a place, and not its name. */
function recorded({ kind, settings, repeats }: Pick<SourceRow, 'kind' | 'settings' | 'repeats'>): JsonObject {
  if (isSystem(kind)) return (({ connection, place, rights }) => ({ connection, place, rights, repeats }))(systemOf(settings))
  const website = websiteOf(settings)
  return { hosts: [...new Set(website.start.map((one) => new URL(one).host))], depth: website.depth, most: website.most, files: website.files, connection: website.connection, repeats }
}
