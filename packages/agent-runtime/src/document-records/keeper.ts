/**
 * Compares the documents of knowledge bases with the lists of the business map in the background (USE-11, #2475, docs/agents/knowledge-facts.md): which document speaks of which customer.
 *
 * - A list is read with the rights of the person who has chosen it for the base. It goes into a process of its own together with the texts, and only keys come out. No row stays anywhere.
 * - After a new version of the base only the new documents are compared. Every night the list is read again, and when it is another one, all of them: a customer who is gone is gone here, too,
 *   and one who was joined with another one is the other one.
 * - While a source is away, what was found stays, because nobody hears anything of it without the source. A thing that is gone from the map takes its records along at once, and one that
 *   nobody could ask for a week takes them along then.
 * - Several Runtimes with one database share the work: one of them holds a base with a thing. One that is killed leaves it to the next one, and what was compared twice stands there once.
 * - A document gives orders to nobody: every key stood in the list.
 */
import { commonKeyMaker } from '@nexgile/agent-spec/key-rules'
import { FIELDS, type FoundRecord, IN_TEXT_PROCESS, MOST_IN_LIST, numbersInTexts, recordsInTexts, RowsInText, type TextOfDocument } from '@nexgile/data-across/match'
import { Ones, pause } from '../clock/index.ts'
import type { Clock } from '../contracts/index.ts'
import type { DocumentsWay, NoWay, OpenWay } from '../gateway/of-documents.ts'
import { nextReading } from '../knowledge-sources/keeper.ts'
import { type OwnProcess, ownProcess } from '../own-process/index.ts'
import { addAreaEvent } from '../record/index.ts'
import {
  type AreaTx, documentsToMatch, dropNamed, forgetRecords, getArea, holdRecordKind, keepBase, letGoRecordKinds, noteRecordKind, noteRecordProblem, putDocumentRecords, type RecordKindRow, type RecordRow, type Store, sureRecords, takeRecordKind,
} from '../store/index.ts'
import { HeldIn, type WhereWaits, whereWaits } from '../waiting/index.ts'
import { isNone, type RecordDoor } from './door.ts'
import type { RecordSeals } from './seals.ts'
import { headOf, type RecordSource } from './source.ts'

const LOOK_EVERY_MS = 5_000
const HELD_MS = 5 * 60_000
/** So many documents, and so many letters of them, go into the process at once. */
const DOCUMENTS = 300
const LETTERS = 8_000_000
/** The source is asked at once whether it has so many numbers. */
const KEYS = 500
const AGAIN_MS = 60_000
const MOST_WAIT_MS = 6 * 3_600_000
/** After that, what was found goes: nobody can say any more whether the records are there. */
const KEPT_WITHOUT_MS = 7 * 86_400_000
const EVERY_NIGHT = '30 2 * * *'

/** Why a base is not compared. What is `gone` takes its records along at once. */
export type RecordProblem = NoWay | 'no_package' | 'away' | 'too_much'
const GONE: ReadonlySet<string> = new Set<RecordProblem>(['no_thing', 'no_package'])

export interface RecordKeeperParts {
  store: Store
  clock: Clock
  seals: RecordSeals
  /** The areas in which documents are compared. */
  areas(): readonly string[]
  isStopped(areaId: string): Promise<boolean>
  /** The release of this package that is in use. Null: none. */
  packageOf(areaId: string, name: string): Promise<DocumentsWay['package'] | null>
  wayTo(way: DocumentsWay): Promise<OpenWay | { why: NoWay }>
  /** Where the texts are compared. Left out: a process of its own. */
  closed?: Pick<OwnProcess, 'run'>
  log: { info(event: string, details: Record<string, string | number>): void; warn(event: string, details: Record<string, string | number>): void }
  /** Tests: other times, and less at once. */
  heldMs?: number
  documentsAtOnce?: number
  mostInList?: number
}

type Held = RecordKindRow & { shelf: string; inUse: number }
/** Somebody else has it by now, or it was taken away: nothing of this look may be written. */
class NotOurs extends Error {}
class Problem extends Error {
  constructor(readonly why: RecordProblem) {
    super(why)
  }
}

