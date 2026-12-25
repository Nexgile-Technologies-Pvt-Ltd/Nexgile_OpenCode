/** A database of its own for the tests of the record, with a clock that only the test moves. */
import { SQL } from 'bun'
import type { RunEvent, RunScope } from '../../contracts/index.ts'
import { getRun, sha256 } from '../../store/index.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../../store/testing/index.ts'
import type { RuntimeKeys } from '../case-keys.ts'
import { type EventInput, StoredRunRecord } from '../run-record.ts'

export interface RecordWorld {
  t: TestStore
  /** The owner's connection, a superuser: it may do what the program may not. */
  sql: SQL
  clock: { at: number; now(): Date }
  keys: RuntimeKeys
  record: StoredRunRecord
  /** A run of its own, with a case of its own. */
  newRun(area?: string): Promise<RunScope>
  /** From now on, an event is stored when the clock of the test says, and not when the clock of the database does: for a test that goes back in time. */
  storeByTheClockOfTheTest(): Promise<void>
  /** Back to how the migration made it. */
  storeByTheClockOfTheDatabase(): Promise<void>
  drop(): Promise<void>
}

export async function recordWorld(options: { connections?: number } = {}): Promise<RecordWorld> {
  const t = await createTestStore({ connections: options.connections ?? 20, acquireTimeoutMs: 60_000 })
  const releases: Record<string, string> = {}
  for (const area of ['finance', 'sales']) releases[area] = await addTestRelease(t.store, area)
  const sql = new SQL(t.ownerUrl, { max: 2 })
  const clock = { at: Date.UTC(2027, 0, 4, 9), now: () => new Date(clock.at) }
  const keys: RuntimeKeys = { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) }
  const [stored] = (await sql`select pg_get_functiondef('set_stored_at()'::regprocedure) as made`) as [{ made: string }]
  return {
    t,
    sql,
    clock,
    keys,
    record: new StoredRunRecord({ store: t.store, clock, keys }),
    async newRun(area = 'finance') {
      const runId = await addTestRun(t.store, area, { releaseId: releases[area]! })
      const run = (await t.store.inArea(area, (tx) => getRun(tx, runId)))!
      return { areaId: area, runId, caseId: run.caseId, releaseDigest: sha256('refunds 1.0.0') }
    },
    async storeByTheClockOfTheTest() {
      await sql`create or replace function set_stored_at() returns trigger language plpgsql as 'begin new.stored_at := new.at; return new; end'`
    },
    async storeByTheClockOfTheDatabase() {
      await sql.unsafe(stored.made)
    },
    async drop() {
      await sql.close()
      await t.drop()
    },
  }
}

export const step = (scope: RunScope, name: string): EventInput => ({ scope, eventKey: `step.started:${name}`, actor: { kind: 'workflow', id: 'refund' }, event: { type: 'step.started', v: 1, step: name, kind: 'agent' } })

export const finished = (scope: RunScope, name: string, output: Extract<RunEvent, { type: 'step.finished' }>['output']): EventInput => ({
  scope,
  eventKey: `step.finished:${name}`,
  actor: { kind: 'agent', id: 'refund-agent' },
  event: { type: 'step.finished', v: 1, step: name, result: 'done', output, problem: null, observationIds: [] },
})
