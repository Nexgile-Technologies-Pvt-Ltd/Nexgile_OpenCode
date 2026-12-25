/** What the hourly signing reads (#1479). An area begins with an empty table of lists, and PostgreSQL keeps the plan of that moment. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readsMoreThan } from '../../store/testing/history.ts'
import { RecordLists } from '../lists.ts'
import { createRecordSigner } from '../signing.ts'
import { type RecordWorld, recordWorld, step } from './db.ts'

const LISTED = 20_000
const RUNS = 50

let w: RecordWorld
beforeAll(async () => {
  w = await recordWorld({ connections: 2 })
})
afterAll(() => w?.drop())

test('to sign a run reads a handful of rows, also when the table of the lists was nearly empty a moment before', async () => {
  const lists = new RecordLists({ store: w.t.store, clock: w.clock, signer: createRecordSigner(new Uint8Array(32).fill(3)) })
  const first = await w.newRun()
  // each connection has asked often enough to keep its plan
  for (let i = 0; i < 24; i++) {
    await w.record.append(step(first, `s${i}`))
    expect(await lists.sign('finance')).toEqual({ lists: [i + 1], problems: [] })
    if (i === 5) await w.sql`analyze`
  }
  // the runs of the first hour are on their list, and the numbers about the table still say that it is nearly empty
  await w.sql.begin(async (sql) => {
    await sql`set local session_replication_role = replica`
    await sql`insert into record_list_runs (area_id, run_id, list_number, event_number, event_digest) select 'finance', 'old-' || i, 1, 1, md5(i::text) from generate_series(1, ${LISTED}::int) i`
  })
  for (let i = 0; i < RUNS; i++) await w.record.append(step(await w.newRun(), 'one'))
  const reads = await readsMoreThan(40, { owner: w.sql, store: w.t.store, connections: 2, calls: RUNS }, async () => {
    expect(await lists.sign('finance')).toEqual({ lists: [25], problems: [] })
  })
  // the few events of this test are a small table, which PostgreSQL rightly reads as a whole
  expect(Object.keys(reads).filter((name) => name.startsWith('public.record_list'))).toEqual([])
}, 60_000)
