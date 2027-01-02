/**
 * What agents remember, asked once with the memory of this database and once with each service of another company behind it (#2083, REM-1): the same tests
 * for writing, finding, correcting, deleting, forgetting somebody, and the lists of the pages. Whoever adds a service runs them with it.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { EXAMPLE_IN_PYTHON, EXAMPLE_IN_TYPESCRIPT, MEMORY_KEY, startMemory } from '../../../../../../infra/dev/own-memory-example.ts'
import type { RunScope } from '../../../contracts/index.ts'
import { type RecordWorld, recordWorld } from '../../../record/__tests__/db.ts'
import { madeUpOwnMemory, type MadeUpCloudMemory } from '../../../testing/index.ts'
import { deleteOldMemory, forgetCase, listOpenMemoryDeletions, moveRun } from '../../../store/index.ts'
import { deleteOnward, MEMORY_SERVICE_NAMES, type MemoryPlace, type MemoryServiceName } from '../../index.ts'
import { type ServiceWorld, serviceWorld, type ServiceWorldOptions } from './world.ts'

const DAY_MS = 86_400_000
const OLGA = { kind: 'person', id: 'olga' } as const
const CRM = { kind: 'access_key', id: 'key-crm' } as const
const ALL = { read: ['customer'], write: ['customer'] }

/** The example of docs/agents/own-memory-service.md, started as its page says. */
async function example(language: 'typescript' | 'python'): Promise<MadeUpCloudMemory> {
  const { address, kept, close } = await startMemory(language === 'python' ? EXAMPLE_IN_PYTHON : EXAMPLE_IN_TYPESCRIPT, language)
  const made = madeUpOwnMemory()
  return {
    ...made, key: MEMORY_KEY, fetch, setting: () => ({ address, place: {}, textsLeaveTheNetwork: true }), shown: () => kept().map((one) => (Array.isArray(one) ? one[1] : one)) as ReturnType<MadeUpCloudMemory['shown']>,
    service: Object.assign(made.service, { open: async () => {}, close: async () => close() }),
  }
}
const HAS_PYTHON = spawnSync('python3', ['--version']).status === 0

const PLACES: Array<[name: string, where: 'this database' | MemoryServiceName, options?: Pick<ServiceWorldOptions, 'ownOptions' | 'toolsOptions'> & { example?: 'typescript' | 'python' }]> = [
  ['this database', 'this database'],
  ...MEMORY_SERVICE_NAMES.map((name): [string, MemoryServiceName] => [name, name]),
  ['own, which has no search, no list and forgets nobody at once, and calls its entries by numbers', 'own', { ownOptions: { without: ['find', 'list', 'forget'], hasNumbers: true } }],
  ['the example in TypeScript', 'own', { example: 'typescript' }], ...(HAS_PYTHON ? [['the example in Python', 'own', { example: 'python' }] as [string, MemoryServiceName, { example: 'python' }]] : []),
  ...(['notes', 'keys', 'facts'] as const).map((style): [string, MemoryServiceName, ServiceWorldOptions] => [`mcp, with the tools for ${style}`, 'mcp', { toolsOptions: { style } }]),
]

