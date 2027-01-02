/**
 * Looks every night for what is wrong in the memory of an area (REM-3, #2167): two entries that say the same or contradict each other, old ones that no
 * agent has ever read, those that nobody keeps up to date any more, and those about a person who has left. It changes no entry: people repair what it
 * finds (`repairs.ts`).
 *
 * - Each memory is compared once, and again when something new stands in it. What was found and how far the look is are written down in one step, so a
 *   program that is killed leaves nothing out and nothing twice. Of several programs one has the look of an area.
 * - Of two entries that are alike a model says whether they say the same, when the settings allow a night to cost something. What a call can cost at the
 *   most is set aside before it is made. A pair that was looked at once is not paid again.
 * - The model does not answer: the look rests, and after some rests it ends without it. The next night goes on where it stopped.
 * - Stop for the area: nothing is done while it holds, and the look goes on afterwards.
 */
import { createHash } from 'node:crypto'
import { ALL_IS_OPEN, type OpenOnly } from '../classes/index.ts'
import { AreaRounds } from '../clock/index.ts'
import type { Clock } from '../contracts/index.ts'
import { createSealer, type Sealer } from '../content-checks/seal.ts'
import { type Drafts, NoDraft } from '../knowledge-bases/drafts.ts'
import { whileHeld } from '../knowledge-bases/held.ts'
import type { VectorModel } from '../search/index.ts'
import {
  answerPairs, type AreaTx, compareAllMemory, dropMemoryFindings, endMemoryLook, type EntryToCompare, hasHiddenOwners, holdLookMoney, holdMemoryLook, letGoMemoryLook, listMemoriesAbout, listMemoriesOfAll, listMemoriesToCompare,
  listPairsToAsk, listPeopleWhoLeft, type LookStep, type MemoryAbout, type MemoryLook, type MemoryPair, type MemoryToCompare, newHolder, noteMemoryCompared, noteMemoryLook, type NotAskedAll, ownerField, type PairFinding, type PairToAsk, planMemoryLook,
  putMemoryPairs, putMemorySingles, readEntriesToCompare, restMemoryLook, settleLookMoney, type SingleFinding, takeMemoryLook,
} from '../store/index.ts'
import { nextTime } from '../triggers/schedule.ts'
import { HeldIn, whereWaits } from '../waiting/index.ts'
import { PAIR_INSTRUCTIONS, pairsAmong, pairsText, readPairs } from './alike.ts'
import { mayHave } from './kinds.ts'
import type { AgentMemoryOptions } from './memory.ts'
import { aboutValues, ownValues } from './own.ts'
import { memoriesLike } from './same-subject.ts'

/** What the settings of an area say about it. */
export interface HealthRules {
  /** The time of day in the time zone of the area, such as 02:00. */
  at: string
  /** An entry that no agent has ever read is old after so many days without a change. */
  days: number
  /** So much a model may cost in one night, in US dollars. 0: none is asked. */
  usd: number
}
export const USUAL_HEALTH: HealthRules = { at: '02:00', days: 180, usd: 0 }

const LOOK_EVERY_MS = 30_000
const HELD_MS = 60_000
const DAY_MS = 86_400_000
/** Memories that are compared in one step. */
const MEMORIES = 20
const PEOPLE = 500
/** Pairs in one question to the model. */
const PAIRS = 20
const MOST_TOKENS = 400
const ASK_WITHIN_MS = 60_000
/** The model did not answer: so long the look rests, four times as long each time, and after so many times it ends without it. */
const REST_MS = 60_000
const MOST_RESTS = 4
/** Whoever changes how entries are compared counts it up: then every entry is compared again. */
const WAY = 1

