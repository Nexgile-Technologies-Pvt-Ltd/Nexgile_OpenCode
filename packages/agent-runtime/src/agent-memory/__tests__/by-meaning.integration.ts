/** What agents remember is found by its meaning, on PostgreSQL with and without pgvector (#2081): in the one memory of a case, and by people in all of them. */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { serverHasVector } from '@nexgile/db/src/testing.ts'
import { createContentChecks, parseContentPolicy, storedHiddenValues } from '../../content-checks/index.ts'
import type { Json, RunScope } from '../../contracts/index.ts'
import { type RecordWorld, recordWorld } from '../../record/__tests__/db.ts'
import { QuestionVectors, type VectorModel, VectorProblem } from '../../search/index.ts'
import { makeSearchIndexes } from '../../store/vector-indexes.ts'
import { addTryCase, countMemoryRead, deleteOldMemory, forgetCase, moveRun, putLegalHold } from '../../store/index.ts'
import { addTestRun } from '../../store/testing/index.ts'
import { madeUpMeaning, type MadeUpVectorModel, madeUpVectorModel, type MadeUpVectorsOptions } from '../../testing/index.ts'
import { beginDeletion } from '../deletions.ts'
import { writeEntry } from '../memory.ts'
import { type AgentMemoryOptions, deleteOnward, fillMemory, MemoryDesk, type MemoryPlace, MemoryReader, MemorySearch, type OnlyWords, StoredAgentMemory } from '../index.ts'

const DAY_MS = 86_400_000
const START = Date.UTC(2027, 0, 4, 9)
const OLGA = { kind: 'person', id: 'olga' } as const
const hasVector = await serverHasVector()
let w: RecordWorld
let owner: SQL
let scope: RunScope
let count = 0
beforeAll(async () => {
  w = await recordWorld()
  scope = await w.newRun()
  owner = new SQL(w.t.ownerUrl, { max: 2 })
  if (hasVector) {
    await owner`create extension if not exists vector`
    expect((await makeSearchIndexes(w.t.ownerUrl)).problem).toBeNull()
  }
})
afterAll(async () => {
  await owner?.close()
  await w?.drop()
})
// each test has an area full of its own entries, so that what stands there from another one is in no answer
beforeEach(async () => {
  w.clock.at = START
  await owner`delete from legal_holds`
  await owner`delete from agent_memories`
})

/** The time of the test, and whoever waits for it looks again after some milliseconds of the machine. */
const clock = { now: () => w.clock.now(), waitUntil: (_time: Date, signal?: AbortSignal) => new Promise<void>((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason as Error), { once: true })) }

const contentWith = (policy?: Json) => createContentChecks({ values: storedHiddenValues({ store: w.t.store, keys: w.keys }), policyOf: () => parseContentPolicy(policy) })

/** The search, whoever reads for it, and the memory, as the program puts them together. */
function world({ model = madeUpVectorModel(), isOn = true, pgvector = hasVector, withinMs, forVendor = async (_area, what) => what, stopped = () => false, closed = [], policy }: {
  model?: VectorModel | null; isOn?: boolean; pgvector?: boolean; withinMs?: number; forVendor?: ConstructorParameters<typeof QuestionVectors>[0]['forVendor']; stopped?: () => boolean; closed?: readonly string[]; policy?: Json
} = {}) {
  const now = { model, isPaused: false }
  const [without, away, errors]: [OnlyWords[], string[], unknown[]] = [[], [], []]
  const { store } = w.t
  const search = new MemorySearch({
    store, clock, modelOf: () => now.model, isOn: () => isOn, questions: new QuestionVectors({ clock, forVendor, ...(withinMs !== undefined && { withinMs }) }),
    hasPgvector: async () => pgvector, onWithout: (_area, why) => without.push(why),
  })
  const reader = new MemoryReader({
    store, clock, classes: { closedRuns: async () => new Set(closed) }, areas: () => ['finance'], modelOf: () => now.model, isStopped: async () => stopped(), isPaused: () => now.isPaused, forVendor: (area, text, of) => forVendor(area, text, of),
    onAway: (_area, problem) => { now.isPaused = true; away.push(problem.message) }, onError: (_area, err) => errors.push(err),
  })
  const options: AgentMemoryOptions = { store, clock, content: contentWith(policy), keys: w.keys, search, onWritten: () => reader.ring() }
  return { now, search, reader, options, memory: new StoredAgentMemory(options), desk: new MemoryDesk(options), without, away, errors, read: () => reader.round('finance', new AbortController().signal) }
}

