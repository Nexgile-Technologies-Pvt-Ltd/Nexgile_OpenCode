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
  drop(): Promise<void>
}

export async function recordWorld(options: { connections?: number } = {}): Promise<RecordWorld> {
  const t = await createTestStore({ connections: options.connections ?? 20, acquireTimeoutMs: 60_000 })
  const releases: Record<string, string> = {}
  for (const area of ['finance', 'sales']) releases[area] = await addTestRelease(t.store, area)
  const sql = new SQL(t.ownerUrl, { max: 2 })
  const clock = { at: Date.UTC(2027, 0, 4, 9), now: () => new Date(clock.at) }
  const keys: RuntimeKeys = { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) }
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
