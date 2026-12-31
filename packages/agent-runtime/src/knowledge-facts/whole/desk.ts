/**
 * The whole graph of the facts of a base (KNW-5, docs/agents/knowledge-facts.md, "The whole graph"): as a picture, as lists with the same filters, what somebody should look at in it, the shortest
 * way between two things, and all of it as a file.
 *
 * - Everything is counted out of the facts that this one may read. Nothing of the others is in a number, in a name or in a line.
 * - A graph that is too large, or a database that is too slow, gives a part of it, and the answer says so.
 * - Whoever takes the facts along as a file stands in the record.
 */
import type { Clock } from '../../contracts/index.ts'
import { actorOf, madeByOf } from '../../knowledge-bases/of-version.ts'
import type { Asker } from '../../knowledge-bases/rights.ts'
import { A_LIST } from '../../knowledge-bases/there.ts'
import { isNameThere } from '../../knowledge-sources/there.ts'
import { dayAfter, endOfDay } from '../../ledger/index.ts'
import { addAreaEvent } from '../../record/index.ts'
import {
  type AreaTx, type BaseRow, countListed, countPairs, documentsOfFacts, endAfter, type FactFilter, type FactReader, type FactRow, getArea, getFactMap, listFacts, loadWhole, namesById, type NamedRow, orderedByName, pageOf, readFacts, type Store, StoreError, tookTooLong, type WholeRows,
} from '../../store/index.ts'
import type { FactMap } from '../map.ts'
import { keyOf } from '../names.ts'
import { mapFrom } from '../reader.ts'
import { FactsRefused } from '../refused.ts'
import { graphFrom, thingAt, type WholeGraph } from './graph.ts'
import { type RankOf, thingsIn } from './groups.ts'
import { aloneIn, contradictionsIn, singleKinds, type WhyAlone } from './looks.ts'
import { type Circle, PICTURE_LIMITS, type Picture, pictureOf } from './picture.ts'
import { shortestWay } from './way.ts'

export const WHOLE_LIMITS = {
  /** So many facts are looked at for one picture. */
  facts: 250_000,
  /** When the database has not given them by then, a part is shown. */
  ms: 3_000,
  /** So many are in that part. */
  few: 20_000,
  page: 50,
  /** Of each kind of thing to look at, the first ones. */
  looks: 50,
  /** Facts that are read at once for a file. */
  atOnce: 1_000,
} as const

/** As somebody chooses them. Days are those of the calendar of the area, the last one with all its hours. */
export type WholeFilter = Omit<FactFilter, 'since' | 'until'> & { sinceDay?: string | null; untilDay?: string | null }

export interface NamedThing extends NamedRow {}
export interface NamedCircle extends Omit<Circle, 'thing' | 'names'> {
  /** The thing itself, or what a group is around. */
  thing: NamedThing | null
  names: [string, string] | null
}
export interface WholePicture extends Omit<Picture, 'circles' | 'at'> {
  version: number
  circles: NamedCircle[]
  things: number
  facts: number
  isPart: boolean
  /** Where the things are that somebody looks for: the circle of each, or the innermost one that has it. One that is not in this graph is not here. */
  at: Array<{ thing: string; place: string }>
}
export interface ListedThing extends NamedThing {
  /** So many facts with these filters name it. */
  facts: number
}
export interface Way {
  start: NamedThing | null
  end: NamedThing | null
  /** Null: no fact leads there. */
  steps: Array<{ fact: FactRow; isBack: boolean; to: NamedThing }> | null
  isPart: boolean
  notAsked: string[]
}
export interface Looks {
  pairs: number
  contradictions: { count: number; first: Array<{ thing: NamedThing; link: string; side: 'from' | 'to'; others: number }> }
  alone: { count: number; first: Array<{ thing: NamedThing; why: WhyAlone; fact: FactRow; /** As the list of what waits names it, because there it is decided. */ document: string }> }
  single: Array<{ kind: string; thing: NamedThing }>
  isPart: boolean
}
export interface SavedFacts {
  base: Pick<BaseRow, 'id' | 'title'>
  version: number
  map: FactMap
  count: number
  at: Date
  /** The facts in the order in which they were found, some hundred at once. Before each of these pages the rights are asked again. */
  pages(): AsyncGenerator<FactRow[]>
  /** So far: the titles of sources that could not be asked. Something of theirs is missing. */
  notAsked(): string[]
}

