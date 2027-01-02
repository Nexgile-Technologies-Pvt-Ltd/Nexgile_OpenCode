/** Which runs have read a document, and on which others it may have had an effect (migration 0325, docs/agents/knowledge-bases.md, "Something in a document was wrong"). */
import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import * as store from '../index.ts'
import type { AreaTx, RunAsk } from '../index.ts'
import { addTestRelease, createTestStore, type TestStore } from '../testing/index.ts'

let t: TestStore
let owner: SQL
let release: string
beforeAll(async () => {
  t = await createTestStore()
  owner = new SQL(t.ownerUrl, { max: 1 })
  release = await addTestRelease(t.store, 'finance', '1.0.0')
}, 30_000)
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})
const inFinance = <T>(work: (tx: AreaTx) => Promise<T>): Promise<T> => t.store.inArea('finance', work)

const PRICES = 'knowledge/refund-rules/prices'
const at = (minute: number): Date => new Date(Date.UTC(2026, 11, 4, 8, minute))
interface MadeUp { key?: string; workflow?: string; parentRunId?: string; isTry?: boolean; isTest?: boolean; repeats?: Parameters<typeof store.addRun>[1]['repeats'] }
async function run(id: string, minute: number, { key = id, workflow = 'refund', parentRunId, isTry = false, isTest = false, repeats }: MadeUp = {}): Promise<string> {
  await inFinance(async (tx) => {
    const itsCase = { package: 'refunds', workflow, key, caseId: `case-${key}`, runId: id, until: at(minute + 1), at: at(minute) }
    await (isTry ? store.addTryCase(tx, itsCase) : store.takeCase(tx, itsCase))
    await store.addRun(tx, { id, caseId: itsCase.caseId, releaseId: release, package: 'refunds', workflow, state: 'queued', startedBy: { kind: 'event', id: 'letters' }, input: { inline: {} }, at: at(minute), ...(parentRunId && { parentRunId }), ...(isTest && { isTest }), ...(repeats && { repeats }) })
  })
  return id
}
const read = (runId: string, minute: number, pages: ReadonlyArray<[page: string, version: string]>, id = `${runId}-${minute}`) => inFinance((tx) => store.addObservation(tx, {
  id, runId, tool: { kind: 'read', id: 'search' }, input: {}, forPerson: null, at: at(minute), version: null, digest: 'a'.repeat(64), kept: { digest: 'b'.repeat(64), size: 1, keyId: null, until: at(9_000) },
  documents: pages.map(([page, version]) => ({ page, version, holdsFor: null })),
}))
/** A run that repeats another one, and took over its steps with these keys. */
async function repeats(id: string, of: string, minute: number, took: readonly string[]): Promise<string> {
  await run(id, minute, { key: 'first', repeats: { runId: of, from: ['again'], origin: { runId: 'first', at: at(50) } } })
  for (const key of took) await owner`insert into run_steps (area_id, run_id, key, step, kind, state, started_at, ended_at, taken_from) select area_id, ${id}, key, step, kind, state, started_at, ended_at, coalesce(taken_from, run_id) from run_steps where run_id = ${of} and key = ${key}`
  return id
}
const step = (runId: string, key: string, from: number, to: number) => owner`insert into run_steps (area_id, run_id, key, step, kind, state, started_at, ended_at) values ('finance', ${runId}, ${key}, ${key}, 'agent', 'done', ${at(from)}, ${at(to)})`
const found = async (ask: Omit<Extract<RunAsk, { by: 'document' }>, 'by'>): Promise<string[]> => (await inFinance((tx) => store.findRuns(tx, { asks: [{ by: 'document', ...ask }], limit: 50 }))).toSorted()

describe('Whoever has read a document', () => {
  test('is found by it, by the version, and the other way round', async () => {
    for (const [id, minute, version] of [['friday', 1, '2'], ['saturday', 2, '3'], ['monday', 3, '4']] as const) { await run(id, minute); await read(id, minute, [[PRICES, version], ['knowledge/refund-rules/hotels', '1']]) }
    await run('other', 4)
    await read('other', 4, [['knowledge/other/prices', '3'], ['knowledge/refund-rules/prices 2', '3']])
    expect(await found({ any: [PRICES] })).toEqual(['friday', 'monday', 'saturday'])
    expect(await found({ any: [PRICES], versions: ['3', '4'] })).toEqual(['monday', 'saturday'])
    expect(await found({ any: [PRICES, 'knowledge/other/prices'], versions: ['3'] })).toEqual(['other', 'saturday'])
    expect(await found({ any: [PRICES], not: true })).toEqual(['other'])
    expect(await found({ any: [PRICES.toUpperCase()] })).toEqual([])
  })

  test('counts once, however often it reads, and tries and tests do not count', async () => {
    await run('often', 10)
    for (const minute of [10, 11, 12]) await read('often', minute, [[PRICES, '5'], [PRICES, '5']])
    await read(await run('a-try', 13, { isTry: true }), 13, [[PRICES, '5']])
    await read(await run('a-test', 14, { isTest: true }), 14, [[PRICES, '5']])
    await inFinance((tx) => store.moveRun(tx, 'often', { from: ['queued'], to: 'done', at: at(13) }))
    await read(await run('open', 15), 15, [[PRICES, '5']])
    expect(await found({ any: [PRICES], versions: ['5'] })).toEqual(['often', 'open'])
    expect((await inFinance((tx) => store.listReadsOf(tx, PRICES)))[0]).toEqual({ version: '5', runs: 2, open: 1, first: at(10), last: at(15) })
    expect(await inFinance((tx) => store.listReadsOf(tx, 'knowledge/nobody/prices'))).toEqual([])
    expect(await t.store.inArea('sales', (tx) => store.listReadsOf(tx, PRICES))).toEqual([])
  })

  test('with a name of any length and with any signs', async () => {
    const long = `https://intranet.example/${'ü☂'.repeat(900)}`
    await read(await run('long', 20), 20, [[long, 'v'.repeat(300)], ['a\nb\'"', '1'], ['', '1']])
    expect(await found({ any: [long], versions: ['v'.repeat(300)] })).toEqual(['long'])
    expect(await found({ any: ['a\nb\'"'] })).toEqual(['long'])
  })
})

