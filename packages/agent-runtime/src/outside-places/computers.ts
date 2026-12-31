/**
 * Browsers of an account outside as computers of steps (APP-4, #2149), for a Runtime of several copies. The own service of the boxes is reached by every copy. The
 * line to a browser outside belongs to the copy that has begun it, and the next act on it can come to another one: from a person who works on it with their own
 * hands, or from a run that waited for a yes. So each browser stands in a table with its holder, and what another copy wants of it goes through the database.
 *
 * - An act has a key, and the holder does it once, whoever asks and how often (`ComputerKeeper`).
 * - A copy that was killed says no longer that it lives. Its browsers are ended (`sessions.ts`), whoever waits hears `gone`, and the step begins another one with what the sites
 *   remember of the visitor, as after any end of a browser.
 */
import { randomUUID } from 'node:crypto'
import { type ComputerKeeper, type RawAnswer, readSaid, UNCLEAR, until } from '../box/computers.ts'
import type { ComputerAnswer, ComputerAsk, ComputerCall, ComputerOpened, Computers } from '../contracts/index.ts'
import type { RuntimeKeys } from '../record/index.ts'
import { openSecret, sealSecret, type SealedPlace } from '../secrets/index.ts'
import {
  answerOutsideAct, askOutsideAct, cleanOutsideComputers, getOutsideAsk, getOutsideComputer, holdOutsideComputers, listOutsideActs, openedOutsideComputer, OUTSIDE_COMPUTERS_CHANNEL,
  type OutsideComputersMessage, removeOutsideComputer, type Store, takeOutsideAnswer, takeOutsideComputer, tellOutsideComputers, unwantOutsideComputer,
} from '../store/index.ts'
import { Bell } from '../store/bell.ts'
import type { PlaceName } from './kinds.ts'

export interface OutsideComputersOptions {
  store: Store
  databaseUrl: string
  keys: RuntimeKeys
  /** The browsers of this area in this program, as its settings say now. Null: it may have none, or no longer. */
  keeperOf(areaId: string): Pick<ComputerKeeper, 'open' | 'act' | 'close' | 'has'> | null
  log: { info(event: string, details: Record<string, string | number | boolean | null>): void; warn(event: string, details: Record<string, string | number | boolean | null>): void }
  /** For tests. */
  times?: Partial<typeof TIMES>
}

/** The computers of one area there. */
export interface ComputersThere extends Computers {
  /** Whether there is one with this number, whichever copy has it. */
  isOpen(id: string): Promise<boolean>
}

const TIMES = {
  /** So long a browser belongs to a program that says nothing. */
  holdSeconds: 20,
  everyMs: 5_000,
  /** Between two looks for what no message has said. */
  lookMs: 1_000,
  /** Until a browser that another copy begins is open. */
  openMs: 120_000,
}
type Keeper = NonNullable<ReturnType<OutsideComputersOptions['keeperOf']>>
/** One that this program has. */
interface Mine { areaId: string; keeper: Keeper }

const GONE = { kind: 'gone', why: 'The browser of the computer ended.' } as const
const nameOf = (areaId: string, id: string, key = ''): string => JSON.stringify([areaId, id, key])

export class OutsideComputers {
  private readonly me = randomUUID()
  private readonly times: typeof TIMES
  private readonly mine = new Map<string, Mine>()
  /** Those that have ended here, but whose row stands there still, because the database was away: as long as it does, nobody can begin them anew. */
  private readonly unsaid = new Set<string>()
  /** Who waits here for an answer. */
  private readonly waits = new Map<string, Set<() => void>>()
  /** What this program does for others now. */
  private readonly doing = new Set<string>()
  private readonly bell: Bell
  private readonly over = new AbortController()
  private holding: Promise<void> = Promise.resolve()