type Open = { base: BaseRow; who: FactReader }
type Read = <T>(areaId: string, asker: Asker, base: string, work: (tx: AreaTx, open: Open) => Promise<T>, namesIn: (found: T) => readonly string[], what: string) => Promise<{ found: T; notAsked: string[] }>
export interface WholeDeskParts {
  store: Store
  clock: Clock
  open(tx: AreaTx, areaId: string, asker: Asker, base: string): Promise<Open>
  /** Reads documents, and asks their systems first whether this one may still do so. */
  read: Read
  limits?: Partial<Record<keyof typeof WHOLE_LIMITS, number>>
}

export class WholeFacts {
  private readonly limits: Record<keyof typeof WHOLE_LIMITS, number>
  constructor(private readonly parts: WholeDeskParts) {
    this.limits = { ...WHOLE_LIMITS, ...parts.limits }
  }

  /** `open`: the places that are open. `things`: those that somebody looks for, with everything around each of them opened. */
  async picture(areaId: string, asker: Asker, base: string, filter: WholeFilter, { open = [], things = [] }: { open?: readonly string[]; things?: readonly string[] } = {}): Promise<WholePicture> {
    const { version, graph } = await this.graph(areaId, asker, base, filter)
    return this.parts.store.inArea(areaId, async (tx) => {
      const wanted = [...new Set(things)].slice(0, PICTURE_LIMITS.things).map((id) => ({ id, thing: thingAt(graph, Number(id)) })).filter(({ thing }) => thing !== -1)
      const { circles, at, ...rest } = await pictureOf(graph, { open, things: wanted.map(({ thing }) => thing) }, rankIn(tx, base, graph))
      const names = await this.namesIn(tx, base, graph, circles.flatMap((circle) => [circle.thing ?? [], circle.names ?? []].flat()))
      return {
        ...rest, version, things: graph.ids.length, facts: graph.fact.length, isPart: graph.isPart, at: wanted.map(({ id }, i) => ({ thing: id, place: at[i]! })),
        circles: circles.map((circle) => ({ ...circle, thing: circle.thing === null ? null : names(circle.thing), names: circle.names && [names(circle.names[0]).name, names(circle.names[1]).name] })),
      }
    }, 'facts.whole_names')
  }

  /** The things of the picture, or of one place in it, as a list. */
  async things(areaId: string, asker: Asker, base: string, filter: WholeFilter, { place = null, kind = null, find = null, by = 'facts', after = 0, limit = WHOLE_LIMITS.page }: { place?: string | null; kind?: string | null; find?: string | null; by?: 'facts' | 'name'; after?: number; limit?: number } = {}): Promise<{ things: ListedThing[]; count: number; next: number | null; isPart: boolean }> {
    const { graph } = await this.graph(areaId, asker, base, filter)
    return this.parts.store.inArea(areaId, async (tx) => {
      const rankOf = rankIn(tx, base, graph)
      let wanted = place === null ? Array.from(graph.ids, (_, thing) => thing) : ((await thingsIn(graph, place, rankOf)) ?? [])
      if (kind !== null) wanted = wanted.filter((thing) => graph.kinds[graph.kindOf[thing]!] === kind)
      const key = find === null ? '' : keyOf(find)
      if (key !== '' || by === 'name') {
        const isWanted = new Set(wanted)
        wanted = (await orderedByName(tx, base, { kind, find: key === '' ? null : key })).map((id) => thingAt(graph, id)).filter((thing) => isWanted.has(thing))
      }
      if (by === 'facts') wanted.sort((a, b) => graph.degree[b]! - graph.degree[a]! || a - b)
      const shown = wanted.slice(after, after + limit)
      const names = await this.namesIn(tx, base, graph, shown)
      return { things: shown.map((thing) => ({ ...names(thing), facts: graph.degree[thing]! })), count: wanted.length, next: after + limit < wanted.length ? after + limit : null, isPart: graph.isPart }
    }, 'facts.whole_things')
  }

  /** The facts of the picture with their words, in the order in which they were found. */
  async facts(areaId: string, asker: Asker, base: string, filter: WholeFilter, { after = null, limit = WHOLE_LIMITS.page }: { after?: string | null; limit?: number } = {}): Promise<{ facts: FactRow[]; /** Of all pages. Null: this is not the first one. */ count: number | null; next: string | null; notAsked: string[] }> {
    const { found, notAsked } = await this.parts.read(areaId, asker, base, async (tx, { who }) => {
      await endAfter(tx, this.limits.ms * 2)
      const chosen = await this.chosen(tx, filter)
      return { rows: await listFacts(tx, who, chosen, { after, limit: limit + 1 }), count: after === null ? await countListed(tx, who, chosen) : null }
    }, ({ rows }) => rows.map((fact) => fact.document.name), 'facts.whole_facts').catch(tooSlow)
    const { page, last } = pageOf(found.rows, limit)
    return { facts: page, count: found.count, next: last?.id ?? null, notAsked }
  }

