/** Two records of one customer were made one (docs/agents/memory.md), on PostgreSQL: what agents, programs and people have said about the old number goes to the new one. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { systemClock } from '../../clock/index.ts'
import { createContentChecks, parseContentPolicy, storedHiddenValues } from '../../content-checks/index.ts'
import type { Json } from '../../contracts/index.ts'
import { type RecordWorld, recordWorld } from '../../record/__tests__/db.ts'
import { QuestionVectors } from '../../search/index.ts'
import { addAccessKey, getMemory, listAreaEvents, listMemoryEntries } from '../../store/index.ts'
import { MadeUpHarms } from '../../testing/made-up-harms.ts'
import {
  deleteOnward, MemoryDesk, type MemoryGrant, type MemoryRules, MemorySearch, type Moved, MOST_ENTRIES, type NotMoved, OwnMemory, type ProgramEntry, ProgramMemories, type Sent, StoredAgentMemory, USUAL_KINDS, USUAL_OWNERS,
} from '../index.ts'

const DAY_MS = 86_400_000
const START = Date.UTC(2027, 0, 4, 9)
const OLGA = { kind: 'person', id: 'olga' } as const
const CRM = { kind: 'access_key', id: 'key-crm' } as const
const ALL = { read: ['customer', 'person', 'case', 'area'], write: ['customer', 'person', 'case', 'area'] } satisfies MemoryGrant
const RULES: MemoryRules = { owners: USUAL_OWNERS, people: { employee_email: ['email'] }, ...USUAL_KINDS, programs: { ask: false, longestMs: 365 * DAY_MS } }
const HIDES: Json = { places: { input: { email: 'hide' } } }
let w: RecordWorld
let count = 0
beforeAll(async () => {
  w = await recordWorld()
  await w.t.store.inArea('finance', (tx) => addAccessKey(tx, { id: CRM.id, name: 'crm', hash: 'h', start: 'nxm_abc', role: 'memory', memory: ALL, by: 'olga', at: new Date(START), endsAt: new Date(START + 90 * DAY_MS) }))
})
afterAll(() => w?.drop())
beforeEach(() => void (w.clock.at = START))

const options = (policy?: Json) => {
  const store = w.t.store
  return {
    store, clock: w.clock, keys: w.keys, rulesOf: () => RULES,
    search: new MemorySearch({ store, clock: w.clock, modelOf: () => null, isOn: () => true, hasPgvector: async () => false, questions: new QuestionVectors({ clock: systemClock, forVendor: async (_area, text) => text }) }),
    content: createContentChecks({ values: storedHiddenValues({ store, keys: w.keys }), policyOf: () => parseContentPolicy(policy), meanings: new MadeUpHarms(), outside: [] }),
  }
}
const desk = (policy?: Json) => new MemoryDesk(options(policy))
const programs = (policy?: Json) => new ProgramMemories(options(policy))
const inFinance = <T>(work: Parameters<typeof w.t.store.inArea<T>>[1]): Promise<T> => w.t.store.inArea('finance', work)
const who = () => `C-${++count}`

interface More { field?: string; package?: string; agent?: string; policy?: Json; replaces?: { number: number; version: number }; days?: number }
const place = async (value: string | null, { field = 'customer_id', package: name = 'refunds', agent = 'helper' }: More = {}) => ({ scope: await w.newRun(), package: name, agent, about: value === null ? null : { field, value } })
async function remember(value: string | null, text: string, more: More = {}) {
  const done = await new StoredAgentMemory(options(more.policy)).remember(await place(value, more), { text, replaces: more.replaces ?? null, keepMs: (more.days ?? 90) * DAY_MS, requestKey: `call-${++count}`, observationIds: [], personalReads: [] })
  if (done.kind !== 'kept') throw new Error(JSON.stringify(done))
  return done
}
const reads = async (value: string, { words = null, ...more }: More & { words?: string | null } = {}) => (await new StoredAgentMemory(options(more.policy)).recall(await place(value, more), words)).entries.map(({ text }) => text)
const sent = (value: string, text: string, change: Partial<ProgramEntry> = {}): ProgramEntry => ({ owner: { kind: 'customer', value }, text, kind: 'agreement', key: `crm-${++count}`, source: 'CRM', at: null, until: null, ...change })
const put = (entries: ProgramEntry[], policy?: Json) => programs(policy).put('finance', CRM, ALL, entries)
const memoryOf = (done: Sent | undefined): string => {
  if (done?.is !== 'kept') throw new Error(JSON.stringify(done))
  return done.entry.memory
}
const move = (memory: string, to: string, policy?: Json): Promise<Moved | NotMoved> => desk(policy).moveSubject('finance', memory, { to, reason: 'Two records of one customer.' }, OLGA)
const movedOf = (done: Moved | NotMoved): Moved => {
  if (typeof done === 'string') throw new Error(done)
  return done
}
const events = async (): Promise<Array<Record<string, unknown>>> => (await inFinance((tx) => listAreaEvents(tx, { types: ['memory.brought_over'], limit: 1000 }))).map(({ actor, details }) => ({ actor, ...(details as Record<string, Json>) }))
/** Everything that stands about these memories in the two tables, without the names of the columns that the move may change. */
const rowsOf = async (memory: string) => ({
  entries: await w.sql`select to_jsonb(e) - '{memory_id,number}'::text[] as row from agent_memory_entries e where memory_id = ${memory} order by number, version`,
  state: await w.sql`select to_jsonb(s) - '{memory_id,number,read_by,reading_until,compared_at}'::text[] as row from agent_memory_state s where memory_id = ${memory} order by number`,
})

