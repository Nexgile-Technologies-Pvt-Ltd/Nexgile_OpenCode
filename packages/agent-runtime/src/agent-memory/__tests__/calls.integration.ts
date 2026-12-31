/** What was done with the memory lately, on PostgreSQL (REM-3, #2167): who has kept, read, changed and deleted something, and what was refused. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createContentChecks, parseContentPolicy, storedHiddenValues } from '../../content-checks/index.ts'
import type { Json, RunScope } from '../../contracts/index.ts'
import { type RecordWorld, recordWorld } from '../../record/__tests__/db.ts'
import { addAccessKey, addTryCase, deleteOldMemory, deleteOldMemoryCalls, forgetCase, moveRun } from '../../store/index.ts'
import {
  type AgentMemoryOptions, type FoundFact, type KindRule, type MemoryGrant, MemoryCalls, MemoryDesk, type MemoryPlace, MemoryRepairs, type MemoryRules, NO_KIND_RULE, type ProgramEntry, ProgramMemories, ProposalDesk, type Remember, type Sent, StoredAgentMemory, USUAL_KINDS, USUAL_OWNERS,
} from '../index.ts'
import { timesOf } from '../calls.ts'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
/** 09:30 in Berlin, a Monday. */
const START = Date.UTC(2027, 0, 4, 8, 30)
const BERLIN = 'Europe/Berlin'
const OLGA = { kind: 'person', id: 'olga' } as const
const CRM = { kind: 'access_key', id: 'key-crm' } as const
const ALL = { read: ['customer', 'area'], write: ['customer', 'area'], name: 'crm' } satisfies MemoryGrant
const OPERATOR = { roles: ['operator'] }
const AUDITOR = { roles: ['auditor'] }
const rule = (over: Partial<KindRule>): KindRule => ({ ...NO_KIND_RULE, ...over })
/** Entries about a warranty are only for operators, and for one agent. */
const RULES: MemoryRules = { owners: USUAL_OWNERS, people: {}, ...USUAL_KINDS, kinds: ['warranty'], ofKind: { warranty: rule({ words: ['warranty'], roles: ['operator'] }) }, programs: { ask: false, longestMs: 365 * DAY_MS } }
let w: RecordWorld
let count = 0
beforeAll(async () => {
  w = await recordWorld()
  await w.t.store.inArea('finance', (tx) => addAccessKey(tx, { id: CRM.id, name: 'crm', hash: 'h', start: 'nxm_abc', role: 'memory', memory: ALL, by: 'olga', at: new Date(START), endsAt: new Date(START + 365 * DAY_MS) }))
})
afterAll(() => w?.drop())
beforeEach(async () => {
  w.clock.at = START
  await w.sql`delete from agent_memory_calls`
})

const optionsWith = (rules: MemoryRules | null = RULES): AgentMemoryOptions & { rulesOf: () => MemoryRules } => ({
  store: w.t.store, clock: w.clock, keys: w.keys, rulesOf: () => rules as MemoryRules, content: createContentChecks({ values: storedHiddenValues({ store: w.t.store, keys: w.keys }), policyOf: () => parseContentPolicy(undefined) }),
})
const agents = () => new StoredAgentMemory(optionsWith())
const programs = (rules?: MemoryRules) => new ProgramMemories(optionsWith(rules))
const desk = () => new MemoryDesk(optionsWith())
const calls = () => new MemoryCalls(optionsWith())
const who = () => `cus-${++count}`
const place = async (value: string, { scope, ...more }: Partial<MemoryPlace> & { scope?: RunScope } = {}): Promise<MemoryPlace> => ({ scope: scope ?? (await w.newRun()), package: 'refunds', agent: 'helper', about: { field: 'customer_id', value }, ...more })
const call = (text: string, change: Partial<Remember> = {}): Remember => ({ text, replaces: null, keepMs: 30 * DAY_MS, requestKey: `call-${++count}`, observationIds: [], personalReads: [], ...change })
async function remember(value: string, text: string, change: Partial<Remember> = {}) {
  const at = await place(value)
  const done = await agents().remember(at, call(text, change))
  if (done.kind !== 'kept') throw new Error(JSON.stringify(done))
  return { ...done, place: at }
}
const sent = (value: string, text: string, change: Partial<ProgramEntry> = {}): ProgramEntry => ({ owner: { kind: 'customer', value }, text, kind: 'agreement', key: `crm-${++count}`, source: 'CRM', at: null, until: null, ...change })
const entryOf = (one: Sent | undefined) => {
  if (!one || one.is === 'refused' || one.is === 'waits') throw new Error(JSON.stringify(one))
  return one.entry
}
const list = async (of: Parameters<MemoryCalls['list']>[1] = {}, viewer = OPERATOR) => calls().list('finance', of, { after: null, limit: 100 }, viewer)
/** The newest last, without what every call has. */
const done = async () => (await list()).toReversed().map(({ by, who: name, package: of, agent, did, why, count: many }) => [by, name, of && `${of}/${agent}`, did, why, many])
const inFinance = <T>(work: Parameters<typeof w.t.store.inArea<T>>[1]): Promise<T> => w.t.store.inArea('finance', work)
const NOTHING = { kind: null, importance: null, fades: null }

