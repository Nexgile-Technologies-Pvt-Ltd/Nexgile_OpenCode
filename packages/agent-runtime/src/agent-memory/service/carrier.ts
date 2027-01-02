/**
 * Brings the memory of an area to its service, and what is to go away out of it (#2083). What there is to do stands in this database, written by a
 * trigger in the transaction of whoever changed an entry: so nothing is lost while the service does not answer, and a program that ends at any place
 * leaves the rest to the next one. An entry counts as kept there when the service has shown it with our text, and as deleted when it was asked again.
 */
import { type ClassDesk, OF_NO_CASE, withTextsOf } from '../../classes/index.ts'
import { AreaRounds } from '../../clock/index.ts'
import type { Clock } from '../../contracts/index.ts'
import { addAreaEvent } from '../../record/index.ts'
import {
  type AreaTx, type Carried, clearMemoryOutside, countKeptOutside, countLeftOutside, countMemoryOutside, countKeptTalksOutside, countTalksOutside, doubtUnseenMemory, dropMemoryOutside, endMemoryService, fillMemoryOutside, getMemoryServices, hasTalksOutside, holdSettings, isAboutOutside, isMemoryMoved, isMemoryOnItsWay, leaveMemoryService, listLeftOutside, livingOutside, type MemoryEntryKey, newestOutside, noteCarried, noteMemoryServiceAway, noteTalksAway, type CarriedRow, type EntryToCarry, settleTroubles, type Store, takeMemoryToCarry, takeMemoryToDelete, useMemoryService,
} from '../../store/index.ts'
import { whereWaits } from '../../waiting/index.ts'
import { forEachOf, forgetThere } from './forget.ts'
import { HIDDEN, LONG } from '../memory.ts'
import { keyOfEntry, type MemoryService, NoRoomThere, type OutsideEntry, ServiceProblem, type StandingEntry } from './service.ts'
import type { MemoryServices, OpenService } from './services.ts'
import type { TalkService, TalkWork } from './talks.ts'

/** Without a bell, so often somebody looks for what is due. */
const LOOK_EVERY_MS = 5_000
/** A program that has ended in the middle keeps its entries from the others for so long. */
const HELD_MS = 180_000
/** One request. Nobody waits for it. */
const REQUEST_MS = 30_000
/** So many entries at the same time, for one area. */
const SIDE_BY_SIDE = 8
const FILL_AT_ONCE = 1_000
const CLEAR_AT_ONCE = 20_000
/** How long the next look waits after each one in vain. */
const AGAIN_MS = [2_000, 5_000, 15_000, 60_000, 120_000, 300_000, 600_000]
/** After so many in vain, about ten minutes, the operators hear of it. */
const TELL_AFTER = 6
const TELL_AFTER_MS = 10 * 60_000
/** So long an entry can still appear that the service was given and has not shown: its answer was lost, or it needs a while. */
const APPEARS_WITHIN_MS = 120_000
/** One whose vendor says that it takes a while gets five times that while. */
const appearsWithin = ({ kind }: Pick<OpenService, 'kind'>): number => Math.max(APPEARS_WITHIN_MS, (kind.promises.foundAfter ?? 0) * 5_000)
/** What nobody has read since then is asked for once more: somebody may have deleted it in the service. */
const LOOK_AGAIN_MS = 7 * 86_400_000
const LOOK_AGAIN_AT_ONCE = 200
/** What the operators see is counted that often when nothing happens. */
const COUNT_EVERY_MS = 60_000
/** So many memories stand in one line of the record. */
const NAMED = 20
/** One without a list is asked for each entry by its id: so many at a time. */
const LEFT_AT_ONCE = 500

export const MEMORY_SERVICE_TROUBLES = { away: 'memory.service_away', notDeleted: 'memory.service_keeps', changed: 'memory.service_changed' } as const

