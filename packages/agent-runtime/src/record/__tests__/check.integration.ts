/** The checks of the record (RTM-8): what a superuser of the database changes is found, by run and number. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunScope } from '../../contracts/index.ts'
import { type AreaEventRow, beginRecoveries, destroyCaseKey, FolderObjects, followAreaEvents, listRecordLists, listRunEvents, markRecoveryTold, openAfterRestore, type RunEventRow, startStep } from '../../store/index.ts'
import { addAreaEvent } from '../area-record.ts'
import { areaEventDigest, digestOf, jsonDigest, runEventDigest } from '../digest.ts'
import { RecordLists } from '../lists.ts'
import { createRecordSigner, createRecordVerifier } from '../signing.ts'
import { type CheckOptions, verifyArea, verifyRecord } from '../verify.ts'
import { finished, type RecordWorld, recordWorld, step } from './db.ts'

const signer = createRecordSigner(new Uint8Array(32).fill(3))
const verifier = createRecordVerifier([signer.publicKey])

let w: RecordWorld
let folder: string
let copies: FolderObjects
let lists: RecordLists
let options: CheckOptions
/** Each test has a database of its own: it breaks it. */
beforeEach(async () => {
  w = await recordWorld({ connections: 5 })
  folder = await mkdtemp(join(tmpdir(), 'nexgile-lists-'))
  copies = new FolderObjects(folder)
  lists = new RecordLists({ store: w.t.store, clock: w.clock, signer, copies })
  options = { store: w.t.store, verifier, copies }
})
afterEach(async () => {
  await w.drop()
  await rm(folder, { recursive: true, force: true })
})

/** A run with six events: three steps, each with personal data in its end. */
async function runWithEvents(count = 6): Promise<RunScope> {
  const scope = await w.newRun()
  for (let i = 1; i <= count; i++) await w.record.append(i % 2 ? step(scope, `s${i}`) : finished(scope, `s${i}`, `text ${i} of Ada Example`))
  return scope
}
const sign = async (area = 'finance') => {
  const result = await lists.sign(area)
  await lists.copy(area)
  return result
}
const check = async (scope: RunScope) => (await verifyRecord(options, scope)).problem
const eventsOf = (scope: RunScope): Promise<RunEventRow[]> => w.t.store.inArea(scope.areaId, (tx) => listRunEvents(tx, scope.runId, { limit: 1000 }))

/** What somebody does who has every right in the database and knows how a digest is made: writes the chain again from `number` on. */
async function rewrite(scope: RunScope, number: number, change: (row: RunEventRow) => void): Promise<void> {
  const rows = await eventsOf(scope)
  let previous = rows[number - 2]?.digest ?? null
  for (const row of rows.slice(number - 1)) {
    if (row.number === number) change(row)
    row.previousDigest = previous
    const details = (row.details as { inline: never }).inline
    row.digest = runEventDigest({ ...scope, ...row, detailsDigest: jsonDigest(details), privateDigest: row.private ? digestOf(row.private) : null })
    await w.sql`update run_events set details = ${JSON.stringify(details)}::text::jsonb, previous_digest = ${previous}, digest = ${row.digest} where run_id = ${scope.runId} and number = ${row.number}`
    previous = row.digest
  }
  await w.sql`update runs set event_digest = ${previous} where id = ${scope.runId}`
}

