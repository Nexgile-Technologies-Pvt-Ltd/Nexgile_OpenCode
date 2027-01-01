/**
 * What people do with the facts of a knowledge base (KBS-9, docs/agents/knowledge-facts.md): approve kinds, have documents read, look at what was found,
 * join two names of one thing, look around a thing, and ask.
 *
 * - The rights of the base hold, and those of each document: a fact, and a name that only this document gives, is not there for whoever may not read it.
 * - Whoever approves a fact says that it stands in the document, so they are a person who may read it, and a program cannot do it. Neither can a program
 *   say which sources are trusted.
 * - No name of a thing and no word of a document goes into the record, which nobody can delete.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import type { Clock } from '../contracts/index.ts'
import { baseFor, BaseRefused, editionFor, standsOutside } from '../knowledge-bases/allowed.ts'
import { actorOf, madeByOf } from '../knowledge-bases/of-version.ts'
import { type Asker, type BaseRights, readerOf } from '../knowledge-bases/rights.ts'
import { ONLY_HERE, readAsThere, type RightsThere } from '../knowledge-bases/there.ts'
import { SYSTEM_NAMES } from '../knowledge-sources/document-system.ts'
import { dayOf } from '../ledger/index.ts'
import { addAreaEvent } from '../record/index.ts'
import type { OutsideOfBases } from '../search/index.ts'
import {
  type AreaTx, type BaseRow, beginFactReading, countAllFacts, countByLink, countFacts, countPairs, countToRead, decideFacts, decidePair, type DocumentsToRead, endFactReading, type FactCounts, type FactGroup, type FactReader, type FactReadingRow, type FactRow,
  factsAround, type FactState, getArea, getFactMap, getFactReading, getThing, type HowHeld, isCompared, listFactReadings, listFactsOfDocument, listPairs, listSources, listThings, listWaitingDocuments, pageOf, type PairRow, pauseFactReading, resumeFactReading, setFactMap, type Store, type ThingRow,
} from '../store/index.ts'
import { contradicting, type FactAnswer, FactQuestions, type FactQuestionsParts } from './ask.ts'
import { BY_HAND, type FactMap, FactMapSchema } from './map.ts'
import { keyOf } from './names.ts'
import { mapFrom, MOST_FACTS } from './reader.ts'
import { FactsRefused } from './refused.ts'
import { FactGraphDesk, type GraphDeskParts } from './graph/desk.ts'
import type { TheirsOfBase } from './graph/search.ts'
import { type WholeDeskParts, WholeFacts } from './whole/desk.ts'

export * from './refused.ts'

export const FACT_LIMITS = { question: 500, page: 50, decided: 500, around: 25, mostUsd: 10_000 } as const

const MOST_TIMES = 3
const CHANGED = 'Somebody else has changed this since you have seen it. Look again.'

export interface FactsDeskParts extends FactQuestionsParts {
  store: Store
  clock: Clock
  there?: RightsThere
  outside?: Pick<OutsideOfBases, 'of'>
  /** Whether the area has a model that can read and be asked. */
  hasModel(areaId: string): boolean
  /** Documents wait to be read. */
  ring(): void
  whole?: WholeDeskParts['limits']
}

export interface FactsView {
  may: { ask: boolean; decide: boolean; read: boolean; set: boolean; trust: boolean }
  /** Which version answers. */
  version: number
  map: FactMap & { /** 0: nobody has approved a kind yet. */ version: number; changedBy: string | null; changedAt: Date | null; trustedBy: string | null; /** Facts of each link. */ facts: Record<string, number> }
  counts: FactCounts & { /** Of all versions, and also those that nobody has approved. */ all: number; most: number; /** Names that can be the same thing. */ pairs: number }
  readings: FactReadingRow[]
  /** What nobody has read yet, by the source that has brought it. */
  toRead: Array<{ source: string | null; documents: number; parts: number; words: number }>
  sources: Array<{ id: string; title: string }>
  isComparing: boolean
  hasModel: boolean
  /** A graph of the customer that is asked together with the facts. */
  theirs: TheirsOfBase | null
}

export interface AroundThing {
  thing: ThingRow
  /** How the kinds of this base call it: "Customer". */
  kindTitle: string
  facts: Array<FactRow & { contradicts: boolean }>
  counts: Array<{ link: string; isBack: boolean; count: number }>
  drafts: number
  notAsked: string[]
}

type Open = { base: BaseRow; may: BaseRights; who: FactReader }

export class KnowledgeFacts {
  private readonly there: RightsThere
  readonly questions: FactQuestions
  /** All facts at once: as a picture, as lists and as a file. */
  readonly whole: WholeFacts

