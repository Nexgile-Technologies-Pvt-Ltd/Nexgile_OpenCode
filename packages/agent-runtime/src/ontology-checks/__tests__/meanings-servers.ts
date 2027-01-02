/** A place for the tests of conditions and formulas on each real server that is not PostgreSQL. */
import { randomBytes } from 'node:crypto'
import { openAdmin, startDatabase, type TestSystem } from '../../testing/databases.ts'
import { oldOracle } from '../../testing/old-oracle.ts'
import { startSqlServer } from '../../testing/sqlserver.ts'
import type { MeaningsServer } from './meanings-tests.ts'

const name = (): string => `meanings_${randomBytes(3).toString('hex')}`

/** Reads as the administrator: which rights an account needs is a test of the reader and not of this. */
export async function placeOn(system: TestSystem, { alphabet }: { /** Of Oracle: one that is not kept in Unicode. */ alphabet?: string } = {}): Promise<MeaningsServer> {
  const started = await startDatabase(system)
  const old = alphabet === undefined ? null : await oldOracle(started, alphabet)
  const server = old ?? started
  const admin = await openAdmin(system, server)
  const [isOracle, own] = [system === 'oracle', name()]
  const schema = isOracle ? own.toUpperCase() : own
  await admin.run(isOracle ? `create user "${schema}" no authentication quota unlimited on users` : `create database \`${schema}\` character set utf8mb4`)
  return {
    url: `${system}://${encodeURIComponent(server.user)}:${encodeURIComponent(server.password)}@${server.host}:${server.port}/${isOracle ? server.service : schema}?encrypt=false`,
    schema,
    run: (statement) => admin.run(statement),
    close: async () => {
      await admin.run(isOracle ? `drop user "${schema}" cascade` : `drop database \`${schema}\``)
      await admin.close()
      await old?.stop()
      await started.stop()
    },
  }
}

export async function placeOnSqlServer(): Promise<MeaningsServer> {
  const server = await startSqlServer()
  const database = name()
  await server.script('master', `create database [${database}] collate Latin1_General_CI_AS`)
  return {
    url: server.urlOf(database), schema: 'dbo',
    run: (statement) => server.script(database, statement),
    close: async () => {
      await server.script('master', `alter database [${database}] set single_user with rollback immediate; drop database [${database}]`)
      await server.stop()
    },
  }
}