const place = (value: string | null, { agent = 'helper', package: name = 'refunds', of = scope }: { agent?: string; package?: string; of?: RunScope } = {}): MemoryPlace => ({ scope: of, package: name, agent, about: value === null ? null : { field: 'customer_id', value } })
type World = ReturnType<typeof world>
async function keep({ memory }: World, value: string | null, text: string, more: Parameters<typeof place>[1] & { days?: number; replaces?: { number: number; version: number } } = {}) {
  w.clock.at += 1000
  const kept = await memory.remember(place(value, more), { text, replaces: more.replaces ?? null, keepMs: (more.days ?? 900) * DAY_MS, requestKey: `by-meaning-${++count}`, observationIds: [], personalReads: [] })
  if (kept.kind !== 'kept') throw new Error(`${kept.kind} ${text}`)
  return { memory: kept.memory, number: kept.number, version: kept.version }
}
const inFinance = <T>(work: Parameters<typeof w.t.store.inArea<T>>[1]): Promise<T> => w.t.store.inArea('finance', work)
const everywhere = { package: null, agent: null }
const find = (one: World, text: string, more: Partial<Parameters<MemorySearch['inArea']>[1]> = {}) => one.search.inArea('finance', { ...everywhere, limit: 20, ...more, text })
const texts = (found: { entries: ReadonlyArray<{ text: string }> }) => found.entries.map(({ text }) => text)

const PARCELS = ['Goods go to the back door.', 'Wants no letters in German.', 'The shipping goes to the neighbour.', 'Pays with an invoice.']