  constructor(private readonly parts: FactsDeskParts) {
    this.there = parts.there ?? ONLY_HERE
    this.questions = new FactQuestions(parts)
    this.whole = new WholeFacts({ store: parts.store, clock: parts.clock, open: (tx, areaId, asker, id) => this.open(tx, areaId, asker, id, 'search'), read: (...one) => this.read(...one), ...(parts.whole && { limits: parts.whole }) })
  }

  /** The base for this one, and what of it they may read. */
  private async open(tx: AreaTx, areaId: string, asker: Asker, id: string, needs: keyof BaseRights, { version, closed = [], without = [], ...how }: HowHeld & { orElse?: keyof BaseRights; version?: number; closed?: readonly string[]; without?: readonly string[] } = {}): Promise<Open> {
    const { base, may } = await baseFor(tx, asker, id, needs, how)
    const index = this.parts.outside?.of(areaId, id)
    if (index) throw standsOutside(index, 'Nobody reads facts out of them.')
    return { base, may, who: { base: base.id, edition: await editionFor(tx, base, may, version), reader: await this.there.namesOf(tx, base, readerOf(asker)), closed, without } }
  }

  /** Reads something out of documents, and asks the systems of these documents first whether this one may still read them. */
  private async read<T>(areaId: string, asker: Asker, id: string, work: (tx: AreaTx, open: Open) => Promise<T>, namesIn: (found: T) => readonly string[], what: string, needs: keyof BaseRights = 'search'): Promise<{ found: T; notAsked: string[] }> {
    let left: readonly string[] = []
    // also those of which nothing is left in the last look: whoever reads the answer hears that something can be missing
    const missing = new Set<string>()
    for (let times = 0; ; times++) {
      const { found, closed, gone, sources } = await readAsThere(this.there, areaId, id, () => this.parts.store.inArea(areaId, async (tx) => work(tx, await this.open(tx, areaId, asker, id, needs, { closed: left })), what), namesIn)
      for (const title of sources) missing.add(title)
      const now = [...new Set([...left, ...closed, ...gone])]
      if (now.length === left.length) return { found, notAsked: [...missing] }
      left = now
      // behind each document that is closed another one comes up: then only those that belong to no other system are read
      if (times === MOST_TIMES) return { found: await this.parts.store.inArea(areaId, async (tx) => work(tx, await this.open(tx, areaId, asker, id, needs, { closed: left, without: SYSTEM_NAMES })), what), notAsked: [...missing] }
    }
  }

  async view(areaId: string, asker: Asker, id: string): Promise<FactsView> {
    return this.parts.store.inArea(areaId, async (tx) => {
      const { base, may, who } = await this.open(tx, areaId, asker, id, 'search', { orElse: 'change' })
      const row = await getFactMap(tx, id)
      const map = mapFrom(row)
      const isPerson = asker.kind === 'person'
      return {
        may: { ask: may.search, decide: may.change && may.search && isPerson, read: may.change, set: may.set, trust: may.set && isPerson },
        version: base.inUse,
        map: { ...map, version: row?.version ?? 0, changedBy: row?.changedBy ?? null, changedAt: row?.changedAt ?? null, facts: Object.fromEntries(await countByLink(tx, id)) },
        // whoever may not read in the base sees how many there are, as they see how many documents there are
        counts: { ...(await countFacts(tx, may.search ? who : { ...who, reader: null })), all: await countAllFacts(tx, id), most: MOST_FACTS, pairs: may.search ? await countPairs(tx, who, 'open') : 0 },
        readings: may.change ? await listFactReadings(tx, id, 5) : [],
        toRead: may.change && base.inUse > base.startsAfter ? await countToRead(tx, base, EVERYTHING_NEW, who.reader!) : [],
        sources: may.change ? (await listSources(tx, id)).map((source) => ({ id: source.id, title: source.title })) : [],
        isComparing: row !== null && !(await isCompared(tx, id, base.inUse)),
        hasModel: this.parts.hasModel(areaId),
        theirs: this.parts.graphs?.theirsOf(areaId, id, map) ?? null,
      }
    }, 'facts.view')
  }