export interface MemoryCarrierParts {
  store: Store
  clock: Clock
  services: MemoryServices
  /** All of them: what is to be deleted goes also where somebody has switched this part off. */
  areas(): readonly string[]
  /** Somebody has stopped the area or everything, or the part is off there: then no text of it leaves. What is to be deleted still is. */
  isStopped(areaId: string): Promise<boolean>
  /** What of a text may leave the network, by the rules of the area. Null: nothing. */
  forOutside(areaId: string, text: string, about: { to: string }): Promise<string | null>
  /** Which runs belong to a case with a class whose texts stay in it. */
  classes?: Pick<ClassDesk, 'closedRuns'>
  /** The last entry is gone, and nobody needs the key any more. In the transaction that says so. */
  onOver(tx: AreaTx, kind: string): Promise<void>
  /** Everything stands in the service `to` now, and agents read there. The one of before deletes, so its setting is to go. In the transaction that says so. */
  onReplaced(tx: AreaTx, kinds: { from: string; to: string }): Promise<void>
  /** Brings the conversations of an area to a service that can keep them too. Left out: none goes anywhere. */
  talks?: TalkWork
  /** Hears of everything else that went wrong. It is tried again at the next look. */
  onError(areaId: string, error: unknown): void
  onState?(areaId: string, what: 'away' | 'answers' | 'moved' | 'over', details: string): void
  /** Tests: another time for one request. */
  requestMs?: number
}

type WithoutSignal<Ask> = Ask extends (...args: [...infer Given, AbortSignal]) => infer Answer ? (...args: Given) => Answer : never
type LimitedService = { [Method in 'write' | 'read' | 'correct' | 'delete']: WithoutSignal<MemoryService[Method]> } & { [Method in 'list' | 'idOf' | 'forget']?: WithoutSignal<NonNullable<MemoryService[Method]>> }
type Limited = Omit<OpenService, 'service'> & { service: LimitedService & { close(space: string): Promise<void>; check(): Promise<void> }; /** What it was asked since the last look, and has answered. */ heard: { answers: number } }

/** The conversations of a service wait by themselves. */
const talksOf = ({ row }: Pick<OpenService, 'row'>): string => `${row.id} talks`

/** The same service, with a time limit for each request. */
const limitedTalks = (talks: TalkService, over: () => AbortSignal): TalkService => ({
  check: () => talks.check(over()),
  begin: (space, talk) => talks.begin(space, talk, over()),
  add: (space, id, message) => talks.add(space, id, message, over()),
  keepUntil: (space, id, until) => talks.keepUntil(space, id, until, over()),
  messages: (space, id, after) => talks.messages(space, id, after, over()),
  isThere: (space, id) => talks.isThere(space, id, over()),
  delete: (space, id) => talks.delete(space, id, over()),
  list: (space, after) => talks.list(space, after, over()),
  whereIs: (space, id, person) => talks.whereIs(space, id, person),
})

/** An entry that is deleted here already, to ask for its id there. It has our key, and nothing of what it said. */
const standIn = ({ memory, number }: CarriedRow, about: string, now: Date): OutsideEntry => ({ key: keyOfEntry({ memory, number }), version: 0, text: 'Deleted.', about, memory, package: '', agent: '', at: now, until: new Date(now.getTime() + 3_600_000) })

/** What has happened in one round, for the record. */
interface Round {
  deleted: number
  memories: Set<string>
  /** Something was done, so the numbers are others now. */
  isNews: boolean
  /** The service asked for patience, or did not answer: whoever works beside takes nothing more. */
  isOver: boolean
}

export class MemoryCarrier {
  private readonly rounds = new AreaRounds()
  /** Until when nobody asks a service, and how often in a row it was in vain. By the id of its row. */
  private readonly paused = new Map<string, { areaId: string; until: number; times: number; isFull?: boolean }>()
  private readonly told = new Map<string, number>()
  private readonly me = `carrier-${Bun.randomUUIDv7()}`

  constructor(private readonly parts: MemoryCarrierParts) {}

  /** Something was written or deleted, or there are other settings: look now. `isNew`: with another key or another address nobody waits either. */
  ring(areaId?: string, isNew = false): void {
    if (areaId !== undefined && isNew) this.goOn(areaId)
    this.rounds.ring(areaId)
  }

  /** Whoever waits for a service of this area waits no longer. */
  private goOn(areaId: string): void {
    for (const [id, one] of this.paused) if (one.areaId === areaId) this.paused.delete(id)
  }

