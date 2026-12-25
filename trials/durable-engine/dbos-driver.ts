import { DBOSClient } from '@dbos-inc/dbos-sdk'
import pg from 'pg'
import type { Driver } from './contract'
import { PG } from './effects'

export async function dbosDriver(options: { version?: string } = {}): Promise<Driver & { client: DBOSClient; sql: pg.Pool }> {
  const admin = new pg.Client({ connectionString: `${PG}/postgres` })
  await admin.connect()
  if ((await admin.query(`select 1 from pg_database where datname='trial_dbos'`)).rowCount === 0) await admin.query('create database trial_dbos')
  await admin.end()
  const client = await DBOSClient.create({ systemDatabaseUrl: `${PG}/trial_dbos`, applicationName: 'trial' })
  const sql = new pg.Pool({ connectionString: `${PG}/trial_dbos`, max: 5 })
  sql.on('error', () => {})
  return {
    name: 'dbos', client, sql,
    async start(runId, program, input) {
      await client.enqueue({ queueName: 'runs', workflowName: program, workflowID: runId, ...(options.version ? { appVersion: options.version } : {}) }, input)
    },
    async signal(runId, name, signalId, value) { await client.send(runId, { v: value }, name, signalId) },
    async status(runId) { return (await client.getWorkflow(runId))?.status ?? 'none' },
    async result(runId, timeoutMs) { return await client.getResult(runId, { timeoutSeconds: timeoutMs / 1000, pollingIntervalMs: 200 }) },
    async open() { return Number((await sql.query(`select count(*) n from dbos.workflow_status where status in ('PENDING','ENQUEUED','DELAYED')`)).rows[0].n) },
    async close() { await client.destroy(); await sql.end() },
  }
}