  /** The kinds of things and links that are approved from now on. `version`: the one that this one has seen. A second request with the same after an answer that got lost is done already. */
  async setMap(areaId: string, asker: Asker, id: string, given: { kinds: unknown; links: unknown; trusted: unknown; version: number }): Promise<void> {
    const { store, clock } = this.parts
    const parsed = FactMapSchema.safeParse({ kinds: given.kinds, links: given.links, trusted: given.trusted })
    if (!parsed.success) throw new FactsRefused('bad_kinds', parsed.error.issues.slice(0, 5).map(({ path, message }) => `${path.join('.')}: ${message}`).join(' '))
    const { kinds, links, trusted } = parsed.data
    await store.inArea(areaId, async (tx) => {
      const { base } = await this.open(tx, areaId, asker, id, 'set', { keeps: true })
      const before = await getFactMap(tx, id, { holds: true })
      if ((before?.version ?? 0) !== given.version) {
        if (before && Bun.deepEquals([before.kinds, before.links, before.trusted.toSorted()], [kinds, links, trusted.toSorted()])) return
        throw new FactsRefused('changed', CHANGED)
      }
      const own = new Set((await listSources(tx, id)).map((source) => source.id))
      const isOther = trusted.length !== (before?.trusted.length ?? 0) || trusted.some((one) => !before!.trusted.includes(one))
      if (isOther && asker.kind !== 'person') throw new FactsRefused('person_only', 'Only a person says of which sources nobody has to look at the facts.')
      const unknown = trusted.find((one) => one !== BY_HAND && !own.has(one) && !before?.trusted.includes(one))
      if (unknown !== undefined) throw new FactsRefused('bad_kinds', `trusted: This base has no source "${unknown}".`)
      if (!(await setFactMap(tx, base, { kinds, links, trusted: trusted.filter((one) => one === BY_HAND || own.has(one)), version: given.version, by: asker.id }, clock.now()))) throw new FactsRefused('changed', CHANGED)
      await addAreaEvent(tx, clock, { type: 'base.facts_kinds', v: 1, actor: actorOf(madeByOf(asker)), details: { base: id, version: given.version + 1, kinds: kinds.map((kind) => kind.id), links: links.map((link) => link.id), trusted } })
    }, 'facts.set_map')
  }

  // --- Reading documents ----------------------------------------------------------------------------------------------------------------------

  /** Lets a model read documents. It costs money, never more than `mostUsd`. */
  async begin(areaId: string, asker: Asker, id: string, which: DocumentsToRead, mostUsd: number): Promise<FactReadingRow> {
    const { store, clock, ring } = this.parts
    const row = await store.inArea(areaId, async (tx) => {
      const { base, who } = await this.open(tx, areaId, asker, id, 'change', { keeps: true })
      if (mapFrom(await getFactMap(tx, id)).links.length === 0) throw new FactsRefused('no_kinds', 'First say which kinds of things and links are to be read out of the documents.')
      if ((await countAllFacts(tx, id)) >= MOST_FACTS) throw new FactsRefused('full', `This base has ${MOST_FACTS} facts, and there can be no more.`)
      const [last] = await listFactReadings(tx, id, 1)
      if (last?.state === 'open' || last?.state === 'paused') throw new FactsRefused('is_reading', 'Documents of this base are being read already.')
      const at = clock.now()
      const made = base.inUse > base.startsAfter ? await beginFactReading(tx, base, which, { reader: who.reader!, mostUsd, madeBy: madeByOf(asker) }, at) : null
      // nothing is left of an empty one
      if (!made || made.documents === 0) throw new FactsRefused(made ? 'nothing_to_read' : 'is_reading', made ? 'Every one of these documents was read already.' : 'Documents of this base are being read already.')
      await addAreaEvent(tx, clock, { type: 'base.facts_reading', v: 1, actor: actorOf(madeByOf(asker)), details: { base: id, reading: made.number, documents: made.documents, mostUsd: String(mostUsd) } })
      return made
    }, 'facts.begin')
    ring()
    return row
  }

  async change(areaId: string, asker: Asker, id: string, number: number, what: { do: 'pause' | 'stop' } | { do: 'go_on'; mostUsd: number | null }): Promise<FactReadingRow> {
    const { store, clock, ring } = this.parts
    const row = await store.inArea(areaId, async (tx) => {
      await this.open(tx, areaId, asker, id, 'change', { keeps: true })
      const of = { base: id, number }
      const now = await getFactReading(tx, id, number, { holds: true })
      if (!now) throw new BaseRefused('not_there', 'There is no reading with this number.')
      const more = what.do === 'go_on' ? what.mostUsd : null
      if (what.do === 'go_on' && now.state === 'paused' && Number(more ?? now.mostUsd) <= Number(now.usd)) throw new FactsRefused('too_little', `${now.usd} US dollars of ${now.mostUsd} are spent. To go on, it needs more.`)
      const isDone = what.do === 'pause' ? await pauseFactReading(tx, of, 'person') : what.do === 'stop' ? await endFactReading(tx, of, 'stopped', clock.now()) : await resumeFactReading(tx, of, more)
      if (!isDone) throw new FactsRefused(what.do === 'go_on' ? 'not_paused' : 'changed', what.do === 'go_on' ? 'This reading does not wait for anybody.' : CHANGED)
      await addAreaEvent(tx, clock, { type: 'base.facts_reading_changed', v: 1, actor: actorOf(madeByOf(asker)), details: { base: id, reading: number, what: what.do, ...(more !== null && { mostUsd: String(more) }) } })
      return (await getFactReading(tx, id, number))!
    }, 'facts.change_reading')
    ring()
    return row
  }