export interface MemoryHealthParts extends Pick<AgentMemoryOptions, 'store' | 'content' | 'keys' | 'rulesOf'> {
  clock: Clock
  /** The areas whose agents remember something. */
  areas(): readonly string[]
  /** Null: nobody looks in this area. */
  healthOf(areaId: string): HealthRules | null
  timeZoneOf(areaId: string): string
  /** Null: only words are compared. */
  modelOf(areaId: string): Pick<VectorModel, 'name' | 'leastAlike' | 'leastOfSentence' | 'least'> | null
  /** The agents of every release that is in use. Null: one of them cannot be read now, and then nobody says that an agent is gone. */
  agentsOf(areaId: string): Promise<ReadonlyArray<{ package: string; agent: string }> | null>
  drafts: Pick<Drafts, 'ask'>
  /** Hides what an agent has remembered of a case with a class that not everybody may see. Without it, no area has rules for classes. */
  openOnly?: OpenOnly
  isStopped(areaId: string): Promise<boolean>
  log: { info(event: string, details: Record<string, string | number>): void; warn(event: string, details: Record<string, string | number>): void }
  /** Tests: other times. */
  heldMs?: number
  restMs?: number
}

/** Another program has the look by now: what was found for it is thrown away with the transaction. */
class NotOurs extends Error {}
class Stopped extends Error {}

/** How the look of this moment has ended. `rests` and `stopped`: it goes on later. Null: it is not time for one, or another program has it. */
export type LookEnd = 'done' | 'rests' | 'stopped' | null

export class MemoryHealth {
  private readonly holder = newHolder()
  /** Where it has to give something back at its end. */
  private readonly had = new HeldIn()
  private readonly heldMs: number
  private readonly sealer: Sealer
  private readonly rounds = new AreaRounds()

  constructor(private readonly parts: MemoryHealthParts) {
    this.heldMs = parts.heldMs ?? HELD_MS
    this.sealer = createSealer(parts.keys)
  }

  /** Somebody does not wait for the night: look now. */
  ring(areaId?: string): void {
    this.rounds.ring(areaId)
  }

  /** Goes on until the signal ends it, and gives back what it held. */
  async run(signal: AbortSignal): Promise<void> {
    const { areas, clock, store, log } = this.parts
    await this.rounds.run({ clock, everyMs: Math.min(LOOK_EVERY_MS, this.heldMs), areas, where: whereWaits(this.parts, 'memory.look_where', ['memoryLooks']) }, (areaId) => (this.parts.openOnly ?? ALL_IS_OPEN)([areaId], () => this.look(areaId, signal)).then(() => {}, (err: unknown) => {
      if (!signal.aborted) log.warn('memory_look_failed', { area: areaId, problem: err instanceof Error ? err.name : 'unknown', code: String((err as { code?: unknown } | null)?.code ?? '') })
    }), signal)
    await this.had.letGo((areaId) => store.inArea(areaId, (tx) => letGoMemoryLook(tx, this.holder), 'memory.look_let_go'))
  }

  /** Does the look of this area when its time has come, or goes on with one that somebody has left behind. */
  async look(areaId: string, signal: AbortSignal): Promise<LookEnd> {
    const { store, clock, isStopped, healthOf, timeZoneOf, log } = this.parts
    const health = healthOf(areaId)
    if (health === null || (await isStopped(areaId))) return null
    const next = nextLook(health, timeZoneOf(areaId), clock.now())
    const until = () => new Date(clock.now().getTime() + this.heldMs)
    const look = await this.had.take(areaId, store.inArea(areaId, async (tx) => {
      await planMemoryLook(tx, next)
      return takeMemoryLook(tx, this.holder, { now: clock.now(), until: until(), nextAt: next.nextAt })
    }, 'memory.look_take'))
    if (!look) return null
    const begun = performance.now()
    let end: LookEnd = null
    await whileHeld({ clock, heldMs: this.heldMs }, signal, {
      hold: (to) => store.inArea(areaId, (tx) => holdMemoryLook(tx, look, this.holder, to), 'memory.look_hold'),
      letGo: () => store.inArea(areaId, (tx) => letGoMemoryLook(tx, this.holder), 'memory.look_let_go'),
    }, async (both) => {
      try {
        end = await this.go(areaId, look, health, both)
      } catch (err) {
        if (err instanceof NotOurs) return
        if (!(err instanceof Stopped)) throw err
        end = 'stopped'
        await store.inArea(areaId, (tx) => letGoMemoryLook(tx, this.holder, until()), 'memory.look_let_go')
      }
    })
    if (end === 'done') log.info('memory_looked', { area: areaId, look: look.number, ms: Math.round(performance.now() - begun) })
    return end
  }