  run(signal: AbortSignal): Promise<void> {
    const { areas, clock, onError } = this.parts
    return this.rounds.run({ clock, everyMs: LOOK_EVERY_MS, areas, where: whereWaits(this.parts, 'memory_service.where', ['memoryServices', 'memoryDeletions']) }, (areaId) => this.round(areaId, signal).catch((error: unknown) => void (signal.aborted || onError(areaId, error))), signal)
  }

  /** All that is due in this area, until there is nothing left or the services do not answer. One that is away does not hold up another one. */
  async round(areaId: string, signal: AbortSignal): Promise<void> {
    const { store, clock, services } = this.parts
    const all = await store.inArea(areaId, (tx) => services.all(tx, areaId), 'memory_service.open')
    if (all.length === 0) return this.goOn(areaId)
    const isDue = (id: string): boolean => (this.paused.get(id)?.until ?? 0) <= clock.now().getTime()
    // a service that does not take one of the two can take the other one
    const isNews = await Promise.all(
      all.flatMap((one) => {
        const isFull = !isDue(one.row.id) && this.paused.get(one.row.id)?.isFull === true
        return [(isDue(one.row.id) || isFull) && this.roundOf(areaId, one, signal, isFull), isDue(talksOf(one)) && this.roundOfTalks(areaId, one, signal)]
      }),
    )
    if (signal.aborted || !(isNews.includes(true) || clock.now().getTime() - (this.told.get(areaId) ?? 0) >= COUNT_EVERY_MS)) return
    await this.tell(areaId)
  }

  /** True: something is other than before. `isFull`: it has no room for anything new, and what is to go away there does not wait for that. */
  private async roundOf(areaId: string, found: OpenService, signal: AbortSignal, isFull = false): Promise<boolean> {
    const { store, clock } = this.parts
    const heard = { answers: 0 }
    const open = { ...found, service: this.limited(found.service, signal, heard), heard }
    const { row } = open
    const round: Round = { deleted: 0, memories: new Set(), isNews: false, isOver: false }
    const askedAt = clock.now()
    try {
      let hasAsked = true
      if (row.state === 'leaving') hasAsked = await this.leave(areaId, open, signal)
      else {
        const mayCarry = !isFull && !(await this.parts.isStopped(areaId))
        if (row.state === 'moving' && !isFull) await this.fill(areaId, open, signal)
        await forEachOf(Array.from({ length: SIDE_BY_SIDE }, (_, one) => one), async () => {
          while (!signal.aborted && !round.isOver && (await this.deleteSome(areaId, open, round)));
          while (mayCarry && !signal.aborted && !round.isOver && (await this.carryOne(areaId, open, round)));
        }, SIDE_BY_SIDE)
      }
      if (signal.aborted) return false
      if (isFull && row.state !== 'leaving') {
        // there is room again
        if (round.deleted > 0) this.paused.delete(row.id)
        return round.isNews
      }
      if (row.state !== 'leaving') {
        // A look without work asks nothing, and that is no proof that it answers. One that is said to be away is asked then, or it would stay so until there is work
        if (heard.answers === 0 && row.awaySince !== null) await open.service.check()
        hasAsked = heard.answers > 0
      }
      if (hasAsked) await this.answered(areaId, open, askedAt)
      if (row.state === 'moving') await this.moved(areaId, open, round)
      if (row.state === 'used') await store.inArea(areaId, (tx) => doubtUnseenMemory(tx, row.id, { before: new Date(clock.now().getTime() - LOOK_AGAIN_MS), most: LOOK_AGAIN_AT_ONCE }), 'memory_service.look_again')
    } catch (error) {
      if (signal.aborted) return false
      if (!(error instanceof ServiceProblem)) throw error
      await this.notAnswering(areaId, open, error)
      round.isNews = true
    } finally {
      if (round.deleted > 0) await this.record(areaId, open, 'memory.deleted_there', { entries: round.deleted, left: 0, memories: [...round.memories].slice(0, NAMED).join(', ') })
    }
    return round.isNews || row.state === 'leaving'
  }

