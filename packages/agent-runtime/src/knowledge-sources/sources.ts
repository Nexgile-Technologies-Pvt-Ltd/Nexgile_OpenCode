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
import type { Asker, BaseRights } from '../knowledge-bases/rights.ts'
import { addAreaEvent } from '../record/index.ts'
import type { OutsideOfBases } from '../search/index.ts'
import {
  addChange, addSource, type AreaTx, basesOfConnection, countPages, deleteSource, endReading, getArea, getOpenReading, getSource, listPages, listReadings, listSources, namesOfSource, openReading, pauseSource, type PageFilter, type ReadingRow, type ReportedPage, setSource,
  type SourceNow, type SourceRow, sourcesNow, type Store, takePagesAgain, titlesOfSources,
} from '../store/index.ts'
import { isPattern, pageAddress } from './addresses.ts'
import { hostsToAsk, nextReading } from './keeper.ts'
import { DEEPEST, MOST_PAGES, MOST_PATTERNS, MOST_STARTS, USUAL_WEBSITE, type WebsiteSettings, websiteOf } from './settings.ts'
import type { SiteSignIn } from './site.ts'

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

export interface SourceView extends Omit<SourceRow, 'settings' | 'fromNew' | 'messageId' | 'readings'>, Omit<SourceNow, 'source'> {
  website: WebsiteSettings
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
  /** There is a reading to begin, or one has ended. */
  ring(): void
  /** There is a change to be read. */
  onChange(): void
}

export class KnowledgeSources {
  constructor(private readonly parts: SourcesParts) {}

  /** The bases that read a website with this connection, for whoever wants to take it away. */
  basesOf(areaId: string, connection: string): Promise<Array<{ id: string; title: string }>> {
    return this.parts.store.inArea(areaId, (tx) => basesOfConnection(tx, connection), 'sources.of_connection')
  }

  /** The oldest first. */
  list(areaId: string, asker: Asker, base: string): Promise<SourceView[]> {
    return this.parts.store.inArea(areaId, async (tx) => {
      const { base: row, may } = await baseFor(tx, asker, base, 'change')
      const now = new Map((await sourcesNow(tx, row)).map((one) => [one.source, one]))
      return (await listSources(tx, base)).map((source) => viewOf(source, now.get(source.id)!, may))
    }, 'sources.list')
  }

  /** What the sources with these numbers are called, for whoever sees a document or a version that one has brought. One that is deleted is not among them. */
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

  /** It is read at once, and then as often as it says. */
  async add(areaId: string, asker: Asker, base: string, given: GivenWebsite): Promise<SourceView> {
    const { store, clock } = this.parts
    await store.inArea(areaId, (tx) => baseFor(tx, asker, base, 'set'), 'sources.may_add')
    const index = this.parts.outside?.of(areaId, base)
    if (index) throw standsOutside(index, 'What a source reads would be found by nobody.')
    const website = await this.checked(areaId, asker, { ...USUAL_WEBSITE, ...given }, null)
    const { title, repeats } = saidOf({ title: given.title ?? new URL(website.start[0]!).host, repeats: given.repeats === undefined ? USUAL_REPEAT : given.repeats })
    const id = Bun.randomUUIDv7()
    await store.inArea(areaId, async (tx) => {
      await baseFor(tx, asker, base, 'set', { holds: true })
      const others = await listSources(tx, base)
      if (others.length >= MOST_SOURCES) throw new BaseRefused('too_many_sources', `This knowledge base has ${MOST_SOURCES} sources, and there can be no more.`)
      const twin = others.find(({ settings }) => JSON.stringify(websiteOf(settings).start) === JSON.stringify(website.start))
      if (twin) throw new BaseRefused('source_exists', `The source "${twin.title}" of this knowledge base has the same first pages. Change that one.`)
      const at = clock.now()
      const { timeZone } = (await getArea(tx))!
      const settings = website as unknown as JsonObject
      await addSource(tx, { id, base, kind: 'website', title, settings, repeats, timeZone, nextAt: nextReading({ repeats, pausedAt: null }, timeZone, at), madeBy: madeByOf(asker) }, at)
      await openReading(tx, { id, fromNew: true }, { askedBy: madeByOf(asker), hosts: hostsToAsk({ settings }) }, at)
      await addAreaEvent(tx, clock, { type: 'base.source_added', v: 1, actor: actorOf(madeByOf(asker)), details: { base, source: id, kind: 'website', ...recorded(website, repeats) } })
    }, 'sources.add')
    this.parts.ring()
    return this.get(areaId, asker, base, id)
  }