  private async go(areaId: string, look: MemoryLook, health: HealthRules, signal: AbortSignal): Promise<LookEnd> {
    let step: LookStep = look.step!
    if (step === 'compare') {
      await this.compareAll(areaId, look, signal)
      step = 'single'
    }
    if (step === 'single') await this.singles(areaId, look, health, signal)
    return this.askAll(areaId, look, health, signal)
  }

  private async goesOn(areaId: string, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    if (await this.parts.isStopped(areaId)) throw new Stopped()
  }
  /** Writes down how far the look is, together with what `work` writes. */
  private step(areaId: string, look: MemoryLook, at: Parameters<typeof noteMemoryLook>[3], work: (tx: AreaTx) => Promise<void> = async () => {}): Promise<void> {
    return this.parts.store.inArea(areaId, async (tx) => {
      await work(tx)
      if (!(await noteMemoryLook(tx, look, this.holder, at))) throw new NotOurs()
    }, 'memory.look_step')
  }

  // --- Two entries ----------------------------------------------------------------------------------------------------------------------------

  private async compareAll(areaId: string, look: MemoryLook, signal: AbortSignal): Promise<void> {
    const { store, clock, modelOf } = this.parts
    const rules = this.parts.rulesOf?.(areaId) ?? null
    const model = modelOf(areaId)
    const comparedBy = createHash('sha256').update(JSON.stringify([WAY, model?.name ?? null, rules && [rules.owners, rules.people, rules.ofKind]])).digest('base64url')
    let after = look.afterMemory
    if (look.comparedBy !== comparedBy) {
      after = null
      await this.step(areaId, look, { step: 'compare', comparedBy }, compareAllMemory)
    }
    const least = model && (model.leastAlike ?? model.leastOfSentence ?? model.least)
    for (;;) {
      await this.goesOn(areaId, signal)
      const now = clock.now()
      const some = await store.inArea(areaId, async (tx) => {
        const memories = await listMemoriesToCompare(tx, { after, most: MEMORIES, now })
        const found: Array<{ memory: MemoryToCompare; all: Map<string, MemoryToCompare>; entries: EntryToCompare[] }> = []
        for (const memory of memories) {
          const all = new Map((await this.alike(tx, memory)).map((one) => [one.id, one]))
          found.push({ memory, all, entries: await readEntriesToCompare(tx, [...all.keys()], model?.name ?? null, now) })
        }
        return found
      }, 'memory.look_read')
      if (some.length === 0) break
      // two memories about the same subject can both be among these, and each of them brings the pair
      const pairs = eachOnce(some.flatMap(({ memory, all, entries }) => {
        // those of the others among each other are compared when it is their turn
        const [own, others] = [entries.filter((entry) => entry.memory === memory.id), entries.filter((entry) => entry.memory !== memory.id).map((entry) => ({ ...entry, isCompared: true }))]
        const ofAgent = (one: EntryToCompare) => all.get(one.memory)!
        const mayRead = (reader: MemoryToCompare, entry: EntryToCompare): boolean => reader.package === '' || rules === null || mayHave(rules, entry.kind, reader)
        return pairsAmong([...own, ...others], least, (one, other) => {
          const [a, b] = [ofAgent(one), ofAgent(other)]
          return (a.id === b.id || a.package === '' || b.package === '') && mayRead(a, other) && mayRead(b, one)
        })
      }))
      const done = some.flatMap(({ memory, entries }) => entries.filter((entry) => entry.memory === memory.id && !entry.isCompared && (entry.vector !== null || entry.isWithoutVector)))
      after = some.at(-1)!.memory.id
      await this.step(areaId, look, { step: 'compare', afterMemory: after }, async (tx) => {
        // it holds the memories, and a pair names entries of them
        await noteMemoryCompared(tx, done, now)
        await putMemoryPairs(tx, look.number, pairs, newFindingId, now)
      })
      if (some.length < MEMORIES) break
    }
    await this.step(areaId, look, { step: 'single' })
  }