  /** The same for its conversations. */
  private async roundOfTalks(areaId: string, open: OpenService, signal: AbortSignal): Promise<boolean> {
    const { store, onState } = this.parts
    const { row, talks, title } = open
    if (row.talks === null || talks === null || !this.parts.talks) return false
    try {
      const isNews = await this.parts.talks.round(areaId, { ...open, talks: limitedTalks(talks, () => this.over(signal)) }, { mayLeave: !(await this.parts.isStopped(areaId)), signal })
      if (signal.aborted) return false
      this.paused.delete(talksOf(open))
      if (row.talksAwaySince !== null && (await store.inArea(areaId, (tx) => noteTalksAway(tx, row.id, null), 'memory_service.talks_answer'))) onState?.(areaId, 'answers', `${title}, conversations`)
      return isNews
    } catch (error) {
      if (signal.aborted) return false
      if (!(error instanceof ServiceProblem)) throw error
      this.pauseAfter(talksOf(open), areaId, error)
      if (await store.inArea(areaId, (tx) => noteTalksAway(tx, row.id, { since: this.parts.clock.now(), why: error.message }), 'memory_service.talks_away')) onState?.(areaId, 'away', `${title}, conversations: ${error.message}`)
      return true
    }
  }

  private async fill(areaId: string, { row }: Limited, signal: AbortSignal): Promise<void> {
    for (let some = FILL_AT_ONCE; some === FILL_AT_ONCE && !signal.aborted; ) some = await this.parts.store.inArea(areaId, (tx) => fillMemoryOutside(tx, row.id, { now: this.parts.clock.now(), most: FILL_AT_ONCE }), 'memory_service.fill')
  }

  /** False: nothing is due. */
  private async carryOne(areaId: string, open: Limited, round: Round): Promise<boolean> {
    const { store, clock } = this.parts
    const now = clock.now()
    const [one] = await store.inArea(areaId, (tx) => takeMemoryToCarry(tx, open.row.id, { holder: this.me, now, until: new Date(now.getTime() + HELD_MS), most: 1 }), 'memory_service.take')
    if (!one) return false
    if (round.isOver) {
      // What somebody beside had in vain came here at once. Taking it said that it is being sent; it was not, so nobody has to look for it
      await this.note(areaId, open, one, one.there === null && one.triedAt === null ? { there: null } : {})
      return false
    }
    round.isNews = true
    try {
      await this.note(areaId, open, one, await this.carry(areaId, open, one))
    } catch (error) {
      round.isOver = true
      // it is for whoever comes next, at once
      await this.note(areaId, open, one, {}).catch(() => {})
      throw error
    }
    return true
  }

  /** What has become of an entry. A step that cannot be done twice is written down before the next one. */
  private async carry(areaId: string, open: Limited, one: EntryToCarry): Promise<Carried> {
    const { service, row: { space } } = open
    const later = (): Carried => ({ after: this.again(one.tries), isInVain: true })
    if (one.state === 'doubt') {
      const there = one.there === null ? null : await service.read(space, one.there)
      return there?.still ? later() : this.shown(one, there, one.version)
    }

    let { there, triedAt } = one
    /** It stays in this database, and what the service has of it goes. */
    const stays = async (): Promise<Carried> => {
      if (there !== null) {
        await service.delete(space, [there])
        // it may still be reading the text, and does not delete it before: then it is asked again
        if ((await service.read(space, there)) !== null) return later()
      }
      return { state: 'stays', of: one.newest, there: null, version: null, sent: null }
    }
    // the rules can have changed since it was written
    if (!(await this.mayLeave(areaId, open.row.kind, one))) return stays()

    const entry: OutsideEntry = { key: keyOfEntry(one), version: one.newest, text: one.text, about: one.about, memory: one.memory, package: one.package, agent: one.agent, at: one.at, until: one.until }
    if (there === null && one.triedAt !== null) {
      // somebody has begun to send it, and the answer was lost
      there = await this.idOf(open, entry)
      if (there === null && this.parts.clock.now().getTime() - one.triedAt.getTime() < appearsWithin(open)) return later()
      // whoever looks for it by sending it again can have been the first who did
      triedAt = this.parts.clock.now()
      await this.note(areaId, open, one, { triedAt, goesOn: true, ...(there !== null && { there, sent: null }) })
    }
    if (there === null || one.sent !== one.newest) {
      try {
        if (there === null) there = await service.write(space, entry)
        else if (!(await service.correct(space, there, entry))) {
          // one that it has never shown, and was given a moment ago, is still on its way: nobody has deleted it there
          const isOnItsWay = one.seenAt === null && triedAt !== null && this.parts.clock.now().getTime() - triedAt.getTime() < appearsWithin(open)
          return isOnItsWay ? later() : { state: 'missing', of: one.newest }
        }
      } catch (error) {
        // this one text, and not the service
        if (error instanceof ServiceProblem && error.code === 'refused') return stays()
        // It has said that it did not take it, so nobody has to look for it. It stays in these hands until the others know that the round is over
        if (there === null && error instanceof ServiceProblem && error.code !== 'away') await this.note(areaId, open, one, { there: null, goesOn: true })
        throw error
      }
      await this.note(areaId, open, one, { there, sent: one.newest, goesOn: true })
    }
    const found = await service.read(space, there)
    if (found?.still === 'failed') return stays()
    // it shows an entry only after a while, or the text of before for a while
    if (found === null || found.still || (found.text !== one.text && one.version !== null && one.tries < TELL_AFTER)) return later()
    return this.shown(one, found, one.newest)
  }

