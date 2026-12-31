/** An area with the customers of `alike-set.ts` in its memory, and the nightly look over it, on PostgreSQL (REM-3, #2167). */
import { SQL } from 'bun'
import { createContentChecks, parseContentPolicy, storedHiddenValues } from '../../content-checks/index.ts'
import type { Json } from '../../contracts/index.ts'
import { type DraftMoney, NoDraft, type NotDrafted } from '../../knowledge-bases/drafts.ts'
import { type RecordWorld, recordWorld } from '../../record/__tests__/db.ts'
import { addMemoryVectors, type AreaTx, holdMemory, type NewMemoryEntry, type Store } from '../../store/index.ts'
import { type HealthRules, MemoryHealth, type MemoryHealthParts, type MemoryRules, MemoryRepairs, USUAL_HEALTH, USUAL_KINDS, USUAL_OWNERS } from '../index.ts'
import { newMemoryId, writeEntry } from '../memory.ts'
import { type CustomerOfSet, FIRST_HALF, SECOND_HALF } from './alike-set.ts'
import { vectorOfSet } from './alike-vectors.ts'

export const DAY_MS = 86_400_000
/** Shortly before two o'clock in Berlin. */
export const NIGHT = Date.UTC(2027, 0, 5, 0, 59)
export const OLGA = { kind: 'person', id: 'olga' } as const
export const OPERATOR = { roles: ['operator'] }
export const CUSTOMERS: readonly CustomerOfSet[] = [...FIRST_HALF, ...SECOND_HALF]
export const RULES: MemoryRules = { owners: USUAL_OWNERS, people: { employee_email: ['email'], staff: [{ group: 'staff-*' }] }, ...USUAL_KINDS, programs: { ask: false, longestMs: 365 * DAY_MS } }
const MODEL = { name: 'on-this-machine@1:128', least: null, leastAlike: 0.82 }
const USD = 0.001

/** Answers from what stands in the request alone: `truth` says what is so of two texts, in any order. */
export interface AskedModel {
  calls: number
  /** How many pairs it has seen, also those that it was asked twice. */
  pairs: number
  /** Every text of a pair that it has seen. */
  seen: Array<[string, string]>
  /** In place of its answer. */
  fails: NotDrafted | null
  /** What it writes. */
  writes(pairs: Array<[string, string]>): string | NoDraft | Promise<string | NoDraft>
}

export interface HealthWorld {
  w: RecordWorld
  owner: SQL
  model: AskedModel
  health(over?: Partial<MemoryHealthParts> & { rules?: Partial<MemoryRules>; policy?: Json; settings?: Partial<HealthRules> | null }): MemoryHealth
  repairs(over?: { rules?: Partial<MemoryRules>; settings?: Partial<HealthRules> | null; model?: null }): MemoryRepairs
  /** Entries of one memory with their vectors, in this order. */
  fill(of: { package?: string; agent?: string; field?: string | null; subject?: string }, texts: readonly string[], more?: (at: number) => Partial<NewMemoryEntry> & { withoutVector?: true }): Promise<{ id: string; numbers: number[] }>
  /** All customers of the test set: the first text of a pair is what an agent remembers, the second one what a program has written. */
  fillSet(customers?: readonly CustomerOfSet[]): Promise<void>
  inFinance<T>(work: (tx: AreaTx) => Promise<T>): Promise<T>
  empty(): Promise<void>
  drop(): Promise<void>
}

const truth = new Map(CUSTOMERS.flatMap(({ pair }) => (pair ? [[`${pair.one}\n${pair.other}`, pair.what], [`${pair.other}\n${pair.one}`, pair.what]] : [])))
export const rightAnswer = (pairs: Array<[string, string]>): string => pairs.map(([one, other], at) => `${at + 1} ${truth.get(`${one}\n${other}`) ?? 'no'}`).join('\n')
export const pairsIn = (text: string): Array<[string, string]> => [...text.matchAll(/^\d+\nA: (.*)\nB: (.*)$/gmu)].map(([, one, other]) => [one!, other!])