  /** The memories whose entries are compared with those of this one. */
  private async alike(tx: AreaTx, memory: MemoryToCompare): Promise<MemoryToCompare[]> {
    const area = ownerField('area')
    if (memory.field === null) return [memory, ...(await listMemoriesOfAll(tx, [area]))]
    if (memory.field === area) return [memory, ...(await listMemoriesOfAll(tx, ['']))]
    return memoriesLike(tx, memory, this.parts.rulesOf?.(tx.area) ?? null)
  }

  // --- One entry ------------------------------------------------------------------------------------------------------------------------------

  private async singles(areaId: string, look: MemoryLook, { days }: HealthRules, signal: AbortSignal): Promise<void> {
    const { clock, agentsOf, log } = this.parts
    const now = clock.now()
    await this.goesOn(areaId, signal)
    await this.step(areaId, look, { step: 'single' }, (tx) => putMemorySingles(tx, look.number, { what: 'old', idleBefore: new Date(now.getTime() - days * DAY_MS) }, now))
    const looked: SingleFinding[] = ['old', 'left']
    for await (const about of this.whoLeft(areaId)) {
      await this.goesOn(areaId, signal)
      await this.step(areaId, look, { step: 'single' }, async (tx) => {
        const memories = (await listMemoriesAbout(tx, about)).map(({ id }) => id)
        if (memories.length > 0) await putMemorySingles(tx, look.number, { what: 'left', memories }, now)
      })
    }
    const agents = await agentsOf(areaId)
    if (agents === null) log.warn('memory_look_without_agents', { area: areaId })
    else {
      looked.push('no_source')
      await this.step(areaId, look, { step: 'single' }, (tx) => putMemorySingles(tx, look.number, { what: 'no_source', agents }, now))
    }
    await this.step(areaId, look, { step: 'ask' }, (tx) => dropMemoryFindings(tx, look.number, looked, now))
  }

  /** By what the people who have left are found, some at a time. */
  private async *whoLeft(areaId: string): AsyncGenerator<MemoryAbout[]> {
    const { store } = this.parts
    const people = this.parts.rulesOf?.(areaId)?.people ?? {}
    if (Object.keys(people).length === 0) return
    // an area that hides no address needs no look at each of them
    const isPlain = !(await store.inArea(areaId, hasHiddenOwners, 'memory.look_hidden'))
    for (let after: string | null = null; ; ) {
      const some: Awaited<ReturnType<typeof listPeopleWhoLeft>> = await store.inArea(areaId, (tx) => listPeopleWhoLeft(tx, { after, most: PEOPLE }), 'memory.look_left')
      const about = await aboutValues(this.parts, this.sealer, areaId, some.flatMap((person) => ownValues(people, person)), isPlain)
      if (about.length > 0) yield about
      if (some.length < PEOPLE) return
      after = some.at(-1)!.id
    }
  }

  // --- What a model says ----------------------------------------------------------------------------------------------------------------------

  private async askAll(areaId: string, look: MemoryLook, health: HealthRules, signal: AbortSignal): Promise<LookEnd> {
    const { store, clock } = this.parts
    let why: NotAskedAll | null = null
    while (health.usd > 0 && why === null) {
      await this.goesOn(areaId, signal)
      const pairs = await store.inArea(areaId, (tx) => listPairsToAsk(tx, { look: look.number, most: PAIRS, now: clock.now() }), 'memory.look_pairs')
      if (pairs.length === 0) break
      const said = await this.ask(areaId, look, health, pairs, signal)
      if (Array.isArray(said)) {
        await this.step(areaId, look, { step: 'ask' }, (tx) => answerPairs(tx, look.number, said, clock.now()))
        continue
      }
      // after so many rests this night is over, and the next one asks again
      if (said.not === 'away' && look.rests + 1 < MOST_RESTS) {
        const until = new Date(clock.now().getTime() + (this.parts.restMs ?? REST_MS) * 4 ** look.rests)
        if (!(await store.inArea(areaId, (tx) => restMemoryLook(tx, look, this.holder, until), 'memory.look_rest'))) throw new NotOurs()
        return 'rests'
      }
      why = said.not
    }
    if (!(await store.inArea(areaId, (tx) => endMemoryLook(tx, look, this.holder, why, clock.now()), 'memory.look_end'))) throw new NotOurs()
    return 'done'
  }