  private async mayLeave(areaId: string, to: string, { text, field, subject, runId }: EntryToCarry): Promise<boolean> {
    // its case can have got a class since then: then what is there already goes
    if (runId !== null && (await this.parts.store.inArea(areaId, async (tx) => (await this.parts.classes?.closedRuns(tx, [runId]))?.has(runId), 'memory_service.classed'))) return false
    const isWhole = async (one: string): Promise<boolean> => (await withTextsOf(OF_NO_CASE, () => this.parts.forOutside(areaId, one, { to }))) === one
    const isDigest = field === null || subject.startsWith(HIDDEN) || subject.startsWith(LONG)
    return (await isWhole(text)) && (isDigest || (await isWhole(subject)))
  }

  private shown(one: EntryToCarry, found: StandingEntry | null, version: number | null): Carried {
    if (found === null) return { state: 'missing', of: one.newest }
    return found.text === one.text ? { state: 'there', of: version ?? one.newest, version, sent: null, seenAt: this.parts.clock.now() } : { state: 'differs', of: one.newest, sent: null }
  }

  /** By its key: the answer with its id was lost. Null: it is not there, or not yet. */
  private async idOf({ service, row: { space } }: Limited, entry: OutsideEntry): Promise<string | null> {
    if (service.idOf) return service.idOf(space, entry)
    const { key, about, memory } = entry
    for (let after: string | null = null; ; ) {
      const { entries, next }: Awaited<ReturnType<NonNullable<MemoryService['list']>>> = await service.list!({ space, about, memory }, after)
      const found = entries.find((one) => one.key === key)
      if (found || next === null) return found?.id ?? null
      after = next
    }
  }

  /** What is to be deleted about one subject, with the proof. False: nothing is due. */
  private async deleteSome(areaId: string, open: Limited, round: Round): Promise<boolean> {
    const { store, clock } = this.parts
    const now = clock.now()
    const taken = await store.inArea(areaId, (tx) => takeMemoryToDelete(tx, open.row.id, { holder: this.me, now, until: new Date(now.getTime() + HELD_MS) }), 'memory_service.take_deleted')
    if (!taken) return false
    const { about, rows } = taken
    const giveBack = async (carried: (row: CarriedRow) => Carried): Promise<void> => {
      for (const row of rows) await this.note(areaId, open, row, carried(row))
    }
    if (round.isOver) {
      await giveBack(() => ({}))
      return false
    }
    round.isNews = true
    try {
      // what it was given and has not shown yet can still appear there
      const late = rows.flatMap(({ there, triedAt, seenAt }) => (triedAt !== null && (there === null || seenAt === null) ? [triedAt.getTime() + appearsWithin(open)] : [])).filter((until) => until > now.getTime())
      const { service, row: { id, space } } = open
      const ids = rows.flatMap(({ there }) => there ?? [])
      // no list shows what stands there although its answer was lost
      if (!service.list) for (const row of rows) if (row.there === null && row.triedAt !== null) ids.push(...((await this.idOf(open, standIn(row, about, clock.now()))) ?? []))
      // everything about somebody goes at once, also what others have added there, unless something is to stay. Nothing new about them is sent as long as these rows are in our hands
      if (service.forget && !(await store.inArea(areaId, (tx) => isAboutOutside(tx, id, about), 'memory_service.is_about'))) await service.forget(space, about)
      const left = await forgetThere(service, { space, about }, { ids, stay: (keys) => store.inArea(areaId, (tx) => livingOutside(tx, id, keys), 'memory_service.living') })
      if (left > 0) await giveBack(({ tries }) => ({ after: this.again(tries), isInVain: true }))
      else if (late.length > 0) await giveBack(() => ({ after: new Date(Math.min(...late)) }))
      else {
        const gone = await store.inArea(areaId, (tx) => dropMemoryOutside(tx, open.row.id, this.me, rows), 'memory_service.deleted')
        round.deleted += gone
        for (const { memory } of rows) round.memories.add(memory)
      }
    } catch (error) {
      round.isOver = true
      await giveBack(() => ({})).catch(() => {})
      throw error
    }
    return true
  }

