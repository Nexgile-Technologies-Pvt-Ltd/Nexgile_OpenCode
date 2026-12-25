/**
 * The first database test of the Runtime, and the pattern for the others: `bun run test:platform agent-runtime` runs every
 * `*.integration.ts` of this package and of `apps/agent-runtime`, each in a process and with a scratch database of its own.
 */
import { SQL } from 'bun'
import { expect, test } from 'bun:test'
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import { POSTGRES_MIN_VERSION } from '@nexgile/agent-runtime'

test('an empty database of a server that the Runtime works with', async () => {
  // Without the migrations of @nexgile/db: those are the tables of platform-api, and the Runtime has a database of its own
  const database = await createTestDatabase({ migrate: false, report: false })
  const sql = new SQL(database.url, { max: 1 })
  try {
    const [server] = (await sql`select current_setting('server_version_num')::int as version`) as Array<{ version: number }>
    expect(Math.floor(server!.version / 10_000)).toBeGreaterThanOrEqual(POSTGRES_MIN_VERSION)
    expect(await sql`select tablename from pg_tables where schemaname = 'public'`).toHaveLength(0)
  } finally {
    await sql.close()
    await database.drop()
  }
})
