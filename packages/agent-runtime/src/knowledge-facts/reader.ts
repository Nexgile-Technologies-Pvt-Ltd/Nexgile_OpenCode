/**
 * Reads the documents of the bases for facts in the background, and compares the facts of a document with its newer text (KBS-9).
 *
 * - A reading has an amount of money that it never spends more than. What a call can cost at the most is set aside before it is made.
 * - Each text of a document is read once. What came of it, and that it was read, is written down in one step, so a program that is killed leaves nothing
 *   behind that another one would find twice, and nothing that it would miss.
 * - Several Runtimes with one database share the work: one of them holds a reading, and some documents of it are read at the same time.
 * - Stop for the area: nothing is asked while it holds, and the reading goes on afterwards.
 * - A document gives orders to nobody: a program takes over only facts of approved kinds whose words stand in the text (`drafted.ts`).
 */
import { finderIn } from '@nexgile/agent-spec/graph'
import { OF_NO_CASE, withTextsOf } from '../classes/index.ts'
import { Ones, pause } from '../clock/index.ts'
import type { Clock } from '../contracts/index.ts'
import { type Drafts, NoDraft } from '../knowledge-bases/drafts.ts'
import { addAreaEvent } from '../record/index.ts'
import {
  addFacts, type AreaTx, type BaseToCompare, carryFacts, countAllFacts, type DocumentToRead, dropThings, endFactReading, type FactReadingRow, factsToCompare, getFactMap, hasDocument, holdFactReading, holdReadingMoney, keepBase, letGoComparing, letGoFactReadings, listToCompare,
  nextDocuments, noteCompared, noteDocumentCompared, notePartRead, partsAfter, pauseFactReading, proposePairs, putThings, type ReadingPause, type ReadPart, restFactReading, settleReadingMoney, type Store, takeFactReading, takeToCompare, tryDocument,
} from '../store/index.ts'
import { HeldIn, type WhereWaits, whereWaits } from '../waiting/index.ts'
import { type DraftedFact, type DraftedThing, readDrafted } from './drafted.ts'
import { readInstructions } from './instructions.ts'
import { BY_HAND, type FactMap, KeptMapSchema } from './map.ts'
import { keyOf, looseOf } from './names.ts'

/** In one base, over all versions of its documents. */
export const MOST_FACTS = 1_000_000
const LOOK_EVERY_MS = 5_000
const HELD_MS = 60_000
const AT_ONCE = 4
/** So many letters go to the model at once, in whole parts. */
const TEXT = 6_000
const MOST_PARTS = 40
const MOST_TOKENS = 4_000
const READ_WITHIN_MS = 60_000
/** So many programs have ended, or got nothing, while they worked on the same text. The next one goes on behind it. */
const MOST_TRIES = 4
/** The model did not answer: so long everybody waits, twice as long each time, and after so many times a person has to say that it goes on. */
const REST_MS = 15_000
const MOST_RESTS = 6
const COMPARED_AT_ONCE = 500

export interface FactKeeperParts {
  store: Store
  clock: Clock
  drafts: Pick<Drafts, 'ask'>
  /** The areas in which facts are switched on. */
  areas(): readonly string[]
  isStopped(areaId: string): Promise<boolean>
  log: { info(event: string, details: Record<string, string | number>): void; warn(event: string, details: Record<string, string | number>): void }
  /** Tests: other times, and less at once. */
  heldMs?: number
  restMs?: number
  atOnce?: number
}

/** Somebody else has the reading by now, or it was stopped: what was made for it is thrown away with the transaction. */
class NotOurs extends Error {}
/** The reading cannot go on for now. */
class Waits extends Error {
  constructor(readonly why: ReadingPause) {
    super(why)
  }
}

export class FactKeeper {
  /** Names this program among those that share the database. */
  private readonly holder = Bun.randomUUIDv7()
  /** Where it has to give something back at its end. */
  private readonly had = new HeldIn()
  private bell = Promise.withResolvers<void>()
  private readonly where: WhereWaits
  private readonly heldMs: number

  constructor(private readonly parts: FactKeeperParts) {
    this.heldMs = parts.heldMs ?? HELD_MS
    this.where = whereWaits(parts, 'facts.where', ['factMaps', 'factReadings'])
  }