  /** All entries are there, and agents read from the service from now on. */
  private async moved(areaId: string, { row, title }: Limited, round: Round): Promise<void> {
    const { store, clock, onState } = this.parts
    const moved = await store.inArea(areaId, async (tx) => {
      // first the settings, as whoever changes one: else this one and an administrator who brings the entries back would wait for each other
      await holdSettings(tx)
      if (!(await isMemoryMoved(tx, row.id))) return null
      const before = (await getMemoryServices(tx)).find(({ state }) => state === 'used') ?? null
      if (before) {
        await leaveMemoryService(tx, before.kind, clock.now())
        await this.parts.onReplaced(tx, { from: before.kind, to: row.kind })
      }
      const used = await useMemoryService(tx, row.id, clock.now())
      if (!used) throw new Error('The memory of the area has not moved after all')
      const { there, stays, differs, missing } = await countMemoryOutside(tx, row.id)
      const numbers = { entries: used.entries, there, stays, differs: differs + missing }
      await addAreaEvent(tx, clock, { type: 'memory.moved', v: 1, actor: { kind: 'system' }, details: { service: row.kind, ...numbers, ...(before && { from: before.kind }) } })
      return numbers
    }, 'memory_service.moved')
    if (!moved) return
    round.isNews = true
    onState?.(areaId, 'moved', `${title}: ${moved.there} of ${moved.entries}`)
  }

  /** Agents read from this database again. The service deletes everything that this area has there, and is asked again. False: nobody has asked it yet. */
  private async leave(areaId: string, open: Limited, signal: AbortSignal): Promise<boolean> {
    const { store, clock, onOver, onState } = this.parts
    const { row, service, title } = open
    const now = clock.now().getTime()
    const lostSince = new Date(now - appearsWithin(open))
    const [all, ids] = await store.inArea(areaId, async (tx) => {
      const isOnItsWay = await isMemoryOnItsWay(tx, row.id, { now: new Date(now), lostSince })
      return isOnItsWay ? [null, []] : [await countLeftOutside(tx, row.id), await newestOutside(tx, row.id, lostSince)]
    }, 'memory_service.count')
    // another program has something in its hands still
    if (all === null) return false
    // the list of the service says what there is, but some of them show a new entry in it only after a while, and by its id at once
    const left = service.list ? await forgetThere(service, { space: row.space }, { ids, stay: () => Promise.resolve([]) }) : await this.forgetWithoutList(areaId, open)
    if (left > 0) {
      const times = (this.paused.get(row.id)?.times ?? 0) + 1
      this.paused.set(row.id, { areaId, until: this.again(times - 1).getTime(), times })
      return true
    }
    // its conversations go the same way, with a proof of their own
    if (await store.inArea(areaId, (tx) => hasTalksOutside(tx, row.id), 'memory_service.talks_left')) return true
    await service.close(row.space)
    for (let some = 1; some > 0 && !signal.aborted; ) some = await store.inArea(areaId, (tx) => clearMemoryOutside(tx, row.id, CLEAR_AT_ONCE), 'memory_service.clear')
    if (signal.aborted) return true
    const isOver = await store.inArea(areaId, async (tx) => {
      // before the service, as in `moved`
      await holdSettings(tx)
      if (!(await endMemoryService(tx, row.id, { at: clock.now(), deleted: all, givenUp: null }))) return false
      await onOver(tx, row.kind)
      await addAreaEvent(tx, clock, { type: 'memory.moved_back', v: 1, actor: { kind: 'system' }, details: { service: row.kind, deleted: all, left: 0 } })
      return true
    }, 'memory_service.over')
    if (isOver) onState?.(areaId, 'over', title)
    return true
  }

