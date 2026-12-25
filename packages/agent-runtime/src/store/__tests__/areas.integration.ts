/**
 * The areas are kept apart (RTM-1). Every function of the store that takes an area is called in `finance` with the ids of
 * `sales`: it finds nothing and changes nothing. A function without a line in ATTEMPTS fails the test, so a new one cannot be
 * forgotten. The functions over all areas are listed by name.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Glob } from 'bun'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as store from '../index.ts'
import type { AreaTx } from '../index.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../testing/index.ts'

const FOLDER = join(import.meta.dir, '..')

/** What is no query: opening the store, the object store, errors and constants. */
const NO_QUERY = ['ACQUIRE_TIMEOUT_MS', 'FINAL_RUN_STATES', 'FolderObjects', 'INLINE_BYTES', 'PROGRAM_ROLE', 'S3Objects', 'STORE_MIGRATIONS_DIR', 'StoreError', 'assertAreaId', 'migrateStore', 'openStore', 'sha256']

/** The functions of `admin.ts`, which see all areas, and why each has to. */
const OVER_ALL_AREAS: Record<string, string> = {
  putArea: 'the settings of the installation make the areas',
  closeArea: 'as putArea',
  listAreas: 'the program works through all areas: schedules, health, cleaning up',
}

const at = new Date('2026-12-04T10:00:00Z')

/** Rows of `sales`, by their ids. */
interface Ids {
  releaseId: string
  otherReleaseId: string
  runId: string
  caseId: string
  attemptId: string
}

/**
 * For each function a call in `finance` that names rows of `sales`, and what it answers. `refused` is a refusal of the database.
 * Where a function makes a row of its own, the ids in it are those of `sales`.
 */