  // --- What was found -------------------------------------------------------------------------------------------------------------------------

  /** The documents of which facts wait for a person. */
  async waiting(areaId: string, asker: Asker, id: string, { after = null, limit = FACT_LIMITS.page }: { after?: { count: number; document: string } | null; limit?: number } = {}): Promise<{ groups: FactGroup[]; next: { count: number; document: string } | null }> {
    const { found } = await this.read(areaId, asker, id, (tx, { who }) => listWaitingDocuments(tx, who, { after, limit: limit + 1 }), (groups) => groups.map(({ name }) => name), 'facts.waiting')
    const { page, last } = pageOf(found, limit)
    return { groups: page, next: last ? { count: last.count, document: last.document } : null }
  }

  /** What one document says, in the order in which it stands there. */
  async ofDocument(areaId: string, asker: Asker, id: string, document: string, { states = ['draft'], after = null, limit = FACT_LIMITS.page }: { states?: readonly FactState[]; after?: { part: number; id: string } | null; limit?: number } = {}): Promise<{ facts: FactRow[]; next: { part: number; id: string } | null }> {
    const { found } = await this.read(areaId, asker, id, (tx, { who }) => listFactsOfDocument(tx, who, document, { states, after, limit: limit + 1 }), (facts) => facts.map((fact) => fact.document.name), 'facts.of_document')
    const { page, last } = pageOf(found, limit)
    return { facts: page, next: last ? { part: last.part, id: last.id } : null }
  }

  /** A person has compared these facts with the document, or takes back what they have said (`draft`). How many they have changed: others were faster with the rest. */
  async decide(areaId: string, asker: Asker, id: string, facts: readonly string[], { was, is }: { was: Exclude<FactState, 'gone'>; is: Exclude<FactState, 'gone'> }): Promise<{ changed: number }> {
    const { store, clock } = this.parts
    if (asker.kind !== 'person') throw new FactsRefused('person_only', 'Only a person approves a fact.')
    return store.inArea(areaId, async (tx) => {
      const { may, who } = await this.open(tx, areaId, asker, id, 'change', { keeps: true })
      if (!may.search) throw new BaseRefused('not_allowed', 'Whoever approves a fact has to read its document, and may read in this knowledge base.')
      const changed = await decideFacts(tx, who, [...new Set(facts)].slice(0, FACT_LIMITS.decided), { was, is, by: asker.id }, clock.now())
      if (changed.length > 0) await addAreaEvent(tx, clock, { type: is === 'approved' ? 'base.facts_approved' : is === 'refused' ? 'base.facts_refused' : 'base.facts_undone', v: 1, actor: actorOf(madeByOf(asker)), details: { base: id, facts: changed.length, first: changed[0]!, last: changed.at(-1)! } })
      return { changed: changed.length }
    }, 'facts.decide')
  }

  /** Things by their name. */
  async things(areaId: string, asker: Asker, id: string, { find, kind = null, after = null, limit = FACT_LIMITS.page }: { find?: string; kind?: string | null; after?: { key: string; id: string } | null; limit?: number } = {}): Promise<{ things: ThingRow[]; next: { key: string; id: string } | null }> {
    const wanted = find === undefined ? '' : keyOf(find)
    return this.parts.store.inArea(areaId, async (tx) => {
      const { who } = await this.open(tx, areaId, asker, id, 'search')
      const { page: rows, last } = pageOf(await listThings(tx, who, { find: wanted === '' ? null : wanted, kind, after, limit: limit + 1 }), limit)
      // two names of one thing that both fit are one line
      const things = [...new Map(rows.map(({ key: _, nameId: __, ...thing }) => [thing.id, thing])).values()]
      return { things, next: last ? { key: last.key, id: last.nameId } : null }
    }, 'facts.things')
  }