/** What the documents are compared with. */
interface Compared {
  way: OpenWay
  /** Null: the list is too long, or its map has no name of a record. Then only the numbers of the documents count, and the source is asked for each. */
  rows: RowsInText | null
  /** Every key of it. */
  keys: ReadonlySet<string>
  mark: string
  count: number
}

export class RecordKeeper {
  private readonly holder = Bun.randomUUIDv7()
  /** Where it has to give something back at its end. */
  private readonly had = new HeldIn()
  private bell = Promise.withResolvers<void>()
  private readonly where: WhereWaits
  private readonly heldMs: number
  private readonly closed: Pick<OwnProcess, 'run'>

  constructor(private readonly parts: RecordKeeperParts) {
    this.heldMs = parts.heldMs ?? HELD_MS
    this.closed = parts.closed ?? ownProcess(IN_TEXT_PROCESS)
    this.where = whereWaits(parts, 'records.where', ['recordKinds'])
  }

  ring(): void {
    this.bell.resolve()
  }

  /** Goes on until the signal ends it, and gives back what it held. */
  async run(signal: AbortSignal): Promise<void> {
    const { areas, clock, store, log } = this.parts
    const works = new Ones(signal)
    while (!signal.aborted) {
      this.bell = Promise.withResolvers()
      for (const areaId of await this.where.among(areas())) {
        void works.run(areaId, () => this.compareAll(areaId, signal).catch((err: unknown) => {
          if (!signal.aborted) log.warn('document_records_failed', { area: areaId, problem: err instanceof Error ? err.name : 'unknown', code: String((err as { code?: unknown } | null)?.code ?? '') })
        }))
      }
      const over = new AbortController()
      await Promise.race([this.bell.promise, pause(clock, Math.min(LOOK_EVERY_MS, this.heldMs), AbortSignal.any([signal, over.signal])).catch(() => {})])
      over.abort()
    }
    await works.all()
    await this.had.letGo((areaId) => store.inArea(areaId, (tx) => letGoRecordKinds(tx, this.holder), 'records.let_go'))
  }

  private readonly later = (ms: number): Date => new Date(this.parts.clock.now().getTime() + ms)

  /** Everything of the area whose time has come. */
  async compareAll(areaId: string, signal: AbortSignal): Promise<void> {
    const { store, clock, isStopped, log } = this.parts
    while (!signal.aborted && !(await isStopped(areaId))) {
      const one = await this.had.take(areaId, store.inArea(areaId, (tx) => takeRecordKind(tx, this.holder, clock.now(), this.later(this.heldMs)), 'records.take'))
      if (!one) return
      // a source that is slow holds it as long as its rows come
      const over = new AbortController()
      const held = this.keepHeld(areaId, one.id, over)
      try {
        await this.compare(areaId, one, AbortSignal.any([signal, over.signal]))
      } catch (err) {
        if (signal.aborted) throw err
        if (err instanceof NotOurs || over.signal.aborted) continue
        if (!(err instanceof Problem)) {
          await store.inArea(areaId, (tx) => letGoRecordKinds(tx, this.holder), 'records.let_go').catch(() => {})
          throw err
        }
        await this.noteProblem(areaId, one, err.why)
        log.info('documents_not_compared', { area: areaId, base: one.base, thing: one.thing, why: err.why })
      } finally {
        held.stop()
      }
    }
  }

  private keepHeld(areaId: string, id: string, over: AbortController): { stop(): void } {
    const { store } = this.parts
    const timer = setInterval(() => void store.inArea(areaId, (tx) => holdRecordKind(tx, id, this.holder, this.later(this.heldMs)), 'records.hold').then((isOurs) => { if (!isOurs) over.abort(new NotOurs()) }).catch(() => {}), this.heldMs / 3)
    return { stop: () => clearInterval(timer) }
  }

  private async noteProblem(areaId: string, one: Held, problem: RecordProblem): Promise<void> {
    const at = this.parts.clock.now()
    const forgets = GONE.has(problem) || (one.problemSince !== null && at.getTime() - one.problemSince.getTime() > KEPT_WITHOUT_MS)
    const nextAt = this.later(Math.min(MOST_WAIT_MS, AGAIN_MS * 2 ** Math.min(one.tries, 20)))
    await this.parts.store.inArea(areaId, (tx) => noteRecordProblem(tx, one.id, this.holder, { problem, at, nextAt, forgets }), 'records.problem')
  }

