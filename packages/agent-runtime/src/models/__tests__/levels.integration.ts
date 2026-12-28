/** What the levels of a role saved, with the real tables (MDL-3): against the single calls of the record, over months and time zones. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { spending } from '../../budgets/testing/index.ts'
import type { RunEvent, RunScope } from '../../contracts/index.ts'
import { StoredRunRecord } from '../../record/index.ts'
import { countLevels, deleteOldLevels, levelsSince, type LevelsOfMonth } from '../../store/index.ts'
import { ManualClock } from '../../testing/manual-clock.ts'
import { KEYS, StartsWorld, type TestArea } from '../../triggers/__tests__/world.ts'

type Called = Extract<RunEvent, { type: 'model.called'; v: 3 }>
type Said = Extract<RunEvent, { type: 'model.level' }>

let world: StartsWorld
let area: TestArea
let record: StoredRunRecord
let runId: string
beforeAll(async () => {
  world = await StartsWorld.open()
})
afterAll(() => world?.drop())
beforeEach(async () => {
  // Monday, the 14th of December 2026, 9:00 in Berlin
  area = await world.area(new ManualClock('2026-12-14T08:00:00.000Z'))
  record = new StoredRunRecord({ store: world.t.store, clock: area.clock, keys: KEYS })
  await area.activate(spending())
  runId = await area.started({ order: 'A-1' })
})

let events = 0
async function append(event: RunEvent, id = runId, key = `event ${events++}`): Promise<void> {
  const [{ caseId, digest }] = (await world.sql`select r.case_id as "caseId", l.digest from runs r join releases l on l.id = r.release_id where r.id = ${id}`) as [{ caseId: string; digest: string }]
  const scope: RunScope = { areaId: area.id, runId: id, caseId, releaseDigest: digest }
  await record.append({ scope, actor: { kind: 'agent', id: 'clerk' }, eventKey: key, event })
}
const called = (level: Called['level'], costUsd: string | null, normalUsd: string | null, more: Partial<Called> = {}): Called => ({
  type: 'model.called', v: 3, step: 'ask-1', role: 'main', model: { connection: 'house', model: level, version: null }, usage: { input: 1_000, cacheRead: 0, cacheWrite: 0, output: 100, estimated: false }, costUsd, failure: null, level, normalUsd, ...more,
})
const said = (level: Said['level'], by: Said['by'], more: Partial<Said> = {}): Said => ({ type: 'model.level', v: 1, step: 'ask-1', role: 'main', level, by, why: 'one_fact', sure: by === 'model' ? '0.92' : null, lostUsd: null, ...more })
const since = (from = '2026-12-01', timeZone = 'Europe/Berlin'): Promise<Map<string, LevelsOfMonth>> => area.inArea((tx) => levelsSince(tx, { from, timeZone }))

test('an easy step saves what the same tokens cost with the model of the role, less its own cost and that of the question', async () => {
  await append(called('decides', '0.0002', '0'))
  await append(said('easy', 'model'))
  await append(called('easy', '0.01', '0.10'))
  await append(called('easy', '0.02', '0.20'))
  expect(await since()).toEqual(new Map([['main', { steps: { easy: 1, normal: 0, hard: 0 }, usd: '0.0302', decidesUsd: '0.0002', normalUsd: '0.3', savedUsd: '0.2698' }]]))
  expect(await area.inArea((tx) => countLevels(tx, [runId]))).toEqual({ easy: 1, normal: 0, hard: 0 })
})

test('a step that goes up counts where it ends, and what its easy answers cost was not saved but paid on top', async () => {
  await append(said('easy', 'rule'))
  await append(called('easy', '0.01', '0.10'))
  await append(said('normal', 'moved', { why: 'wrong_shape', lostUsd: '0.10' }))
  // the call of the model of the role is a usual one, and counts with the usage only
  await append({ type: 'model.called', v: 1, step: 'ask-1', role: 'main', model: { connection: 'house', model: 'a', version: null }, usage: null, costUsd: '0.10', failure: null })
  expect(await since()).toEqual(new Map([['main', { steps: { easy: 0, normal: 1, hard: 0 }, usd: '0.01', decidesUsd: '0', normalUsd: '0', savedUsd: '-0.01' }]]))
  expect(await area.inArea((tx) => countLevels(tx, [runId]))).toEqual({ easy: 0, normal: 1, hard: 0 })
})

test('an answer that is written once more saves nothing the first time, and a hard step costs more', async () => {
  await append(said('easy', 'rule'))
  await append(called('easy', '0.01', '0.10'))
  await append(said('easy', 'again', { why: 'wrong_shape', lostUsd: '0.10' }))
  await append(called('easy', '0.01', '0.10'))
  await append(said('hard', 'model', { step: 'ask-2', why: 'long' }))
  await append(called('hard', '0.50', '0.10', { step: 'ask-2' }))
  expect((await since()).get('main')).toEqual({ steps: { easy: 1, normal: 0, hard: 1 }, usd: '0.52', decidesUsd: '0', normalUsd: '0.2', savedUsd: '-0.32' })
})

test('a call without one of the two prices says nothing about what was saved', async () => {
  await append(said('easy', 'rule'))
  await append(called('easy', null, '0.10'))
  await append(called('easy', '0.01', null))
  expect((await since()).get('main')).toEqual({ steps: { easy: 1, normal: 0, hard: 0 }, usd: '0', decidesUsd: '0', normalUsd: '0', savedUsd: '0' })
})

test('an event that is written twice counts once, and roles do not mix', async () => {
  for (let again = 0; again < 2; again++) {
    await append(said('easy', 'rule'), runId, 'the level')
    await append(called('easy', '0.01', '0.10'), runId, 'the call')
  }
  await append(said('easy', 'rule', { role: 'answers', step: 'ask-2' }))
  await append(called('easy', '0.1', '0.4', { role: 'answers', step: 'ask-2' }))
  expect([...await since()].map(([role, { steps, savedUsd }]) => [role, steps.easy, savedUsd]).toSorted()).toEqual([['answers', 1, '0.3'], ['main', 1, '0.09']])
})

test('the month begins at midnight of the time zone, and what is older than that is not in it', async () => {
  // 31 December 23:50 and 1 January 0:10 in Berlin
  area.clock.jump(new Date('2026-12-31T22:50:00.000Z'))
  await append(called('easy', '0.01', '0.11'))
  area.clock.jump(new Date('2026-12-31T23:10:00.000Z'))
  await append(called('easy', '0.01', '0.21'))
  expect((await since('2027-01-01')).get('main')!.savedUsd).toBe('0.2')
  expect((await since('2026-12-01')).get('main')!.savedUsd).toBe('0.3')
  // in New York it is still the 31st
  expect(await since('2027-01-01', 'America/New_York')).toEqual(new Map())
  await area.inArea((tx) => deleteOldLevels(tx, new Date('2026-12-31T23:00:00.000Z')))
  expect((await since('2026-12-01')).get('main')!.savedUsd).toBe('0.2')
})

test('many calls side by side: the sums are those of the single events, to the last digit', async () => {
  const others = await Promise.all(['A-2', 'A-3', 'A-4', 'A-5'].map((order) => area.started({ order })))
  await Promise.all(others.flatMap((id, at) => Array.from({ length: 25 }, async (_, n) => {
    if (n === 0) await append(said('easy', 'rule'), id)
    await append(called('easy', `0.00${at + 1}${n}`, `0.0${at + 1}${n}`), id)
  })))
  const [{ saved }] = (await world.sql`select trim_scale(sum((details ->> 'normalUsd')::numeric - (details ->> 'costUsd')::numeric))::text as saved from run_events where area_id = ${area.id} and type = 'model.called'`) as [{ saved: string }]
  const main = (await since()).get('main')!
  expect(main.savedUsd).toBe(saved)
  expect(main.steps).toEqual({ easy: 4, normal: 0, hard: 0 })
})
