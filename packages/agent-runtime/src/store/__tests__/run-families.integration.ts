/**
 * Which runs belong together, for many runs in one query (`runFamilies`). The page of a conversation asks it for each message that it shows, and
 * looked up the whole conversation once for each of them.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import * as store from '../index.ts'
import { sqlOf } from '../internal.ts'
import { runFamily } from '../run-family.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../testing/index.ts'

const COUNT = 60
const MESSAGES = 500
const AT = new Date('2026-12-02T10:00:00Z')

interface Made {
  id: string
  talk: string | null
  parent: string | null
  repeats: string | null
}
let t: TestStore
let owner: SQL
let releaseId: string
const inFinance = <T>(work: (tx: store.AreaTx) => Promise<T>): Promise<T> => t.store.inArea('finance', work)

const event = (runId: string, number: number, type: string, details: object) => owner`
  insert into run_events (area_id, run_id, number, key, at, type, v, actor_kind, release_digest, details, previous_digest, digest)
  values ('finance', ${runId}, ${number}, ${`event-${number}`}, ${AT}, ${type}, 1, 'workflow', 'r', ${JSON.stringify(details)}::text::jsonb, ${number === 1 ? null : '0'.repeat(64)}, ${'0'.repeat(64)})`
const asked = (key: string, by: object = {}) => ({ requestKey: key, step: `step-${key}`, tool: { kind: 'read', id: `get-${key}` }, ...by })
const observe = (runId: string, id: string, person: string | null) => owner`
  insert into observations (area_id, id, run_id, tool_kind, tool, input, at, digest, kept_digest, kept_size, keep_until, documents, decided_in, for_person)
  values ('finance', ${id}, ${runId}, 'read', 'get-invoice', '{}', ${AT}, 'd', 'k', 1, now(), '[]'::jsonb, 'decide', ${person})`

beforeAll(async () => {
  t = await createTestStore()
  owner = new SQL(t.ownerUrl, { max: 1 })
  releaseId = await addTestRelease(t.store, 'finance')
}, 60_000)
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})

test('each run hears what those that belong together with it have read for others, and which of their requests have failed', async () => {
  // some conversations, runs that others have started, and runs that repeat others, in any mixture
  let seed = 7
  const any = (below: number) => (seed = (seed * 48_271) % 2_147_483_647) % below
  const made: Made[] = []
  const cases = new Map<string, string>()
  for (let i = 0; i < COUNT; i++) {
    const [way, before] = [made.length === 0 ? 0 : any(5), made[any(Math.max(1, made.length))]]
    const talk = way === 0 ? `talk-${any(4)}` : way === 4 && before!.talk !== null && before!.parent === null ? before!.talk : null
    const id = await addTestRun(t.store, 'finance', { releaseId, workflow: talk === null ? 'refund' : 'chat:helper', at: AT })
    if (talk !== null) {
      const [mine] = await owner<Array<{ caseId: string }>>`select case_id as "caseId" from runs where id = ${id}`
      cases.set(talk, cases.get(talk) ?? mine!.caseId)
      await owner`update runs set case_id = ${cases.get(talk)!} where id = ${id}`
    }
    const parent = way === 2 || way === 3 ? before!.id : null
    const repeats = way === 4 ? before!.id : null
    await owner`update runs set parent_run_id = ${parent}, repeats_run_id = ${repeats}, origin_run_id = ${repeats}, origin_at = ${repeats && AT} where id = ${id}`
    made.push({ id, talk, parent, repeats })
  }
  const byId = new Map(made.map((one) => [one.id, one]))
  const familyOf = (one: Made): string => {
    const above = one.parent ?? one.repeats
    return above !== null ? familyOf(byId.get(above)!) : (one.talk ?? one.id)
  }
  const families = Map.groupBy(made, familyOf)
  expect([families.size > 5, [...families.values()].some((all) => all.length > 5)]).toEqual([true, true])

  const [reads, failed] = [new Map<string, string>(), new Map<string, string>()]
  for (const [i, { id }] of made.entries()) {
    if (i % 3 === 0) {
      await observe(id, `obs-${String(i).padStart(3, '0')}`, i % 6 === 0 ? 'ada' : 'ben')
      await observe(id, `none-${i}`, null)
      if (i % 6 !== 0) reads.set(id, `obs-${String(i).padStart(3, '0')}`)
    }
    if (i % 4 === 0) {
      await event(id, 1, 'action.asked', asked('good'))
      await event(id, 2, 'action.asked', asked('bad', { agentId: 'helper', forPerson: 'ben' }))
      await event(id, 3, 'action.done', { requestKey: 'good', receipt: 'r' })
      await event(id, 4, 'action.failed', { requestKey: 'bad' })
      // nobody has written down what was asked here
      await event(id, 5, 'action.refused', { requestKey: 'unknown' })
      failed.set(id, 'bad')
    }
  }
  const expectedOf = (one: Made, of: ReadonlyMap<string, string>) => families.get(familyOf(one))!.flatMap(({ id }) => (of.has(id) ? [`${id} ${of.get(id)}`] : [])).sort()

  const ids = made.map(({ id }) => id)
  const [readAll, failedAll] = await inFinance(async (tx) => [await store.readForOthers(tx, [...ids, ...ids], 'ada'), await store.failedRequests(tx, [...ids, 'nobody'])] as const)
  for (const one of made) {
    expect((readAll.get(one.id) ?? []).map(({ id, runId }) => `${runId} ${id}`).sort()).toEqual(expectedOf(one, reads))
    expect((failedAll.get(one.id) ?? []).map(({ requestKey, runId }) => `${runId} ${requestKey}`).sort()).toEqual(expectedOf(one, failed))
    // one alone hears the same, in the same order
    const [read, bad] = await inFinance(async (tx) => [await store.readForOthers(tx, [one.id], 'ada'), await store.failedRequests(tx, [one.id])] as const)
    expect([read.get(one.id), bad.get(one.id)]).toEqual([readAll.get(one.id), failedAll.get(one.id)])
  }
  expect([...failedAll.values()][0]![0]).toEqual({ runId: expect.any(String), number: 4, asked: 2, requestKey: 'bad', step: 'step-bad', tool: { kind: 'read', id: 'get-bad' }, forPerson: 'ben', isOfAgent: true })
}, 60_000)

test('fifty messages of a conversation with 500 are looked at in the time of one', async () => {
  const first = await addTestRun(t.store, 'finance', { releaseId, workflow: 'chat:long', at: AT })
  const columns = await owner<Array<{ name: string }>>`
    select column_name as name from information_schema.columns where table_name = 'runs' and column_name not in ('id', 'created_at') and is_generated = 'NEVER' order by 1`
  const names = columns.map(({ name }) => `"${name}"`).join(', ')
  await owner.unsafe(`insert into runs (id, created_at, ${names}) select 'long-' || n, created_at + n * interval '1 second', ${names} from runs, generate_series(2, ${MESSAGES}) n where id = $1`, [first])
  await owner`
    insert into run_events (area_id, run_id, number, key, at, type, v, actor_kind, release_digest, details, previous_digest, digest)
    select 'finance', 'long-' || n, k, 'event-' || k, now(), case when k = 8 and n % 50 = 0 then 'action.failed' when k = 7 and n % 50 = 0 then 'action.asked' else 'step.started' end, 1, 'workflow', 'r',
      case when k > 6 then ${JSON.stringify(asked('late'))}::text::jsonb else '{}' end, case when k > 1 then repeat('0', 64) end, repeat('0', 64) from generate_series(2, ${MESSAGES}) n, generate_series(1, 8) k`
  await owner`analyze runs`
  const shown = Array.from({ length: 50 }, (_, i) => `long-${MESSAGES - i}`)
  const took = async (runs: readonly string[]): Promise<number> => {
    const times: number[] = []
    for (let i = 0; i < 5; i++) {
      const began = performance.now()
      const [failed, read] = await inFinance(async (tx) => [await store.failedRequests(tx, runs), await store.readForOthers(tx, runs, 'ada')] as const)
      times.push(performance.now() - began)
      expect([failed.size, read.size, failed.get(runs[0]!)!.length]).toEqual([runs.length, 0, MESSAGES / 50])
    }
    return times.sort((a, b) => a - b)[2]!
  }
  const [one, fifty] = [await took(shown.slice(0, 1)), await took(shown)]
  console.log(`[families] of ${MESSAGES} messages: one ${one.toFixed(0)} ms, fifty ${fifty.toFixed(0)} ms`)
  // it was ten times as long, when each of them looked at the whole conversation
  expect(fifty).toBeLessThan(3 * one + 20)
}, 60_000)

test('a run that repeats another one, or was started by one, is followed up without a look at the other runs of the area', async () => {
  const first = await addTestRun(t.store, 'finance', { releaseId, workflow: 'refund', at: AT })
  const again = await addTestRun(t.store, 'finance', { releaseId, workflow: 'refund', at: AT })
  const below = await addTestRun(t.store, 'finance', { releaseId, workflow: 'refund', at: AT })
  await owner`update runs set repeats_run_id = ${first}, origin_run_id = ${first}, origin_at = ${AT} where id = ${again}`
  await owner`update runs set parent_run_id = ${again} where id = ${below}`
  const { family, read } = await inFinance(async (tx) => {
    const sql = sqlOf(tx)
    // the table is small here, and reading it whole once would be right
    await sql`select set_config(name, 'off', true) from unnest(array['enable_seqscan', 'enable_hashjoin', 'enable_mergejoin']) name`
    const count = async () => (await sql<Array<{ n: number }>>`select (pg_stat_get_xact_tuples_returned('runs'::regclass) + pg_stat_get_xact_tuples_fetched('runs'::regclass))::int as n`)[0]!.n
    const before = await count()
    const family = await sql<Array<{ id: string }>>`with recursive ${runFamily(tx, below)} select id from family`
    return { family: family.map(({ id }) => id).sort(), read: (await count()) - before }
  })
  expect(family).toEqual([first, again, below].sort())
  expect(read).toBeLessThan(50) // all of them are more than 560
}, 60_000)
