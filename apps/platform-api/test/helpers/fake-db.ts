/**
 * The fake `Db` of the unit tests (plain `bun test`, no PostgreSQL): `ping` resolves, so /readyz reports the
 * database `ok`; every other method throws, so a unit test that reaches the database fails loudly. Tests of database
 * behaviour are `*.integration.ts` files run by `bun run test:platform`.
 */
import type { Db } from '@nexgile/db'

export const FAKE_DB_MESSAGE = 'fake Db: not available in unit tests'

export function fakeDb(options: { ping?: () => Promise<void> } = {}): Db & { closed: boolean } {
  const refuse = (): never => {
    throw new Error(FAKE_DB_MESSAGE)
  }
  const db = {
    closed: false,
    withOrg: refuse,
    withUser: refuse,
    system: refuse,
    notify: refuse,
    listen: refuse,
    ping: options.ping ?? (async () => {}),
    async close() {
      db.closed = true
    },
  }
  return db
}