describe('each thing that is done stands there once', () => {
  test('an agent keeps, changes, reads and is refused, and the same call again is no second one', async () => {
    const id = who()
    const at = await place(id)
    const one = call('Wants letters on paper.')
    await agents().recall(at, null, { requestKey: 'look-1' })
    for (let time = 0; time < 2; time++) expect(await agents().remember(at, one)).toMatchObject({ kind: 'kept', number: 1, version: 1 })
    expect(await agents().remember(at, call('Wants letters on paper.'))).toMatchObject({ kind: 'known' })
    expect(await agents().remember(at, call('Wants mails.', { replaces: { number: 1, version: 1 } }))).toMatchObject({ kind: 'kept', version: 2 })
    expect(await agents().remember(at, call('Wants a call.', { replaces: { number: 1, version: 1 } }))).toMatchObject({ kind: 'changed' })
    expect(await agents().remember(at, call('Wants a call.', { replaces: { number: 9, version: 1 } }))).toEqual({ kind: 'refused', why: 'not_there' })
    expect(await agents().remember(at, call('Pays from [iban 1 bcdfg].'))).toMatchObject({ kind: 'refused', why: 'hidden' })
    for (let time = 0; time < 2; time++) expect((await agents().recall(at, null, { requestKey: 'look-2' })).entries).toHaveLength(1)
    const helper = 'refunds/helper'
    expect(await done()).toEqual([
      ['agent', null, helper, 'read', '', 0], ['agent', null, helper, 'kept', '', 1], ['agent', null, helper, 'known', '', 1], ['agent', null, helper, 'changed', '', 1],
      ['agent', null, helper, 'refused', 'changed', 1], ['agent', null, helper, 'refused', 'not_there', 1], ['agent', null, helper, 'refused', 'hidden', 1], ['agent', null, helper, 'read', '', 1],
    ])
    // each call names its run and its case, and what was read as it stood there then
    const [look, , , , changed, known, kept] = await list()
    expect(look).toMatchObject({ runId: at.scope.runId, caseKey: expect.any(String) as string, entries: [{ is: 'there', number: 1, version: 2, text: 'Wants mails.', kind: null, memory: { about: { field: 'customer_id', is: 'plain', value: id } } }] })
    expect([changed, known, kept].map((one) => one!.entries)).toMatchObject([[{ version: 2, text: 'Wants mails.' }], [{ version: 1, text: 'Wants letters on paper.' }], [{ version: 1, text: 'Wants letters on paper.' }]])
  })

  test('what a model has found in a case, and what a person says to it', async () => {
    const at = await place(who())
    const fact = (text: string, change: Partial<FoundFact> = {}): FoundFact => ({ kind: 'Habits', text, sentence: text, place: 'letter', until: null, same: null, against: null, asks: true, ...change })
    const facts = [fact('Wants mails.'), fact('Has 3 shops.'), fact('Pays late.', { asks: false }), fact('Pays from [iban 1 bcdfg].'), fact('Holds until yesterday.', { until: '2027-01-02' }), fact('Pays  late.')]
    const propose = () => agents().propose(at, { facts, keepMs: DAY_MS, timeZone: 'UTC', requestKey: 'propose', observationIds: [], personalReads: [] })
    const { memory } = await propose()
    await propose()
    const proposals = new ProposalDesk(optionsWith())
    const { proposals: waiting } = await proposals.list('finance', { package: null, agent: null, memories: [memory!] }, { after: null, limit: 10 }, OPERATOR)
    expect(waiting).toHaveLength(2)
    expect((await proposals.answer('finance', waiting[0]!.id, { does: 'keep' }, OLGA, { viewer: OPERATOR })).is).toBe('kept')
    expect((await proposals.answer('finance', waiting[1]!.id, { does: 'refuse' }, OLGA, { viewer: OPERATOR })).is).toBe('refused')
    const helper = 'refunds/helper'
    const all = await done()
    expect(all.slice(0, 5).toSorted()).toEqual([
      ['agent', null, helper, 'kept', '', 1], ['agent', null, helper, 'known', '', 1], ['agent', null, helper, 'refused', 'hidden', 1], ['agent', null, helper, 'refused', 'over', 1], ['agent', null, helper, 'waits', '', 2],
    ])
    expect(all.slice(5)).toEqual([['person', 'olga', helper, 'kept', 'said_yes', 1], ['person', 'olga', helper, 'refused', 'said_no', 1]])
  })

  test('a program sends, reads, changes and deletes: one line for each call and each thing that became of it', async () => {
    const id = who()
    const [first, second] = [sent(id, '30 days to pay.'), sent(id, 'Has 3 shops.')]
    const [entry] = await programs().put('finance', CRM, ALL, [first, second, sent(id, 'No such kind.', { kind: 'animal' })])
    await programs().put('finance', CRM, ALL, [first, { ...second, text: 'Has 4 shops.' }])
    await programs().put('finance', CRM, ALL, [sent(id, 'No such kind.', { kind: 'animal' })])
    const key = entryOf(entry)
    expect(await programs().list('finance', CRM, ALL, { owner: { kind: 'customer', value: id }, ownerKind: null, kind: null, source: null, key: null, from: null }, { after: null, limit: 1 })).toHaveLength(2)
    await programs().find('finance', CRM, ALL, 'shops', { owner: { kind: 'customer', value: id }, ownerKind: null, from: null }, 10)
    await programs().get('finance', CRM, ALL, key)
    expect(await programs().change('finance', CRM, ALL, { ...key, version: 1 }, { text: '14 days to pay.' })).toMatchObject({ is: 'changed' })
    expect(await programs().change('finance', CRM, ALL, { ...key, version: 2 }, { kind: 'animal' })).toMatchObject({ is: 'refused' })
    expect(await programs().change('finance', CRM, ALL, { ...key, version: 1 }, { text: 'Late.' })).toBe('changed_meanwhile')
    expect(await programs().delete('finance', CRM, ALL, key)).toBe('done')
    const crm = ['program', CRM.id, '']
    expect(await done()).toEqual([
      ...[['kept', '', 2], ['refused', 'kind', 1], ['known', '', 1], ['changed', '', 1], ['refused', 'kind', 1], ['read', '', 1], ['read', '', 0], ['read', '', 1], ['changed', '', 1], ['refused', 'kind', 1], ['deleted', '', 1]].map((one) => [...crm, ...one]),
    ])
    expect((await list())[0]).toMatchObject({ keyName: 'crm', runId: null, entries: [] })
    // the program has read what stood there then, and by now the entry is gone
    expect((await list({ did: 'read' })).map(({ entries }) => entries)).toMatchObject([[{ is: 'gone' }], [], [{ is: 'there', text: 'Has 4 shops.' }]])
    // where a person has to say yes, it waits
    await programs({ ...RULES, programs: { ...RULES.programs, ask: true } }).put('finance', CRM, ALL, [sent(id, 'Has 5 shops.')])
    expect((await done()).at(-1)).toEqual([...crm, 'waits', '', 1])
  })

  test('what a person corrects, says about an entry, repairs and deletes, and what the Runtime deletes by itself', async () => {
    const id = who()
    const entry = await remember(id, 'Wants letters on paper.')
    const helper = 'refunds/helper'
    const { memory, number } = entry
    expect(await desk().correct('finance', memory, { number, version: 1 }, { text: 'Wants mails.', reason: 'r' }, OLGA, OPERATOR)).toBe('done')
    expect(await desk().set('finance', memory, { number, version: 2, ...NOTHING }, { importance: 'high' }, OLGA, OPERATOR)).toBe('done')
    expect(await desk().set('finance', memory, { number, version: 2, ...NOTHING, importance: 'high' }, { importance: 'high' }, OLGA, OPERATOR)).toBe('done')
    expect(await desk().delete('finance', memory, { number, version: 2 }, 'r', OLGA, OPERATOR)).toBe('done')
    for (const text of ['One.', 'Two.', 'Three.']) await remember(id, text)
    expect(await desk().deleteAll('finance', memory, 'r', OLGA)).toBe('done')
    await remember(id, 'Four.')
    await programs().put('finance', CRM, ALL, [sent(id, 'Five.'), sent(id, 'Six.')])
    const others = await inFinance(async () => (await w.sql`select id from agent_memories where subject = ${id}`).map((row: { id: string }) => row.id)) as string[]
    const { beginDeletion } = await import('../deletions.ts')
    expect(await beginDeletion(optionsWith(), 'finance', { memories: others }, { what: 'subject', reason: 'x', actor: OLGA })).toMatchObject({ entries: 3 })
    const mine = (await done()).filter(([by]) => by === 'person')
    expect(mine.slice(0, 4)).toEqual([['person', 'olga', helper, 'changed', '', 1], ['person', 'olga', helper, 'changed', 'set', 1], ['person', 'olga', helper, 'deleted', '', 1], ['person', 'olga', helper, 'deleted', 'subject', 3]])
    expect(mine.slice(4).toSorted()).toEqual([['person', 'olga', '', 'deleted', 'subject', 2], ['person', 'olga', helper, 'deleted', 'subject', 1]])
    // the time of an entry is over, and the program cleans up in the night
    await remember(who(), 'Seven.', { keepMs: HOUR_MS })
    w.clock.at += 2 * HOUR_MS
    await inFinance((tx) => deleteOldMemory(tx, w.clock.now(), { isNoted: true }))
    expect((await done()).at(-1)).toEqual(['runtime', null, helper, 'deleted', 'over', 1])
  })

  test('a pair that a person joins: the entry that goes stands there as deleted', async () => {
    const [one, other] = [await remember(who(), 'Wants mails.'), await remember(who(), 'Wants e-mails.')]
    const [first, second] = one.memory < other.memory ? [one, other] : [other, one]
    await w.sql`insert into agent_memory_findings (area_id, id, what, memory_id, number, version, other_memory_id, other_number, other_version, likeness, state, by_model, look, found_at)
      values ('finance', 'pair', 'same', ${first.memory}, ${first.number}, 1, ${second.memory}, ${second.number}, 1, 0.9, 'open', false, 1, ${w.clock.now()})`
    const repairs = new MemoryRepairs({ ...optionsWith(), healthOf: () => null, timeZoneOf: () => 'UTC', modelOf: () => null, isStopped: async () => false, ring: () => {} })
    expect(await repairs.repair('finance', 'pair', { does: 'join', stays: { memory: one.memory, number: one.number } }, OLGA, OPERATOR)).toBe('done')
    expect((await done()).at(-1)).toEqual(['person', 'olga', 'refunds/helper', 'deleted', 'same', 1])
  })

  test('a try, an area without the part, and what did not happen leave nothing', async () => {
    const real = await w.newRun()
    const runId = `run-of-a-try-${++count}`
    const scope: RunScope = { ...real, runId, caseId: `try-${runId}` }
    await inFinance((tx) => addTryCase(tx, { package: 'refunds', workflow: 'refund', key: `try ${runId}`, caseId: scope.caseId, runId, until: new Date(START + DAY_MS), at: new Date(START) }))
    const at = await place(who(), { scope })
    await agents().remember(at, call('Of a try.'))
    await agents().recall(at, null, { requestKey: 'look' })
    await agents().propose(at, { facts: [], keepMs: DAY_MS, timeZone: 'UTC', requestKey: 'propose', observationIds: [], personalReads: [] })
    await agents().tryOut('finance', { package: 'refunds', agent: 'helper', about: null, release: null, caseKey: null }, 'mails')
    const without = new StoredAgentMemory({ ...optionsWith(), rulesOf: undefined })
    const other = await place(who())
    await without.remember(other, call('Of an area without the part.'))
    await without.recall(other, null, { requestKey: 'look' })
    // an entry that is another one by now
    const entry = await remember(who(), 'Wants mails.')
    expect(await desk().delete('finance', entry.memory, { number: entry.number, version: 7 }, 'r', OLGA, OPERATOR)).toBe('changed')
    expect((await done()).map(([, , , did]) => did)).toEqual(['kept'])
  })
})