  /** One thing with everything beside it: the picture, and the list. */
  async around(areaId: string, asker: Asker, id: string, thing: string, { each = FACT_LIMITS.around }: { each?: number } = {}): Promise<AroundThing> {
    const { found, notAsked } = await this.read(areaId, asker, id, async (tx, { who }) => {
      const row = await getThing(tx, who, thing)
      if (!row) return null
      const { facts, counts } = await factsAround(tx, who, row.id, { each })
      const map = mapFrom(await getFactMap(tx, id))
      const others = await contradicting(tx, who, map, facts)
      const drafts = (await factsAround(tx, who, row.id, { states: ['draft'], each: 1 })).counts.reduce((sum, { count }) => sum + count, 0)
      return { thing: row, kindTitle: map.kinds.find(({ id: kind }) => kind === row.kind)?.title ?? row.kind, facts: facts.map((fact) => ({ ...fact, contradicts: others.has(fact.id) })), counts, drafts }
    }, (one) => (one?.facts ?? []).map((fact) => fact.document.name), 'facts.around')
    if (!found) throw new BaseRefused('not_there', 'There is no such thing in this knowledge base, or it is not for you.')
    return { ...found, notAsked }
  }

  // --- One thing under two names --------------------------------------------------------------------------------------------------------------

  async pairs(areaId: string, asker: Asker, id: string, { state = 'open', after = null, limit = FACT_LIMITS.page }: { state?: PairRow['state']; after?: { one: string; two: string } | null; limit?: number } = {}): Promise<{ pairs: PairRow[]; count: number; next: { one: string; two: string } | null }> {
    return this.parts.store.inArea(areaId, async (tx) => {
      const { who } = await this.open(tx, areaId, asker, id, 'search')
      const { page: pairs, last } = pageOf(await listPairs(tx, who, state, { after, limit: limit + 1 }), limit)
      return { pairs, count: await countPairs(tx, who, state), next: last ? { one: last.one.id, two: last.two.id } : null }
    }, 'facts.pairs')
  }

  /** `same`: both names mean one thing. `two`: they are two things. `open`: takes back what somebody has said. */
  async decidePair(areaId: string, asker: Asker, id: string, names: readonly [string, string], { was, is }: { was: PairRow['state']; is: PairRow['state'] }): Promise<void> {
    const { store, clock } = this.parts
    if (asker.kind !== 'person') throw new FactsRefused('person_only', 'Only a person says that two names mean the same thing.')
    await store.inArea(areaId, async (tx) => {
      const { may, who } = await this.open(tx, areaId, asker, id, 'change', { keeps: true })
      const seen = may.search && (await Promise.all(names.map((name) => getThing(tx, who, name)))).every(Boolean)
      if (!seen) throw new BaseRefused('not_there', 'There are no such things in this knowledge base, or they are not for you.')
      if (!(await decidePair(tx, id, names, { was, is, by: asker.id }, clock.now()))) throw new FactsRefused('changed', CHANGED)
      await addAreaEvent(tx, clock, { type: is === 'same' ? 'base.things_joined' : is === 'two' ? 'base.things_apart' : 'base.things_undone', v: 1, actor: actorOf(madeByOf(asker)), details: { base: id, one: names[0], two: names[1] } })
    }, 'facts.decide_pair')
  }

  /** What somebody has changed in the graph where the facts lie: who may decide about facts decides about these. */
  changedThere(parts: Pick<GraphDeskParts, 'places' | 'ring'>): FactGraphDesk {
    return new FactGraphDesk({ ...parts, store: this.parts.store, clock: this.parts.clock, open: (tx, areaId, asker, id, needs) => this.open(tx, areaId, asker, id, needs, needs === 'change' ? { keeps: true } : {}) })
  }

  // --- Asking -----------------------------------------------------------------------------------------------------------------------------------

  /** A person asks: over what they may read, in the version that answers. */
  async ask(areaId: string, asker: Asker, id: string, question: string, { limit, signal }: { limit?: number; signal?: AbortSignal } = {}): Promise<FactAnswer & { version: number }> {
    const { base, day } = await this.parts.store.inArea(areaId, async (tx) => ({ ...(await this.open(tx, areaId, asker, id, 'search')), day: dayOf(this.parts.clock.now(), (await getArea(tx))!.timeZone) }), 'facts.may_ask')
    const answer = await this.questions.ask({ areaId, base, version: base.inUse, reader: readerOf(asker), question: startOf(question, FACT_LIMITS.question), day, ...(limit !== undefined && { limit }), ...(signal && { signal }) })
    return { ...answer, version: base.inUse }
  }
}

const EVERYTHING_NEW: DocumentsToRead = { sources: null, names: null, again: false }