export async function healthWorld(): Promise<HealthWorld> {
  const w = await recordWorld()
  const owner = new SQL(w.t.ownerUrl, { max: 2 })
  const model: AskedModel = { calls: 0, pairs: 0, seen: [], fails: null, writes: rightAnswer }
  const contentWith = (policy?: Json, store: Store = w.t.store) => createContentChecks({ values: storedHiddenValues({ store, keys: w.keys }), policyOf: () => parseContentPolicy(policy) })
  const drafts = {
    async ask(_of: { areaId: string }, { text }: { text: string }, money: DraftMoney) {
      if (model.fails !== null) return new NoDraft(model.fails, 'as the test wants it')
      if (!(await money.hold('0.002'))) return new NoDraft('no_money', '')
      const pairs = pairsIn(text)
      model.calls++
      model.pairs += pairs.length
      model.seen.push(...pairs)
      const written = await model.writes(pairs)
      await money.settle({ held: '0.002', spent: String(USD), calls: 1, inputTokens: 100, outputTokens: 10 })
      return written instanceof NoDraft ? written : { text: written, isCut: false, model: 'made-up/one' }
    },
  }
  const inFinance = <T>(work: (tx: AreaTx) => Promise<T>): Promise<T> => w.t.store.inArea('finance', work)
  const world: HealthWorld = {
    w, owner, model, inFinance,
    health: ({ rules, policy, settings, ...over } = {}) => new MemoryHealth({
      store: w.t.store, clock: { now: w.clock.now, waitUntil: (_time, signal) => new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason as Error), { once: true })) }, keys: w.keys,
      content: contentWith(policy, over.store), rulesOf: () => ({ ...RULES, ...rules }), areas: () => ['finance'], healthOf: () => (settings === null ? null : { ...USUAL_HEALTH, usd: 1, ...settings }), timeZoneOf: () => 'Europe/Berlin', modelOf: () => MODEL,
      agentsOf: async () => [{ package: 'refunds', agent: 'helper' }, { package: 'letters', agent: 'reader' }], drafts, isStopped: async () => false, log: { info() {}, warn() {} }, ...over,
    }),
    repairs: ({ rules, settings, model: vectors = MODEL } = {}) => new MemoryRepairs({ store: w.t.store, clock: w.clock, rulesOf: () => ({ ...RULES, ...rules }), healthOf: () => (settings === null ? null : { ...USUAL_HEALTH, ...settings }), timeZoneOf: () => 'Europe/Berlin', modelOf: () => vectors, isStopped: async () => false, ring() {} }),
    async fill({ package: name = 'refunds', agent = 'helper', field = 'customer', subject = 'C-1' }, texts, more = () => ({})) {
      return inFinance(async (tx) => {
        const { id } = (await holdMemory(tx, { package: name, agent, field, subjects: [field === null ? '' : subject], tryCase: null }, newMemoryId()))!
        const numbers: number[] = []
        for (const [at, text] of texts.entries()) {
          const { withoutVector, ...entry } = more(at)
          const now = w.clock.now()
          const place = await writeEntry(tx, id, { text, by: { person: 'test', reason: 'It stands in the test.' }, at: now, until: new Date(now.getTime() + 700 * DAY_MS), ...entry }, null)
          let vector: Float32Array | null = null
          try { vector = vectorOfSet(text) } catch {}
          if (!withoutVector) await addMemoryVectors(tx, MODEL.name, [{ memory: id, ...place, vector }])
          numbers.push(place.number)
        }
        return { id, numbers }
      })
    },
    async fillSet(customers = CUSTOMERS) {
      for (const [at, { pair, entries }] of customers.entries()) {
        await world.fill({ subject: `C-${at}` }, [...(pair ? [pair.one] : []), ...entries])
        if (pair) await world.fill({ package: '', agent: '', field: '@customer', subject: `C-${at}` }, [pair.other])
      }
    },
    async empty() {
      w.clock.at = NIGHT
      Object.assign(model, { calls: 0, pairs: 0, seen: [], fails: null, writes: rightAnswer })
      await owner`delete from legal_holds`
      await owner`delete from agent_memories`
      await owner`delete from agent_memory_looks`
      await owner`delete from access_keys`
      await owner`delete from people`
    },
    async drop() {
      await owner.close()
      await w.drop()
    },
  }
  return world
}