  private async compare(areaId: string, one: Held, signal: AbortSignal): Promise<void> {
    const { store, clock, log, packageOf, wayTo } = this.parts
    const begun = performance.now()
    const of = await packageOf(areaId, one.package)
    if (of === null) throw new Problem('no_package')
    const { timeZone } = (await store.inArea(areaId, (tx) => getArea(tx), 'records.area'))!
    const way = await wayTo({ areaId, package: of, thing: one.thing, person: one.madeBy, timeZone })
    if ('why' in way) throw new Problem(way.why)
    const compared = await this.listOf(areaId, one, way, signal)
    try {
      const isSameList = one.space === way.space && one.listMark === compared.mark
      // without a list nobody can say what is new in the source
      const since = isSameList && one.version > 0 && (compared.rows !== null || clock.now() < one.nextAt) ? one.version : null
      await this.write(areaId, one, async (tx) => {
        // the keys of another list, or of another rule, say nothing here
        if (one.space !== null && one.space !== way.space) await forgetRecords(tx, one.id)
        if (one.listMark !== compared.mark) await addAreaEvent(tx, clock, { type: 'base.records_list_read', v: 1, actor: { kind: 'system' }, details: { base: one.base, package: one.package, thing: one.thing, connection: way.source.connection, person: one.madeBy, records: compared.count } })
      })
      if (one.space === way.space && since === null) await this.dropGone(areaId, one, compared, signal)
      let documents = 0
      if (since !== one.inUse) documents = await this.compareDocuments(areaId, one, compared, since, signal)
      const now = clock.now()
      const isOurs = await store.inArea(areaId, (tx) => noteRecordKind(tx, one.id, this.holder, {
        space: way.space, listMark: compared.mark, version: one.inUse, records: compared.count, at: now,
        // a new version between two nights does not put the night off
        nextAt: since !== null && one.nextAt > now ? one.nextAt : nextReading({ repeats: EVERY_NIGHT, pausedAt: null }, timeZone, now) ?? this.later(86_400_000),
      }), 'records.note')
      if (isOurs) log.info('documents_compared', { area: areaId, base: one.base, thing: one.thing, documents, records: compared.count, ms: Math.round(performance.now() - begun) })
    } finally {
      compared.rows?.forget()
    }
  }

  /** Nothing of a base that somebody deletes at this moment, and nothing of work that somebody else has by now. */
  private async write(areaId: string, one: Held, work: (tx: AreaTx) => Promise<void>): Promise<void> {
    await this.parts.store.inArea(areaId, async (tx) => {
      if (!(await keepBase(tx, one.base)) || !(await holdRecordKind(tx, one.id, this.holder, this.later(this.heldMs)))) throw new NotOurs()
      await work(tx)
    }, 'records.write')
  }

  private async listOf(areaId: string, one: Held, way: OpenWay, signal: AbortSignal): Promise<Compared> {
    const { seals, mostInList = MOST_IN_LIST } = this.parts
    const { source, door, space } = way
    const head = JSON.stringify(headOf(source))
    const without = (): Compared => ({ way, rows: null, keys: new Set(), mark: seals.listMarkOf(areaId, one.id, [space, head, 'numbers']), count: 0 })
    if (!FIELDS.some((field) => source.compared[field] !== undefined)) return without()
    const rows = new RowsInText()
    const keys = new Set<string>()
    const keyOf = keyMaker(source)
    const read = await door.list(source, mostInList, (some) => {
      rows.add(some)
      for (const [key] of some) { const common = keyOf(key); if (common !== null) keys.add(common) }
    }, signal)
    if (isNone(read)) {
      rows.forget()
      if (read.why === 'many') return without()
      throw new Problem('away')
    }
    return { way, rows, keys, mark: seals.listMarkOf(areaId, one.id, [space, head, rows.text]), count: read.count }
  }