describe('what is remembered about the old number', () => {
  test('goes behind what stands at the new one, and nothing of it is new: text, history, age, weight and who wrote it', async () => {
    const [old, left] = [who(), who()]
    await remember(left, 'Wants letters.')
    const first = await remember(old, 'Pays late.')
    w.clock.at += 3 * DAY_MS
    await remember(old, 'Pays in 30 days.', { replaces: first })
    await remember(old, 'Has two shops.')
    expect(await desk().set('finance', first.memory, { number: first.number, version: 2, kind: null, importance: null, fades: null }, { kind: 'agreement', importance: 'high', fades: 'year' }, OLGA)).toBe('done')
    w.clock.at += 5 * DAY_MS
    // an agent reads them, so their year begins again
    expect((await reads(old)).sort()).toEqual(['Has two shops.', 'Pays in 30 days.'])
    w.clock.at += 7 * DAY_MS
    const before = await rowsOf(first.memory)
    expect([before.entries.length, before.state.length]).toEqual([3, 2])
    const done = movedOf(await move(first.memory, left))
    expect(done).toMatchObject({ memories: 1, entries: 2, proposals: 0 })
    expect(done.memory).not.toBe(first.memory)
    const after = await rowsOf(done.memory)
    expect([after.entries.slice(1), after.state.slice(1)]).toEqual([before.entries, before.state])
    expect(await rowsOf(first.memory)).toEqual({ entries: [], state: [] })
    expect(await inFinance((tx) => getMemory(tx, first.memory))).toBeNull()
    expect([await reads(old), (await reads(left)).sort()]).toEqual([[], ['Has two shops.', 'Pays in 30 days.', 'Wants letters.']])
    // the next one of an agent gets a number that none of them has
    await remember(left, 'Moved to Kiel.')
    expect(await reads(left)).toHaveLength(4)
    const [event] = (await events()).slice(0, 1)
    expect(event).toEqual({ actor: OLGA, memory: first.memory, package: 'refunds', agent: 'helper', entries: 2, brought: [{ from: first.memory, to: done.memory }], reason: 'Two records of one customer.' })
  })

  test('goes also to a number about which nobody has remembered anything, and is found by its words at once', async () => {
    const [old, left] = [who(), who()]
    const { memory } = await remember(old, 'Never calls back before noon.')
    const done = movedOf(await move(memory, `  ${left}\u200b `))
    expect(await desk().get('finance', done.memory)).toMatchObject({ memory: { about: { field: 'customer_id', is: 'plain', value: left } } })
    expect(await reads(left, { words: 'call back' })).toEqual(['Never calls back before noon.'])
    expect((await desk().find('finance', { text: 'noon', limit: 10, most: 10 })).entries).toMatchObject([{ id: done.memory, text: 'Never calls back before noon.' }])
  })

  test('goes from every agent and every program at once, and a program goes on with its own keys', async () => {
    const [old, left] = [who(), who()]
    const { memory } = await remember(old, 'Pays late.')
    await remember(old, 'Writes long letters.', { field: 'customer', package: 'letters', agent: 'writer' })
    await remember(old, 'The same number of a supplier.', { field: 'supplier' })
    await put([sent(left, 'Has a discount of 5%.'), sent(old, '30 days to pay.', { key: 'terms' }), sent(old, 'Calls Mr. Weber.', { key: 'contact' })])
    expect(movedOf(await move(memory, left))).toMatchObject({ memories: 3, entries: 4 })
    expect((await reads(left)).sort()).toEqual(['30 days to pay.', 'Calls Mr. Weber.', 'Has a discount of 5%.', 'Pays late.'])
    expect((await reads(left, { field: 'customer', package: 'letters', agent: 'writer' })).sort()).toEqual(['30 days to pay.', 'Calls Mr. Weber.', 'Has a discount of 5%.', 'Writes long letters.'])
    expect([await reads(old), await reads(old, { field: 'supplier' })]).toEqual([[], ['The same number of a supplier.']])
    // the same again under its key is known, whatever number the program has for the customer by now, and another text is the next version of it
    expect((await put([sent(left, '30 days to pay.', { key: 'terms' })])).map(({ is }) => is)).toEqual(['known'])
    expect((await put([sent(left, '14 days to pay.', { key: 'terms' })])).map(({ is }) => is)).toEqual(['changed'])
    expect((await reads(left)).sort()).toEqual(['14 days to pay.', 'Calls Mr. Weber.', 'Has a discount of 5%.', 'Pays late.'])
  })

  test('a value that the area hides goes to one that it hides too, for programs, agents and the person', async () => {
    const [old, left] = [`petra.${++count}@acme.test`, `petra.${++count}@acme.test`]
    const [done] = await put([sent('', 'Works from Leipzig.', { owner: { kind: 'person', value: old }, kind: 'person' })], HIDES)
    const moved = movedOf(await move(memoryOf(done), left.toUpperCase(), HIDES))
    const [{ all }] = await w.sql`select string_agg(m::text, '') as all from agent_memories m where id = ${moved.memory}`
    expect([all.includes('hidden:'), all.toLowerCase().includes('petra')]).toEqual([true, false])
    const own = new OwnMemory({ ...options(HIDES), desk: desk(HIDES), peopleOf: () => RULES.people })
    const textsOf = async (email: string) => (await own.list('finance', { id: `person-${++count}`, email, groups: [] }, { after: null, limit: 10 })).entries.map(({ text }) => text)
    expect([await textsOf(old), await textsOf(left)]).toEqual([[], ['Works from Leipzig.']])
    expect(JSON.stringify(await events())).not.toContain('petra')
  })

  test('what waits for an answer goes with it, and says which entry it would replace there', async () => {
    const [old, left] = [who(), who()]
    await remember(left, 'Wants letters.')
    const { memory, number } = await remember(old, 'Pays late.')
    const id = `proposal-${++count}`
    await w.sql`insert into agent_memory_proposals (area_id, id, memory_id, package, agent, run_id, request_key, case_id, kind, text, sentence, place, said, keep_ms, against_number, against_version, at, expires_at)
      values ('finance', ${id}, ${memory}, 'refunds', 'helper', ${`run-${id}`}, 'k', 'c', 'wish', 'Pays at once.', 'I pay at once.', '', 'd', ${DAY_MS}, ${number}, 1, ${w.clock.now()}, ${new Date(START + 30 * DAY_MS)})`
    const done = movedOf(await move(memory, left))
    expect(done).toMatchObject({ entries: 1, proposals: 1 })
    const [row] = await w.sql`select memory_id as memory, against_number as number from agent_memory_proposals where id = ${id}`
    const entry = (await inFinance((tx) => listMemoryEntries(tx, done.memory, w.clock.now()))).find(({ text }) => text === 'Pays late.')!
    expect(row).toEqual({ memory: done.memory, number: entry.number })
  })
})