  /** The shortest way from one thing to another over the facts that fit. */
  async way(areaId: string, asker: Asker, base: string, filter: WholeFilter, start: string, end: string): Promise<Way> {
    const { found, notAsked } = await this.parts.read(areaId, asker, base, async (tx, { who }) => {
      const graph = await this.load(tx, who, filter)
      const [from, to] = [thingAt(graph, Number(start)), thingAt(graph, Number(end))]
      const way = from === -1 || to === -1 ? null : shortestWay(graph, from, to)
      const names = await this.namesIn(tx, base, graph, [from, to, ...(way ?? []).map((step) => step.to)].filter((thing) => thing !== -1))
      const facts = await readFacts(tx, who, (way ?? []).map(({ fact }) => String(graph.fact[fact])))
      return {
        start: from === -1 ? null : names(from), end: to === -1 ? null : names(to), isPart: graph.isPart,
        // somebody can have erased one of these documents in this moment
        steps: way && way.length === facts.length ? way.map(({ isBack, to: next }, at) => ({ fact: facts[at]!, isBack, to: names(next) })) : null,
      }
    }, ({ steps }) => (steps ?? []).map(({ fact }) => fact.document.name), 'facts.whole_way').catch(tooSlow)
    return { ...found, notAsked }
  }

  /** What somebody should look at in all approved facts, whatever they have chosen for the picture. */
  async looks(areaId: string, asker: Asker, base: string): Promise<Looks> {
    const { graph } = await this.graph(areaId, asker, base, {})
    const { found } = await this.parts.read(areaId, asker, base, async (tx, { who }) => {
      await endAfter(tx, this.limits.ms * 2)
      const map = mapFrom(await getFactMap(tx, base))
      const [contradictions, single] = [contradictionsIn(graph, map.links), singleKinds(graph)]
      const alone = graph.isPart ? [] : aloneIn(graph, await loadWhole(tx, who, {}, { most: this.limits.facts, states: ['draft', 'gone', 'refused'] }))
      const [first, firstAlone] = [contradictions.slice(0, this.limits.looks), alone.slice(0, this.limits.looks)]
      const names = await this.namesIn(tx, base, graph, [...first.map(({ thing }) => thing), ...single.map(({ thing }) => thing)])
      const things = await namesById(tx, base, firstAlone.map(({ id }) => String(id)))
      const facts = new Map((await readFacts(tx, who, [...new Set(firstAlone.map(({ fact }) => String(fact)))])).map((fact) => [fact.id, fact]))
      const documents = await documentsOfFacts(tx, base, [...facts.keys()])
      return {
        pairs: await countPairs(tx, who, 'open'),
        contradictions: { count: contradictions.length, first: first.map((one) => ({ ...one, thing: names(one.thing) })) },
        alone: { count: alone.length, first: firstAlone.flatMap(({ id, why, fact }) => { const [thing, said, document] = [things.get(String(id)), facts.get(String(fact)), documents.get(String(fact))]; return thing && said && document ? [{ thing, why, fact: said, document }] : [] }) },
        single: single.map(({ kind, thing }) => ({ kind, thing: names(thing) })),
        isPart: graph.isPart,
      }
    }, ({ alone }) => alone.first.map(({ fact }) => fact.document.name), 'facts.whole_looks').catch(tooSlow)
    return found
  }