describe.each(PLACES)('the memory is kept in %s', (_name, where, options) => {
  const isOutside = where !== 'this database'
  let w: RecordWorld
  let one: ServiceWorld
  let scope: RunScope
  let count = 0
  beforeAll(async () => {
    w = await recordWorld()
    scope = await w.newRun()
    const { example: language, ...others } = options ?? {}
    one = await serviceWorld(w, isOutside ? { kind: where, ...others, ...(language && { stands: await example(language) }) } : {})
    if (!isOutside) return
    await one.connect()
    await one.round()
    expect((await one.state()).row?.state).toBe('used')
  })
  afterAll(async () => {
    await one?.close()
    await w?.drop()
  })
  beforeEach(async () => {
    // never back: what the service was given tomorrow, it does not show today
    w.clock.at += DAY_MS
    await w.sql`delete from legal_holds`
    await w.sql`delete from agent_memories`
    await settled()
  })

  /** What the program does by itself, some seconds later: the service has what stands in the book, and nothing else. */
  async function settled(): Promise<void> {
    await one.read()
    if (!isOutside) return
    await one.round()
    expect(one.errors).toEqual([])
    const here = (await w.sql`select e.text from agent_memory_state s join agent_memory_entries e using (area_id, memory_id, number, version) where s.deletion_id is null`) as Array<{ text: string }>
    expect(one.there()).toEqual(here.map(({ text }) => text).toSorted())
  }
  const place = (value: string | null, agent = 'helper', of = scope): MemoryPlace => ({ scope: of, package: 'refunds', agent, about: value === null ? null : { field: 'customer', value } })
  const write = (value: string | null, text: string, { agent, replaces = null, days = 90, of }: { agent?: string; replaces?: { number: number; version: number } | null; days?: number; of?: RunScope } = {}) =>
    one.memory.remember(place(value, agent, of), { text, replaces, keepMs: days * DAY_MS, requestKey: `both-${++count}`, observationIds: [], personalReads: [] })
  async function keep(...given: Parameters<typeof write>) {
    const kept = await write(...given)
    if (kept.kind !== 'kept') throw new Error(kept.kind)
    await settled()
    return kept
  }
  const recalled = async (value: string | null, words: string | null = null, agent?: string) => (await one.memory.recall(place(value, agent), words)).entries.map(({ text }) => text)

  test('what a case writes, the next one of the same customer reads, and no other customer and no other agent', async () => {
    await keep('C-1', 'Pays with an invoice.')
    await keep('C-2', 'Pays at once.')
    await keep(null, 'The office is closed in August.')
    expect(await recalled('C-1')).toEqual(['Pays with an invoice.'])
    expect(await recalled('C-2')).toEqual(['Pays at once.'])
    expect(await recalled(null)).toEqual(['The office is closed in August.'])
    expect(await recalled('C-3')).toEqual([])
    expect(await recalled('C-1', null, 'other')).toEqual([])
  })

  test('an entry is read in the moment in which it is written', async () => {
    const kept = await write('C-1', 'Has moved to Bremen.')
    expect(kept.kind).toBe('kept')
    expect(await recalled('C-1', 'Where does the customer live?')).toEqual(['Has moved to Bremen.'])
    await settled()
  })

  test('the same call writes once, the same text stands once, and whoever has read an older version hears of the new one', async () => {
    const first = { text: 'Wants letters.', replaces: null, keepMs: DAY_MS, requestKey: 'both-same', observationIds: [], personalReads: [] }
    const [kept, again] = [await one.memory.remember(place('C-1'), first), await one.memory.remember(place('C-1'), first)]
    expect(again).toEqual(kept)
    expect(await write('C-1', '  wants  letters. ')).toMatchObject({ kind: 'kept' })
    expect((await write('C-1', 'Wants letters.')).kind).toBe('known')
    const newer = await keep('C-1', 'Wants emails.', { replaces: { number: 1, version: 1 } })
    expect([newer.number, newer.version]).toEqual([1, 2])
    expect(await write('C-1', 'Wants calls.', { replaces: { number: 1, version: 1 } })).toMatchObject({ kind: 'changed', now: { text: 'Wants emails.' } })
  })

  test('a question finds the entry that is about it first, also in other words, and the others stand behind it', async () => {
    for (const text of ['Has a dog.', 'The shipping goes to the neighbour.', 'Pays with an invoice.']) await keep('C-1', text)
    const got = await one.memory.recall(place('C-1'), 'delivery neighbour')
    expect(got.entries[0]!.text).toBe('The shipping goes to the neighbour.')
    expect(got.all).toBe(3)
    expect(got.entries).toHaveLength(3)
  })

  test('people find an entry of the whole area by its words, and of one agent alone', async () => {
    await keep('C-1', 'The refund goes to another account.')
    await keep('C-2', 'A refund was refused twice.', { agent: 'other' })
    const find = async (agent: string | null) => (await one.desk.find('finance', { text: 'refund', package: null, agent, limit: 10, most: 10 })).entries.map(({ text }) => text).toSorted()
    expect(await find(null)).toEqual(['A refund was refused twice.', 'The refund goes to another account.'])
    expect(await find('other')).toEqual(['A refund was refused twice.'])
  })

  test('a person corrects an entry: agents read the new text, and the page shows what stood there before', async () => {
    const { memory } = await keep('C-1', 'Wants letters in German.')
    expect(await one.desk.correct('finance', memory, { number: 1, version: 1 }, { text: 'Wants letters in French.', reason: 'She said so.' }, OLGA)).toBe('done')
    expect(await recalled('C-1')).toEqual(['Wants letters in French.'])
    await settled()
    expect(await recalled('C-1', 'letters')).toEqual(['Wants letters in French.'])
    expect((await one.desk.get('finance', memory))!.entries[0]!.versions.map(({ text }) => text)).toEqual(['Wants letters in French.', 'Wants letters in German.'])
    expect(await one.desk.correct('finance', memory, { number: 1, version: 1 }, { text: 'Too late.', reason: 'x' }, OLGA)).toBe('changed')
  })

  test('a person deletes an entry, and nobody reads it from this moment on', async () => {
    const { memory } = await keep('C-1', 'Is angry.')
    await keep('C-1', 'Pays at once.')
    expect(await one.desk.delete('finance', memory, { number: 1, version: 1 }, 'It is not true.', OLGA)).toBe('done')
    expect(await recalled('C-1')).toEqual(['Pays at once.'])
    await settled()
    expect(await recalled('C-1', 'angry')).toEqual(['Pays at once.'])
  })

  test('what a program has written stands beside what the agent remembers, and is found, changed, deleted and forgotten like that', async () => {
    const customer = (value: string) => ({ kind: 'customer', value })
    const entry = (value: string, key: string, text: string) => ({ owner: customer(value), kind: 'agreement', text, key, source: 'CRM', at: null, until: null })
    const send = async (...entries: Array<ReturnType<typeof entry>>) => {
      const done = await one.programs.put('finance', CRM, ALL, entries)
      await settled()
      return done.map(({ is }) => is)
    }
    const reads = async (value: string, words: string | null = null) => (await recalled(value, words)).toSorted()
    await keep('C-1', 'Has a dog.')
    expect(await send(entry('C-1', 'crm-1', 'The shipping goes to the neighbour.'), entry('C-1', 'crm-2', 'Pays after 30 days.'), entry('C-2', 'crm-3', 'Pays at once.'))).toEqual(['kept', 'kept', 'kept'])
    expect([await reads('C-1'), await reads('C-2')]).toEqual([['Has a dog.', 'Pays after 30 days.', 'The shipping goes to the neighbour.'], ['Pays at once.']])
    // found as the first one in other words, among those of both
    expect((await one.memory.recall(place('C-1'), 'delivery neighbour')).entries[0]!.text).toBe('The shipping goes to the neighbour.')
    const found = await one.programs.find('finance', CRM, ALL, 'delivery neighbour', { owner: customer('C-1'), ownerKind: null, from: null }, 10)
    expect(found.entries[0]!.text).toBe('The shipping goes to the neighbour.')
    expect(await send(entry('C-1', 'crm-1', 'The shipping goes to the neighbour.'), entry('C-1', 'crm-2', 'Pays after 14 days.'))).toEqual(['known', 'changed'])
    expect(await reads('C-1', 'pays')).toEqual(['Has a dog.', 'Pays after 14 days.', 'The shipping goes to the neighbour.'])
    const [{ memory }] = (await w.sql`select id as memory from agent_memories where package = '' and subject = 'C-1'`) as [{ memory: string }]
    expect(await one.desk.delete('finance', memory, { number: 1, version: 1 }, 'It is not true.', OLGA)).toBe('done')
    await settled()
    expect(await reads('C-1')).toEqual(['Has a dog.', 'Pays after 14 days.'])
    expect(await one.desk.deleteSubject('finance', memory, 'She asked for it.', OLGA)).toMatchObject({ entries: 2 })
    await deleteOnward(one.options, 'finance')
    await settled()
    expect([await reads('C-1'), await reads('C-2')]).toEqual([[], ['Pays at once.']])
  })

  test('what is remembered about one number goes to another one, and the service has it there and no more at the old one', async () => {
    const { memory } = await keep('C-1', 'Has moved.')
    await keep('C-1', 'Was abroad.', { agent: 'other' })
    await keep('C-2', 'Has a dog.')
    expect(await one.desk.moveSubject('finance', memory, { to: 'C-2', reason: 'Two records of one customer.' }, OLGA)).toMatchObject({ memories: 2, entries: 2 })
    await settled()
    expect([await recalled('C-1'), await recalled('C-1', null, 'other')]).toEqual([[], []])
    expect([(await recalled('C-2')).toSorted(), await recalled('C-2', null, 'other')]).toEqual([['Has a dog.', 'Has moved.'], ['Was abroad.']])
  })

  test('"Forget this person" deletes what every agent has kept about them, and nothing about anybody else', async () => {
    const { memory } = await keep('C-1', 'Has moved.')
    await keep('C-1', 'Was abroad.', { agent: 'other' })
    await keep('C-2', 'Has a dog.')
    expect(await one.desk.deleteSubject('finance', memory, 'She asked for it.', OLGA)).toMatchObject({ entries: 2 })
    expect([await recalled('C-1'), await recalled('C-1', null, 'other'), await recalled('C-2')]).toEqual([[], [], ['Has a dog.']])
    await deleteOnward(one.options, 'finance')
    await settled()
    await deleteOnward(one.options, 'finance')
    expect(await w.t.store.inArea('finance', (tx) => listOpenMemoryDeletions(tx))).toEqual([])
  })

  test('the list of the page has every memory with its number of entries, and the newest one first', async () => {
    await keep('C-1', 'One.')
    w.clock.at += 60_000
    await keep('C-2', 'Two.')
    await keep('C-2', 'Three.')
    const { memories } = await one.desk.list('finance', { text: null, package: null, agent: null, after: null, limit: 10 })
    expect(memories.map(({ about, entries }) => [about!.is === 'plain' && about!.value, entries])).toEqual([['C-2', 2], ['C-1', 1]])
  })

  test('an entry past its time is not read any more, and is deleted at night', async () => {
    await keep('C-1', 'Is on holiday until Friday.', { days: 3 })
    w.clock.at += 3 * DAY_MS
    expect(await recalled('C-1')).toEqual([])
    await w.t.store.inArea('finance', (tx) => deleteOldMemory(tx, w.clock.now()))
    await settled()
  })

  test('what a case has left goes with its personal data', async () => {
    const other = await w.newRun()
    await keep('C-1', 'From the first case.')
    await keep('C-1', 'From the second case.', { of: other })
    await w.t.store.inArea('finance', (tx) => moveRun(tx, other.runId, { from: ['queued', 'running'], to: 'canceled', at: w.clock.now() }))
    await w.t.store.inArea('finance', (tx) => forgetCase(tx, other.caseId))
    expect(await recalled('C-1')).toEqual(['From the first case.'])
    await settled()
  })

  test('200 entries of one customer are read in one go, and one more is refused', async () => {
    for (let at = 0; at < 200; at++) expect((await write('C-1', `Fact ${at}.`)).kind).toBe('kept')
    expect(await write('C-1', 'One more.')).toEqual({ kind: 'refused', why: 'full' })
    await settled()
    const got = await one.memory.recall(place('C-1'), 'Fact 117')
    expect([got.entries[0]!.text, got.all]).toEqual(['Fact 117.', 200])
  }, 30_000)
})