  constructor(private readonly options: OutsideComputersOptions) {
    this.times = { ...TIMES, ...options.times }
    this.bell = new Bell({ databaseUrl: options.databaseUrl, name: 'agent-outside-computers', channel: OUTSIDE_COMPUTERS_CHANNEL, lookEveryMs: this.times.lookMs * 5, aloneEveryMs: this.times.lookMs, heard: (message) => this.heard(message as OutsideComputersMessage), look: () => this.look() })
  }

  start(): void {
    this.bell.start()
    this.holding = this.hold()
  }

  /** Ends every browser that this program has. */
  async stop(): Promise<void> {
    this.over.abort()
    await this.holding
    await Promise.all([...this.mine].map(([name, { areaId }]) => this.end(areaId, idOfName(name))))
    await this.bell.stop()
  }

  of(areaId: string, place: PlaceName): ComputersThere {
    return {
      isOpen: async (id) => this.mine.has(nameOf(areaId, id)) || (await this.rowOf(areaId, id))?.isLeft === false,
      open: (call, signal) => this.open(areaId, place, call, signal),
      act: (id, key, ask, signal) => this.act(areaId, id, key, ask, signal),
      close: (id) => this.close(areaId, id),
    }
  }

  private rowOf(areaId: string, id: string) {
    return this.options.store.inArea(areaId, (tx) => getOutsideComputer(tx, id), 'outside.computer')
  }

  private async open(areaId: string, place: PlaceName, call: ComputerCall, signal?: AbortSignal): Promise<ComputerOpened> {
    const { store, keeperOf } = this.options
    const { id } = call
    const name = nameOf(areaId, id)
    const known = this.mine.get(name)
    if (known && keeperOf(areaId) === known.keeper) {
      const opened = await known.keeper.open(call, signal)
      if (opened.kind === 'refused') await this.forget(areaId, id)
      return opened
    }
    if (known) await this.end(areaId, id)
    for (const last = performance.now() + this.times.openMs; ; ) {
      signal?.throwIfAborted()
      const keeper = this.over.signal.aborted ? null : keeperOf(areaId)
      if (keeper === null) return { kind: 'refused', code: 'no_box', message: 'No browser of this area is begun outside of this network now.' }
      if (await store.inArea(areaId, (tx) => takeOutsideComputer(tx, { id, place, holder: this.me, holdSeconds: this.times.holdSeconds }), 'outside.take_computer')) return this.begin(areaId, keeper, call, signal)
      const row = await this.rowOf(areaId, id)
      if (row?.isOpen && !row.isLeft) return { kind: 'open', isNew: false, startMs: 0 }
      // another one begins it at this moment, or has ended before it could
      if (performance.now() > last) return { kind: 'refused', code: 'busy', message: 'Another copy of the Runtime begins this browser, and it is not ready yet.' }
      await this.wait(name, signal)
    }
  }

  private async begin(areaId: string, keeper: Keeper, call: ComputerCall, signal?: AbortSignal): Promise<ComputerOpened> {
    const { store } = this.options
    const { id } = call
    this.mine.set(nameOf(areaId, id), { areaId, keeper })
    this.unsaid.delete(nameOf(areaId, id))
    const opening = async (): Promise<ComputerOpened> => {
      try {
        const opened = await keeper.open(call)
        if (opened.kind === 'open') await store.inArea(areaId, async (tx) => {
          await openedOutsideComputer(tx, { id, holder: this.me })
          await tellOutsideComputers(tx, { act: nameOf(areaId, id) })
        }, 'outside.opened')
        else await this.forget(areaId, id)
        return opened
      } catch (error) {
        // also when it is open and only the database does not know that: no other copy could find it
        await this.end(areaId, id)
        throw error
      }
    }
    // also when whoever wanted it has gone: then it is found the next time
    return until(opening(), signal)
  }

  private async act(areaId: string, id: string, key: string, ask: ComputerAsk, signal?: AbortSignal): Promise<ComputerAnswer> {
    const known = this.mine.get(nameOf(areaId, id))
    const answer = known ? await this.own(known, areaId, id, key, ask, signal) : await this.asked(areaId, id, key, ask, signal)
    if (answer.kind !== 'said') return answer
    const said = readSaid(answer.line)
    return 'problem' in said ? UNCLEAR : said
  }