const ATTEMPTS: Record<string, { call(tx: AreaTx, ids: Ids): Promise<unknown>; answer: unknown }> = {
  getArea: { call: (tx) => store.getArea(tx).then((area) => area?.id), answer: 'finance' },
  // runs.ts
  takeCase: {
    // the same key is another case in another area
    call: (tx, ids) => store.takeCase(tx, { package: 'refunds', workflow: 'refund', key: `case of ${ids.runId}`, caseId: 'mine', runId: 'mine', until: at, at }).then((taken) => taken.caseId),
    answer: 'mine',
  },
  getCase: { call: (tx, ids) => store.getCase(tx, ids.caseId), answer: null },
  addRun: {
    call: (tx, ids) => store.addRun(tx, { id: 'new', caseId: ids.caseId, releaseId: ids.releaseId, package: 'refunds', workflow: 'refund', state: 'running', startedBy: { kind: 'person', id: 'p' }, input: { inline: 1 }, at }),
    answer: 'refused',
  },
  getRun: { call: (tx, ids) => store.getRun(tx, ids.runId), answer: null },
  listRuns: { call: (tx) => store.listRuns(tx), answer: [] },
  moveRun: { call: (tx, ids) => store.moveRun(tx, ids.runId, { from: ['running'], to: 'canceled', at }), answer: false },
  countOpenRuns: { call: (tx, ids) => store.countOpenRuns(tx, ids.releaseId), answer: 0 },
  startStep: { call: (tx, ids) => store.startStep(tx, { runId: ids.runId, key: 'new', step: 'new', kind: 'agent', at }), answer: 'refused' },
  moveStep: { call: (tx, ids) => store.moveStep(tx, { runId: ids.runId, key: 'read', to: 'waiting' }), answer: false },
  endStep: { call: (tx, ids) => store.endStep(tx, { runId: ids.runId, key: 'read', state: 'done', costMicros: 5, at }), answer: false },
  listSteps: { call: (tx, ids) => store.listSteps(tx, ids.runId), answer: [] },
  // releases.ts
  addRelease: {
    // the same version may be installed in both, with another digest too
    call: (tx) =>
      store.addRelease(tx, { id: 'mine', package: 'refunds', version: '1.0.0', digest: store.sha256('x'), format: 'nexgile.agents/v1', signer: 's', signedAt: at, statement: {}, archive: { digest: store.sha256('y'), size: 1 }, needsConnections: [], installedBy: 'p', installedAt: at }),
    answer: { isAdded: true },
  },
  getRelease: { call: (tx, ids) => store.getRelease(tx, ids.releaseId), answer: null },
  findRelease: { call: (tx) => store.findRelease(tx, 'refunds', '1.0.0'), answer: null },
  listReleases: { call: (tx) => store.listReleases(tx), answer: [] },
  setReleaseState: { call: (tx, ids) => store.setReleaseState(tx, ids.releaseId, 'revoked', 'x'), answer: false },
  deleteRelease: { call: (tx, ids) => store.deleteRelease(tx, ids.otherReleaseId), answer: false },
  getActiveRelease: { call: (tx) => store.getActiveRelease(tx, 'refunds'), answer: null },
  listActiveReleases: { call: (tx) => store.listActiveReleases(tx), answer: [] },
  // attempts.ts and limits.ts
  addAttempt: { call: (tx, ids) => store.addAttempt(tx, attemptIn(ids.runId, 'new')), answer: 'refused' },
  findAttempt: { call: (tx) => store.findAttempt(tx, 'book-refund', 'key of sales'), answer: null },
  findContradictedFailure: { call: (tx) => store.findContradictedFailure(tx, 'book-refund', 'key of sales'), answer: null },
  endLooksAtFailures: { call: (tx) => store.endLooksAtFailures(tx, 'book-refund', 'key of sales'), answer: undefined },
  getAttempt: { call: (tx, ids) => store.getAttempt(tx, ids.attemptId), answer: null },
  lockAttempt: { call: (tx, ids) => store.lockAttempt(tx, ids.attemptId), answer: null },
  markAttemptSent: { call: (tx, ids) => store.markAttemptSent(tx, ids.attemptId, { at, answerBy: at, lateMs: 1 }), answer: null },
  markAttemptLooked: { call: (tx, ids) => store.markAttemptLooked(tx, ids.attemptId, { answerBy: at, keyIsSent: true, looks: 1, lookedAt: at, lookAt: null }), answer: null },
  endAttempt: { call: (tx, ids) => store.endAttempt(tx, { id: ids.attemptId, runId: ids.runId }, { state: 'failed', at, settledBy: 'check', lookAt: null }), answer: null },
  contradictAttempt: { call: (tx, ids) => store.contradictAttempt(tx, ids.attemptId, { kind: 'x' }), answer: null },
  noteAttempt: { call: (tx, ids) => store.noteAttempt(tx, ids.attemptId, 'p', at), answer: false },
  listAttempts: {
    call: async (tx) => {
      const later = new Date(at.getTime() + 86_400_000)
      const all = []
      for (const which of [{ list: 'open' }, { list: 'unknown' }, { list: 'loud' }, { list: 'due', at: later }, { list: 'never_sent', at: later }] as const) all.push(...(await store.listAttempts(tx, which)))
      return all
    },
    answer: [],
  },
  // the same counter is another one in another area, and the attempt is not there
  reserveAmount: {
    call: (tx, ids) => store.reserveAmount(tx, { attemptId: ids.attemptId, counterId: 'counter of sales', limit: 'l', window: 'day:2026-12-04', windowEndsAt: null, currency: 'EUR', amount: '1', max: '10', at }),
    answer: 'refused',
  },
  countReservations: { call: (tx, ids) => store.countReservations(tx, ids.attemptId, 1, at), answer: undefined },
  getCounter: { call: (tx) => store.getCounter(tx, 'counter of sales'), answer: null },
  activateRelease: { call: (tx, ids) => store.activateRelease(tx, { releaseId: ids.otherReleaseId, instead: ids.releaseId, by: 'p', reason: 'r', at }), answer: { isActive: false, activeReleaseId: null } },
}