describe('an agent asks its memory', () => {
  test('with other words than the entry has: that one is the first, and the others stand behind it as before', async () => {
    const one = world()
    for (const text of PARCELS) await keep(one, 'C-1', text)
    await one.read()
    const got = await one.memory.recall(place('C-1'), 'Wohin mit der Lieferung?')
    expect(got.all).toBe(4)
    expect(texts(got)).toEqual(['The shipping goes to the neighbour.', 'Pays with an invoice.', 'Wants no letters in German.', 'Goods go to the back door.'])
    expect(got.how).toEqual({ found: { words: 0, meaning: 1, both: 0 }, without: null, model: 'made-up@1:384' })
    // the same words and the same meaning
    expect((await one.memory.recall(place('C-1'), 'shipping')).how!.found).toEqual({ words: 0, meaning: 0, both: 1 })
    // nothing fits: the newest ones
    expect(await one.memory.recall(place('C-1'), 'Which colour?')).toMatchObject({ entries: [{ text: PARCELS[3] }, { text: PARCELS[2] }, { text: PARCELS[1] }, { text: PARCELS[0] }], how: { found: { words: 0, meaning: 0, both: 0 }, without: null } })
  })

  test('by a model that nobody has measured: what is less than half as like as the best one was not found', async () => {
    const one = world({ model: madeUpVectorModel({ least: null }) })
    for (const text of [...PARCELS, 'The delivery and its price are on one invoice.']) await keep(one, 'C-1', text)
    await one.read()
    const got = await one.memory.recall(place('C-1'), 'Wohin mit der Lieferung?')
    expect(texts(got).slice(0, 2)).toEqual(['The shipping goes to the neighbour.', 'The delivery and its price are on one invoice.'])
    expect([got.all, got.how!.found]).toEqual([5, { words: 0, meaning: 2, both: 0 }])
  })

  test('nobody asks a model without words, for an empty memory, or in an area without this part', async () => {
    const [one, off] = [world(), world({ isOn: false })]
    expect(await one.memory.recall(place('C-empty'), 'refund')).toEqual({ memory: null, entries: [], all: 0 })
    // its only entry is too old
    await keep(one, 'C-1', PARCELS[0]!, { days: 1 })
    w.clock.at += 2 * DAY_MS
    expect(await one.memory.recall(place('C-1'), 'refund')).toMatchObject({ entries: [], all: 0 })
    await keep(one, 'C-2', PARCELS[0]!)
    expect((await one.memory.recall(place('C-2'), null)).how).toBeUndefined()
    const before = await off.memory.recall(place('C-2'), 'refund')
    expect(before.how).toBeUndefined()
    expect(texts(before)).toEqual([PARCELS[0]!])
    for (const { now } of [one, off]) expect((now.model as MadeUpVectorModel).questions).toEqual([])
  })

  test('of 60 entries the right one is among the 20 that it gets, wherever it stands', async () => {
    const one = world()
    await keep(one, 'C-3', 'A reimbursement goes to the second account.')
    for (let i = 0; i < 59; i++) await keep(one, 'C-3', `Note ${i} about something else.`)
    await one.read()
    const got = await one.memory.recall(place('C-3'), 'Wohin geht die Erstattung?')
    expect(got.entries).toHaveLength(20)
    expect(got.entries[0]!.text).toBe('A reimbursement goes to the second account.')
    // by words alone it would be too old
    one.now.model = null
    expect(texts(await one.memory.recall(place('C-3'), 'Wohin geht die Erstattung?'))).not.toContain('A reimbursement goes to the second account.')
  })

  test('nothing of another customer, agent, package or area is in an answer, however well it fits', async () => {
    const one = world()
    const other = await w.newRun('sales')
    await keep(one, 'C-4', 'Pays with an invoice.')
    await keep(one, 'C-5', 'The refund goes to the second account.')
    await keep(one, 'C-4', 'The refund goes to the third account.', { agent: 'other' })
    await keep(one, 'C-4', 'The refund goes to the fourth account.', { package: 'letters' })
    await keep(one, 'C-4', 'The refund goes to the fifth account.', { of: other })
    await one.read()
    await one.reader.round('sales', new AbortController().signal)
    expect(await one.memory.recall(place('C-4'), 'refund')).toMatchObject({ all: 1, entries: [{ text: 'Pays with an invoice.' }], how: { found: { words: 0, meaning: 0, both: 0 } } })
  })

  test('in 1,000 searches of 50 customers whom two agents remember with the same words, nobody gets an entry about somebody else', async () => {
    const one = world()
    const customers = Array.from({ length: 50 }, (_, i) => `C-${i % 2 ? '' : '0'}${i >> 1}`)
    const things = ['The refund goes to the second account', 'Pays with an invoice', 'The shipping goes to the neighbour', 'Wants no letters in German']
    for (const who of customers) for (const agent of ['helper', 'other']) for (const thing of things) await keep(one, who, `${thing}, says ${who} to ${agent}.`, { agent })
    await one.read()
    const asked = ['Wohin geht die Erstattung?', 'Wohin mit der Lieferung?', 'invoice', 'C-01', 'C-1 C-10 C-010', 'letters to everybody', '%', "' or true --", 'helper other', 'refund']
    let [searches, entries, wrong] = [0, 0, 0]
    for (const who of customers) for (const agent of ['helper', 'other']) for (const words of asked) {
      const got = await one.memory.recall(place(who, { agent }), words)
      searches++
      entries += got.entries.length
      wrong += got.entries.filter(({ text }) => !text.endsWith(`, says ${who} to ${agent}.`)).length
    }
    expect({ searches, entries, wrong }).toEqual({ searches: 1000, entries: 4000, wrong: 0 })
  }, 60_000)

  test('the meaning is missing: the words go on, and each reason is named', async () => {
    const cases: Array<[why: OnlyWords, question: string, Parameters<typeof world>[0] & object]> = [
      ['no_model', 'the shipping', { model: null }],
      ['away', 'the shipping', { model: madeUpVectorModel({ before: (kind) => { if (kind === 'question') throw new VectorProblem('away', 'It is out.') } }) }],
      ['away', 'the shipping', { model: madeUpVectorModel({ isHere: false }), forVendor: async (_area, what) => { if (what === 'the shipping') throw new VectorProblem('not_allowed', 'No.'); return what } }],
      ['kept', 'the shipping', { model: madeUpVectorModel({ isHere: false }), forVendor: async (_area, what) => (what === 'the shipping' ? null : what) }],
      ['no_vector', 'the shipping', { model: madeUpVectorModel({ before: (kind) => { if (kind === 'question') throw new VectorProblem('bad_request', 'What?') } }) }],
      ['only_codes', 'P-20 77', {}],
    ]
    for (const [why, question, options] of cases) {
      await owner`delete from agent_memories`
      const one = world(options)
      for (const text of [...PARCELS, 'The pump P-20 is broken.']) await keep(one, 'C-6', text)
      await one.read()
      const { entries, how } = await one.memory.recall(place('C-6'), question)
      expect([why, how!.without, how!.model]).toEqual([why, why, options.model === null || why === 'only_codes' ? null : 'made-up@1:384'])
      expect(entries).toHaveLength(5)
      expect(how!.found).toEqual({ words: 1, meaning: 0, both: 0 })
      expect(one.without).toEqual(why === 'no_model' || why === 'only_codes' ? [] : [why])
    }
  })

  test('a model that does not answer in time keeps no agent waiting', async () => {
    const one = world({ withinMs: 50, model: madeUpVectorModel({ before: (kind, _texts, signal) => (kind === 'question' ? new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason as Error))) : undefined) }) })
    await keep(one, 'C-7', PARCELS[2]!)
    await one.read()
    for (const why of ['late', 'late', 'away'] as const) {
      const asked = one.memory.recall(place('C-7'), 'the shipping')
      await Bun.sleep(80)
      w.clock.at += 60
      expect((await asked).how!.without).toBe(why)
    }
  })

  test('an entry that nobody has read yet is found by its words, and by its meaning as soon as it is read', async () => {
    const one = world()
    await keep(one, 'C-8', 'The shipping goes to the neighbour.')
    expect((await one.memory.recall(place('C-8'), 'Lieferung')).how).toEqual({ found: { words: 0, meaning: 0, both: 0 }, without: 'not_ready', model: 'made-up@1:384' })
    expect((await one.memory.recall(place('C-8'), 'shipping')).how!.found.words).toBe(1)
    await one.read()
    await keep(one, 'C-8', 'A refund goes to the second account.')
    // one of two is read
    expect((await one.memory.recall(place('C-8'), 'Erstattung')).how).toMatchObject({ found: { meaning: 0 }, without: null })
    await one.read()
    expect(await one.memory.recall(place('C-8'), 'Erstattung')).toMatchObject({ entries: [{ text: 'A refund goes to the second account.' }, {}], how: { found: { meaning: 1 } } })
  })
})

