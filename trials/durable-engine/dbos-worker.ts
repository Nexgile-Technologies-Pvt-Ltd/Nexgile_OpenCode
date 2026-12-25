/** One DBOS worker process. It takes over the runs of a worker that did not say it is alive for `LEASE_MS`. */
import { DBOS } from '@dbos-inc/dbos-sdk'
import pg from 'pg'
import { DbosContext } from './dbos-context'
import { shiftClock } from './clock'
import { PG, effectsPool } from './effects'
import { programs } from './program'

shiftClock()
const id = process.env.WORKER_ID ?? 'w1'
const version = process.env.APP_VERSION ?? 'v1'
const LEASE_MS = Number(process.env.LEASE_MS ?? 3000)

for (const [name, program] of Object.entries(programs(process.env.CODE ?? 'v1'))) {
  DBOS.registerWorkflow(async (input: any) => await program(new DbosContext(DBOS.workflowID!), input), { name, maxRecoveryAttempts: Number(process.env.MAX_RECOVERY ?? 1_000_000) })
}
DBOS.setConfig({
  name: 'trial', systemDatabaseUrl: `${PG}/trial_dbos`, executorID: id, logLevel: process.env.DBOS_LOG ?? 'error',
  // Without a version of our own DBOS computes one from the source of the workflows.
  ...(version === 'computed' ? {} : { applicationVersion: version }),
})
// A worker says that it is there before it takes its first run. The other way round, one that dies in its first half second leaves
// runs behind that nobody looks for (seen in the corner case of the worker that hangs).
const lease = new pg.Pool({ connectionString: `${PG}/trial_effects`, max: 1 })
lease.on('error', () => {})
const alive = () => lease.query('insert into workers values ($1, clock_timestamp()) on conflict (id) do update set seen_at = excluded.seen_at', [id])
if (process.env.TAKE_OVER === '1') { await lease.query('create table if not exists workers (id text primary key, seen_at timestamptz not null)').catch(() => {}); await alive() }
await DBOS.launch()
await DBOS.registerQueue('runs', { minPollingIntervalMs: 100 })

if (process.env.TAKE_OVER === '1') {
  // Open-source DBOS restarts only the runs of its own executor id. Who takes over a dead worker's runs is our part.
  setInterval(async () => {
    try {
      await alive()
      const dead = await lease.query(`delete from workers where id <> $1 and seen_at < clock_timestamp() - make_interval(secs => $2) returning id`, [id, LEASE_MS / 1000])
      if (dead.rowCount) await DBOS.recoverWorkflows(dead.rows.map((r) => r.id))
    } catch {}
  }, 500)
}
console.log(`ready ${id} ${DBOS.applicationVersion}`)
process.on('SIGTERM', async () => { await DBOS.shutdown(); await effectsPool.end(); process.exit(0) })