  ring(): void {
    this.bell.resolve()
  }

  /** Goes on until the signal ends it, and gives back what it held. */
  async run(signal: AbortSignal): Promise<void> {
    const { areas, clock, store } = this.parts
    const works = new Ones(signal)
    while (!signal.aborted) {
      this.bell = Promise.withResolvers()
      for (const areaId of await this.where.among(areas())) {
        void works.run(`${areaId} compares`, () => this.compareAll(areaId, signal).catch((err: unknown) => this.said(areaId, err, signal)))
        void works.run(`${areaId} reads`, () => this.readAll(areaId, signal).catch((err: unknown) => this.said(areaId, err, signal)))
      }
      const over = new AbortController()
      await Promise.race([this.bell.promise, pause(clock, Math.min(LOOK_EVERY_MS, this.heldMs), AbortSignal.any([signal, over.signal])).catch(() => {})])
      over.abort()
    }
    await works.all()
    await this.had.letGo((areaId) => store.inArea(areaId, (tx) => letGoFactReadings(tx, this.holder).then(() => letGoComparing(tx, this.holder)), 'facts.let_go'))
  }

  private said(areaId: string, err: unknown, signal: AbortSignal): void {
    if (!signal.aborted) this.parts.log.warn('knowledge_facts_failed', { area: areaId, problem: err instanceof Error ? err.name : 'unknown', code: String((err as { code?: unknown } | null)?.code ?? '') })
  }

  private readonly until = (ms = this.heldMs): Date => new Date(this.parts.clock.now().getTime() + ms)

  // --- Reading --------------------------------------------------------------------------------------------------------------------------------

  /** Goes on with every reading of the area that is open. */
  async readAll(areaId: string, signal: AbortSignal): Promise<void> {
    const { store, clock, isStopped } = this.parts
    while (!signal.aborted && !(await isStopped(areaId))) {
      const one = await this.had.take(areaId, store.inArea(areaId, (tx) => takeFactReading(tx, this.holder, clock.now(), this.until()), 'facts.take'))
      if (!one) return
      try {
        await this.read(areaId, one, signal)
      } catch (err) {
        await store.inArea(areaId, (tx) => letGoFactReadings(tx, this.holder, signal.aborted ? null : this.until(LOOK_EVERY_MS)), 'facts.let_go').catch(() => {})
        throw err
      }
    }
  }

  private async read(areaId: string, one: FactReadingRow, signal: AbortSignal): Promise<void> {
    const { store, clock, log, isStopped, atOnce = AT_ONCE } = this.parts
    const { base, number } = one
    const over = new AbortController()
    const both = AbortSignal.any([signal, over.signal])
    // a model can think longer than the reading is held
    const beat = setInterval(() => void store.inArea(areaId, (tx) => holdFactReading(tx, one, this.holder, this.until()), 'facts.hold').then((isOurs) => isOurs || over.abort(new NotOurs()), () => {}), Math.max(20, this.heldMs / 3))
    let end: 'all' | 'stopped_area' | 'not_ours' | ReadingPause = 'all'
    try {
      const { map, count } = await store.inArea(areaId, async (tx) => ({ map: mapFrom(await getFactMap(tx, base)), count: await countAllFacts(tx, base) }), 'facts.map')
      const room = { left: MOST_FACTS - count }
      const busy = new Map<string, Promise<void>>()
      let hands = atOnce
      let wrong: unknown = null
      for (;;) {
        if (wrong === null && (await isStopped(areaId))) wrong = new Error('stopped')
        const free = wrong === null ? hands - busy.size : 0
        const next = free > 0 ? await store.inArea(areaId, (tx) => nextDocuments(tx, one, [...busy.keys()], free), 'facts.next') : []
        for (const document of next) {
          const work = this.readDocument(areaId, one, map, document, room, both).catch((err: unknown) => {
            // several calls at once set more aside than they cost: before somebody hears that the money is used up, one alone tries it
            if (err instanceof Waits && err.why === 'no_money' && hands > 1) hands = 1
            else wrong ??= err
          }).finally(() => busy.delete(document.id))
          busy.set(document.id, work)
        }
        if (busy.size === 0) break
        await Promise.race(busy.values())
        // what is under way is written down first: it is paid already
      }
      if (wrong !== null) {
        signal.throwIfAborted()
        if (wrong instanceof Waits) end = wrong.why
        else if (wrong instanceof NotOurs || over.signal.aborted) end = 'not_ours'
        else if (wrong instanceof Error && wrong.message === 'stopped') end = 'stopped_area'
        else throw wrong as Error
      }
    } finally {
      clearInterval(beat)
    }
    if (end === 'not_ours') return
    if (end === 'stopped_area') return void (await store.inArea(areaId, (tx) => letGoFactReadings(tx, this.holder, this.until(LOOK_EVERY_MS)), 'facts.let_go'))
    if (end === 'all') {
      const isOver = await store.inArea(areaId, async (tx) => {
        if (!(await keepBase(tx, base)) || !(await endFactReading(tx, one, 'done', clock.now()))) return false
        await dropThings(tx, base, null)
        await this.record(tx, one, 'done')
        return true
      }, 'facts.done')
      if (isOver) log.info('base_facts_read', { area: areaId, base, reading: number })
      return
    }
    if (end === 'away') {
      const rests = await store.inArea(areaId, (tx) => restFactReading(tx, one, this.holder, this.until((this.parts.restMs ?? REST_MS) * 2 ** one.rests)), 'facts.rest')
      if (rests === null || rests < MOST_RESTS) return
    }
    const why = end
    if (await store.inArea(areaId, (tx) => pauseFactReading(tx, one, why), 'facts.pause')) log.warn('base_facts_paused', { area: areaId, base, reading: number, why })
  }