  private async own({ keeper }: Mine, areaId: string, id: string, key: string, ask: ComputerAsk, signal?: AbortSignal): Promise<RawAnswer> {
    // what was changed in the settings holds from the next act on
    if (this.options.keeperOf(areaId) !== keeper) {
      await this.end(areaId, id)
      return GONE
    }
    const answer = await keeper.act(id, key, ask, signal)
    if (answer.kind === 'gone') await this.forget(areaId, id)
    return answer
  }

  /** Asks the copy that has it. */
  private async asked(areaId: string, id: string, key: string, ask: ComputerAsk, signal?: AbortSignal): Promise<RawAnswer> {
    const { store, keys } = this.options
    // whoever else asks for the same act gets an answer of their own
    const mine = randomUUID()
    const place = (part: 'ask' | 'answer'): SealedPlace => ['outside_act', areaId, id, mine, part]
    const holder = (await this.rowOf(areaId, id))?.holder
    if (holder === undefined) return GONE
    await store.inArea(areaId, async (tx) => {
      await askOutsideAct(tx, { computer: id, id: mine, key, ask: sealSecret(keys, place('ask'), JSON.stringify(ask)) })
      await tellOutsideComputers(tx, { for: holder })
    }, 'outside.ask')
    for (;;) {
      signal?.throwIfAborted()
      const { answer, row } = await store.inArea(areaId, async (tx) => ({ answer: await takeOutsideAnswer(tx, { computer: id, id: mine }), row: await getOutsideComputer(tx, id) }), 'outside.answer')
      if (answer) return JSON.parse(openSecret(keys, place('answer'), answer)) as RawAnswer
      // its holder was killed, or has given it up
      if (row === null || row.isLeft || row.holder !== holder) return GONE
      await this.wait(nameOf(areaId, id, mine), signal)
    }
  }

  private async close(areaId: string, id: string): Promise<void> {
    if (this.mine.has(nameOf(areaId, id))) return this.end(areaId, id)
    await this.options.store.inArea(areaId, async (tx) => {
      const holder = await unwantOutsideComputer(tx, id)
      if (holder !== null) await tellOutsideComputers(tx, { for: holder })
    }, 'outside.unwant')
  }

  /** Ends a browser of this program. */
  private async end(areaId: string, id: string): Promise<void> {
    await this.mine.get(nameOf(areaId, id))?.keeper.close(id)
    await this.forget(areaId, id)
  }

  private async forget(areaId: string, id: string): Promise<void> {
    const { store, log } = this.options
    const name = nameOf(areaId, id)
    this.mine.delete(name)
    this.unsaid.add(name)
    try {
      await store.inArea(areaId, async (tx) => {
        await removeOutsideComputer(tx, { id, holder: this.me })
        await tellOutsideComputers(tx, { act: name })
      }, 'outside.forget')
      this.unsaid.delete(name)
    } catch (error) {
      log.warn('outside_computer_not_noted', { area: areaId, why: (error as Error).message })
    }
  }

  // --- What the copies tell each other -----------------------------------------------------------------------------------------------------------

  private heard({ for: holder, act }: OutsideComputersMessage): void {
    if (holder === this.me) void this.serve().catch((error: unknown) => this.options.log.warn('outside_acts_not_read', { why: (error as Error).message }))
    if (act !== undefined) for (const wake of this.waits.get(act) ?? []) wake()
  }

  /** What no message has said, or what has come while this program could not listen. */
  private async look(): Promise<void> {
    for (const waiting of this.waits.values()) for (const wake of waiting) wake()
    if (this.mine.size > 0) await this.serve()
  }