  /** What a person has said stays only as long as the record is there. What was found by itself is found again, or not. */
  private async dropGone(areaId: string, one: Held, { way, rows, keys }: Compared, signal: AbortSignal): Promise<void> {
    const { store, seals } = this.parts
    for (let after = '0'; ;) {
      const some = await store.inArea(areaId, (tx) => sureRecords(tx, one.id, { after, limit: KEYS, onlyDecided: true }), 'records.decided')
      if (some.length === 0) return
      const opened = some.map((row) => ({ id: row.id, key: seals.open(areaId, one.id, row).keys[0]! }))
      const there = rows === null ? await thereOf(way.door, way.source, opened.map(({ key }) => key), signal) : keys
      const gone = opened.filter(({ key }) => !there.has(key)).map(({ id }) => id)
      if (gone.length > 0) await this.write(areaId, one, (tx) => dropNamed(tx, gone))
      after = some.at(-1)!.id
    }
  }

  private async compareDocuments(areaId: string, one: Held, compared: Compared, since: number | null, signal: AbortSignal): Promise<number> {
    const { store, isStopped, documentsAtOnce = DOCUMENTS } = this.parts
    let count = 0
    for (let after = '00000000-0000-0000-0000-000000000000'; ;) {
      signal.throwIfAborted()
      // it goes on from there when nothing is stopped any more
      if (await isStopped(areaId)) throw new NotOurs()
      const documents = await store.inArea(areaId, (tx) => documentsToMatch(tx, { shelf: one.shelf, version: one.inUse, since, after, limit: documentsAtOnce, mostLetters: LETTERS }), 'records.documents')
      if (documents.length === 0) return count
      const found = await this.recordsIn(compared, documents, signal)
      const rows = found.flatMap((records, at) => records.map((record) => this.rowOf(areaId, one.id, compared.way.space, documents[at]!.id, record)))
      await this.write(areaId, one, (tx) => putDocumentRecords(tx, one.id, documents.map(({ id }) => id), rows))
      count += documents.length
      after = documents.at(-1)!.id
    }
  }

  private async recordsIn({ way: { source, door }, rows }: Compared, documents: readonly TextOfDocument[], signal: AbortSignal): Promise<FoundRecord[][]> {
    const { closed } = this
    const head = headOf(source)
    if (rows !== null) return foundIn(await recordsInTexts(closed, head, rows, documents, signal))
    const numbers = foundIn(await numbersInTexts(closed, head, documents, signal))
    const there = await thereOf(door, source, [...new Set(numbers.flatMap((some) => some.flatMap(({ keys }) => keys)))], signal)
    return numbers.map((some) => some.flatMap(({ keys, part, said }): FoundRecord[] => {
      const known = [...new Set(keys.flatMap((key) => there.get(key) ?? []))]
      return known.length === 0 ? [] : [{ isSure: known.length === 1, how: 'number', keys: known, part, said }]
    }))
  }

  private rowOf(areaId: string, kind: string, space: string, document: string, { isSure, how, keys, part, said }: FoundRecord): RecordRow {
    const { seals } = this.parts
    const { bytes, keyId } = seals.seal(areaId, kind, { keys, said })
    return { document, part, state: isSure ? 'sure' : 'asked', how, mark: isSure ? seals.markOf(areaId, space, keys[0]!) : null, saidMark: seals.saidMarkOf(areaId, kind, said), sealed: bytes, keyId }
  }
}

const keyMaker = ({ key, rule, isNumber }: RecordSource): ((value: string) => string | null) => {
  const make = commonKeyMaker([key], rule, new Set(isNumber ? [key] : []))
  return (value) => make([value])
}

/** Which of these keys the source has, each with the one that it has now. */
async function thereOf(door: RecordDoor, source: RecordSource, keys: readonly string[], signal: AbortSignal): Promise<Map<string, string>> {
  const there = new Map<string, string>()
  for (let at = 0; at < keys.length; at += KEYS) {
    const seen = await door.seen(source, keys.slice(at, at + KEYS), signal)
    if (isNone(seen)) throw new Problem('away')
    for (const [key, record] of seen) there.set(key, record.keys[0]!)
  }
  return there
}
function foundIn<T>(answer: { ok: true; found: T[][] } | { ok: false; why: string }): T[][] {
  if (answer.ok) return answer.found
  throw new Problem(answer.why === 'no_room' ? 'away' : 'too_much')
}