  private async record(tx: AreaTx, { base, number }: FactReadingRow, state: 'done'): Promise<void> {
    await addAreaEvent(tx, this.parts.clock, { type: 'base.facts_read', v: 1, actor: { kind: 'system' }, details: { base, reading: number, state } })
  }

  private async readDocument(areaId: string, one: FactReadingRow, map: MapNow, document: DocumentToRead, room: { left: number }, signal: AbortSignal): Promise<void> {
    const { store } = this.parts
    let { partsRead: read, tries } = document
    while (!signal.aborted) {
      const parts = await store.inArea(areaId, (tx) => partsAfter(tx, document.id, read, MOST_PARTS), 'facts.parts')
      const text = parts.slice(0, fits(parts.map((part) => part.text)))
      const to = text.length === 0 ? Math.max(read, document.parts) : text.at(-1)!.number
      const isLast = to >= document.parts
      if (room.left <= 0) throw new Waits('full')
      if (text.length === 0) return this.note(areaId, one, map, document, { from: read, to, isLast }, [], {})
      if (tries >= MOST_TRIES) {
        await this.note(areaId, one, map, document, { from: read, to, isLast }, [], { isUnread: true })
      } else {
        await store.inArea(areaId, (tx) => tryDocument(tx, one, document.id), 'facts.try')
        const got = await this.ask(areaId, one, map, document, text.map((part) => part.text), signal).catch(async (err: unknown) => {
          // only a program that is gone, or that does not know what is wrong, has tried it in vain
          if (err instanceof Waits || signal.aborted) await store.inArea(areaId, (tx) => tryDocument(tx, one, document.id, -1), 'facts.not_tried').catch(() => {})
          throw err
        })
        signal.throwIfAborted()
        room.left -= got.facts.length
        await this.note(areaId, one, map, document, { from: read, to, isLast }, got.facts.map((fact) => ({ fact, at: text[fact.part]! })), got)
      }
      tries = 0
      read = to
      if (isLast) return
    }
    signal.throwIfAborted()
  }

