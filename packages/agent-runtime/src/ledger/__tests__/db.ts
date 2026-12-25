/** A database of its own for the tests of the ledger, with a clock that only the test moves. */
import { SQL } from 'bun'
import type { Claim, LimitUse } from '../../contracts/index.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../../store/testing/index.ts'
import { PostgresLedger, type LedgerOptions } from '../ledger.ts'

export interface LedgerWorld {
  t: TestStore
  /** The owner's connection: it may do what the program may not. */
  sql: SQL
  clock: { at: number; now(): Date; forward(ms: number): void }
  ledger: PostgresLedger
  newLedger(options?: Partial<LedgerOptions>): PostgresLedger
  drop(): Promise<void>
}

export const MINUTE = 60_000
export const HOUR = 60 * MINUTE

export async function ledgerWorld(options: { connections?: number } = {}): Promise<LedgerWorld> {
  const t = await createTestStore({ connections: options.connections ?? 20, acquireTimeoutMs: 60_000 })
  for (const area of ['finance', 'sales']) {
    const releaseId = await addTestRelease(t.store, area)
    for (const id of [`run-${area}`, `run-${area}-2`]) await addTestRun(t.store, area, { releaseId, id })
  }
  const sql = new SQL(t.ownerUrl, { max: 2 })
  const clock = {
    at: Date.UTC(2027, 0, 4, 9),
    now: () => new Date(clock.at),
    forward(ms: number) {
      clock.at += ms
    },
  }
  const newLedger = (more: Partial<LedgerOptions> = {}) => new PostgresLedger({ store: t.store, now: clock.now, ...more })
  return {
    t,
    sql,
    clock,
    ledger: newLedger(),
    newLedger,
    async drop() {
      await sql.close()
      await t.drop()
    },
  }
}

let count = 0
/** A refund with a key and a case of its own. */
export function refund(change: Partial<Claim> = {}, areaId = 'finance'): Claim {
  const n = ++count
  return {
    scope: { areaId, runId: `run-${areaId}`, caseId: `case-${n}`, releaseDigest: 'a'.repeat(64) },
    requestKey: 'refund/1',
    actionId: 'book-refund',
    key: [`case-${n}`, `inv-${n}`],
    input: { invoiceId: `inv-${n}`, amount: '100.00' },
    keyIsSent: false,
    limits: [],
    ...change,
  }
}

/** 5,000 euros a day, in a counter that no other test uses. */
export const limit = (amount: string, change: Partial<LimitUse> = {}): LimitUse => ({
  counter: `limit-${++count}/agent:refund-agent`,
  amount,
  currency: 'EUR',
  max: '5000.00',
  per: 'day',
  timeZone: 'Europe/Berlin',
  ...change,
})