describe('what the page shows', () => {
  test('the numbers of a day by the hour, and of a week and a month by the days of the area', async () => {
    const id = who()
    const at = async (ms: number, work: () => Promise<unknown>) => {
      w.clock.at = START - ms
      await work()
    }
    await at(40 * DAY_MS, () => remember(id, 'Older than a month.'))
    await at(20 * DAY_MS, () => remember(id, 'In the month.'))
    // 23:30 the day before in Berlin is 22:30 in UTC, and 00:30 is still the day before there
    await at(10 * HOUR_MS, () => remember(id, 'The evening before.'))
    await at(9 * HOUR_MS, async () => agents().recall(await place(id), null, { requestKey: 'look' }))
    const first = sent(id, 'One.')
    await at(0, async () => programs().put('finance', CRM, ALL, [first, sent(id, 'Two.'), sent(id, 'Three.', { kind: 'animal' })]))
    // what stood there already is in the list, and no number counts it
    await at(0, async () => programs().put('finance', CRM, ALL, [first]))
    expect((await list())[0]).toMatchObject({ did: 'known', count: 1 })
    const none = { kept: 0, read: 0, changed: 0, deleted: 0, refused: 0 }
    const day = await calls().activity('finance', 'day', BERLIN)
    expect(day.times).toHaveLength(24)
    expect(day.times.at(-1)).toEqual({ at: new Date(Date.UTC(2027, 0, 4, 8)), counts: { ...none, kept: 2, refused: 1 } })
    expect(day.all).toEqual({ ...none, kept: 3, read: 1, refused: 1 })
    expect(day.agents).toEqual([{ package: '', agent: '', counts: { ...none, kept: 2, refused: 1 } }, { package: 'refunds', agent: 'helper', counts: { ...none, kept: 1, read: 1 } }])
    const week = await calls().activity('finance', 'week', BERLIN)
    expect(week.times.map(({ at: when }) => when.toISOString().slice(0, 13))).toEqual(['2026-12-28T23', '2026-12-29T23', '2026-12-30T23', '2026-12-31T23', '2027-01-01T23', '2027-01-02T23', '2027-01-03T23'])
    expect(week.times.slice(-2).map(({ counts }) => counts)).toEqual([{ ...none, kept: 1 }, { ...none, kept: 2, read: 1, refused: 1 }])
    const month = await calls().activity('finance', 'month', BERLIN)
    expect([month.times.length, month.all.kept]).toEqual([30, 4])
    expect((await calls().activity('sales', 'month', BERLIN)).all).toEqual(none)
  })

  test('a day in which the clock changes is one day all the same', () => {
    const days = timesOf('week', new Date('2027-03-29T10:00:00Z'), BERLIN).map((one) => one.toISOString())
    expect(days.slice(-3)).toEqual(['2027-03-26T23:00:00.000Z', '2027-03-27T23:00:00.000Z', '2027-03-28T22:00:00.000Z'])
    expect(timesOf('day', new Date('2027-03-28T10:20:00Z'), BERLIN)).toHaveLength(24)
  })

  test('the last calls, in pages and filtered, and entries of a kind only for those who may see them', async () => {
    const id = who()
    await remember(id, 'Two years of warranty.')
    await remember(id, 'Wants mails.')
    await agents().recall(await place(id), null, { requestKey: 'look' })
    await agents().recall(await place(id, { agent: 'other' }), null, { requestKey: 'look' })
    const page = await calls().list('finance', {}, { after: null, limit: 2 }, OPERATOR)
    expect(page.map(({ agent, did }) => [agent, did])).toEqual([['other', 'read'], ['helper', 'read'], ['helper', 'kept']])
    const last = page[1]!
    expect((await calls().list('finance', {}, { after: last, limit: 2 }, OPERATOR)).map(({ did }) => did)).toEqual(['kept', 'kept'])
    expect((await list({ did: 'read', package: 'refunds', agent: 'helper' })).map(({ count: many }) => many)).toEqual([2])
    expect((await list({ by: 'person' }))).toEqual([])
    const textsFor = async (viewer: typeof OPERATOR) => (await list({ did: 'read', agent: 'helper' }, viewer))[0]!.entries.map((one) => (one.is === 'there' ? one.text : one.is)).toSorted()
    expect(await textsFor(OPERATOR)).toEqual(['Two years of warranty.', 'Wants mails.'])
    expect(await textsFor(AUDITOR)).toEqual(['Wants mails.', 'not_yours'])
  })

  test('an entry of a call that is over, or that somebody is deleting, is gone; a call is in the list for 35 days', async () => {
    const id = who()
    await remember(id, 'Is on leave.', { keepMs: DAY_MS })
    const wants = await remember(id, 'Wants mails.')
    await remember(id, 'Likes tea.')
    const seen = async () => (await list()).map(({ entries }) => entries.map((one) => (one.is === 'there' ? one.text : one.is)))
    expect(await seen()).toEqual([['Likes tea.'], ['Wants mails.'], ['Is on leave.']])
    w.clock.at = START + 2 * DAY_MS
    await w.sql`update agent_memory_state set deletion_id = 'memory-deletion-1' where memory_id = ${wants.memory} and number = ${wants.number}`
    expect(await seen()).toEqual([['Likes tea.'], ['gone'], ['gone']])
    w.clock.at = START + 35 * DAY_MS
    expect(await list()).toHaveLength(3)
    w.clock.at += 1
    expect(await list()).toEqual([])
  })

  test('of a call with many entries twenty are named, and all of them count', async () => {
    const id = who()
    await programs().put('finance', CRM, ALL, Array.from({ length: 25 }, (_, at) => sent(id, `Number ${at}.`)))
    const [put] = await list()
    expect([put!.did, put!.count, put!.entries.length]).toEqual(['kept', 25, 20])
  })

  test('the data of a case is deleted: nothing leads to it any more, and what went counts', async () => {
    const entry = await remember(who(), 'Wants mails.')
    const { scope } = entry.place
    await inFinance((tx) => moveRun(tx, scope.runId, { from: ['queued', 'running'], to: 'canceled', at: w.clock.now() }))
    await inFinance((tx) => forgetCase(tx, scope.caseId, { at: w.clock.now() }))
    const [deleted, kept] = await list()
    expect([deleted!.did, deleted!.why, deleted!.count, deleted!.by]).toEqual(['deleted', 'case', 1, 'runtime'])
    expect(kept).toMatchObject({ did: 'kept', runId: null, caseKey: null, entries: [{ is: 'gone' }] })
    const [{ all }] = (await w.sql`select string_agg(c::text, '') as all from agent_memory_calls c`) as [{ all: string }]
    expect(all).not.toContain(scope.runId)
  })

  test('nothing in the table is a text, a question or whom it is about, and it goes after its time', async () => {
    const id = who()
    await remember(id, 'Wants mails on blue paper.')
    await agents().recall(await place(id), 'blue paper', { requestKey: 'look' })
    await programs().find('finance', CRM, ALL, 'green tractor', { owner: { kind: 'customer', value: id }, ownerKind: null, from: null }, 10)
    const rows = JSON.stringify((await w.sql`select * from agent_memory_calls`) as Json[])
    for (const word of ['blue', 'tractor', id]) expect(rows).not.toContain(`${word}"`)
    expect(rows).not.toContain('blue')
    await inFinance((tx) => deleteOldMemoryCalls(tx, new Date(START - 1)))
    expect(await list()).toHaveLength(3)
    await inFinance((tx) => deleteOldMemoryCalls(tx, new Date(START + 1)))
    expect(await list()).toEqual([])
  })
})