describe('Whoever rests on a run that has read it', () => {
  const PLAN = 'knowledge/plans/winter'
  const touched = (version: string) => found({ any: [PLAN], versions: [version], orTouched: true })

  test('the runs above it, and not those beside it', async () => {
    await run('outer', 30)
    await run('middle', 31, { parentRunId: 'outer' })
    await read(await run('inner', 32, { parentRunId: 'middle' }), 32, [[PLAN, '1']])
    await run('beside', 33, { parentRunId: 'outer' })
    expect(await touched('1')).toEqual(['inner', 'middle', 'outer'])
    expect(await found({ any: [PLAN], versions: ['1'] })).toEqual(['inner'])
  })

  test('the later answers of a conversation, and not the earlier ones', async () => {
    const turn = (id: string, minute: number, key = 'talk') => run(id, minute, { key, workflow: 'chat:clerk' })
    await turn('hello', 40)
    await read(await turn('price', 41), 41, [[PLAN, '2']])
    await turn('thanks', 42)
    await run('of-thanks', 43, { parentRunId: 'thanks' })
    await turn('elsewhere', 44, 'another talk')
    expect(await touched('2')).toEqual(['price', 'thanks'])
    // an agent reads in a run that an answer has started: the answer counts, and with it those behind it
    await turn('asks', 45, 'third talk')
    await read(await run('asked', 46, { parentRunId: 'asks' }), 46, [[PLAN, '3']])
    await turn('later', 47, 'third talk')
    expect(await touched('3')).toEqual(['asked', 'asks', 'later'])
  })

  test('a repeat that took over the step which had read it, and not one that did it again', async () => {
    await run('first', 50)
    await step('first', 'look', 50, 51)
    await step('first', 'search', 52, 54)
    await step('first', 'write', 55, 56)
    await read('first', 53, [[PLAN, '4']])
    await repeats('from-write', 'first', 60, ['look', 'search'])
    await repeats('from-search', 'first', 61, ['look'])
    await repeats('once-more', 'from-write', 62, ['look', 'search'])
    expect(await touched('4')).toEqual(['first', 'from-write', 'once-more'])
  })

  test('a case in which two workflows work one after the other is no conversation', async () => {
    await read(await run('letter-1', 70, { key: 'customer 4711' }), 70, [[PLAN, '6']])
    await owner`insert into runs select (jsonb_populate_record(r, '{"id": "letter-2"}')).* from runs r where id = 'letter-1'`
    await owner`update runs set created_at = ${at(75)} where id = 'letter-2'`
    expect(await touched('6')).toEqual(['letter-1'])
  })
})

describe('What is kept', () => {
  test('no name of a document, and nothing of a run whose values were deleted', async () => {
    const SECRET = 'knowledge/letters/Rosa Beispiel'
    await read(await run('rosa', 80), 80, [[SECRET, '1']])
    expect(JSON.stringify(await owner`select * from documents_read`)).not.toContain('Rosa')
    expect(await found({ any: [SECRET] })).toEqual(['rosa'])
    await owner.begin(async (sql) => {
      await sql`select set_config('agent_runtime.area_id', 'finance', true)`
      await sql`select empty_run_values('finance', array['rosa'])`
    })
    expect(await found({ any: [SECRET] })).toEqual([])
    expect([...(await owner`select 1 from documents_read where run_id = 'rosa'`)]).toEqual([])
  })

  test('what was read before there was this table is in it', async () => {
    const sql = await Bun.file(new URL('../../../migrations/0326_documents_read_before.sql', import.meta.url)).text()
    const all = async () => JSON.stringify(await owner`select * from documents_read order by area_id, document, version, run_id`)
    const before = await all()
    await owner`delete from documents_read`
    await owner.begin((tx) => tx.unsafe(sql))
    expect(await all()).toBe(before)
    // and once more changes nothing
    await owner.begin((tx) => tx.unsafe(sql))
    expect(await all()).toBe(before)
  })
})