describe('the check', () => {
  test('passes for a record that nobody touched, before and after a list, and says how much no list covers', async () => {
    const scope = await runWithEvents()
    expect(await verifyRecord(options, scope)).toEqual({ events: 6, notListed: 6, isDeleted: false, problem: null })
    expect(await sign()).toEqual({ lists: [1], problems: [] })
    expect(await verifyRecord(options, scope)).toEqual({ events: 6, notListed: 0, isDeleted: false, problem: null })
    await w.record.append(step(scope, 'more'))
    expect(await verifyRecord(options, scope)).toEqual({ events: 7, notListed: 1, isDeleted: false, problem: null })
    await w.newRun()
    await w.t.store.inArea('finance', (tx) => addAreaEvent(tx, w.clock, { type: 'stop.set', v: 1, actor: { kind: 'person', id: 'p' }, details: { apiKey: 'abc', reason: 'x' } }))
    expect(await verifyArea(options, 'finance')).toEqual({ runs: 2, deletedRuns: 0, events: 7, areaEvents: 1, lists: 1, lostLists: [], notListed: 1, problems: [] })
    expect((await w.sql`select details from area_events`)[0].details).toEqual({ apiKey: '[REDACTED]', reason: 'x' })
  })

  const tampering: Array<[string, (scope: RunScope) => Promise<unknown>, { code: string; number: number }]> = [
    ['the details of an event are changed', (s) => w.sql`update run_events set details = jsonb_set(details, '{step}', '"other"') where run_id = ${s.runId} and number = 3`, { code: 'changed', number: 3 }],
    ['the actor is changed', (s) => w.sql`update run_events set actor_id = 'somebody' where run_id = ${s.runId} and number = 1`, { code: 'changed', number: 1 }],
    ['the time is changed', (s) => w.sql`update run_events set at = at + interval '1 second' where run_id = ${s.runId} and number = 6`, { code: 'changed', number: 6 }],
    ['the release is changed', (s) => w.sql`update run_events set release_digest = 'x' where run_id = ${s.runId} and number = 2`, { code: 'changed', number: 2 }],
    ['the personal data is exchanged', (s) => w.sql`update run_events set private = (select private from run_events where run_id = ${s.runId} and number = 2) where run_id = ${s.runId} and number = 4`, { code: 'changed', number: 4 }],
    ['the personal data is taken away', (s) => w.sql`update run_events set private = null where run_id = ${s.runId} and number = 4`, { code: 'changed', number: 4 }],
    ['the case of the run is changed', async (s) => w.sql`update runs set case_id = ${(await w.newRun()).caseId} where id = ${s.runId}`, { code: 'changed', number: 1 }],
    ['an event in the middle is deleted', (s) => w.sql`delete from run_events where run_id = ${s.runId} and number = 3`, { code: 'missing', number: 3 }],
    ['the first event is deleted', (s) => w.sql`delete from run_events where run_id = ${s.runId} and number = 1`, { code: 'missing', number: 1 }],
    ['the last event is deleted', (s) => w.sql`delete from run_events where run_id = ${s.runId} and number = 6`, { code: 'missing', number: 6 }],
    ['every event is deleted', (s) => w.sql`delete from run_events where run_id = ${s.runId}`, { code: 'missing', number: 1 }],
    [
      'an event is deleted and the later ones move up',
      async (s) => {
        await w.sql`delete from run_events where run_id = ${s.runId} and number = 3`
        for (const n of [4, 5, 6]) await w.sql`update run_events set number = ${n - 1} where run_id = ${s.runId} and number = ${n}`
        await w.sql`update runs set event_count = 5 where id = ${s.runId}`
      },
      { code: 'changed', number: 3 },
    ],
    [
      'an event is put in between',
      async (s) => {
        for (const n of [6, 5, 4]) await w.sql`update run_events set number = ${n + 1} where run_id = ${s.runId} and number = ${n}`
        await w.sql`insert into run_events (area_id, run_id, number, key, at, type, v, actor_kind, actor_id, release_digest, details, previous_digest, digest)
          select area_id, run_id, 4, 'forged', at, type, v, actor_kind, actor_id, release_digest, details, digest, digest from run_events where run_id = ${s.runId} and number = 3`
        await w.sql`update runs set event_count = 7 where id = ${s.runId}`
      },
      { code: 'changed', number: 4 },
    ],
    [
      'an event is put at the end',
      (s) => w.sql`insert into run_events (area_id, run_id, number, key, at, type, v, actor_kind, actor_id, release_digest, details, previous_digest, digest)
        select area_id, run_id, 7, 'forged', at, type, v, actor_kind, actor_id, release_digest, details, digest, digest from run_events where run_id = ${s.runId} and number = 6`,
      { code: 'added', number: 7 },
    ],
    [
      'one event gets a new digest that fits to it',
      async (s) => {
        const row = (await eventsOf(s))[2]!
        const details = { ...(row.details as { inline: object }).inline, step: 'other' }
        const digest = runEventDigest({ ...s, ...row, detailsDigest: jsonDigest(details as never), privateDigest: null })
        await w.sql`update run_events set details = ${JSON.stringify(details)}::text::jsonb, digest = ${digest} where run_id = ${s.runId} and number = 3`
      },
      { code: 'changed', number: 3 },
    ],
    ['the end in the run is changed', (s) => w.sql`update runs set event_digest = ${'f'.repeat(64)} where id = ${s.runId}`, { code: 'changed', number: 6 }],
  ]
  for (const [what, tamper, found] of tampering) {
    test(`finds it when ${what}`, async () => {
      const [other, scope] = [await runWithEvents(2), await runWithEvents()]
      await tamper(scope)
      const problem = await check(scope)
      expect(problem).toMatchObject({ ...found, runId: scope.runId, areaId: 'finance' })
      expect(problem!.message).toStartWith(`Run ${scope.runId}, event ${found.number}: `)
      // the area says the same, and nothing of the run that nobody touched
      expect((await verifyArea(options, 'finance')).problems).toEqual([problem!])
      expect(await check(other)).toBeNull()
    })
  }

  test('after the key of a case is destroyed and its large texts are gone, it still passes', async () => {
    const scope = await runWithEvents()
    await w.record.append(finished(scope, 'large', 'Ada Example '.repeat(100_000)))
    await sign()
    const file = join(w.t.folder, 'finance', 'runs', scope.runId)
    expect(await readdir(file)).toHaveLength(1)
    await rm(file, { recursive: true })
    // as long as the key is there, somebody has lost what can still be read
    expect(await check(scope)).toMatchObject({ code: 'bytes_lost', number: 7 })
    await w.t.store.inArea('finance', (tx) => destroyCaseKey(tx, scope.caseId, w.clock.now()))
    expect(await check(scope)).toBeNull()
    expect((await verifyArea(options, 'finance')).problems).toEqual([])
    expect(JSON.stringify(await w.record.read({ ...scope, after: 0, limit: 100 }))).not.toContain('Ada Example')
  })
})