const attemptIn = (runId: string, id: string): store.NewAttempt => ({ id, runId, caseId: 'c', releaseDigest: 'x', requestKey: 'refund/1', action: 'book-refund', key: 'key of sales', keyFields: ['1'], input: { inline: {} }, inputDigest: 'x', keyIsSent: true, at })

let t: TestStore
let ids: Ids
let owner: SQL
beforeAll(async () => {
  t = await createTestStore()
  owner = new SQL(t.ownerUrl, { max: 1 })
  const releaseId = await addTestRelease(t.store, 'sales')
  const otherReleaseId = await addTestRelease(t.store, 'sales', '2.0.0')
  const runId = await addTestRun(t.store, 'sales', { releaseId })
  const caseId = await t.store.inArea('sales', async (tx) => {
    await store.startStep(tx, { runId, key: 'read', step: 'read', kind: 'agent', at })
    await store.activateRelease(tx, { releaseId, instead: null, by: 'p', reason: 'the first one', at })
    await store.addAttempt(tx, attemptIn(runId, 'attempt'))
    await store.reserveAmount(tx, { attemptId: 'attempt', counterId: 'counter of sales', limit: 'l', window: 'day:2026-12-04', windowEndsAt: null, currency: 'EUR', amount: '5', max: '10', at })
    await store.markAttemptSent(tx, 'attempt', { at, answerBy: at, lateMs: 1 })
    await store.contradictAttempt(tx, 'attempt', { kind: 'more_than_once' })
    return (await store.getRun(tx, runId))!.caseId
  })
  ids = { releaseId, otherReleaseId, runId, caseId, attemptId: 'attempt' }
})
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})

/** Every row of `sales`, in every table. */
async function rowsOfSales(): Promise<Record<string, unknown>> {
  const tables = (await owner`select c.relname as name from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'area_id' where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace order by 1`) as Array<{ name: string }>
  const all: Record<string, unknown> = {}
  for (const { name } of tables) all[name] = await owner.unsafe(`select to_jsonb(x)::text as row from "${name}" x where area_id = 'sales' order by 1`)
  return all
}

describe('no function reaches a row of another area', () => {
  test('every function of the store has a line here', () => {
    const functions = Object.keys(store).filter((name) => !NO_QUERY.includes(name))
    expect(functions.sort()).toEqual([...Object.keys(ATTEMPTS), ...Object.keys(OVER_ALL_AREAS)].sort())
  })

  for (const [name, { call, answer }] of Object.entries(ATTEMPTS)) {
    test(name, async () => {
      const before = await rowsOfSales()
      class Undo extends Error {}
      let got: unknown
      await t.store
        .inArea('finance', async (tx) => {
          got = await call(tx, ids)
          throw new Undo()
        })
        .catch((err: unknown) => {
          if (!(err instanceof Undo)) got = err instanceof store.StoreError ? err.code : err
        })
      expect(got).toEqual(answer)
      // and once more so that what it writes stays: the rows of the other area are the same
      await t.store.inArea('finance', (tx) => call(tx, ids)).catch(() => {})
      expect(await rowsOfSales()).toEqual(before)
      for (const table of ['active_releases', 'run_steps', 'runs', 'cases', 'releases']) await owner.unsafe(`delete from ${table} where area_id = 'finance'`)
    })
  }

  test('the calls above are real: in their own area the same ids are found', async () => {
    await t.store.inArea('sales', async (tx) => {
      expect((await store.getRun(tx, ids.runId))?.id).toBe(ids.runId)
      expect((await store.getRelease(tx, ids.releaseId))?.id).toBe(ids.releaseId)
      expect(await store.listSteps(tx, ids.runId)).toHaveLength(1)
      expect(await store.listReleases(tx)).toHaveLength(2)
      expect((await store.findAttempt(tx, 'book-refund', 'key of sales'))?.id).toBe(ids.attemptId)
      expect(await store.listAttempts(tx, { list: 'loud' })).toHaveLength(1)
      expect((await store.getCounter(tx, 'counter of sales'))?.reserved).toBe('5')
    })
  })

  test('PostgreSQL holds it, not only our conditions: a query without an area finds nothing', async () => {
    const count = async (area: string | null) =>
      owner.begin(async (tx) => {
        await tx`select set_config('role', ${store.PROGRAM_ROLE}, true)`
        if (area !== null) await tx`select set_config('agent_runtime.area_id', ${area}, true)`
        const [row] = await tx`select (select count(*)::int from runs) as runs, (select count(*)::int from areas) as areas`
        return row
      })
    expect(await count(null)).toEqual({ runs: 0, areas: 0 })
    expect(await count('')).toEqual({ runs: 0, areas: 0 })
    expect(await count('finance')).toEqual({ runs: 0, areas: 1 })
    expect(await count('sales')).toEqual({ runs: 1, areas: 1 })
    // writing into another area
    const insert = owner.begin(async (tx) => {
      await tx`select set_config('role', ${store.PROGRAM_ROLE}, true), set_config('agent_runtime.area_id', 'finance', true)`
      await tx`insert into connections (area_id, name, kind, changed_by, changed_at) values ('sales', 'x', 'openapi', 'p', now())`
    })
    expect(insert).rejects.toThrow('row-level security')
    await insert.catch(() => {})
  })

  test('an id of an area is a plain word, so that no area is all of them', async () => {
    for (const area of ['*', '', 'Finance', 'a b', '../x', "x' or '1'='1", 'x'.repeat(64)]) expect(t.store.inArea(area, (tx) => store.getArea(tx))).rejects.toThrow('id of an area')
    expect(await t.store.inArea('nowhere', (tx) => store.getArea(tx))).toBeNull()
  })
})

