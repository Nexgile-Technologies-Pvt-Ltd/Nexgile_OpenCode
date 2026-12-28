/**
 * A run that has read 20,000 invoices one by one, such as with an `each` (#1722). PostgreSQL must not compare each of them with each other one:
 * whoever asks about them would wait for seconds, and nobody has counted the rows of a table that was filled a moment ago.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import * as store from '../index.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../testing/index.ts'

const COUNT = 20_000
/** As long as the real ones: PostgreSQL chooses the smaller index when it knows nothing else. */
const NAME = 'obs-019b5a3e-6d2c-7000-8000-'
const ids = Array.from({ length: COUNT }, (_, at) => `${NAME}${at + 1}`)
let t: TestStore
let owner: SQL
let runId: string
const inFinance = <T>(work: (tx: store.AreaTx) => Promise<T>): Promise<T> => t.store.inArea('finance', work)

beforeAll(async () => {
  t = await createTestStore()
  owner = new SQL(t.ownerUrl, { max: 1 })
  runId = await addTestRun(t.store, 'finance', { releaseId: await addTestRelease(t.store, 'finance') })
  const pages = JSON.stringify([{ page: 'file/1', version: '1.0', holdsFor: {} }])
  await owner`
    insert into observations (area_id, id, run_id, tool_kind, tool, input, at, digest, kept_digest, kept_size, keep_until, documents, decided_in)
    select 'finance', ${NAME}::text || n, ${runId}, 'read', 'get-invoice', '{}', now() + n * interval '1 millisecond', 'd', 'k', 1, now(), ${pages}::text::jsonb, 'decide' from generate_series(1, ${COUNT}) n`
  // each invoice is read by a step of its own; a rule decides about all of them, and another one about none
  const all = JSON.stringify(ids)
  await owner`
    insert into run_events (area_id, run_id, number, key, at, type, v, actor_kind, release_digest, details, previous_digest, digest)
    select 'finance', ${runId}, row_number() over (order by n, place), 'event-' || n || '-' || place, now(), type, 1, 'workflow', 'r', details, case when n = 1 and place = 1 then null else repeat('0', 64) end, repeat('0', 64) from (
      select n, 1 as place, 'action.asked' as type, jsonb_build_object('requestKey', 'read/' || n, 'step', 'read/' || n, 'tool', jsonb_build_object('kind', 'read', 'id', 'get-invoice')) as details from generate_series(1, ${COUNT}) n
      union all select n, 2, 'action.done', jsonb_build_object('requestKey', 'read/' || n, 'receipt', ${NAME}::text || n) from generate_series(1, ${COUNT}) n
      union all select n, 3, 'step.finished', jsonb_build_object('step', 'read/' || n, 'result', 'done', 'observationIds', jsonb_build_array(${NAME}::text || n)) from generate_series(1, ${COUNT}) n
      union all select ${COUNT + 1}, 1, 'rule.decided', '{"step":"all"}'
      union all select ${COUNT + 1}, 2, 'step.finished', jsonb_build_object('step', 'all', 'result', 'done', 'observationIds', ${all}::text::jsonb)
      union all select ${COUNT + 1}, 3, 'rule.decided', '{"step":"none"}'
      union all select ${COUNT + 1}, 4, 'step.finished', '{"step":"none","result":"done","observationIds":[]}'
    ) one`
}, 60_000)
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})

/** The reads and what rests on them took four seconds each when each was compared with each. */
async function soon<T>(work: (tx: store.AreaTx) => Promise<T>): Promise<T> {
  const began = performance.now()
  const answer = await inFinance(work)
  expect(performance.now() - began).toBeLessThan(2_000)
  return answer
}

test('the reads themselves, and what was decided by them and passed on', async () => {
  expect((await soon((tx) => store.getObservations(tx, runId, ids))).map(({ id }) => id)).toEqual(ids)
  expect(await soon((tx) => store.runsThatRead(tx, runId, ids))).toEqual([runId])
  expect(await soon((tx) => store.passOn(tx, runId, ids, '~all'))).toEqual(ids.map((id) => `${id}~all`))
})

test('their places in the record, and what rests on them', async () => {
  expect(await soon((tx) => store.placesOfReceipts(tx, runId, ids))).toHaveLength(COUNT)
  expect(await soon((tx) => store.rulesWithout(tx, runId, ids))).toEqual(new Set(['none']))
  expect(await soon((tx) => store.askedAfter(tx, runId, ids))).toMatchObject({ first: 2 })
  const person = 'ada'
  const resting = await soon((tx) => store.restingOn(tx, runId, { own: ids, reads: ids, person }))
  expect([resting.steps.size, resting.before]).toEqual([COUNT + 2, null])
  // one that is not theirs: the step that read it, and the one that rests on all of them
  const others = await soon((tx) => store.restingOn(tx, runId, { own: ids.slice(0, -1), reads: ids.slice(0, -1), person }))
  expect([others.steps.size, others.steps.has(`read/${COUNT}`), others.steps.has('all'), others.before]).toEqual([COUNT, false, false, 3 * COUNT - 1])
})