  /** Everything of the area, one after the other: nothing but the book here says what there is. Gives how many it still shows. */
  private async forgetWithoutList(areaId: string, open: Limited): Promise<number> {
    const { store, clock } = this.parts
    const { service, row: { id, space } } = open
    let left = 0
    const abouts = new Set<string>()
    for (let after: MemoryEntryKey | null = null; ; ) {
      const rows: CarriedRow[] = await store.inArea(areaId, (tx) => listLeftOutside(tx, id, { after, limit: LEFT_AT_ONCE }), 'memory_service.left')
      const ids: string[] = []
      await forEachOf(rows, async (row) => {
        const there = row.there ?? (await this.idOf(open, standIn(row, row.about, clock.now())))
        if (there !== null) ids.push(there)
      })
      left += await forgetThere(service, { space }, { ids, stay: () => Promise.resolve([]) })
      for (const { about } of rows) abouts.add(about)
      if (rows.length < LEFT_AT_ONCE) break
      after = rows.at(-1)!
    }
    if (service.forget) await forEachOf([...abouts], (about) => service.forget!(space, about))
    return left
  }

  private note(areaId: string, { row }: Limited, one: CarriedRow, carried: Carried): Promise<boolean> {
    return this.parts.store.inArea(areaId, (tx) => noteCarried(tx, row.id, one, this.me, carried), 'memory_service.note')
  }

  private again = (tries: number): Date => new Date(this.parts.clock.now().getTime() + AGAIN_MS[Math.min(tries, AGAIN_MS.length - 1)]!)

  /** The service, with a time limit for each request, and an end when the program ends. */
  private limited(service: MemoryService, signal: AbortSignal, heard: Limited['heard']): Limited['service'] {
    const asked = async <T>(ask: (over: AbortSignal) => Promise<T>): Promise<T> => {
      const answer = await ask(this.over(signal))
      heard.answers++
      return answer
    }
    return {
      check: () => asked((over) => service.check(over)),
      write: (space, entry) => asked((over) => service.write(space, entry, over)),
      read: (space, id) => asked((over) => service.read(space, id, over)),
      correct: (space, id, entry) => asked((over) => service.correct(space, id, entry, over)),
      delete: (space, ids) => asked((over) => service.delete(space, ids, over)),
      ...(service.list && { list: (within, after) => asked((over) => service.list!(within, after, over)) }),
      ...(service.idOf && { idOf: (space, entry) => asked((over) => service.idOf!(space, entry, over)) }),
      ...(service.forget && { forget: (space, about) => asked((over) => service.forget!(space, about, over)) }),
      close: async (space) => service.close && asked((over) => service.close!(space, over)),
    }
  }

  private over = (signal: AbortSignal): AbortSignal => AbortSignal.any([signal, AbortSignal.timeout(this.parts.requestMs ?? REQUEST_MS)])

  private pauseAfter(id: string, areaId: string, problem: ServiceProblem): void {
    const times = (this.paused.get(id)?.times ?? 0) + 1
    this.paused.set(id, { areaId, times, until: Math.max(this.again(Math.min(times, 4)).getTime(), this.parts.clock.now().getTime() + (problem.waitMs ?? 0)), isFull: problem instanceof NoRoomThere })
  }

  private async answered(areaId: string, { row, title }: Limited, askedAt: Date): Promise<void> {
    const { store, services, onState } = this.parts
    if (row.state !== 'leaving') this.paused.delete(row.id)
    if (row.state === 'used') services.answers(areaId, askedAt)
    if (row.awaySince !== null && (await store.inArea(areaId, (tx) => noteMemoryServiceAway(tx, row.id, null), 'memory_service.answers'))) onState?.(areaId, 'answers', title)
  }