  /** Changes what is named. With other pages to take, a reading that goes on is ended, and a new one begins at once. */
  async set(areaId: string, asker: Asker, base: string, id: string, changed: Partial<GivenWebsite>, { seen }: { seen?: string } = {}): Promise<SourceView> {
    const { store, clock } = this.parts
    const before = await store.inArea(areaId, async (tx) => {
      await baseFor(tx, asker, base, 'set')
      return sourceOf(tx, base, id)
    }, 'sources.may_set')
    const isSeen = (source: SourceRow) => {
      if (seen !== undefined && seen !== tokenOf(source)) throw new BaseRefused('changed', 'Somebody else has changed this source since you have opened it. Look at it once more, and then change it.')
    }
    isSeen(before)
    const { title: _title, repeats: _repeats, ...pages } = changed
    const old = websiteOf(before.settings)
    const website = await this.checked(areaId, asker, { ...old, ...pages }, old)
    const isOther = await store.inArea(areaId, async (tx) => {
      await baseFor(tx, asker, base, 'set', { holds: true })
      const source = await sourceOf(tx, base, id, { holds: true })
      isSeen(source)
      if (tokenOf(source) !== tokenOf(before)) throw new BaseRefused('changed', 'Somebody else has changed this source at the same moment. Look at it once more, and then change it.')
      const { title, repeats } = saidOf({ title: changed.title ?? source.title, repeats: changed.repeats === undefined ? source.repeats : changed.repeats })
      const isOtherContent = !Bun.deepEquals(website, old)
      if (!isOtherContent && title === source.title && repeats === source.repeats) return false
      const at = clock.now()
      const { timeZone } = (await getArea(tx))!
      const settings = website as unknown as JsonObject
      const nextAt = repeats === source.repeats ? source.nextAt : nextReading({ repeats, pausedAt: source.pausedAt }, timeZone, at)
      await setSource(tx, id, { title, settings, repeats, timeZone, nextAt }, { isOtherContent }, at)
      if (isOtherContent) {
        const open = await getOpenReading(tx, id)
        if (open) await endReading(tx, id, open.number, { state: 'stopped', why: 'changed' }, at)
        // whoever has paused it does not want that it goes on by itself
        if (source.pausedAt === null) await openReading(tx, { id, fromNew: true }, { askedBy: madeByOf(asker), hosts: hostsToAsk({ settings }) }, at)
      }
      if (isOtherContent || repeats !== source.repeats) await addAreaEvent(tx, clock, { type: 'base.source_changed', v: 1, actor: actorOf(madeByOf(asker)), details: { base, source: id, before: recorded(old, source.repeats), after: recorded(website, repeats) } })
      return isOtherContent
    }, 'sources.set')
    if (isOther) this.parts.ring()
    return this.get(areaId, asker, base, id)
  }

  /** `documents` "go": everything that it has brought is taken out with one change, which can be undone like any other one. "stay": nobody keeps it up to date any more. */
  async remove(areaId: string, asker: Asker, base: string, id: string, documents: 'go' | 'stay'): Promise<{ change: number | null }> {
    const { store, clock } = this.parts
    const change = await store.inArea(areaId, async (tx) => {
      const { base: row } = await baseFor(tx, asker, base, 'set', { holds: true })
      await sourceOf(tx, base, id, { holds: true })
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

  /** What the last reading has found, page by page. */
  report(areaId: string, asker: Asker, base: string, id: string, { after = null, limit = 50, ...filter }: PageFilter & { after?: string | null; limit?: number } = {}): Promise<Report> {
    return this.parts.store.inArea(areaId, async (tx) => {
      await baseFor(tx, asker, base, 'change')
      await sourceOf(tx, base, id)
      const { groups, marked } = await countPages(tx, id)
      const found = await countPages(tx, id, filter)
      // one more than wanted says whether there are others
      const pages = await listPages(tx, id, { ...filter, after, limit: limit + 1 })
      const hasMore = pages.length > limit
      return { pages: hasMore ? pages.slice(0, limit) : pages, next: hasMore ? pages[limit - 1]!.address : null, groups, marked, count: Object.values(found.groups).reduce((sum, one) => sum + one, 0) }
    }, 'sources.report')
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
      await baseFor(tx, asker, base, 'change')
      const source = await sourceOf(tx, base, id, { holds: true })
      if ((await takePagesAgain(tx, id, [address])).length === 0) throw new BaseRefused('not_there', 'Nobody has taken out this page.')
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
  if (name === '' || name.length > LONGEST_TITLE) throw new BaseRefused('bad_source', `Give the source a name with 1 to ${LONGEST_TITLE} characters.`)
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

function viewOf({ settings, fromNew: _new, messageId: _message, readings: _readings, ...row }: SourceRow, { source: _source, ...now }: SourceNow, { change, set }: BaseRights): SourceView {
  return { ...row, ...now, website: websiteOf(settings), seen: tokenOf({ ...row, settings }), may: { change, set } }
}
const tokenOf = ({ title, settings, repeats }: Pick<SourceRow, 'title' | 'settings' | 'repeats'>): string => createHash('sha256').update(JSON.stringify([title, websiteOf(settings), repeats])).digest('hex').slice(0, 24)
/** The record keeps the hosts, and not each address: one can have the name of a person in it. */
const recorded = (website: WebsiteSettings, repeats: string | null) => ({ hosts: [...new Set(website.start.map((one) => new URL(one).host))], depth: website.depth, most: website.most, files: website.files, connection: website.connection, repeats })
