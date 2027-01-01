/**
 * For a test that copies a database with `pg_dump` and `pg_restore`: a server, and the folder with both programs in its version, as docs/agents/restore.md asks for it. A newer `pg_restore` stops at an older server, and an
 * older `pg_dump` at a newer one. It is the server of the other tests where this machine has its programs. A machine that has only those of another version, as GitHub's has, starts a server of its own with them.
 */
import { SQL } from 'bun'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { ownPostgres, REAL } from '../hosted/copies/__tests__/own-postgres.ts'
import { startServer } from '../trial/database.ts'
import { freePort } from './free-port.ts'

export interface ServerOfPrograms {
  adminUrl: string
  /** For a shell that calls the programs. */
  PATH: string
  /** Not the one of the other tests. */
  isOwn: boolean
  stop(): Promise<void>
}

const versionOf = (program: string): number => Number(/\d+/.exec(Bun.spawnSync([program, '--version']).stdout.toString())?.[0])

export async function serverOfPrograms(adminUrl = process.env.TEST_DATABASE_URL!): Promise<ServerOfPrograms> {
  const PATH = process.env.PATH ?? ''
  const sql = new SQL(adminUrl, { max: 1 })
  const [server] = await sql<Array<{ version: number }>>`select current_setting('server_version_num')::int / 10000 as version`
  await sql.close()
  const theirs = { adminUrl, isOwn: false, stop: async () => {} }
  const folder = `/usr/lib/postgresql/${server!.version}/bin`
  if (existsSync(join(folder, 'pg_dump')) && existsSync(join(folder, 'pg_restore'))) return { ...theirs, PATH: `${folder}:${PATH}` }
  const [dump, restore] = [Bun.which('pg_dump'), Bun.which('pg_restore')]
  if (dump && restore && versionOf(dump) === server!.version && versionOf(restore) === server!.version) return { ...theirs, PATH }
  if (REAL === undefined) throw new Error(`This test needs pg_dump and pg_restore of PostgreSQL ${server!.version}, or the programs of a whole PostgreSQL`)
  const own = await ownPostgres()
  // its administrator has the name of the other one, because a copy gives each table to whom it belonged
  const admin = decodeURIComponent(new URL(adminUrl).username)
  const started = await startServer({ folder: own.folder, bin: own.bin, admin, password: crypto.randomUUID(), port: await freePort(), tuning: { max_connections: 200, fsync: 'off' } })
  return {
    adminUrl: started.adminUrl,
    PATH: `${REAL}:${PATH}`,
    isOwn: true,
    async stop() {
      await started.stop()
      await own.remove()
    },
  }
}