  /** Everything that fits, to take it along. That somebody has done so is written down before the first of it leaves. */
  async save(areaId: string, asker: Asker, base: string, filter: WholeFilter, format: string): Promise<SavedFacts> {
    const { store, clock } = this.parts
    const at = clock.now()
    const begun = await store.inArea(areaId, async (tx) => {
      const { base: row, who } = await this.parts.open(tx, areaId, asker, base)
      await endAfter(tx, this.limits.ms * 2)
      const count = await countListed(tx, who, await this.chosen(tx, filter))
      await addAreaEvent(tx, clock, { type: 'base.facts_saved', v: 1, actor: actorOf(madeByOf(asker)), details: { base, version: who.edition, facts: count, format } })
      return { base: { id: row.id, title: row.title }, version: who.edition, map: mapFrom(await getFactMap(tx, base)), count }
    }, 'facts.whole_save').catch(tooSlow)
    const { atOnce } = this.limits
    const next = (after: string | null) => this.parts.read(areaId, asker, base, async (tx, { who }) => {
      const rows = await listFacts(tx, who, await this.chosen(tx, filter), { after, limit: atOnce })
      const page = ofFewDocuments(rows)
      return { page, isLast: page.length === rows.length && rows.length < atOnce }
    }, ({ page }) => page.map((fact) => fact.document.name), 'facts.whole_saved')
    const missing = new Set<string>()
    return {
      ...begun, at,
      notAsked: () => [...missing].sort(),
      async *pages() {
        for (let after: string | null = null; ; ) {
          const { found: { page, isLast }, notAsked }: { found: { page: FactRow[]; isLast: boolean }; notAsked: string[] } = await next(after)
          for (const title of notAsked) missing.add(title)
          if (page.length > 0) yield page
          if (isLast) return
          after = page.at(-1)!.id
        }
      },
    }
  }

  // --- The graph --------------------------------------------------------------------------------------------------------------------------------

  private async graph(areaId: string, asker: Asker, base: string, filter: WholeFilter): Promise<{ version: number; graph: WholeGraph }> {
    const load = (isSecond: boolean) => this.parts.store.inArea(areaId, async (tx) => {
      const { who } = await this.parts.open(tx, areaId, asker, base)
      return { version: who.edition, graph: await this.load(tx, who, filter, isSecond) }
    }, 'facts.whole')
    try {
      return await load(false)
    } catch (error) {
      if (!isLate(error)) throw error
    }
    return load(true).catch(tooSlow)
  }

  /** `isSecond`: the database could not give all of it in time. */
  private async load(tx: AreaTx, who: FactReader, filter: WholeFilter, isSecond = false): Promise<WholeGraph> {
    await endAfter(tx, this.limits.ms)
    const chosen = await this.chosen(tx, filter)
    const rows: WholeRows = await loadWhole(tx, who, chosen, isSecond ? { most: this.limits.few, inOrder: true } : { most: this.limits.facts })
    return graphFrom(rows)
  }

  private async chosen(tx: AreaTx, { sinceDay = null, untilDay = null, ...filter }: WholeFilter): Promise<FactFilter> {
    if (sinceDay === null && untilDay === null) return filter
    const { timeZone } = (await getArea(tx))!
    return { ...filter, since: sinceDay === null ? null : endOfDay(dayAfter(sinceDay, -1), timeZone), until: untilDay === null ? null : endOfDay(untilDay, timeZone) }
  }

  private async namesIn(tx: AreaTx, base: string, graph: WholeGraph, things: readonly number[]): Promise<(thing: number) => NamedThing> {
    const names = await namesById(tx, base, [...new Set(things)].map((thing) => String(graph.ids[thing])))
    // a name that went away in this moment, with the last document that has it
    return (thing) => names.get(String(graph.ids[thing])) ?? { id: String(graph.ids[thing]), kind: graph.kinds[graph.kindOf[thing]!]!, name: '?' }
  }
}

/** The things of a kind in the order of their names. The database sorts them, once for each kind, and only when somebody has to be divided by name. */
function rankIn(tx: AreaTx, base: string, graph: WholeGraph): RankOf {
  const known = new Map<string, Promise<Map<number, number>>>()
  return async (kind) => {
    if (!known.has(kind)) known.set(kind, orderedByName(tx, base, { kind }).then((ids) => new Map(ids.map((id, rank) => [id, rank]))))
    const ranks = await known.get(kind)!
    return (thing) => ranks.get(graph.ids[thing]!) ?? Infinity
  }
}

/** The first of these facts, out of as many documents of other systems as these are asked for at once: what is more would be left out as if nobody could say who may read it. */
export function ofFewDocuments(rows: FactRow[]): FactRow[] {
  const names = new Set<string>()
  const end = rows.findIndex(({ document }) => isNameThere(document.name) && names.add(document.name).size > A_LIST.most!)
  return end === -1 ? rows : rows.slice(0, end)
}

/** The database says it in one way, and the store in another one when the transaction is over. */
const isLate = (error: unknown): boolean => tookTooLong(error) || (error instanceof StoreError && error.code === 'too_slow')
function tooSlow(error: unknown): never {
  if (isLate(error)) throw new FactsRefused('too_slow', 'The database needs too long for so many facts right now. Choose fewer of them, or try it again in a moment.')
  throw error
}
export { PICTURE_LIMITS }
