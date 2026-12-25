/**
 * What this version makes of a record in which a newer one wrote (#1533): somebody updated the program and went back, or both run side by side.
 * Nobody changed anything, so nothing may say so. What this version cannot check it does not call right either, and it hides nothing that is wrong.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { RunScope } from '../../contracts/index.ts'
import { addAreaEvent } from '../area-record.ts'
import { deletePersonalData } from '../deletion.ts'
import { exportRecords } from '../export.ts'
import { keepRecords } from '../keeper.ts'
import { RecordLists } from '../lists.ts'
import { createRecordSigner, createRecordVerifier } from '../signing.ts'
import { type NewerVersion, newerVersion } from '../testing/index.ts'
import { type CheckOptions, verifyArea, verifyRecord } from '../verify.ts'
import { EVENT_COLUMNS } from '../../store/index.ts'
import { finished, type RecordWorld, recordWorld, step } from './db.ts'

const signer = createRecordSigner(new Uint8Array(32).fill(3))
let w: RecordWorld
let newer: NewerVersion
let lists: RecordLists
let options: CheckOptions
beforeEach(async () => {
  w = await recordWorld({ connections: 5 })
  newer = await newerVersion({ store: w.t.store, sql: w.sql, keys: w.keys, clock: w.clock })
  lists = new RecordLists({ store: w.t.store, clock: w.clock, signer })
  options = { store: w.t.store, verifier: createRecordVerifier([signer.publicKey]) }
})
afterEach(() => w?.drop())

const NEW_TYPE = { type: 'weather.asked', v: 1, fields: { step: 'read', town: 'Exampletown' } }
const NEW_FORM = { type: 'step.finished', v: 9, fields: { step: 'read', result: 'done', problem: { code: 'made_up' } }, personal: { output: 'for Ada Example', 'problem.message': 'Ada Example asked twice.' } }
const APPROVAL = '01a2ae6a-52f6-708a-a3ca-e85d756e9c4d'

const check = async (scope: RunScope) => (await verifyRecord(options, scope)).problem
const inArea = async () => (await verifyArea(options, 'finance')).problems.map(({ code, runId, number }) => [code, runId, number])
const read = (scope: RunScope) => w.record.read({ ...scope, after: 0, limit: 100 })
const exported = async (more: Partial<Parameters<typeof exportRecords>[0]> = { keys: w.keys }) => {
  const lines: Array<Record<string, any>> = []
  await exportRecords({ store: w.t.store, ...more }, { areaId: 'finance' }, (line) => void lines.push(JSON.parse(line)))
  return lines
}

test('the columns are those of the tables: whoever adds one says here whether it is in the digest', async () => {
  const rows = (await w.sql`select table_name as name, string_agg(column_name, ',' order by column_name) as columns from information_schema.columns
    where table_name in ('run_events', 'area_events') and column_name <> 'more' group by 1`) as Array<{ name: keyof typeof EVENT_COLUMNS; columns: string }>
  expect(rows.map(({ name, columns }) => [name, columns]).sort()).toEqual(Object.entries(EVENT_COLUMNS).map(([name, columns]) => [name, columns.split(',').sort().join(',')]).sort())
})

describe('an event of a form that this version does not know', () => {
  test('is read as one of a newer version, with everything that it has, and the others as always', async () => {
    const scope = await w.newRun()
    // also as the first event of the run
    await newer.write(scope, NEW_TYPE)
    await w.record.append(step(scope, 'read'))
    await newer.write(scope, NEW_FORM)
    await w.record.append(finished(scope, 'read', 'x'))
    const events = await read(scope)
    expect(events.map(({ number, event }) => [number, event.type])).toEqual([[1, 'newer'], [2, 'step.started'], [3, 'newer'], [4, 'step.finished']])
    expect(events[0]!.event).toEqual({ type: 'newer', v: 0, wrote: { type: 'weather.asked', v: 1 }, fields: { step: 'read', town: 'Exampletown' }, personal: null })
    expect(events[2]).toMatchObject({ actor: { kind: 'agent', id: 'refund-agent' }, at: w.clock.now().toISOString() })
    expect(events[2]!.event).toEqual({
      type: 'newer', v: 0, wrote: { type: 'step.finished', v: 9 }, fields: { step: 'read', result: 'done', problem: { code: 'made_up' } },
      personal: { output: 'for Ada Example', 'problem.message': 'Ada Example asked twice.' },
    })
    expect(events.map(({ personalDataDeleted }) => personalDataDeleted)).toEqual([undefined, undefined, undefined, undefined])
  })

  test('is right in the check, is signed, and goes on the next list with what comes after it', async () => {
    const scope = await w.newRun()
    await newer.write(scope, NEW_TYPE)
    await newer.write(scope, NEW_FORM)
    await w.record.append(step(scope, 'read'))
    expect(await check(scope)).toBeNull()
    expect(await lists.sign('finance')).toEqual({ lists: [1], problems: [] })
    expect(await verifyRecord(options, scope)).toEqual({ events: 3, notListed: 0, isDeleted: false, problem: null })
    // and a change in it is found like every other
    await w.sql`update run_events set details = jsonb_set(details, '{town}', '"Othertown"') where run_id = ${scope.runId} and number = 1`
    expect(await check(scope)).toMatchObject({ code: 'changed', number: 1 })
  })

  test('that is there already is the answer when the step is done again', async () => {
    const scope = await w.newRun()
    const again = finished(scope, 'read', 'x')
    await newer.write(scope, { ...NEW_FORM, key: again.eventKey })
    expect(await w.record.append(again)).toMatchObject({ number: 1, event: { type: 'newer', wrote: { type: 'step.finished', v: 9 } } })
    expect(await read(scope)).toHaveLength(1)
  })

  test('without the key of the case has nothing personal, and says so', async () => {
    const scope = await w.newRun()
    await newer.write(scope, NEW_FORM)
    await newer.write(scope, NEW_TYPE)
    await w.sql`update runs set state = 'done', ended_at = ${w.clock.now()} where id = ${scope.runId}`
    await deletePersonalData({ store: w.t.store, clock: w.clock, keys: w.keys }, 'finance', scope.caseId, { actor: { kind: 'person', id: 'p' }, reason: 'asked' })
    const events = await read(scope)
    expect(events.map(({ event, personalDataDeleted }) => [event.type === 'newer' && event.personal, personalDataDeleted])).toEqual([[null, true], [null, undefined]])
    expect(JSON.stringify(events)).not.toContain('Ada')
    expect(await check(scope)).toBeNull()
  })

  test('is in the export as the newer version wrote it, and the line says that nobody here knows its form', async () => {
    const scope = await w.newRun()
    await newer.write(scope, NEW_FORM)
    await w.record.append(step(scope, 'read'))
    const whole = { type: 'step.finished', v: 9, step: 'read', result: 'done', problem: { code: 'made_up', message: 'Ada Example asked twice.' }, output: 'for Ada Example' }
    const lineOf = async (more?: Parameters<typeof exported>[0]) => (await exported(more)).filter(({ kind }) => kind === 'run-event')
    const [line, next] = await lineOf()
    expect(line).toMatchObject({ kind: 'run-event', key: 'newer:1', number: 1, formNotKnown: true })
    expect(line!.event).toEqual(whole)
    expect(line).not.toHaveProperty('personalData')
    expect(next).not.toHaveProperty('formNotKnown')
    // where some of the data belongs to other people, nobody here can say whether this does
    for (const more of [{}, { keys: w.keys, leftOut: async () => () => false }]) {
      const [without] = await lineOf(more)
      expect(without!.event).toEqual({ type: 'step.finished', v: 9, step: 'read', result: 'done', problem: { code: 'made_up' } })
      expect(without).toMatchObject({ formNotKnown: true, personalData: 'left out' })
    }
  })
})

describe('an event with more than this version knows', () => {
  test('is not called changed, and not called right either: the check names it, and nobody signs it here', async () => {
    const [scope, other] = [await w.newRun(), await w.newRun()]
    await w.record.append(step(scope, 'read'))
    await newer.write(scope, { ...NEW_FORM, v: 1, fields: { ...NEW_FORM.fields, observationIds: [] }, more: 'on a train' })
    await newer.write(scope, { ...NEW_TYPE, more: 'on a train' })
    await w.record.append(step(scope, 'write'))
    await w.record.append(step(other, 'read'))
    const problem = await check(scope)
    expect(problem).toEqual({ code: 'newer', areaId: 'finance', runId: scope.runId, number: 2, message: `Run ${scope.runId}, event 2: a newer version of the Runtime wrote it, and only that version can check it.` })
    expect(await inArea()).toEqual([['newer', scope.runId, 2]])
    expect(await lists.sign('finance')).toEqual({ lists: [1], problems: [problem!] })
    expect(await verifyRecord(options, scope)).toMatchObject({ events: 4, notListed: 4, problem: { code: 'newer' } })
    expect(await verifyRecord(options, other)).toMatchObject({ notListed: 0, problem: null })
    // an hour later nothing is new
    expect(await lists.sign('finance')).toEqual({ lists: [], problems: [problem!] })
    // and every event can be read
    expect((await read(scope)).map(({ event }) => event.type)).toEqual(['step.started', 'step.finished', 'newer', 'step.started'])
  })

  const hidden: Array<[string, (scope: RunScope) => Promise<unknown>, { code: string; number: number }]> = [
    ['an event before it is changed', (s) => w.sql`update run_events set actor_id = 'x' where run_id = ${s.runId} and number = 1`, { code: 'changed', number: 1 }],
    ['an event after it is changed', (s) => w.sql`update run_events set actor_id = 'x' where run_id = ${s.runId} and number = 4`, { code: 'changed', number: 4 }],
    ['it is taken away', (s) => w.sql`delete from run_events where run_id = ${s.runId} and number = 2`, { code: 'missing', number: 2 }],
    ['it is replaced, with a digest of its own', (s) => w.sql`update run_events set actor_id = 'x', digest = ${'e'.repeat(64)} where run_id = ${s.runId} and number = 2`, { code: 'changed', number: 2 }],
    ['the last event is taken away', (s) => w.sql`delete from run_events where run_id = ${s.runId} and number = 4`, { code: 'missing', number: 4 }],
    ['an event is added at the end', (s) => w.sql`insert into run_events (area_id, run_id, number, key, at, type, v, actor_kind, actor_id, release_digest, details, previous_digest, digest)
        select area_id, run_id, 5, 'forged', at, type, v, actor_kind, actor_id, release_digest, details, digest, digest from run_events where run_id = ${s.runId} and number = 4`, { code: 'added', number: 5 }],
  ]
  for (const [what, tamper, found] of hidden) {
    test(`hides nothing: it is found when ${what}`, async () => {
      const scope = await w.newRun()
      await w.record.append(step(scope, 'read'))
      await newer.write(scope, { ...NEW_TYPE, more: 'on a train' })
      await w.record.append(step(scope, 'write'))
      await w.record.append(step(scope, 'send'))
      expect(await check(scope)).toMatchObject({ code: 'newer', number: 2 })
      await tamper(scope)
      expect(await check(scope)).toMatchObject(found)
      expect(await inArea()).toEqual([[found.code, scope.runId, found.number]])
    })
  }

  test('who changes an event and writes something into the new column is not told that it is right, and it stays off the lists', async () => {
    const scope = await w.newRun()
    for (const name of ['a', 'b', 'c']) await w.record.append(step(scope, name))
    await w.sql`update run_events set actor_id = 'x', more = 'x' where run_id = ${scope.runId} and number = 2`
    expect(await check(scope)).toMatchObject({ code: 'newer', number: 2 })
    expect((await lists.sign('finance')).lists).toEqual([])
    // the column alone, without a change, says nothing: the digest is right
    await w.sql`update run_events set actor_id = 'refund' where run_id = ${scope.runId} and number = 2`
    expect(await check(scope)).toBeNull()
  })

  test('on a list that was signed for less than the run has now, the list is looked at too', async () => {
    const scope = await w.newRun()
    await w.record.append(step(scope, 'read'))
    await lists.sign('finance')
    await newer.write(scope, { ...NEW_TYPE, more: 'on a train' })
    expect(await verifyRecord(options, scope)).toMatchObject({ notListed: 1, problem: { code: 'newer', number: 2 } })
    await w.sql`update record_lists set run_count = 7`
    expect(await check(scope)).toMatchObject({ code: 'list_changed' })
  })

  test('of the area is told in the same way, holds up no list of runs, and hides nothing', async () => {
    const add = () => w.t.store.inArea('finance', (tx) => addAreaEvent(tx, w.clock, { type: 'stop.set', v: 1, actor: { kind: 'system' }, details: { reason: 'x' } }))
    await add()
    await newer.writeInArea('finance', { type: 'weather.set', v: 3, details: { town: 'Exampletown' }, more: 'x' })
    await add()
    const scope = await w.newRun()
    await w.record.append(step(scope, 'read'))
    expect(await inArea()).toEqual([['newer', null, 2]])
    const signed = await lists.sign('finance')
    expect([signed.lists, signed.problems.map(({ code, number }) => [code, number])]).toEqual([[1], [['newer', 2]]])
    expect(await check(scope)).toBeNull()
    expect((await exported()).filter(({ kind }) => kind === 'area-event')).toHaveLength(3)
    await w.sql`update area_events set actor_kind = 'person', actor_id = 'x' where number = 3`
    expect(await inArea()).toEqual([['changed', null, 3]])
  })

  test('is not deleted with the old records, because it is on no list', async () => {
    const scope = await w.newRun()
    await newer.write(scope, { ...NEW_TYPE, more: 'x' })
    await w.sql`update runs set state = 'done', ended_at = ${w.clock.now()} where id = ${scope.runId}`
    w.clock.at += 40 * 365 * 24 * 3_600_000
    const kept = await keepRecords({ store: w.t.store, clock: w.clock, signer, keys: w.keys, engine: { delete: async () => {} } } as never, 'finance')
    expect(kept).toMatchObject({ lists: [], deletedRuns: 0, problems: [{ code: 'newer' }] })
    expect(await read(scope)).toHaveLength(1)
  })
})

describe('an approval', () => {
  const sent = { requestKey: 'pay', receipt: 'r-1', allowedBy: [APPROVAL] }
  test('whose events a newer version wrote raises no alarm that nobody gave it', async () => {
    const scope = await w.newRun()
    await newer.write(scope, { type: 'approval.asked', v: 9, fields: { approvalId: APPROVAL, requestKey: 'pay' } })
    await newer.write(scope, { type: 'approval.decided', v: 9, fields: { approvalId: APPROVAL, requestKey: 'pay', outcome: 'yes' } })
    await w.record.append({ scope, eventKey: 'done', actor: { kind: 'workflow', id: 'refund' }, event: { type: 'action.done', v: 2, ...sent, output: null, saw: null, notes: [] } })
    expect(await check(scope)).toMatchObject({ code: 'newer', number: 1 })
    // the events are as they were written, so they are signed
    expect(await lists.sign('finance')).toMatchObject({ lists: [1], problems: [{ code: 'newer' }] })
  })

  test('of an action whose form this version does not know: it says that it cannot tell', async () => {
    const scope = await w.newRun()
    await newer.write(scope, { type: 'action.done', v: 9, fields: { ...sent, allowedBy: { people: [APPROVAL] } } })
    expect(await check(scope)).toMatchObject({ code: 'newer', number: 1 })
  })

  test('that nobody gave is still found beside such events', async () => {
    const scope = await w.newRun()
    await newer.write(scope, { type: 'action.done', v: 9, fields: { requestKey: 'other' } })
    await w.record.append({ scope, eventKey: 'done', actor: { kind: 'workflow', id: 'refund' }, event: { type: 'action.done', v: 2, ...sent, output: null, saw: null, notes: [] } })
    expect(await check(scope)).toMatchObject({ code: 'not_decided', number: 2 })
    expect((await lists.sign('finance')).problems).toMatchObject([{ code: 'not_decided', number: 2 }])
  })

  test('that nobody gave is still found after an event that only the newer version can check, and it is said before the run is signed', async () => {
    const scope = await w.newRun()
    await newer.write(scope, { type: 'action.done', v: 9, fields: { requestKey: 'other' }, more: 'on a train' })
    await w.record.append({ scope, eventKey: 'done', actor: { kind: 'workflow', id: 'refund' }, event: { type: 'action.done', v: 2, ...sent, output: null, saw: null, notes: [] } })
    expect(await check(scope)).toMatchObject({ code: 'not_decided', number: 2 })
    expect(await inArea()).toEqual([['not_decided', scope.runId, 2]])
    expect(await lists.sign('finance')).toMatchObject({ lists: [], problems: [{ code: 'not_decided', number: 2 }, { code: 'newer', number: 1 }] })
  })

  test('is said once of a run in which more than one thing is newer', async () => {
    const scope = await w.newRun()
    await newer.write(scope, { ...NEW_TYPE, more: 'on a train' })
    await newer.write(scope, { type: 'action.done', v: 9, fields: { requestKey: 'other' } })
    expect((await lists.sign('finance')).problems).toMatchObject([{ code: 'newer', number: 1 }])
  })
})