  private async notAnswering(areaId: string, { row, title }: Limited, problem: ServiceProblem): Promise<void> {
    const { store, clock, onState } = this.parts
    const { message } = problem
    this.pauseAfter(row.id, areaId, problem)
    if (await store.inArea(areaId, (tx) => noteMemoryServiceAway(tx, row.id, { since: clock.now(), why: message }), 'memory_service.away')) onState?.(areaId, 'away', `${title}: ${message}`)
  }

  private async record(areaId: string, { row }: Limited, type: string, details: Record<string, string | number>): Promise<void> {
    const { store, clock } = this.parts
    await store.inArea(areaId, (tx) => addAreaEvent(tx, clock, { type, v: 1, actor: { kind: 'system' }, details: { service: row.kind, ...details } }), 'memory_service.record')
  }

  /** What the operators see: that a service is away for some time, that it goes on showing what it has deleted, and what somebody has changed there. */
  private async tell(areaId: string): Promise<void> {
    const { store, clock, services } = this.parts
    this.told.set(areaId, clock.now().getTime())
    await store.inArea(areaId, async (tx) => {
      const now = clock.now()
      type Told = Array<{ about: { service: string; of?: string }; message: string }>
      const [away, keeps, changes]: [Told, Told, Told] = [[], [], []]
      for (const [index, { row, title }] of (await services.all(tx, areaId)).entries()) {
        const isFirst = index === 0
        const about = { service: row.kind }
        const counts = await countMemoryOutside(tx, row.id)
        const waiting = counts.waits + counts.goes
        const isLong = row.awaySince !== null && now.getTime() - row.awaySince.getTime() >= TELL_AFTER_MS
        if (isLong) away.push({ about, message: `Nothing goes to the memory service ${title} now. ${row.awayWhy} Agents go on with what this database has, ${waiting} ${waiting === 1 ? 'entry waits' : 'entries wait'}, and nothing is lost.` })
        const kept = await countKeptOutside(tx, row.id, TELL_AFTER)
        const isKept = kept > 0 || (row.state === 'leaving' && (this.paused.get(row.id)?.times ?? 0) >= TELL_AFTER && row.awaySince === null)
        if (isKept) keeps.push({ about, message: `The memory service ${title} still shows ${kept > 0 ? `${kept} ${kept === 1 ? 'entry' : 'entries'}` : 'entries'} that it was told to delete. The Runtime goes on asking. Ask the company behind the service.` })
        if (row.talks !== null) {
          const [talks, keptTalks] = [await countTalksOutside(tx, row.id), await countKeptTalksOutside(tx, row.id, TELL_AFTER)]
          const ofTalks = { ...about, of: 'conversations' }
          const isLongAway = row.talksAwaySince !== null && now.getTime() - row.talksAwaySince.getTime() >= TELL_AFTER_MS
          const some = talks.waits + talks.goes
          if (isLongAway) away.push({ about: ofTalks, message: `No conversation goes to ${title} now. ${row.talksAwayWhy} People go on as before, ${some} ${some === 1 ? 'conversation waits' : 'conversations wait'}, and nothing is lost.` })
          if (keptTalks > 0) keeps.push({ about: ofTalks, message: `${title} still shows ${keptTalks} ${keptTalks === 1 ? 'conversation' : 'conversations'} that it was told to delete. The Runtime goes on asking. Ask the company behind the service.` })
        }
        // people decide about the one that agents read from. The next one says it when it has taken its place
        const changed = isFirst ? counts.differs + counts.missing : 0
        if (changed > 0) changes.push({ about, message: `${changed} ${changed === 1 ? 'entry was' : 'entries were'} changed or deleted in the memory service ${title}, and not by this Runtime. An administrator decides on the page "Memory" what holds.` })
      }
      await settleTroubles(tx, MEMORY_SERVICE_TROUBLES.away, away, now, { firstWordsStay: true })
      await settleTroubles(tx, MEMORY_SERVICE_TROUBLES.notDeleted, keeps, now)
      await settleTroubles(tx, MEMORY_SERVICE_TROUBLES.changed, changes, now)
    }, 'memory_service.tell')
  }
}