describe('nothing goes', () => {
  test('when something has to stay, when it is the same one, when it is about nobody, and when it is not there', async () => {
    const [old, left] = [who(), who()]
    const { memory } = await remember(old, 'Pays late.')
    expect(await move(memory, old)).toBe('same')
    expect(await move(memory, ` ${old} `)).toBe('same')
    expect(await move('memory-nobody', left)).toBe('gone')
    expect(await move((await remember(null, 'Of all cases.')).memory, left)).toBe('no_owner')
    expect(await desk().hold('finance', memory, 'A case at court.', OLGA)).toBe('done')
    expect(await move(memory, left)).toBe('held')
    expect([await reads(old), await reads(left)]).toEqual([['Pays late.'], []])
    expect(await desk().endHold('finance', memory, 'It is over.', OLGA)).toBe('done')
    expect(movedOf(await move(memory, left)).entries).toBe(1)
    expect(await move(memory, left)).toBe('gone')
  })

  test('when one of several agents has more than one memory can have: then the others stay as well', async () => {
    const [old, left] = [who(), who()]
    const { memory } = await remember(old, 'Pays late.')
    await remember(old, 'Writes long letters.', { package: 'a-first' })
    for (let some = 0; some < MOST_ENTRIES; some += 1) await remember(left, `Number ${some}.`)
    const before = (await events()).length
    expect(await move(memory, left)).toBe('full')
    expect([await reads(old), await reads(old, { package: 'a-first' }), await reads(left, { package: 'a-first' })]).toEqual([['Pays late.'], ['Writes long letters.'], []])
    expect(await events()).toHaveLength(before)
  }, 120_000)

  test('to a person who has said no, and to an address that nobody can have', async () => {
    const [old, left] = [`tom.${++count}@acme.test`, `tom.${++count}@acme.test`]
    const [done] = await put([sent('', 'Works from Leipzig.', { owner: { kind: 'person', value: old }, kind: 'person' })])
    const memory = memoryOf(done)
    expect(await move(memory, 'Tom Weber')).toBe('wrong')
    const own = new OwnMemory({ ...options(), desk: desk(), peopleOf: () => RULES.people })
    const tom = { id: `person-${++count}`, email: left, groups: [] }
    await own.object('finance', tom, { kind: 'person', id: tom.id })
    expect(await move(memory, left)).toBe('objected')
  })
})

