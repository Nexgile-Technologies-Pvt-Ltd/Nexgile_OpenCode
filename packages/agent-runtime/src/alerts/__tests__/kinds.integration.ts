/** An alert about the scores, or about what judges found, of one kind of real work alone (EVA-3, #2188). */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { causesOf } from '../causes.ts'
import type { AlertWhen } from '../rule.ts'

const NOW = new Date('2026-12-11T09:00:00Z')
let t: TestStore
let owner: SQL
beforeAll(async () => {
  t = await createTestStore()
  owner = new SQL(t.ownerUrl, { max: 1 })
}, 300_000)
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})

const causes = async (when: AlertWhen, area = 'finance') => (await t.store.inArea(area, (tx) => causesOf(tx, when, NOW, { alert: 'one', timeZone: 'Europe/Berlin', budgets: [], isStopped: false }))).there
/** So much of each of two days: one day alone can have had its reason. */
const day = (kind: string, tool: string, judged: number, score: number) => owner`
  insert into quality_kind_days (area_id, day, package, agent, version, kind, tool, there, chosen, judged, score_sum, score_squares)
  select 'finance', one, 'shop', 'desk', '1.0.0', ${kind}, ${tool}, ${judged}, ${judged}, ${judged}, ${judged * score}::float8, ${judged * score * score}::float8 from unnest('{2026-12-09,2026-12-10}'::date[]) one`

test('the score of conversations and of each tool is told apart from that of the runs', async () => {
  await owner`insert into quality_days (area_id, day, package, agent, version, runs, chosen, judged, score_sum, score_squares) select 'finance', one, 'shop', 'desk', '1.0.0', 400, 400, 400, 1920, 9300 from unnest('{2026-12-09,2026-12-10}'::date[]) one`
  await day('run', '', 200, 4.8)
  await day('answer', '', 200, 4.8)
  await day('talk', '', 60, 2.4)
  // the one that is called often is right, and hides nothing of the other one
  await day('call', 'read:get-invoice', 900, 4.9)
  await day('call', 'action:book-refund', 40, 2)
  expect(await causes({ kind: 'score', under: 4 })).toEqual([])
  expect(await causes({ kind: 'score', under: 4, work: 'run' })).toEqual([])
  expect(await causes({ kind: 'score', under: 4, work: 'answer' })).toEqual([])
  expect(await causes({ kind: 'score', under: 4, work: 'talk' })).toMatchObject([{ about: { package: 'shop', agent: 'desk', work: 'talk' }, found: { score: 2.4, judged: 120, days: 2 } }])
  expect(await causes({ kind: 'score', under: 4, work: 'call' })).toMatchObject([{ about: { package: 'shop', agent: 'desk', work: 'call', tool: 'action:book-refund' }, found: { score: 2, judged: 80 } }])
  expect(await causes({ kind: 'score', under: 4, work: 'talk', package: 'other' })).toEqual([])
  expect(await causes({ kind: 'score', under: 4, work: 'talk' }, 'sales')).toEqual([])
})

test('what judges found in one kind of work is told of that kind alone, at once and once a day', async () => {
  await owner.begin(async (sql) => {
    await sql`set local session_replication_role = replica`
    const piece = (id: string, kind: string, severity: string, tool: string | null, event: number | null) => sql`
      insert into quality_pieces (area_id, id, kind, conversation_id, turns, run_id, event, tool, came, package, agent, version, day, why, place, state, score, severity, chosen_at, ended_at)
      values ('finance', ${id}, ${kind}, ${kind === 'talk' ? '00000000-0000-4000-8000-000000000001' : null}, ${kind === 'talk' ? 2 : null}, 'run-1', ${event}, ${tool}, ${tool === null ? null : 'done'}, 'shop', 'desk', '1.0.0', '2026-12-10', 'sample', ${id}, 'judged', 1, ${severity}, ${NOW}, '2026-12-11T05:30:00Z')`
    const score = (id: string, judge: string, severity: string) => sql`
      insert into quality_piece_scores (area_id, piece_id, judge, title, result, least, most, good_from, severity, at) values ('finance', ${id}, ${judge}, ${judge}, 0, 0, 1, 1, ${severity}, '2026-12-11T05:30:00Z')`
    await piece('t/one/2', 'talk', 'critical', null, null)
    await score('t/one/2', 'reached', 'critical')
    await piece('c/run-1/4', 'call', 'high', 'action:book-refund', 4)
    await score('c/run-1/4', 'values', 'high')
  })
  expect(await causes({ kind: 'finding', from: 'low', work: 'answer' })).toEqual([])
  expect(await causes({ kind: 'finding', from: 'low', work: 'talk' })).toMatchObject([{ about: { package: 'shop', agent: 'desk', judge: 'reached', work: 'talk' }, found: { findings: 1 } }])
  // it is no critical one, so it comes in the message of the day
  const [call, ...more] = await causes({ kind: 'finding', from: 'low', work: 'call' })
  expect(more).toEqual([])
  expect(call).toMatchObject({ about: { work: 'call' }, found: { findings: 1, high: 1 }, isApart: true })
  // without a kind: all of them
  expect((await causes({ kind: 'finding', from: 'low' })).map(({ about }) => about.judge ?? 'day')).toEqual(['reached', 'day'])
})