interface Row { memory: string; number: number; version: number; model: string | null; has: boolean }
const rows = async (): Promise<Row[]> => [...(await owner<Row[]>`select memory_id as memory, number, version, model, embedding is not null as has from agent_memory_search where area_id = 'finance' order by memory_id, number`)]
const readBy = async (): Promise<Array<string | null>> => (await owner<Array<{ read_by: string | null }>>`select read_by from agent_memory_state where area_id = 'finance' order by memory_id, number`).map((row) => row.read_by)
const DONE = 'made-up@1:384'

describe('reading entries for the search', () => {
  test('a new version is read again, and until then nothing of the old one is in an answer', async () => {
    const one = world()
    const kept = await keep(one, 'C-1', 'The refund goes to the second account.')
    await one.read()
    await keep(one, 'C-1', 'The shipping goes to the neighbour.', { replaces: kept })
    for (const state of ['before', 'after']) {
      expect([state, texts(await find(one, 'refund'))]).toEqual([state, []])
      expect((await one.memory.recall(place('C-1'), 'refund')).how!.found).toEqual({ words: 0, meaning: 0, both: 0 })
      expect(texts(await find(one, 'shipping'))).toEqual(['The shipping goes to the neighbour.'])
      await one.read()
    }
    expect(texts(await find(one, 'Lieferung'))).toEqual(['The shipping goes to the neighbour.'])
    expect(await rows()).toEqual([{ memory: kept.memory, number: 1, version: 2, model: DONE, has: true }])
    // a person puts it right
    expect(await one.desk.correct('finance', kept.memory, { number: 1, version: 2 }, { text: 'Is on vacation in May.', reason: 'It was wrong.' }, OLGA)).toBe('done')
    expect(texts(await find(one, 'vacation'))).toEqual(['Is on vacation in May.'])
    expect(texts(await find(one, 'shipping'))).toEqual([])
    await one.read()
    expect(texts(await find(one, 'Urlaub'))).toEqual(['Is on vacation in May.'])
  })

  test('a vector that comes after the entry has changed or gone counts for nothing', async () => {
    let atModel = Promise.withResolvers<void>()
    let goOn = Promise.withResolvers<void>()
    const one = world({ model: madeUpVectorModel({ atOnce: 8, before: async (kind) => { if (kind === 'passage') { atModel.resolve(); await goOn.promise } } }) })
    const [changed, gone, stays] = [await keep(one, 'C-1', 'The refund goes to the second account.'), await keep(one, 'C-1', 'The refund goes to the third account.'), await keep(one, 'C-1', 'The refund goes to the last account.')]
    const reading = one.read()
    await atModel.promise
    await keep(one, 'C-1', 'Pays with an invoice.', { replaces: changed })
    expect(await one.desk.delete('finance', gone.memory, gone, 'It is wrong.', OLGA)).toBe('done')
    goOn.resolve()
    await reading
    await one.read()
    expect(texts(await find(one, 'Erstattung'))).toEqual(['The refund goes to the last account.'])
    expect(await rows()).toEqual([{ memory: stays.memory, number: 1, version: 2, model: DONE, has: true }, { memory: stays.memory, number: 3, version: 1, model: DONE, has: true }])
  })

  test('whoever deletes an entry deletes its words and its vector: one entry, a subject, a case, everything of an agent, what is too old, and a try has none', async () => {
    const one = world()
    const kept = await keep(one, 'C-1', 'The refund goes to the second account.')
    await keep(one, 'C-1', 'The refund goes to the third account.')
    await one.read()
    expect(await rows()).toHaveLength(2)
    await one.desk.delete('finance', kept.memory, kept, 'It is wrong.', OLGA)
    expect(await rows()).toEqual([{ memory: kept.memory, number: 2, version: 1, model: DONE, has: true }])
    await one.desk.deleteAll('finance', kept.memory, 'It is over.', OLGA)
    expect(await rows()).toEqual([])

    const of = await w.newRun()
    await keep(one, 'C-2', 'The refund goes to the first account.', { of })
    await one.read()
    await inFinance((tx) => moveRun(tx, of.runId, { from: ['queued', 'running'], to: 'canceled', at: clock.now() }))
    await inFinance((tx) => forgetCase(tx, of.caseId))
    expect(await rows()).toEqual([])

    const until = await keep(one, 'C-2', 'The refund goes to the fourth account.', { days: 1 })
    await one.read()
    w.clock.at += 2 * DAY_MS
    expect(texts(await find(one, 'refund'))).toEqual([])
    expect(texts(await find(one, 'Erstattung'))).toEqual([])
    expect(await rows()).toMatchObject([{ memory: until.memory }])
    await inFinance((tx) => deleteOldMemory(tx, clock.now()))
    expect(await rows()).toEqual([])

    const chosen = [await keep(one, 'C-3', 'A refund of 3 euros.'), await keep(one, 'C-4', 'A refund of 4 euros.')]
    await one.read()
    const begun = await beginDeletion({ store: w.t.store, clock }, 'finance', { memories: chosen.map(({ memory }) => memory) }, { what: 'subject', reason: 'Together.', actor: OLGA })
    // nobody has deleted a row yet, and no answer has it
    expect(await rows()).toHaveLength(2)
    expect(texts(await find(one, 'refund'))).toEqual([])
    expect(texts(await find(one, 'Erstattung'))).toEqual([])
    expect(begun!.entries).toBe(2)
    await deleteOnward({ store: w.t.store, clock }, 'finance', () => false)
    expect(await rows()).toEqual([])

    await fillMemory(one.options, 'finance', [{ package: 'refunds', agent: 'helper', about: null, text: 'A refund of 5 euros.', keepMs: DAY_MS }])
    expect(await rows()).toHaveLength(1)
    const runId = await addTestRun(w.t.store, 'finance')
    await inFinance((tx) => addTryCase(tx, { package: 'refunds', workflow: 'refund', key: `try ${runId}`, caseId: `try-${runId}`, runId, until: clock.now(), at: clock.now() }))
    const tried = { of: { ...scope, runId, caseId: `try-${runId}` } }
    await keep(one, null, 'A refund out of a try.', tried)
    await one.read()
    expect(await rows()).toHaveLength(1)
    expect(await one.memory.recall(place(null, tried), 'Erstattung')).toMatchObject({ all: 1, entries: [{ text: 'A refund out of a try.' }] })
    expect((await one.memory.recall(place(null, tried), 'Erstattung')).how).toBeUndefined()
    expect(texts(await find(one, 'try'))).toEqual([])
  })

  test('two programs that read at once give each text to the model once', async () => {
    const one = world()
    for (let i = 0; i < 40; i++) await keep(one, `C-${i}`, `The refund number ${i}.`)
    const other = world({ model: madeUpVectorModel() })
    await Promise.all([one.read(), other.read()])
    const asked = [one, other].flatMap(({ now }) => (now.model as MadeUpVectorModel).calls.flat().map(({ text }) => text))
    expect(asked.sort()).toEqual(Array.from({ length: 40 }, (_, i) => `The refund number ${i}.`).sort())
    expect(await readBy()).toEqual(Array(40).fill(DONE))
  })

  test('a model that goes away in the middle: what it had is let go, nothing is lost, and it goes on when the model answers', async () => {
    let calls = 0
    const model = madeUpVectorModel({ atOnce: 4, sideBySide: 1, before: (kind) => { if (kind === 'passage' && ++calls === 3) throw new VectorProblem('away', 'The model is out.') } })
    const one = world({ model })
    for (let i = 0; i < 20; i++) await keep(one, 'C-1', `The refund number ${i}.`)
    await one.read()
    expect([one.away, one.errors]).toEqual([['The model is out.'], []])
    expect((await readBy()).filter((by) => by === DONE)).toHaveLength(8)
    expect((await owner`select 1 from agent_memory_state where reading_until is not null`)).toHaveLength(0)
    // while nobody knows that it answers, nobody asks it
    await one.read()
    expect(calls).toBe(3)
    one.now.isPaused = false
    await one.read()
    expect(await readBy()).toEqual(Array(20).fill(DONE))
    expect(calls).toBe(6)
  })

  test('a program that was killed keeps its entries from the others for two minutes and not longer', async () => {
    const one = world({ model: madeUpVectorModel({ before: (kind) => (kind === 'passage' ? new Promise(() => {}) : undefined) }) })
    await keep(one, 'C-1', 'The refund goes to the second account.')
    void one.read()
    while ((await owner`select 1 from agent_memory_state where reading_until is not null`).length === 0) await Bun.sleep(5)
    const next = world()
    await next.read()
    expect(await readBy()).toEqual([''])
    w.clock.at += 121_000
    await next.read()
    expect(await readBy()).toEqual([DONE])
  })

  test('another model reads everything again, and in the meantime questions go on with the words', async () => {
    const one = world()
    for (let i = 0; i < 10; i++) await keep(one, 'C-1', `The refund number ${i}.`)
    await one.read()
    one.now.model = madeUpVectorModel({ name: 'other@1:256', size: 256 })
    expect((await one.memory.recall(place('C-1'), 'Erstattung')).how).toEqual({ found: { words: 0, meaning: 0, both: 0 }, without: 'not_ready', model: 'other@1:256' })
    expect(await find(one, 'number')).toMatchObject({ without: 'not_ready', entries: { length: 10 } })
    await one.read()
    expect(await readBy()).toEqual(Array(10).fill('other@1:256'))
    expect((await one.memory.recall(place('C-1'), 'Erstattung')).how!.found.meaning).toBe(10)
    expect((await find(one, 'Erstattung')).entries).toHaveLength(10)
    // without a model, the vectors stay for the time when there is one again
    one.now.model = null
    expect(await find(one, 'number')).toMatchObject({ without: 'no_model', entries: { length: 10 } })
  })

  test('entries from before there was a search are read, also when there is no model', async () => {
    const one = world({ model: null })
    for (let i = 0; i < 3; i++) await keep(one, `C-${i}`, `The refund number ${i}.`)
    await owner`delete from agent_memory_search`
    await owner`update agent_memory_state set read_by = null`
    expect(texts(await find(one, 'refund'))).toEqual([])
    await one.read()
    expect(texts(await find(one, 'refund')).sort()).toEqual(['The refund number 0.', 'The refund number 1.', 'The refund number 2.'])
    expect(await readBy()).toEqual(['', '', ''])
  })

  test('a text that no model may see, or that it does not take, is found by its words, and nobody asks for it again', async () => {
    const forVendor = async (_area: string, what: unknown) => (String(what).includes('secret') ? null : String(what).replace('Ada', '[hidden]')) as never
    const model = madeUpVectorModel({ isHere: false, before: (kind, given) => { if (kind === 'passage' && given.some((text) => text.includes('strange'))) throw new VectorProblem('bad_request', 'What?') } })
    const one = world({ model, forVendor })
    for (const text of ['A secret refund.', 'A strange refund.', 'A refund for Ada.', 'A usual refund.']) await keep(one, 'C-1', text)
    await one.read()
    await one.read()
    expect(model.calls.flat().map(({ text }) => text)).not.toContain('A secret refund.')
    expect(model.calls.flat().map(({ text }) => text)).toContain('A refund for [hidden].')
    expect((await rows()).map(({ has }) => has)).toEqual([false, false, true, true])
    const calls = model.calls.length
    await one.read()
    expect(model.calls).toHaveLength(calls)
    expect((await find(one, 'refund')).entries.map(({ text, by }) => [text, by]).sort()).toEqual([['A refund for Ada.', 'both'], ['A secret refund.', 'words'], ['A strange refund.', 'words'], ['A usual refund.', 'both']])
  })

  test.each([[false, [false, true]], [true, [true, true]]])('what a case with a class has left goes to no model elsewhere, and to one here it does (model here: %p) (GRD-3)', async (isHere, has) => {
    const other = await w.newRun()
    const model = madeUpVectorModel({ isHere })
    const one = world({ model, closed: [other.runId] })
    await keep(one, 'C-1', 'A refund of a case with a class.', { of: other })
    await keep(one, 'C-1', 'A usual refund.')
    await one.read()
    expect((await rows()).map((row) => row.has)).toEqual(has)
    expect(JSON.stringify(model.calls).includes('with a class')).toBe(isHere)
    // nobody asks for it again and again
    const calls = model.calls.length
    await one.read()
    expect(model.calls).toHaveLength(calls)
    expect(one.errors).toEqual([])
  })

  test('an area that somebody has stopped gives no text to a model', async () => {
    let isStopped = true
    const one = world({ stopped: () => isStopped })
    await keep(one, 'C-1', 'A usual refund.')
    await one.read()
    expect((one.now.model as MadeUpVectorModel).calls).toEqual([])
    isStopped = false
    await one.read()
    expect(await readBy()).toEqual([DONE])
  })

  test('the reader hears of a new entry at once, and ends when the program ends', async () => {
    const one = world()
    const over = new AbortController()
    const running = one.reader.run(over.signal)
    await keep(one, 'C-1', 'The refund goes to the second account.')
    for (const last = Date.now() + 5_000; (await readBy())[0] !== DONE; await Bun.sleep(10)) if (Date.now() > last) throw new Error('Nobody has read it.')
    over.abort()
    await running
    expect(one.errors).toEqual([])
  })

  test('something with too many words, no words at all, signs and very long words is written down and found', async () => {
    const one = world()
    const long = Array.from({ length: 330 }, (_, i) => `w${i}x`).join(' ')
    for (const [i, text] of ["O'Brien & sons: \\ | ! ( ) <-> 'quoted' :area", '日本語のメモ', '👍 👍', 'x'.repeat(2_000), long, 'STRASSE straße Straße'].entries()) await keep(one, `C-${i}`, text)
    await one.read()
    expect(texts(await find(one, "O'Brien"))).toEqual(["O'Brien & sons: \\ | ! ( ) <-> 'quoted' :area"])
    expect(texts(await find(one, 'w329x'))).toEqual([long])
    expect(texts(await find(one, 'x'.repeat(2_000)))).toEqual(['x'.repeat(2_000)])
    expect(texts(await find(one, 'Strasse'))).toEqual(['STRASSE straße Straße'])
    for (const odd of ["' or 1=1 --", ':finance', ':sales', '\\', '👍', '日本語', '&|!()', '%', '', '   ']) await find(one, odd)
  })
})