  /** What the model finds in these parts. When it has more to say than it may write, it gets half of them at a time. */
  private async ask(areaId: string, one: FactReadingRow, map: MapNow, document: DocumentToRead, parts: readonly string[], signal: AbortSignal, isAgain = false): Promise<{ facts: DraftedFact[]; dropped: number; isUnread?: boolean; isKeptBack?: boolean }> {
    const { store, drafts } = this.parts
    const got = await withTextsOf({ ...OF_NO_CASE, ...(document.class && { ofClass: document.class }) }, () => drafts.ask({ areaId }, { instructions: readInstructions(map), text: `# ${document.title}\n\n${parts.join('\n\n')}`, maxOutputTokens: MOST_TOKENS, withinMs: READ_WITHIN_MS, signal }, {
      hold: (usd) => store.inArea(areaId, (tx) => holdReadingMoney(tx, one, this.holder, usd), 'facts.hold_money'),
      settle: (cost) => store.inArea(areaId, (tx) => settleReadingMoney(tx, one, cost), 'facts.settle_money'),
    }))
    signal.throwIfAborted()
    if (got instanceof NoDraft) {
      if (got.why === 'kept') return { facts: [], dropped: 0, isKeptBack: true }
      if (got.isOfText) return { facts: [], dropped: 0, isUnread: true }
      if (got.why === 'no_money') {
        // there is money, and the reading belongs to somebody else by now, or was stopped
        if (!(await store.inArea(areaId, (tx) => holdFactReading(tx, one, this.holder, this.until()), 'facts.hold'))) throw new NotOurs()
        throw new Waits('no_money')
      }
      throw new Waits(got.why === 'no_model' || got.why === 'no_price' ? got.why : 'away')
    }
    if (got.isCut && parts.length > 1) {
      const half = Math.ceil(parts.length / 2)
      const [first, second] = [await this.ask(areaId, one, map, document, parts.slice(0, half), signal), await this.ask(areaId, one, map, document, parts.slice(half), signal)]
      return { facts: [...first.facts, ...second.facts.map((fact) => ({ ...fact, part: fact.part + half }))], dropped: first.dropped + second.dropped, isUnread: Boolean(first.isUnread) || Boolean(second.isUnread), isKeptBack: Boolean(first.isKeptBack) || Boolean(second.isKeptBack) }
    }
    const { facts, dropped, isUnread } = readDrafted(map, parts, got.text)
    // a model does not write the same thing twice, so the second answer is often one that can be read
    if (isUnread && !got.isCut && !isAgain) return this.ask(areaId, one, map, document, parts, signal, true)
    // the last line of an answer that was cut is no line
    return { facts, dropped: got.isCut ? Math.max(0, dropped - 1) : dropped, isUnread: isUnread || got.isCut }
  }

  /** Writes down what came of a text, and that it was read, in one step. */
  private async note(areaId: string, one: FactReadingRow, map: MapNow, document: DocumentToRead, at: Pick<ReadPart, 'from' | 'to' | 'isLast'>, found: ReadonlyArray<{ fact: DraftedFact; at: { number: number; place: string } }>, said: { dropped?: number; isUnread?: boolean; isKeptBack?: boolean }): Promise<void> {
    const { store, clock } = this.parts
    const rule = map.trusted.includes(document.source ?? BY_HAND) ? map.trustedBy : null
    await store.inArea(areaId, async (tx) => {
      // somebody can have erased the document while the model read it, and then nothing of it may stay
      if (!(await keepBase(tx, one.base)) || !(await hasDocument(tx, document.id))) return
      const now = clock.now()
      const nameOf = ({ kind, name }: Pick<DraftedThing, 'kind' | 'name'>) => ({ kind, name, key: keyOf(name), loose: looseOf(name) })
      const things = found.flatMap(({ fact }) => [fact.from, fact.to])
      const idOf = await putThings(tx, one.base, things.flatMap((thing) => [nameOf(thing), ...thing.also.map((name) => nameOf({ kind: thing.kind, name }))]), now)
      const facts = found.map(({ fact, at: { number, place } }) => ({ from: idOf(nameOf(fact.from)), to: idOf(nameOf(fact.to)), link: fact.link, words: fact.words, part: number, place, sure: fact.sure }))
      const count = await addFacts(tx, one.base, document.id, facts, { reading: one.number, rule }, now)
      await proposePairs(tx, one.base, things.flatMap((thing) => thing.also.map((name) => [idOf(nameOf(thing)), idOf(nameOf({ kind: thing.kind, name }))] as const)))
      const isOurs = await notePartRead(tx, one, this.holder, {
        ...at, document: document.id, found: count, approved: rule === null ? 0 : count, known: facts.length - count, dropped: said.dropped ?? 0, isKeptBack: said.isKeptBack ?? false, isUnread: said.isUnread ?? false,
      }, this.until())
      if (!isOurs) throw new NotOurs()
    }, 'facts.read')
  }

  // --- A document has a newer text --------------------------------------------------------------------------------------------------------------

