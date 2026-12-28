/**
 * The fake `Db` of the unit tests (plain `bun test`, no PostgreSQL): `ping` resolves, so /readyz reports the
 * database `ok`; every other method throws, so a unit test that reaches the database fails loudly. Tests of database
 * behaviour are `*.integration.ts` files run by `bun run test:platform`.
 */
import type { Db, OrgTx } from '@nexgile/db'

export const FAKE_DB_MESSAGE = 'fake Db: not available in unit tests'

/** SRC-6: what a made-up transaction says of files: it sees nobody's, and looking as somebody else changes nothing. */
export const fakeFileReader: Pick<OrgTx, 'fileReader' | 'readFilesAs' | 'model' | 'readForModel' | 'leftOut' | 'privateAreas' | 'openPrivateAreas'> = { leftOut: [], privateAreas: 'nobody', openPrivateAreas: (fn) => fn(), fileReader: 'nobody', readFilesAs: (_reader, fn) => fn(), model: null, readForModel: (_model, fn) => fn() }

export function fakeDb(options: { ping?: () => Promise<void> } = {}): Db & { closed: boolean } {
  const refuse = (): never => {
    throw new Error(FAKE_DB_MESSAGE)
  }
  const db = {
    closed: false,
    withOrg: refuse,
    withGuest: refuse,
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

/**
 * A Db whose `withOrg` runs the callback with a transaction that refuses queries: for unit tests of code that opens a
 * transaction and hands it on (the audit sink), where the writers that would query are fakes too.
 */
export function txDb(): Db & { closed: boolean; opened: string[] } {
  const db = fakeDb() as Db & { closed: boolean; opened: string[] }
  db.opened = []
  const refuse = (() => {
    throw new Error(FAKE_DB_MESSAGE)
  }) as unknown as OrgTx['sql']
  db.withOrg = (async (orgId: string, fn: (tx: OrgTx) => Promise<unknown>) => {
    db.opened.push(orgId)
    return fn({ orgId, sql: refuse, named: () => refuse, fragment: refuse as unknown as OrgTx['fragment'], ...fakeFileReader })
  }) as Db['withOrg']
  return db
}