describe('at the same moment', () => {
  test('two people bring it to two numbers: one of them is told that it is gone, and every entry is there once', async () => {
    const [old, one, two] = [who(), who(), who()]
    const { memory } = await remember(old, 'Pays late.')
    await remember(old, 'Has two shops.')
    const done = await Promise.all([move(memory, one), move(memory, two)])
    expect(done.filter((each) => each === 'gone')).toHaveLength(1)
    expect([...(await reads(one)), ...(await reads(two))].sort()).toEqual(['Has two shops.', 'Pays late.'])
  })

  test('two people bring two numbers to each other: nothing is lost', async () => {
    const [one, two] = [who(), who()]
    const [a, b] = [await remember(one, 'Of the first.'), await remember(two, 'Of the second.')]
    await Promise.all([move(a.memory, two), move(b.memory, one)])
    expect([...(await reads(one)), ...(await reads(two))].sort()).toEqual(['Of the first.', 'Of the second.'])
  })

  test('what is being deleted, and what is past its time, does not come back with it', async () => {
    const [old, left] = [who(), who()]
    const { memory } = await remember(old, 'Pays late.')
    await remember(old, 'Only for a day.', { days: 1 })
    w.clock.at += 2 * DAY_MS
    await remember(old, 'Has two shops.')
    await w.sql`update agent_memory_state set deletion_id = 'some' where memory_id = ${memory} and number = 1`
    expect(movedOf(await move(memory, left)).entries).toBe(1)
    await w.sql`update agent_memory_state set deletion_id = null where memory_id = ${memory}`
    expect([await reads(left), await reads(old)]).toEqual([['Has two shops.'], ['Pays late.']])
    await deleteOnward(options(), 'finance')
  })
})