  /** Compares the facts of every base in which another version answers by now. */
  async compareAll(areaId: string, signal: AbortSignal): Promise<void> {
    const { store, clock, log } = this.parts
    while (!signal.aborted) {
      const one = await this.had.take(areaId, store.inArea(areaId, (tx) => takeToCompare(tx, this.holder, clock.now(), this.until()), 'facts.take_compare'))
      if (!one) return
      const sum = { documents: 0, still: 0, gone: 0 }
      for (let next = await this.toCompare(areaId, one); next.length > 0; next = await this.toCompare(areaId, one)) {
        for (const pair of next) {
          signal.throwIfAborted()
          const { still, gone } = await this.compare(areaId, one.base, pair)
          sum.documents++
          sum.still += still
          sum.gone += gone
        }
        await store.inArea(areaId, (tx) => takeToCompare(tx, this.holder, clock.now(), this.until()), 'facts.hold_compare')
      }
      const isOurs = await store.inArea(areaId, async (tx) => {
        if (!(await noteCompared(tx, one.base, this.holder, one.version))) return false
        if (sum.documents > 0) await dropThings(tx, one.base, null)
        if (sum.gone > 0) await addAreaEvent(tx, clock, { type: 'base.facts_gone', v: 1, actor: { kind: 'system' }, details: { base: one.base, version: one.version, facts: sum.gone } })
        return true
      }, 'facts.compared')
      if (!isOurs) return
      // a reading of this base has waited for it
      this.ring()
      if (sum.documents > 0) log.info('base_facts_compared', { area: areaId, base: one.base, version: one.version, ...sum })
    }
  }

  private readonly toCompare = (areaId: string, one: BaseToCompare) => this.parts.store.inArea(areaId, (tx) => listToCompare(tx, one, 100), 'facts.list_compare')

  /** One document: which of its facts still stand in its newer text. */
  private async compare(areaId: string, base: string, { document, before }: { document: string; before: string }): Promise<{ still: number; gone: number }> {
    const { store, clock } = this.parts
    return store.inArea(areaId, async (tx) => {
      if (!(await keepBase(tx, base)) || !(await hasDocument(tx, document)) || !(await hasDocument(tx, before))) return { still: 0, gone: 0 }
      const parts: Array<{ number: number; place: string; text: string }> = []
      for (let more = await partsAfter(tx, document, 0, 500); more.length > 0; more = await partsAfter(tx, document, more.at(-1)!.number, 500)) parts.push(...more)
      const find = finderIn(parts.map(({ text }) => text))
      const [sum, at] = [{ still: 0, gone: 0 }, clock.now()]
      for (let facts = await factsToCompare(tx, before, '0', COMPARED_AT_ONCE); facts.length > 0; facts = await factsToCompare(tx, before, facts.at(-1)!.id, COMPARED_AT_ONCE)) {
        const placed = facts.map(({ id, words, state }) => ({ id, state, part: parts[find(words)] }))
        const still = placed.flatMap(({ id, part }) => (part ? [{ id, part: part.number, place: part.place }] : []))
        const gone = placed.filter(({ part, state }) => !part && (state === 'approved' || state === 'gone')).map(({ id }) => id)
        await carryFacts(tx, document, still, gone, at)
        sum.still += still.length
        sum.gone += placed.filter(({ part, state }) => !part && state === 'approved').length
      }
      await noteDocumentCompared(tx, base, { document, before }, sum, at)
      return sum
    }, 'facts.compare')
  }
}

export interface MapNow extends FactMap {
  /** The person who has set the rule for trusted sources. */
  trustedBy: string | null
}
/** The approved kinds as they were kept. A base without any has no kinds. */
export function mapFrom(row: { kinds: unknown[]; links: unknown[]; trusted: string[]; trustedBy: string | null } | null): MapNow {
  if (!row) return { kinds: [], links: [], trusted: [], trustedBy: null }
  return { ...KeptMapSchema.parse({ kinds: row.kinds, links: row.links, trusted: row.trusted }), trustedBy: row.trustedBy }
}

/** How many of these parts go to the model at once: at least one. */
function fits(texts: readonly string[]): number {
  let letters = 0
  const most = texts.findIndex((text, index) => (letters += text.length) > TEXT && index > 0)
  return most === -1 ? texts.length : most
}
