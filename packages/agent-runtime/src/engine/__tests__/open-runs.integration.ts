/** After years the engine holds many runs that are over (#1570). Whoever asks for the open ones, or for those in trouble, reads only these. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { Pool } from 'pg'
import { readOpenRuns } from '../operator.ts'
import type { EngineTables } from '../tables.ts'
import { createWorld, type World } from './world.ts'

const OVER = 40_000
const MOST = 100

let world: World
let pool: Pool
beforeAll(async () => {
  world = await createWorld()
  await world.sql`insert into agent_engine_dbos.workflow_status (workflow_uuid, status, name, executor_id, created_at)
    select 'run-' || i, case when i <= ${OVER}::int then 'SUCCESS' else (array['PENDING', 'ENQUEUED', 'DELAYED'])[1 + i % 3] end, 'agent.run', 'gone', i from generate_series(1, ${OVER + 6}::int) i`
  await world.sql`vacuum analyze`
  // what a transaction has read is told on its own connection
  pool = new Pool({ connectionString: world.url, max: 1 })
}, 60_000)
afterAll(async () => {
  await pool?.end()
  await world?.drop()
})

test.each([true, false])('the open runs, only those in trouble: %p', async (onlyTrouble) => {
  // a scan by several helpers of the server would not be seen
  await pool.query('begin; set local max_parallel_workers_per_gather = 0')
  const runs = await readOpenRuns({ pool } as EngineTables, { limit: 500, onlyTrouble, slowAfterMs: 1000 })
  const { rows } = await pool.query<{ read: number }>(`select pg_stat_get_xact_tuples_returned('agent_engine_dbos.workflow_status'::regclass)::int as read`)
  await pool.query('commit')
  expect(runs.map(({ runId, trouble }) => [runId, trouble])).toEqual(Array.from({ length: 6 }, (_, i) => [`run-${OVER + 1 + i}`, 'program_missing']))
  expect(rows[0]!.read).toBeLessThan(MOST)
})