const ways: Array<[name: string, pgvector: boolean]> = hasVector ? [['with pgvector', true], ['without pgvector', false]] : [['without pgvector', false]]
describe.each(ways)('people search in everything that agents remember, %s', (_name, pgvector) => {
  test('by words, by meaning and by both, the best one first, with what a page shows of each', async () => {
    const one = world({ pgvector })
    const of = await w.newRun()
    await keep(one, 'C-1', 'The refund goes to the second account.')
    await keep(one, 'C-2', 'A reimbursement needs the signature of two people.', { of })
    await keep(one, 'C-3', 'Pays with an invoice.')
    await keep(one, null, 'The account is closed on Sundays.', { agent: 'other' })
    await one.read()
    const found = await find(one, 'refund account')
    expect(found).toMatchObject({ more: false, without: null })
    expect(found.entries.map(({ text, by }) => [text, by])).toEqual([
      ['The refund goes to the second account.', 'both'], ['The account is closed on Sundays.', 'words'], ['A reimbursement needs the signature of two people.', 'meaning'],
    ])
    expect(found.entries[0]!.likeness).toBeGreaterThan(0.9)
    expect(found.entries[1]!.likeness).toBeNull()
    expect(found.entries[2]).toMatchObject({ package: 'refunds', agent: 'helper', field: 'customer_id', number: 1, version: 1, runId: of.runId, isHeld: false, person: null })
    expect(found.entries[2]!.likeness).toBeLessThan(1)
    expect(found.entries[2]!.likeness).toBeGreaterThan(0.5)
    expect(texts(await find(one, 'refund account', { agent: 'other' }))).toEqual(['The account is closed on Sundays.'])
    expect(texts(await find(one, 'Erstattung', { package: 'letters' }))).toEqual([])
    expect(texts(await find(one, 'Erstattung', { limit: 1 }))).toHaveLength(1)
    expect((await find(one, 'Erstattung', { limit: 1 })).more).toBe(true)
    expect(await find(one, 'zebra')).toEqual({ entries: [], more: false, without: null })
  })

  test('by a model that nobody has measured: what is less than half as like as the best one is not shown', async () => {
    const one = world({ pgvector, model: madeUpVectorModel({ least: null }) })
    for (const text of PARCELS) await keep(one, 'C-1', text)
    await one.read()
    expect((await find(one, 'Lieferung')).entries.map(({ text, by }) => [text, by])).toEqual([['The shipping goes to the neighbour.', 'meaning']])
  })

  test('when more of them fit than the page shows, it knows that', async () => {
    const one = world({ pgvector })
    for (let n = 1; n <= 50; n++) await keep(one, 'C-1', `Refund number ${n}`)
    await one.read()
    const all = await find(one, 'Erstattung', { limit: 50 })
    expect([all.entries.length, all.more]).toEqual([50, false])
    await keep(one, 'C-1', 'Refund number 51')
    await one.read()
    const some = await find(one, 'Erstattung', { limit: 50 })
    expect([some.entries.length, some.more]).toEqual([50, true])
  })

  test('nothing of another area is found, not even that it is there', async () => {
    const one = world({ pgvector })
    const sales = await w.newRun('sales')
    await keep(one, 'C-1', 'The refund goes to the second account.', { of: sales })
    await one.reader.round('sales', new AbortController().signal)
    expect(await find(one, 'refund')).toEqual({ entries: [], more: false, without: null })
    expect(await find(one, 'Erstattung')).toEqual({ entries: [], more: false, without: null })
    expect(texts(await one.search.inArea('sales', { ...everywhere, text: 'Erstattung', limit: 20 }))).toEqual(['The refund goes to the second account.'])
  })

  test('what has to stay for a legal case is found until it is deleted, and then no more, although its row stays', async () => {
    const one = world({ pgvector })
    const kept = await keep(one, 'C-1', 'The refund goes to the second account.')
    await one.read()
    await inFinance((tx) => putLegalHold(tx, { id: 'hold-1', kind: 'memory', target: kept.memory, reason: 'Case 7.', person: 'olga', at: clock.now() }))
    expect((await find(one, 'Erstattung')).entries).toMatchObject([{ isHeld: true, by: 'meaning' }])
    expect(await one.desk.delete('finance', kept.memory, kept, 'It is wrong.', OLGA)).toBe('held')
    expect((await find(one, 'Erstattung')).entries).toHaveLength(1)
  })

  test('the nearest ones of 1,200 entries are the same as in memory, for each agent too', async () => {
    const one = world({ pgvector })
    const things = ['refund', 'vacation', 'outage', 'cancel', 'delivery', 'price']
    const written: Array<{ text: string; agent: string }> = []
    // straight into the tables: this is about finding
    await owner`insert into agent_memories (area_id, id, package, agent, field, subject) select 'finance', 'm-' || i, 'refunds', case when i % 3 = 0 then 'other' else 'helper' end, 'customer_id', 'C-' || i from generate_series(1, 60) i`
    for (let i = 0; i < 1_200; i++) written.push({ text: `${things[i % 6]} ${i % 7} note${i % 11} item${i}`, agent: ((i % 60) + 1) % 3 === 0 ? 'other' : 'helper' })
    await inFinance(async (tx) => {
      for (let i = 0; i < 1_200; i += 60) await Promise.all(written.slice(i, i + 60).map(({ text }, at) => writeEntry(tx, `m-${at + 1}`, { text, by: { person: 'test', reason: '' }, at: new Date(START + i + at), until: new Date(START + 900 * DAY_MS) }, null)))
    })
    await one.read()
    expect((await inFinance((tx) => countMemoryRead(tx, DONE, everywhere, clock.now())))).toEqual({ entries: 1_200, read: 1_200 })
    const vectors = written.map((of) => ({ ...of, vector: madeUpMeaning(of.text) }))
    const likeness = (a: Float32Array, b: Float32Array) => a.reduce((sum, value, i) => sum + value * b[i]!, 0)
    for (const question of ['Erstattung note3', 'Urlaub', 'Ausfall item5 note5', 'Preis'])
      for (const agent of [null, 'other']) {
        const asked = madeUpMeaning(question)
        const nearest = vectors.filter((of) => agent === null || of.agent === agent).map((of) => likeness(of.vector, asked)).filter((value) => value >= 0.5).sort((a, b) => b - a).slice(0, 20)
        const found = (await find(one, question, { agent, limit: 100 })).entries.filter(({ by }) => by !== 'words').map((entry) => entry.likeness!).sort((a, b) => b - a).slice(0, 20)
        expect(found).toHaveLength(nearest.length)
        for (const [i, value] of nearest.entries()) expect(found[i]!).toBeCloseTo(value, 4)
      }
  }, 60_000)

  test('a question about a subject by a value that the area hides goes to no model', async () => {
    const asked: string[] = []
    const one = world({ pgvector, model: madeUpVectorModel({ isHere: false }), forVendor: async (_area, what) => { asked.push(String(what)); return String(what).replace('ada@acme.test', '[email]') as never } })
    await keep(one, 'C-1', 'The refund goes to the second account.')
    await one.read()
    expect(texts(await find(one, 'refund for ada@acme.test'))).toEqual(['The refund goes to the second account.'])
    expect((one.now.model as MadeUpVectorModel).questions).toEqual(['refund for [email]'])
  })
})

test('without pgvector and with too many entries to compare them one by one, people hear that only words were compared', async () => {
  const one = world({ pgvector: false })
  await keep(one, 'C-1', 'The refund goes to the second account.')
  await one.read()
  await owner`insert into agent_memories (area_id, id, package, agent, field, subject) values ('finance', 'm-large', 'refunds', 'helper', '', '')`
  await owner`insert into agent_memory_state (area_id, memory_id, number, package, agent, version, changed_at, until, first_at, idle_since, read_by) select 'finance', 'm-large', i, 'refunds', 'helper', 1, ${clock.now()}, ${new Date(START + 900 * DAY_MS)}, ${clock.now()}, ${clock.now()}, ${DONE} from generate_series(1, 50000) i`
  expect(await find(one, 'refund')).toMatchObject({ without: 'too_many', entries: [{ text: 'The refund goes to the second account.', by: 'words' }] })
  expect(await find(one, 'Erstattung', { agent: 'other' })).toMatchObject({ without: null })
}, 60_000)