  /** What the model says about these pairs, or why it was not asked. */
  private async ask(areaId: string, look: MemoryLook, health: HealthRules, pairs: readonly PairToAsk[], signal: AbortSignal, isAgain = false): Promise<Array<{ id: string; what: PairFinding | 'not' | null }> | { not: NotAskedAll }> {
    const { store, drafts } = this.parts
    const got = await drafts.ask({ areaId }, { instructions: PAIR_INSTRUCTIONS, text: pairsText(pairs), maxOutputTokens: MOST_TOKENS, withinMs: ASK_WITHIN_MS, signal }, {
      hold: (usd) => store.inArea(areaId, (tx) => holdLookMoney(tx, look, this.holder, usd, health.usd), 'memory.look_hold_money'),
      settle: (cost) => store.inArea(areaId, (tx) => settleLookMoney(tx, look, cost), 'memory.look_settle_money'),
    })
    signal.throwIfAborted()
    const inTwo = async (some: readonly PairToAsk[]): ReturnType<MemoryHealth['ask']> => {
      const half = Math.ceil(some.length / 2)
      const first = await this.ask(areaId, look, health, some.slice(0, half), signal)
      if (!Array.isArray(first)) return first
      const second = await this.ask(areaId, look, health, some.slice(half), signal)
      return Array.isArray(second) ? [...first, ...second] : second
    }
    if (got instanceof NoDraft) {
      // it is one of these, and the others can be asked without it
      if (got.isOfText) return pairs.length > 1 ? inTwo(pairs) : [{ id: pairs[0]!.id, what: 'not' }]
      if (got.why === 'no_money') {
        // there is money, and another program has the look by now
        if (!(await store.inArea(areaId, (tx) => holdMemoryLook(tx, look, this.holder, new Date(this.parts.clock.now().getTime() + this.heldMs)), 'memory.look_hold'))) throw new NotOurs()
        return { not: 'no_money' }
      }
      return { not: got.why === 'no_model' || got.why === 'no_price' ? got.why : 'away' }
    }
    const said = readPairs(got.text, pairs.length)
    const open = pairs.filter((_, at) => said[at] === undefined)
    // a model does not write the same thing twice, so the second answer is often one that can be read
    const later = open.length === 0 ? [] : isAgain ? open.map(({ id }) => ({ id, what: 'not' as const })) : await this.ask(areaId, look, health, open, signal, true)
    if (!Array.isArray(later)) return later
    return [...pairs.flatMap(({ id, isTogether }, at) => {
      const what = said[at]
      // what two agents remember, each for itself, may be the same
      return what === undefined ? [] : [{ id, what: what === 'same' && !isTogether ? null : what }]
    }), ...later]
  }
}

const eachOnce = (pairs: readonly MemoryPair[]): MemoryPair[] => [...new Map(pairs.map((pair) => [`${pair.one.memory} ${pair.one.number} ${pair.other.memory} ${pair.other.number}`, pair])).values()]
const newFindingId = (): string => `finding-${Bun.randomUUIDv7()}`

/** When the next look begins, and by what that was found. */
export function nextLook({ at }: Pick<HealthRules, 'at'>, timeZone: string, now: Date): { nextAt: Date; saidBy: string } {
  const [hour, minute] = at.split(':').map(Number) as [number, number]
  return { nextAt: nextTime({ cron: `${minute} ${hour} * * *`, timeZone }, now)!, saidBy: `${at} ${timeZone}` }
}