  /** Does what other copies want of the browsers of this one. */
  private async serve(): Promise<void> {
    const { store } = this.options
    if (this.mine.size > 0) await this.unwanted()
    for (const { areaId, computer, id } of await store.asAdministrator((tx) => listOutsideActs(tx, this.me), 'outside.acts')) {
      const name = nameOf(areaId, computer, id)
      if (this.doing.has(name)) continue
      this.doing.add(name)
      void this.answer(areaId, computer, id)
        .catch((error: unknown) => this.options.log.warn('outside_act_not_answered', { area: areaId, why: (error as Error).message }))
        .finally(() => this.doing.delete(name))
    }
  }

  private async answer(areaId: string, computer: string, id: string): Promise<void> {
    const { store, keys } = this.options
    const asked = await store.inArea(areaId, (tx) => getOutsideAsk(tx, { computer, id }), 'outside.act')
    if (asked === null) return
    const known = this.mine.get(nameOf(areaId, computer))
    // without it, the row goes, and whoever waits hears that
    if (!known) return this.forget(areaId, computer)
    const ask = JSON.parse(openSecret(keys, ['outside_act', areaId, computer, id, 'ask'], asked)) as ComputerAsk
    const answer = await this.own(known, areaId, computer, asked.key, ask)
    await store.inArea(areaId, async (tx) => {
      await answerOutsideAct(tx, { computer, id, answer: sealSecret(keys, ['outside_act', areaId, computer, id, 'answer'], JSON.stringify(answer)) })
      await tellOutsideComputers(tx, { act: nameOf(areaId, computer, id) })
    }, 'outside.answered')
  }

  /** Says that this program lives, and ends what nobody wants any more, what another copy has taken for lost, and what the settings allow no longer. */
  private async unwanted(): Promise<void> {
    const { store, keeperOf } = this.options
    const before = [...this.mine]
    const held = new Set((await store.asAdministrator((tx) => holdOutsideComputers(tx, this.me, this.times.holdSeconds), 'outside.hold_computers')).map(({ areaId, id }) => nameOf(areaId, id)))
    await Promise.all(before.map(async ([name, { areaId, keeper }]) => {
      // one that has ended by itself needs no end, and the others need not hear of it any more
      if (this.mine.get(name)?.keeper === keeper && (!held.has(name) || keeperOf(areaId) !== keeper || !keeper.has(idOfName(name)))) await this.end(areaId, idOfName(name))
    }))
  }

  private async hold(): Promise<void> {
    const { store, log } = this.options
    for (let round = 0; !this.over.signal.aborted; round++) {
      await pause(this.times.everyMs, this.over.signal)
      if (this.over.signal.aborted) return
      try {
        if (this.mine.size > 0) await this.unwanted()
        for (const name of [...this.unsaid]) if (!this.mine.has(name)) await this.forget(...(JSON.parse(name) as [string, string]))
        if (round % 12 === 0) await store.asAdministrator((tx) => cleanOutsideComputers(tx), 'outside.clean_computers')
      } catch (error) {
        log.warn('outside_computers_not_held', { why: (error as Error).message })
      }
    }
  }

  /** Until somebody says that something has changed, or for a moment. */
  private async wait(name: string, signal?: AbortSignal): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>()
    // that of a computer wakes who waits for an act on it, too
    const names = [name, nameOf(...(JSON.parse(name) as [string, string]))]
    for (const one of names) this.waits.set(one, (this.waits.get(one) ?? new Set()).add(resolve))
    const time = setTimeout(resolve, this.times.lookMs)
    signal?.addEventListener('abort', () => resolve(), { once: true })
    await promise
    clearTimeout(time)
    for (const one of names) {
      const waiting = this.waits.get(one)
      waiting?.delete(resolve)
      if (waiting?.size === 0) this.waits.delete(one)
    }
  }
}

const idOfName = (name: string): string => (JSON.parse(name) as [string, string])[1]

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const time = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => (clearTimeout(time), resolve()), { once: true })
  })
}