describe('no query is made from a text', () => {
  const files = [...new Glob('*.ts').scanSync(FOLDER)].sort()

  test('the store sends only templates, and nobody outside gets the tag', () => {
    expect(files).toContain('runs.ts')
    for (const file of files) {
      const text = readFileSync(join(FOLDER, file), 'utf8')
      expect([file, /\.unsafe\(|\.file\(\s*['"`]|\bsql\s*\(\s*['"`]/.test(text)]).toEqual([file, false])
    }
    expect(Object.keys(store)).not.toContain('sqlOf')
    // the rest of the Runtime uses the functions of the store: `internal.ts` has one kind of reader
    const readers = [...new Glob('**/*.ts').scanSync(join(FOLDER, '..'))].map((file) => file.replaceAll('\\', '/')).filter((file) => /['"][^'"]*store\/internal(?:\.ts)?['"]/.test(readFileSync(join(FOLDER, '..', file), 'utf8')))
    expect(readers).toEqual([])
  })

  test('every function takes the transaction of its area first', () => {
    for (const file of files.filter((name) => !['index.ts', 'open.ts', 'internal.ts', 'errors.ts', 'objects.ts', 'values.ts'].includes(name))) {
      const text = readFileSync(join(FOLDER, file), 'utf8')
      const heads = [...text.matchAll(/^export (?:async )?function (\w+)(?:<[^(]*>)?\(\s*([^),]*)/gm)]
      expect([file, heads.length > 0]).toEqual([file, true])
      for (const [, name, first] of heads) expect([file, name, first]).toEqual([file, name!, file === 'admin.ts' ? 'tx: AdminTx' : 'tx: AreaTx'])
    }
  })

  test('a value stays a value, whatever it holds', async () => {
    const nasty = `x'; drop table runs; -- "$1" \\ ${'$'}{1}`
    const found = await t.store.inArea('sales', async (tx) => {
      await store.takeCase(tx, { package: nasty, workflow: nasty, key: nasty, caseId: 'nasty', runId: nasty, until: at, at })
      return [await store.getCase(tx, 'nasty'), await store.listRuns(tx, { package: nasty })]
    })
    expect(found).toEqual([{ id: 'nasty', package: nasty, workflow: nasty, key: nasty, runId: nasty, keyUntil: at, createdAt: at }, []])
  })
})