describe('the signed lists', () => {
  test('one is made when something changed, and none when nothing did', async () => {
    const [one, two] = [await runWithEvents(), await runWithEvents(3)]
    expect(await sign()).toEqual({ lists: [1], problems: [] })
    expect(await sign()).toEqual({ lists: [], problems: [] })
    await w.record.append(step(one, 'more'))
    expect(await sign()).toEqual({ lists: [2], problems: [] })
    const named = await w.sql`select list_number, run_id, event_number from record_list_runs order by 1, 3`
    expect(named.map((row: { list_number: number; run_id: string; event_number: number }) => [row.list_number, row.run_id, row.event_number])).toEqual([[1, two.runId, 3], [1, one.runId, 6], [2, one.runId, 7]])
    expect(await sign('sales')).toEqual({ lists: [], problems: [] })
    expect((await readdir(join(folder, 'finance', 'record-lists'))).sort()).toEqual(['00000001.json', '00000002.json'])
    expect(await lists.copy('finance')).toBe(0)
  })

  test('find what the chain alone cannot: a run that was written again with right digests', async () => {
    const scope = await runWithEvents()
    await rewrite(scope, 3, () => {})
    expect(await check(scope)).toBeNull()
    await sign()
    await w.record.append(step(scope, 'more'))
    await rewrite(scope, 3, (row) => {
      ;(row.details as { inline: { step: string } }).inline.step = 'other'
    })
    const problem = await check(scope)
    expect(problem).toMatchObject({ code: 'not_as_listed', number: 6, runId: scope.runId })
    expect(problem!.message).toContain('the signed list 1 names another one')
    // and it is not signed again
    expect(await sign()).toMatchObject({ lists: [], problems: [{ code: 'changed', runId: scope.runId, number: 6 }] })
  })

  test('find it in the check of one run too when the run was taken from a list and written again', async () => {
    const [scope, other, never] = [await runWithEvents(), await runWithEvents(2), await runWithEvents(1)]
    await sign()
    const one = (await w.t.store.inArea('finance', (tx) => listRecordLists(tx)))[0]!
    await rewrite(scope, 3, (row) => {
      ;(row.details as { inline: { step: string } }).inline.step = 'other'
    })
    await w.sql`delete from record_list_runs where run_id = ${scope.runId}`
    await w.sql`update runs set listed_count = 0 where id = ${scope.runId}`
    const found = { code: 'list_changed', runId: null, number: 1, message: 'Area finance, signed list 1: it was signed with 3 runs and has 2 now. Nobody can say whether this run was one of them.' } as const
    expect(await verifyRecord(options, scope)).toMatchObject({ events: 6, notListed: 6, problem: found })
    // the next list has the run again, with its new events
    expect((await sign()).lists).toEqual([2])
    expect(await verifyRecord(options, scope)).toMatchObject({ events: 6, notListed: 0, problem: found })
    // for another run it cannot be said either, and a run that is on the list as it was signed finds that first
    expect(await check(never)).toMatchObject({ code: 'list_changed', number: 1 })
    // with the number of the list changed too, only the check of the area makes its digest again
    await w.sql`update record_lists set run_count = 2 where number = 1`
    expect(await check(scope)).toBeNull()
    expect((await verifyArea(options, 'finance')).problems).toMatchObject([{ code: 'list_changed', number: 1 }])
    // and a list that fits to its runs is not the one that the next list names
    await w.sql`update record_lists set digest = ${'0'.repeat(64)} where number = 1`
    expect(await check(scope)).toMatchObject({ code: 'list_changed', number: 1, message: expect.stringContaining('the list after it names another one') })
    await w.sql`update record_lists set run_count = 3, digest = ${one.digest} where number = 1`
    expect((await check(scope))!.message).toContain('it was signed with 3 runs')

    // the whole list is gone: from the middle, and then from the end
    await w.sql`delete from record_list_runs where list_number = 1`
    await w.sql`delete from record_lists where number = 1`
    expect(await check(other)).toMatchObject({ code: 'list_missing', number: 1, message: expect.stringContaining('nobody can say whether this run was on it') })
    await w.sql`delete from record_list_runs`
    await w.sql`delete from record_lists`
    expect(await check(other)).toMatchObject({ code: 'list_missing', number: 1, message: expect.stringContaining('the other place has a copy') })
    expect((await verifyRecord({ ...options, copies: undefined }, other)).problem).toBeNull()
  })

  test('find events that were cut off at the end, and a run that was taken away', async () => {
    const [scope, gone] = [await runWithEvents(), await runWithEvents(2)]
    await sign()
    const rows = await eventsOf(scope)
    await w.sql`delete from run_events where run_id = ${scope.runId} and number > 4`
    await w.sql`update runs set event_count = 4, event_digest = ${rows[3]!.digest} where id = ${scope.runId}`
    expect(await check(scope)).toMatchObject({ code: 'missing', number: 5 })
    await w.sql`delete from run_events where run_id = ${gone.runId}`
    await w.sql`delete from run_facts where run_id = ${gone.runId}`
    await w.sql`delete from runs where id = ${gone.runId}`
    expect(await check(gone)).toMatchObject({ code: 'run_missing', message: expect.stringContaining('signed list 1 with 2 events') })
    expect((await verifyArea(options, 'finance')).problems.map((p) => [p.code, p.runId])).toEqual([['run_missing', gone.runId], ['missing', scope.runId]])
  })

  test('are themselves held by the signature and by the copy', async () => {
    const scope = await runWithEvents()
    await sign()
    await w.record.append(step(scope, 'more'))
    await sign()
    await w.record.append(step(scope, 'and more'))
    await sign()
    const codes = async () => (await verifyArea(options, 'finance')).problems.map((p) => [p.code, p.number])
    expect(await codes()).toEqual([])
    const broken = async (harm: () => Promise<unknown>, repair: () => Promise<unknown>) => {
      await harm()
      const found = await codes()
      await repair()
      expect(await codes()).toEqual([])
      return found
    }
    const one = (await w.t.store.inArea('finance', (tx) => listRecordLists(tx)))[0]!
    expect(await broken(() => w.sql`update record_lists set at = at + interval '1 hour' where number = 1`, () => w.sql`update record_lists set at = ${one.at} where number = 1`)).toEqual([['list_changed', 1]])
    expect(await broken(() => w.sql`update record_list_runs set event_number = 5 where list_number = 1`, () => w.sql`update record_list_runs set event_number = 6 where list_number = 1`)).toEqual([['list_changed', 1]])
    expect(await broken(() => w.sql`update record_lists set signature = ${new Uint8Array(64)} where number = 1`, () => w.sql`update record_lists set signature = ${one.signature} where number = 1`)).toEqual([['list_not_signed', 1]])
    // signed again by somebody else
    const stranger = createRecordSigner(new Uint8Array(32).fill(9))
    expect(await broken(() => w.sql`update record_lists set key_id = ${stranger.keyId}, signature = ${stranger.sign(`nexgile.record-list/1 ${one.digest}`)} where number = 1`, () => w.sql`update record_lists set key_id = ${one.keyId}, signature = ${one.signature} where number = 1`)).toEqual([['key_unknown', 1]])
    // the newest list taken away: only the copy knows it
    await w.sql`delete from record_list_runs where list_number = 3`
    await w.sql`delete from record_lists where number = 3`
    expect(await codes()).toEqual([['list_missing', 3]])
    // the one in the middle
    await w.sql`delete from record_list_runs where list_number = 1`
    await w.sql`delete from record_lists where number = 1`
    expect((await codes())[0]).toEqual(['list_missing', 1])
  })

  test('hold the record of the area too', async () => {
    const add = (type: string) => w.t.store.inArea('finance', (tx) => addAreaEvent(tx, w.clock, { type, v: 1, actor: { kind: 'system' }, details: { n: 1 } }))
    for (const type of ['release.activated', 'role.given', 'stop.set']) await add(type)
    expect(await sign()).toEqual({ lists: [1], problems: [] })
    const codes = async () => (await verifyArea(options, 'finance')).problems.map((p) => [p.code, p.number, p.message.split(':')[0]])
    expect(await codes()).toEqual([])
    const rows: AreaEventRow[] = await w.t.store.inArea('finance', (tx) => followAreaEvents(tx, { after: 0 }))
    await w.sql`update area_events set actor_kind = 'person', actor_id = 'somebody' where number = 2`
    expect(await codes()).toEqual([['changed', 2, 'Area finance, event 2']])
    expect((await sign()).lists).toEqual([])
    // with right digests from there on
    let previous = rows[0]!.digest
    for (const row of rows.slice(1)) {
      const actor = row.number === 2 ? { kind: 'person', id: 'somebody' } : row.actor
      const digest = areaEventDigest({ areaId: 'finance', ...row, actor, previousDigest: previous })
      await w.sql`update area_events set previous_digest = ${previous}, digest = ${digest} where number = ${row.number}`
      previous = digest
    }
    await w.sql`update areas set event_digest = ${previous} where id = 'finance'`
    expect(await codes()).toEqual([['not_as_listed', 3, 'Area finance, event 3']])
    await w.sql`delete from area_events where number = 3`
    expect(await codes()).toEqual([['missing', 3, 'Area finance, event 3']])
  })

  test('a wrong event is not signed, and the other runs are', async () => {
    const [bad, good] = [await runWithEvents(), await runWithEvents(2)]
    await w.sql`update run_events set actor_id = 'x' where run_id = ${bad.runId} and number = 2`
    const { lists: made, problems } = await sign()
    expect([made, problems.map((p) => [p.runId, p.number])]).toEqual([[1], [[bad.runId, 2]]])
    expect(await verifyRecord(options, good)).toMatchObject({ notListed: 0, problem: null })
  })

  test('three programs that sign at the same moment, while runs go on, leave one chain of lists', async () => {
    const scopes = await Promise.all(Array.from({ length: 10 }, () => runWithEvents(2)))
    let isDone = false
    const writing = Promise.all(scopes.map(async (scope) => {
      for (let i = 0; i < 20; i++) await w.record.append(step(scope, `later-${i}`))
    })).then(() => {
      isDone = true
    })
    const problems: unknown[] = []
    while (!isDone) for (const result of await Promise.all([lists.sign('finance'), lists.sign('finance'), lists.sign('finance')])) problems.push(...result.problems)
    await writing
    await sign()
    expect(problems).toEqual([])
    const result = await verifyArea(options, 'finance')
    expect(result).toMatchObject({ runs: 10, events: 220, notListed: 0, problems: [] })
    expect(result.lists).toBeGreaterThan(1)
  }, 60_000)

  test('a failed copy is made up for by the next one, in the order of the numbers', async () => {
    const scope = await runWithEvents(2)
    for (let i = 0; i < 3; i++) {
      await w.record.append(step(scope, `more-${i}`))
      await lists.sign('finance')
    }
    let calls = 0
    const failing = new RecordLists({ store: w.t.store, clock: w.clock, signer, copies: { kind: 'folder', get: (key) => copies.get(key), check: async () => {}, delete: async () => {}, deleteUnder: async () => 0, put: (key, bytes) => (++calls === 2 ? Promise.reject(new Error('no space')) : copies.put(key, bytes)) } })
    await expect(failing.copy('finance')).rejects.toThrow('no space')
    expect((await verifyArea(options, 'finance')).problems.map((p) => [p.code, p.number])).toEqual([['copy_missing', 2], ['copy_missing', 3]])
    expect(await lists.copy('finance')).toBe(2)
    expect((await verifyArea(options, 'finance')).problems).toEqual([])
  })

  test('after a restore, the lists that only the other place has keep their numbers, and the check names them', async () => {
    const scope = await runWithEvents(2)
    await sign()
    // what a backup does not have: two more lists, of which the other place has the copies
    await w.record.append(step(scope, 'lost-1'))
    await sign()
    await w.record.append(step(scope, 'lost-2'))
    await sign()
    const lost = [2, 3].map((number) => join(folder, 'finance', 'record-lists', `${String(number).padStart(8, '0')}.json`))
    const before = await Promise.all(lost.map((path) => Bun.file(path).text()))
    await w.sql`delete from run_events where run_id = ${scope.runId} and number > 2`
    await w.sql`update runs set event_count = 2, listed_count = 2, event_digest = (select digest from run_events where run_id = ${scope.runId} and number = 2) where id = ${scope.runId}`
    await w.sql`delete from record_list_runs where list_number > 1`
    await w.sql`delete from record_lists where number > 1`
    expect((await verifyArea(options, 'finance')).problems).toMatchObject([{ code: 'list_missing', number: 2 }])
    expect(await lists.lost('finance')).toEqual({ from: 2, to: 3 })
    expect(await new RecordLists({ store: w.t.store, clock: w.clock, signer }).lost('finance')).toBeNull()

    const { t: { store }, clock } = w
    await store.asAdministrator((tx) => beginRecoveries(tx, { id: 'restore', why: 'older', at: clock.now(), backTo: null }))
    await w.record.append(step(scope, 'after'))
    // the numbers that are taken are not known yet: nothing is signed with one of them
    expect(await sign()).toEqual({ lists: [], problems: [] })
    await store.inArea('finance', async (tx) => markRecoveryTold(tx, { at: clock.now(), lists: { from: 2, to: 3 } }))
    expect(await verifyArea(options, 'finance')).toMatchObject({ lists: 1, lostLists: [{ from: 2, to: 3 }], problems: [] })
    expect((await verifyRecord(options, scope)).problem).toBeNull()
    expect(await sign()).toEqual({ lists: [4], problems: [] })
    await w.record.append(step(scope, 'later'))
    expect(await sign()).toEqual({ lists: [5], problems: [] })
    expect(await verifyArea(options, 'finance')).toMatchObject({ lists: 3, lostLists: [{ from: 2, to: 3, at: clock.now() }], problems: [] })
    expect(await Promise.all(lost.map((path) => Bun.file(path).text()))).toEqual(before)
    expect((await verifyRecord(options, scope)).problem).toBeNull()
    // a list that somebody takes away beside them is still found
    const [taken, ...itsRuns] = [...(await w.sql`select to_jsonb(l)::text as row from record_lists l where number = 4`), ...(await w.sql`select to_jsonb(l)::text as row from record_list_runs l where list_number = 4`)] as Array<{ row: string }>
    await w.sql`delete from record_list_runs where list_number = 4`
    await w.sql`delete from record_lists where number = 4`
    expect((await verifyArea(options, 'finance')).problems).toMatchObject([{ code: 'list_missing', number: 4 }])
    expect((await verifyRecord(options, scope)).problem).toMatchObject({ code: 'list_missing', number: 4 })
    await w.sql`insert into record_lists select * from jsonb_populate_record(null::record_lists, ${taken!.row}::text::jsonb)`
    for (const { row } of itsRuns) await w.sql`insert into record_list_runs select * from jsonb_populate_record(null::record_list_runs, ${row}::text::jsonb)`

    // a second restore, to a moment before all of these lists
    await store.inArea('finance', (tx) => openAfterRestore(tx, 'restore', { by: 'person-1', reason: 'Compared.', at: clock.now(), lookUntil: clock.now() }))
    await w.sql`delete from record_list_runs where list_number > 1`
    await w.sql`delete from record_lists where number > 1`
    await w.sql`update runs set listed_count = 2 where id = ${scope.runId}`
    const more = await lists.lost('finance')
    expect(more).toEqual({ from: 2, to: 5 })
    await store.asAdministrator((tx) => beginRecoveries(tx, { id: 'restore-2', why: 'older', at: clock.now(), backTo: null }))
    await store.inArea('finance', async (tx) => markRecoveryTold(tx, { at: clock.now(), lists: more }))
    expect(await sign()).toEqual({ lists: [6], problems: [] })
    expect((await verifyArea(options, 'finance')).problems).toEqual([])
    expect((await verifyRecord(options, scope)).problem).toBeNull()
  })

  test('the copy can be checked with the public key alone', async () => {
    const scope = await runWithEvents(2)
    await sign()
    const file = JSON.parse(await Bun.file(join(folder, 'finance', 'record-lists', '00000001.json')).text()) as { list: { runs: unknown[] }; digest: string; key: string; signature: string }
    const digest = (await eventsOf(scope)).at(-1)!.digest
    expect(file.list.runs).toEqual([[scope.runId, 2, digest]])
    expect(jsonDigest(file.list as never)).toBe(file.digest)
    const signed = { keyId: file.key, text: `nexgile.record-list/1 ${file.digest}`, signature: Buffer.from(file.signature, 'base64') }
    expect(verifier.check(signed)).toBe('right')
    expect(verifier.check({ ...signed, text: `nexgile.record-list/1 ${'0'.repeat(64)}` })).toBe('wrong')
    expect(createRecordVerifier([]).check(signed)).toBe('unknown_key')
    expect(() => createRecordSigner(new Uint8Array(31))).toThrow('32 bytes')
  })
})
