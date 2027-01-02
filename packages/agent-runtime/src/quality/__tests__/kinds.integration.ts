/** Whole conversations and single calls of tools that are judged (EVA-3), beside runs and answers: which of them, and whose money. */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import {
  type AreaTx, endJudging, holdConversationOfCase, holdJudgingMoney, holdRun, holdWorkOfCase, judgingMoneySpent, letJudgingWait, listJudgedPieces, listJudgedRuns, listJudgesOfDays, listJudgesOfTools, listJudgingCostsOfKinds, listKindDays, listQualityDays, listReasons, listVersionsOfDays, type LotOfWork, noteWarned,
  payForJudging, putScore, takeCalls, takeSample, takeTalks, takeWorkToJudge, takeWrongRuns, type WorkToJudge,
} from '../../store/index.ts'
import { addTestRelease, createTestStore, type TestStore } from '../../store/testing/index.ts'

const of = { package: 'shop', agent: 'desk' }
/** The day on which all of it happens, in Berlin, and the morning after it. */
const DAY = '2026-12-10'
const NEXT = '2026-12-11'
const at = new Date('2026-12-10T23:10:00Z')
const morningAfter = new Date('2026-12-11T23:10:00Z')
const TALKS: LotOfWork = { kind: 'talk', covers: ['talk'] }
const CALLS: LotOfWork = { kind: 'call', covers: ['call'] }
const ANSWERS: LotOfWork = { kind: 'answer', covers: ['answer'] }
const RUNS: LotOfWork = { kind: 'run', covers: ['run'] }

let t: TestStore
let owner: SQL
let releaseId: string
let newer: string
beforeAll(async () => {
  t = await createTestStore()
  owner = new SQL(t.ownerUrl, { max: 1 })
  await owner`update areas set time_zone = 'Europe/Berlin' where id = 'finance'`
  releaseId = await addTestRelease(t.store, 'finance')
  newer = await addTestRelease(t.store, 'finance', '2.0.0')
  await owner`update releases set package = 'shop', version = case when id = ${newer} then '2.0.0' else '1.0.0' end where area_id = 'finance'`
}, 300_000)
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})
beforeEach(async () => {
  await raw(async (sql) => {
    for (const table of ['quality_agents', 'quality_lots', 'quality_runs', 'quality_pieces', 'quality_piece_scores', 'quality_days', 'quality_kind_days', 'quality_kind_day_scores', 'quality_costs', 'quality_kind_costs', 'conversation_turns', 'conversations', 'run_events', 'run_uses', 'run_facts', 'runs', 'cases']) await sql`delete from ${sql(table)}`
  })
})

/** The rows are written as they stand at last, and triggers ask for the way to there. */
const raw = (work: (sql: SQL) => Promise<unknown>): Promise<unknown> => owner.begin(async (sql) => {
  await sql`set local session_replication_role = replica`
  await work(sql as unknown as SQL)
})
const inArea = <T>(work: (tx: AreaTx) => Promise<T>, area = 'finance'): Promise<T> => t.store.inArea(area, work)

interface MadeRun {
  id: string
  caseId?: string
  workflow?: string
  endedAt: string | null
  state?: string
  release?: string
  isTest?: boolean
  isTry?: boolean
  door?: string
}
const addRun = (sql: SQL, { id, caseId = id, workflow = 'refund', endedAt, state = endedAt === null ? 'running' : 'done', release = releaseId, isTest = false, isTry = false, door }: MadeRun) => Promise.all([
  sql`insert into cases (area_id, id, package, workflow, key, run_id, key_until, created_at, is_try) values ('finance', ${caseId}, 'shop', ${workflow}, ${caseId}, ${id}, now(), now(), ${isTry}) on conflict do nothing`,
  sql`insert into runs (area_id, id, case_id, release_id, package, workflow, state, started_by_kind, started_by, input, created_at, started_at, ended_at, is_test, door_agent, door_case)
    values ('finance', ${id}, ${caseId}, ${release}, 'shop', ${workflow}, ${state}, 'event', 'x', '{}', '2026-12-09T12:00:00Z', '2026-12-09T12:00:00Z', ${endedAt}, ${isTest}, ${door ?? null}, ${door ? true : null})`,
  sql`insert into run_facts (area_id, run_id, case_id, at, package, workflow, release_id, state, started_by_kind, started_by, worked_ms, uses) values ('finance', ${id}, ${caseId}, '2026-12-09T12:00:00Z', 'shop', ${workflow}, ${release}, ${state}, 'event', 'x', 1, '{agent:desk}')`,
])

interface MadeTalk extends Omit<MadeRun, 'id' | 'endedAt' | 'caseId'> {
  /** When each answer was there. Null: it is still on its way. */
  answers: Array<string | null>
  endedAt?: string
  agent?: string
}
/** A conversation, with one run for each message. The last thing in it is its last answer. */
const addTalk = (sql: SQL, id: string, { answers, endedAt, agent = 'desk', state, ...run }: MadeTalk): Promise<unknown> => {
  const last = answers.findLast((one) => one !== null) ?? '2026-12-10T10:00:00Z'
  return Promise.all([
    ...answers.map((answered, index) => addRun(sql, { ...run, id: `${id}-r${index + 1}`, caseId: `case-${id}`, workflow: `chat:${agent}`, endedAt: answered })),
    sql`insert into conversations (area_id, id, person_id, package, agent, case_id, first_run_id, release_id, release_since, title_by, state, turns, created_at, last_at, keep_ms, until, ended_at)
      values ('finance', ${id}, 'prs_mia', 'shop', ${agent}, ${`case-${id}`}, ${`${id}-r1`}, ${run.release ?? releaseId}, now(), 'program', ${state ?? (endedAt ? 'ended' : 'open')}, ${answers.length}, '2026-12-09T12:00:00Z', ${last}, 86400000, '2027-06-01T00:00:00Z', ${endedAt ?? null})`,
    ...answers.map((answered, index) => sql`insert into conversation_turns (area_id, conversation_id, number, run_id, key, body, said, said_at, answered, answered_at) values ('finance', ${id}, ${index + 1}, ${`${id}-r${index + 1}`}, ${`k${index}`}, 'b', 'x', ${last}, ${answered === null ? null : 'x'}, ${answered})`),
  ])
}
/** Someone writes once more, and gets an answer. */
const goOn = (id: string, turn: number, answered: string, release = releaseId): Promise<unknown> => raw(async (sql) => {
  await addRun(sql, { id: `${id}-r${turn}`, caseId: `case-${id}`, workflow: 'chat:desk', endedAt: answered, release })
  await sql`insert into conversation_turns (area_id, conversation_id, number, run_id, key, body, said, said_at, answered, answered_at) values ('finance', ${id}, ${turn}, ${`${id}-r${turn}`}, ${`k${turn}`}, 'b', 'x', ${answered}, 'x', ${answered})`
  await sql`update conversations set turns = ${turn}, last_at = ${answered} where id = ${id}`
})

const size = (percent: number, atLeast = 0, atMost = 1_000) => ({ percent, atLeast, atMost })
const talks = (sizes = size(100), { day = DAY, quietMinutes = 30, when = at } = {}) => inArea((tx) => takeTalks(tx, of, day, { ...sizes, quietMinutes }, when))
const calls = (sizes = size(100), { day = DAY, only = 'all' as 'all' | 'changes' | 'failed' } = {}) => inArea((tx) => takeCalls(tx, of, day, { ...sizes, only }, at))
const chosen = async (): Promise<string[]> => ((await owner`select id from quality_pieces order by why desc, place, id`) as Array<{ id: string }>).map(({ id }) => id)
const PROGRAM = { program: 'one', today: NEXT, at, until: new Date(at.getTime() + 60_000) }
const take = (lot: LotOfWork, more: Partial<typeof PROGRAM> = {}) => inArea((tx) => takeWorkToJudge(tx, of, { ...PROGRAM, ...more, lot }))
const said = (result: number, judge = 'ready:reached-the-goal@1', title = 'Reached the goal') => ({ judge, title, result, least: 1, most: 5, goodFrom: 4, severity: result <= 2 ? ('high' as const) : null, problem: null, model: 'large', reason: null, costUsd: '0.001' })
async function judged(work: WorkToJudge, result: number, judge?: string, title?: string, when = at): Promise<void> {
  const score = said(result, judge, title)
  await inArea(async (tx) => {
    expect(await putScore(tx, work, score, { ...PROGRAM, at: when })).toBe(true)
    expect(await endJudging(tx, work, { program: 'one', score: String(result), scores: [{ judge: score.judge, title: score.title, score: String(result), isLow: result < 4, severity: score.severity }], problem: null, at: when })).toBe(true)
  })
}
const days = (kind: 'run' | 'answer' | 'talk' | 'call', day = DAY) => inArea((tx) => listKindDays(tx, { from: day, to: day, of, kind }))

describe('which conversations are over on a day', () => {
  test('those that a person ended or that were quiet for the time of the settings, and none in which something is still going on', async () => {
    await raw(async (sql) => {
      // in Berlin the day goes from 23:00 to 23:00
      await addTalk(sql, 'quiet', { answers: ['2026-12-10T09:00:00Z', '2026-12-10T09:10:00Z'] })
      await addTalk(sql, 'ended', { answers: ['2026-12-10T22:50:00Z'], endedAt: '2026-12-10T22:55:00Z' })
      await addTalk(sql, 'ended-long-after', { answers: ['2026-12-01T09:00:00Z'], endedAt: '2026-12-10T12:00:00Z' })
      await addTalk(sql, 'not-quiet-yet', { answers: ['2026-12-10T22:40:00Z'] })
      await addTalk(sql, 'over-midnight', { answers: ['2026-12-09T22:45:00Z'] })
      await addTalk(sql, 'day-before', { answers: ['2026-12-09T22:29:59Z'] })
      await addTalk(sql, 'answer-on-its-way', { answers: ['2026-12-10T09:00:00Z', null] })
      await addTalk(sql, 'test', { answers: ['2026-12-10T09:00:00Z'], isTest: true })
      await addTalk(sql, 'try', { answers: ['2026-12-10T09:00:00Z'], isTry: true })
      await addTalk(sql, 'deleting', { answers: ['2026-12-10T09:00:00Z'], state: 'deleting' })
      await addTalk(sql, 'other-agent', { answers: ['2026-12-10T09:00:00Z'], agent: 'clerk' })
      await addTalk(sql, 'a-part-is-deleted', { answers: ['2026-12-10T08:00:00Z', '2026-12-10T09:00:00Z'] })
      await sql`delete from conversation_turns where run_id = 'a-part-is-deleted-r1'`
      // the answer of a run that waited for a person comes later than the last message
      await addTalk(sql, 'failed-late', { answers: ['2026-12-10T21:00:00Z'], state: 'open' })
      await sql`update runs set state = 'failed', ended_at = '2026-12-10T22:59:59Z' where id = 'failed-late-r1'`
      await sql`update conversations set last_at = '2026-12-05T10:00:00Z' where id = 'failed-late'`
    })
    expect(await talks()).toEqual({ runs: 4, chosen: 4, again: 0 })
    expect((await chosen()).toSorted()).toEqual(['t/ended/1', 't/failed-late/1', 't/over-midnight/1', 't/quiet/2'])
    // the next night takes the one that was not quiet yet, and no other
    expect(await talks(size(100), { day: NEXT })).toEqual({ runs: 1, chosen: 1, again: 0 })
    expect(await chosen()).toContain('t/not-quiet-yet/1')
    expect(await talks(size(100), { day: NEXT })).toBeNull()
    expect((await days('talk')).map(({ runs, chosen: taken }) => [runs, taken])).toEqual([[4, 4]])
  })

  test('another time that counts as quiet lets none be left out and none be there twice', async () => {
    const both = async (before: number, after: number): Promise<string[]> => {
      await owner`delete from quality_pieces`
      await owner`delete from quality_lots`
      await talks(size(100), { quietMinutes: before })
      await talks(size(100), { day: NEXT, quietMinutes: after })
      return (await chosen()).toSorted()
    }
    await raw(async (sql) => {
      // one for each half hour of the day
      for (let half = 0; half < 48; half++) await addTalk(sql, `t${half}`, { answers: [new Date(Date.parse('2026-12-09T23:00:00Z') + half * 1_800_000).toISOString()] })
    })
    const all = Array.from({ length: 48 }, (_, half) => `t/t${half}/1`).toSorted()
    expect(await both(30, 600)).toEqual(all)
    expect(await both(600, 30)).toEqual(all)
    expect(await both(5, 5)).toEqual(all)
  })

  test('while the data of one of them is deleted at this moment: neither waits for the other', async () => {
    await raw((sql) => addTalk(sql, 'gone', { answers: ['2026-12-10T10:00:00Z', '2026-12-10T10:05:00Z'] }))
    const held = Promise.withResolvers<void>()
    const goOn = Promise.withResolvers<void>()
    const deleted = inArea(async (tx) => {
      await holdConversationOfCase(tx, 'case-gone')
      held.resolve()
      await goOn.promise
      await holdWorkOfCase(tx, 'case-gone')
      for (const run of ['gone-r1', 'gone-r2']) await holdRun(tx, run)
    })
    await held.promise
    const taken = talks()
    while ((await owner`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`).length === 0) await Bun.sleep(5)
    goOn.resolve()
    await deleted
    expect(await taken).toMatchObject({ runs: 1, chosen: 1 })
  }, 20_000)

  test('with "at least 5", all of 3 are taken, and the lot takes a part of many', async () => {
    await raw(async (sql) => { for (let n = 0; n < 3; n++) await addTalk(sql, `t${n}`, { answers: ['2026-12-10T09:00:00Z'] }) })
    expect(await talks(size(1, 5, 50))).toEqual({ runs: 3, chosen: 3, again: 0 })
    await raw(async (sql) => { for (let n = 0; n < 97; n++) await addTalk(sql, `u${n}`, { answers: ['2026-12-11T09:00:00Z'] }) })
    expect(await talks(size(10, 5, 50), { day: NEXT })).toEqual({ runs: 97, chosen: 10, again: 0 })
  })

  test('is judged by the release that answered last', async () => {
    await raw((sql) => addTalk(sql, 'long', { answers: ['2026-12-09T20:00:00Z'] }))
    await goOn('long', 2, '2026-12-10T10:00:00Z', newer)
    expect(await talks()).toEqual({ runs: 1, chosen: 1, again: 0 })
    expect(await take(TALKS)).toMatchObject({ kind: 'talk', piece: 't/long/2', runId: 'long-r2', caseId: 'case-long', conversationId: 'long', turns: 2, version: '2.0.0', tool: '', event: null, why: 'sample' })
  })
})

describe('a conversation that goes on', () => {
  test('is judged again when it is over once more, and the older score stays', async () => {
    await raw((sql) => addTalk(sql, 'lamp', { answers: ['2026-12-10T09:00:00Z'] }))
    await talks()
    await judged((await take(TALKS))!, 5)
    await goOn('lamp', 2, '2026-12-11T09:00:00Z')
    // the lot takes none, and all the same it is judged again. It says nothing about the average
    expect(await talks(size(0), { day: NEXT, when: morningAfter })).toEqual({ runs: 1, chosen: 0, again: 1 })
    const later = { today: '2026-12-12', at: morningAfter, until: new Date(morningAfter.getTime() + 60_000) }
    const again = (await take(TALKS, later))!
    expect(again).toMatchObject({ piece: 't/lamp/2', why: 'again', said: [] })
    await judged(again, 2, undefined, undefined, morningAfter)
    const both = await inArea((tx) => listJudgedPieces(tx, { conversationId: 'lamp' }))
    expect(both.map(({ id, score, turns, turnsNow, isLow, scores }) => [id, score, turns, turnsNow, isLow, scores[0]!.result])).toEqual([['t/lamp/2', 2, 2, 2, true, 2], ['t/lamp/1', 5, 1, 2, false, 5]])
    expect((await days('talk', NEXT)).map(({ runs, chosen: taken, judged: done }) => [runs, taken, done])).toEqual([[1, 0, 0]])
  })

  test('before it was judged is taken once more with all of its messages', async () => {
    await raw((sql) => addTalk(sql, 'lamp', { answers: ['2026-12-10T09:00:00Z'] }))
    await talks()
    await goOn('lamp', 2, '2026-12-11T09:00:00Z')
    expect(await take(TALKS)).toMatchObject({ piece: 't/lamp/1', turns: 1 })
    expect(await talks(size(100), { day: NEXT, when: morningAfter })).toEqual({ runs: 1, chosen: 1, again: 0 })
    // the older one was not judged in its day
    expect((await days('talk')).map(({ leftOut, waits }) => [leftOut, waits])).toEqual([[1, 0]])
    expect((await owner`select id, state from quality_pieces order by id`) as unknown[]).toEqual([{ id: 't/lamp/1', state: 'left' }, { id: 't/lamp/2', state: 'waits' }])
  })

  test('that is deleted before or while it is judged leaves nothing but the numbers of its day', async () => {
    await raw((sql) => Promise.all(['one', 'two', 'three'].map((id) => addTalk(sql, id, { answers: ['2026-12-10T09:00:00Z', '2026-12-10T09:05:00Z'] }))))
    await talks()
    const first = (await take(TALKS))!
    await judged(first, 1)
    const second = (await take(TALKS))!
    // its first message, and not the one that it was judged with
    await owner`select forget_rest_of_runs('finance', array[${`${second.conversationId}-r1`}])`
    expect(await inArea((tx) => putScore(tx, second, said(5), PROGRAM))).toBe(false)
    expect(await inArea((tx) => endJudging(tx, second, { program: 'one', score: '5', scores: [], problem: null, at }))).toBe(false)
    const third = (await inArea((tx) => listJudgedPieces(tx, { kind: 'talk' }))).find(({ state }) => state === 'waits')!
    await owner`delete from conversation_turns where conversation_id = ${third.conversationId}`
    await owner`delete from conversations where id = ${third.conversationId}`
    expect(await take(TALKS)).toBeNull()
    expect(await inArea((tx) => listJudgedPieces(tx, {}))).toHaveLength(1)
    await owner`select forget_rest_of_runs('finance', array[${first.runId}])`
    expect((await owner`select (select count(*) from quality_pieces)::int as pieces, (select count(*) from quality_piece_scores)::int as scores`)[0]).toEqual({ pieces: 0, scores: 0 })
    expect(await days('talk')).toMatchObject([{ runs: 3, chosen: 3, judged: 1, low: 1, sum: 1 }])
  })
})

/** The events of one call: what came of it, and after how many milliseconds. */
interface MadeCall {
  tool: string
  agent?: string
  /** `[ms after the event before, type, problem]` */
  ends: Array<[ms: number, type: string, problem?: { code: string; by?: string }]>
}
const addCalls = async (sql: SQL, run: MadeRun, made: readonly MadeCall[]): Promise<void> => {
  await addRun(sql, run)
  let number = 0
  let clock = Date.parse('2026-12-10T08:00:00Z')
  const add = (key: string, type: string, details: object | null, ms: number) => {
    number++
    clock += ms
    return { area_id: 'finance', run_id: run.id, number, key, at: new Date(clock), type, v: 1, actor_kind: 'system', release_digest: 'd', details, digest: 'a'.repeat(64), previous_digest: number === 1 ? null : 'b' }
  }
  const rows = made.flatMap(({ tool, agent = 'desk', ends }, index) => {
    const requestKey = `answer/${index + 1}`
    const [kind, id] = tool.split(':')
    return [add(`${requestKey}/asked`, 'action.asked', { requestKey, step: 'answer', tool: { kind, id }, agentId: agent, forPerson: null, undoes: null }, 1_000), ...ends.map(([ms, type, problem], at) => add(`${requestKey}/${type.split('.')[1]}/${at}`, type, { requestKey, ...(problem && { problem }) }, ms))]
  })
  if (rows.length > 0) await sql`insert into run_events ${sql(rows)}`
}
const DONE = [[200, 'action.done']] as MadeCall['ends']

describe('which calls of tools are judged', () => {
  test('those that the agent asked for in the runs of the day, each once, with what became of it and how long it took', async () => {
    await raw(async (sql) => {
      await addCalls(sql, { id: 'r1', endedAt: '2026-12-10T09:00:00Z' }, [
        { tool: 'read:invoice', ends: DONE },
        // it was tried twice, and that was one call
        { tool: 'read:invoice', ends: [[100, 'action.failed', { code: 'timeout' }], [300, 'action.done']] },
        // a person was asked for an hour, which is not the time of the system
        { tool: 'action:refund', ends: [[50, 'approval.asked'], [3_600_000, 'approval.decided'], [600, 'action.done']] },
        { tool: 'action:refund', ends: [[10, 'action.refused', { code: 'not_allowed', by: 'policy' }]] },
        // a system said no: it was asked
        { tool: 'action:refund', ends: [[70, 'action.refused', { code: 'no_such_invoice', by: 'system' }]] },
        // nobody knew what had become of it, and a day later somebody did
        { tool: 'action:close', ends: [[500, 'action.unknown', { code: 'timeout' }], [86_400_000, 'action.looked_for'], [1_000, 'action.done']] },
        // the program was gone before it was over
        { tool: 'action:close', ends: [] },
        { tool: 'read:made-up', ends: [[1, 'action.refused', { code: 'not_named' }]] },
        { tool: 'read:invoice', agent: 'clerk', ends: DONE },
      ])
      // the run failed, and its calls are looked at all the same
      await addCalls(sql, { id: 'r2', endedAt: '2026-12-10T22:59:59Z', state: 'failed' }, [{ tool: 'read:invoice', ends: DONE }])
      for (const [id, more] of [['r3', { endedAt: '2026-12-10T23:00:00Z' }], ['r4', { endedAt: null }], ['r5', { endedAt: '2026-12-10T09:00:00Z', isTest: true }], ['r6', { endedAt: '2026-12-10T09:00:00Z', isTry: true }], ['r7', { endedAt: '2026-12-10T09:00:00Z', door: 'desk' }]] as const) await addCalls(sql, { id, ...more }, [{ tool: 'read:invoice', ends: DONE }])
    })
    expect(await calls()).toEqual({ runs: 8, chosen: 8 })
    expect((await days('call')).map(({ tool, runs, chosen: taken, failed, refused, times }) => ({ tool, runs, taken, failed, refused, times }))).toEqual([
      { tool: 'action:close', runs: 2, taken: 2, failed: 1, refused: 0, times: [[0, 1], [500, 1]] },
      { tool: 'action:refund', runs: 3, taken: 3, failed: 1, refused: 1, times: [[70, 1], [600, 1]] },
      { tool: 'read:invoice', runs: 3, taken: 3, failed: 0, refused: 0, times: [[200, 2], [400, 1]] },
    ])
    const work = (await take(CALLS))!
    expect(work).toMatchObject({ kind: 'call', conversationId: null, turns: null })
    expect(work.tool).toMatch(/^(read|action):/)
    expect(work.piece).toBe(`c/${work.runId}/${work.event}`)
    expect(await calls()).toBeNull()
  })

  test('can be only those that change something, or only those that failed, and the numbers of all stay', async () => {
    const made = [{ tool: 'read:invoice', ends: DONE }, { tool: 'read:invoice', ends: [[1, 'action.failed', { code: 'timeout' }]] }, { tool: 'action:refund', ends: DONE }, { tool: 'action:refund', ends: [[1, 'action.refused', { code: 'not_allowed' }]] }] as MadeCall[]
    await raw((sql) => addCalls(sql, { id: 'r1', endedAt: '2026-12-10T09:00:00Z' }, made))
    expect(await calls(size(100), { only: 'changes' })).toEqual({ runs: 4, chosen: 2 })
    expect((await days('call')).map(({ tool, runs, chosen: taken, failed, refused }) => [tool, runs, taken, failed, refused])).toEqual([['action:refund', 2, 2, 0, 1], ['read:invoice', 2, 0, 1, 0]])
    await owner`delete from quality_pieces`
    await owner`delete from quality_lots`
    expect(await calls(size(100), { only: 'failed' })).toEqual({ runs: 4, chosen: 1 })
    expect(await take(CALLS)).toMatchObject({ tool: 'read:invoice' })
  })

  test('hold every tool, also a rare one, and a night that is cut off has seen each of them first', async () => {
    const tools = Array.from({ length: 12 }, (_, n) => `read:rare-${n}`)
    await raw(async (sql) => {
      for (let run = 0; run < 200; run++) await addCalls(sql, { id: `r${run}`, endedAt: '2026-12-10T09:00:00Z' }, [...Array.from({ length: 5 }, () => ({ tool: 'read:invoice', ends: DONE })), ...(run < 12 ? [{ tool: tools[run]!, ends: DONE }] : []), ...(run < 60 ? [{ tool: 'action:refund', ends: DONE }] : [])])
    })
    expect(await calls(size(10, 5, 60))).toEqual({ runs: 1_072, chosen: 60 })
    const of_ = Object.fromEntries((await days('call')).map(({ tool, chosen: taken }) => [tool, taken]))
    for (const tool of tools) expect(of_[tool]).toBe(1)
    // of the frequent ones five first, and what is left by the lot of all of them
    expect(of_['action:refund']!).toBeGreaterThanOrEqual(5)
    expect(of_['read:invoice']!).toBeGreaterThan(30)
    const first: string[] = []
    for (let number = 0; number < 14; number++) first.push((await take(CALLS))!.tool)
    expect(new Set(first).size).toBe(14)
  })

  test('show the share that was planted: 8 percent wrong values in 2,000 calls are 8 percent, plus or minus 2', async () => {
    const WRONG = 0.08
    await raw(async (sql) => {
      // the wrong ones lie together, as when a form was changed at noon
      for (let run = 0; run < 400; run++) await addCalls(sql, { id: `r${run}`, endedAt: '2026-12-10T09:00:00Z' }, Array.from({ length: 5 }, () => ({ tool: 'action:refund', ends: DONE })))
    })
    const isWrong = ({ runId }: WorkToJudge): boolean => Number(runId.slice(1)) < 400 * WRONG
    expect(await calls(size(50))).toEqual({ runs: 2_000, chosen: 1_000 })
    for (;;) {
      const work = await take(CALLS)
      if (!work) break
      await judged(work, isWrong(work) ? 2 : 5, 'ready:gave-the-right-values@1', 'Gave the right values')
    }
    const [tool] = await inArea((tx) => listJudgesOfTools(tx, of, { from: DAY, to: DAY }))
    expect(tool).toMatchObject({ tool: 'action:refund', judge: 'ready:gave-the-right-values@1', judged: 1_000 })
    const share = tool!.low / tool!.judged
    console.log(`planted ${100 * WRONG} % of 2,000 calls, and ${(100 * share).toFixed(1)} % are shown out of 1,000 that were judged`)
    expect(Math.abs(share - WRONG)).toBeLessThanOrEqual(0.02)
    expect(await inArea((tx) => listReasons(tx, of, { from: DAY, to: DAY, kind: 'call' }))).toEqual([{ judge: 'ready:gave-the-right-values@1', title: 'Gave the right values', result: 2, least: 1, most: 5, goodFrom: 4, severity: 'high', times: tool!.low }])
  }, 120_000)
})

describe('runs and answers', () => {
  const mixed = () => raw(async (sql) => {
    for (let n = 0; n < 20; n++) await addRun(sql, { id: `r${n}`, endedAt: '2026-12-10T09:00:00Z' })
    for (let n = 0; n < 10; n++) await addTalk(sql, `t${n}`, { answers: ['2026-12-10T09:00:00Z', '2026-12-10T09:10:00Z'] })
  })
  const sample = (lot?: LotOfWork, day = DAY, sizes = size(100)) => inArea((tx) => takeSample(tx, of, day, sizes, at, lot))

  test('are in one lot together as before, and each kind has its own numbers', async () => {
    await mixed()
    expect(await sample()).toEqual({ runs: 40, chosen: 40 })
    for (let n = 0; n < 40; n++) {
      const work = (await take({ kind: 'run', covers: ['run', 'answer'] }))!
      expect(work.kind).toBe(work.workflow === 'refund' ? 'run' : 'answer')
      await judged(work, work.kind === 'run' ? 5 : 2)
    }
    expect((await inArea((tx) => listQualityDays(tx, { from: DAY, to: DAY, of }))).map(({ runs, judged: done, low, sum }) => [runs, done, low, sum])).toEqual([[40, 40, 20, 140]])
    expect([await days('run'), await days('answer')].map(([one]) => [one!.runs, one!.judged, one!.low, one!.sum])).toEqual([[20, 20, 0, 100], [20, 20, 20, 40]])
    const [answers, runs] = [await inArea((tx) => listJudgesOfDays(tx, of, { from: DAY, to: DAY, kind: 'answer' })), await inArea((tx) => listJudgesOfDays(tx, of, { from: DAY, to: DAY, kind: 'run' }))]
    expect([answers[0]!.low, runs[0]!.low]).toEqual([20, 0])
    expect((await inArea((tx) => listVersionsOfDays(tx, of, { from: DAY, to: DAY, kind: 'answer' }))).map(({ version, runs: there, judged: done, sum }) => [version, there, done, sum])).toEqual([['1.0.0', 20, 20, 40]])
    expect(new Set((await inArea((tx) => listJudgedRuns(tx, { of, kind: 'answer', limit: 100 }))).map(({ kind }) => kind))).toEqual(new Set(['answer']))
    expect(await inArea((tx) => listJudgedRuns(tx, { of, kind: 'run', low: true }))).toEqual([])
    expect(await inArea((tx) => listJudgedRuns(tx, { of, judge: 'ready:reached-the-goal@1', result: 2, limit: 100 }))).toHaveLength(20)
    expect(await inArea((tx) => listJudgedRuns(tx, { of, judge: 'ready:tone@1' }))).toEqual([])
  })

  test('have lots of their own when the settings say so, and none is drawn twice when that is said in the middle of a day', async () => {
    await mixed()
    expect([await sample(ANSWERS, DAY, size(10)), await sample(RUNS, DAY, size(50))]).toEqual([{ runs: 20, chosen: 2 }, { runs: 20, chosen: 10 }])
    expect((await inArea((tx) => listQualityDays(tx, { from: DAY, to: DAY, of }))).map(({ runs, chosen: taken, waits }) => [runs, taken, waits])).toEqual([[40, 12, 12]])
    expect(await take(ANSWERS)).toMatchObject({ kind: 'answer' })
    expect([(await take(ANSWERS))?.kind, await take(ANSWERS)]).toEqual(['answer', null])
    await owner`delete from quality_runs`
    await owner`delete from quality_lots`
    await owner`delete from quality_agents`
    await owner`delete from quality_days`
    // the answers were in the lot of the runs, and at noon somebody gives them their own
    expect(await sample()).toEqual({ runs: 40, chosen: 40 })
    expect(await sample(ANSWERS)).toBeNull()
    expect(await sample(RUNS)).toBeNull()
    expect(await sample(ANSWERS, NEXT)).toEqual({ runs: 0, chosen: 0 })
  })

  test('that were wrong are judged only where their kind is', async () => {
    await mixed()
    await sample(RUNS)
    await owner`delete from quality_runs`
    await raw((sql) => Promise.all(['r1', 't1-r1'].map((id) => sql`insert into run_marks (area_id, run_id, person_id, is_good, at) values ('finance', ${id}, 'prs_mia', false, '2026-12-10T10:00:00Z')`)))
    expect(await inArea((tx) => takeWrongRuns(tx, of, { from: DAY, to: DAY, most: 100, at, lot: RUNS }))).toBe(1)
    expect((await inArea((tx) => listJudgedRuns(tx, {}))).map(({ runId, kind, why }) => [runId, kind, why])).toEqual([['r1', 'run', 'mark']])
    await owner`delete from run_marks`
  })

  test('that a program of before has chosen and judged count under their kind too', async () => {
    await mixed()
    await sample(undefined, DAY, size(5))
    // it knows neither the kinds nor their days
    await owner`update quality_runs set kind = null`
    await owner`delete from quality_kind_days`
    const work = (await take({ kind: 'run', covers: ['run', 'answer'] }))!
    expect(work.kind).toBe(work.workflow === 'refund' ? 'run' : 'answer')
    await judged(work, 4)
    expect(await days(work.kind)).toMatchObject([{ runs: 40, chosen: 2, judged: 1, sum: 4 }])
  })
})

describe('the money of a day', () => {
  const hold = (work: WorkToJudge, most: string, limit = '1', limitOfKind: string | null = null) => inArea((tx) => holdJudgingMoney(tx, work, { program: 'one', today: NEXT, most, limit, limitOfKind }))
  test('is one for all four kinds, also when all ask at the same moment, and one kind can have less', async () => {
    await raw(async (sql) => {
      for (let n = 0; n < 4; n++) {
        await addCalls(sql, { id: `r${n}`, endedAt: '2026-12-10T09:00:00Z' }, [{ tool: 'read:invoice', ends: DONE }])
        await addTalk(sql, `t${n}`, { answers: ['2026-12-10T09:00:00Z'] })
      }
    })
    await inArea(async (tx) => {
      await takeSample(tx, of, DAY, size(100), at, ANSWERS)
      await takeSample(tx, of, DAY, size(100), at, RUNS)
      await takeTalks(tx, of, DAY, { ...size(100), quietMinutes: 30 }, at)
      await takeCalls(tx, of, DAY, { ...size(100), only: 'all' }, at)
    })
    const works: WorkToJudge[] = []
    for (const lot of [RUNS, ANSWERS, TALKS, CALLS]) for (let n = 0; n < 3; n++) works.push((await take(lot))!)
    expect(new Set(works.map(({ kind }) => kind)).size).toBe(4)
    const held = await Promise.all(works.map((work) => hold(work, '0.3')))
    expect(held.filter(Boolean)).toHaveLength(3)
    const lucky = works[held.indexOf(true)]!
    await inArea((tx) => payForJudging(tx, lucky, { program: 'one', today: NEXT, held: '0.3', spent: '0.05' }))
    expect([await inArea((tx) => judgingMoneySpent(tx, of, NEXT)), await inArea((tx) => judgingMoneySpent(tx, of, NEXT, lucky.kind))]).toEqual(['0.05', '0.05'])
    expect(await inArea((tx) => listJudgingCostsOfKinds(tx, { from: NEXT, to: NEXT }))).toEqual([{ ...of, day: NEXT, kind: lucky.kind, usd: '0.05' }])
    for (const work of works) await inArea((tx) => letJudgingWait(tx, work, { program: 'one', problem: null, nextAt: at, isBroken: false }))
    // 0.95 are left, and of these 0.2 for calls
    const call = (await take(CALLS))!
    const talk = (await take(TALKS))!
    const before = Number(await inArea((tx) => judgingMoneySpent(tx, of, NEXT, 'call')))
    expect([await hold(call, String(0.21 - before), '1', '0.2'), await hold(call, String(0.2 - before), '1', '0.2'), await hold(call, '0.001', '1', '0.2'), await hold(talk, '0.7', '1')]).toEqual([false, true, false, true])
  })
  test('of a program that died counts as spent, for its kind too', async () => {
    await raw((sql) => addTalk(sql, 'lamp', { answers: ['2026-12-10T09:00:00Z'] }))
    await talks()
    expect(await hold((await take(TALKS))!, '0.4')).toBe(true)
    const later = new Date(at.getTime() + 60_000)
    expect(await take(TALKS, { program: 'two', at: later, until: new Date(later.getTime() + 60_000) })).not.toBeNull()
    expect([await inArea((tx) => judgingMoneySpent(tx, of, NEXT)), await inArea((tx) => judgingMoneySpent(tx, of, NEXT, 'talk'))]).toEqual(['0.4', '0.4'])
  })
})

describe('the numbers of a kind', () => {
  test('keep a warning at the tool that it is about, and another area sees nothing', async () => {
    await raw((sql) => addCalls(sql, { id: 'r1', endedAt: '2026-12-10T09:00:00Z' }, [{ tool: 'read:invoice', ends: DONE }, { tool: 'action:refund', ends: DONE }]))
    await calls()
    const warn = (tool: string) => inArea((tx) => noteWarned(tx, { ...of, day: DAY, version: '1.0.0', kind: 'call', tool }, 'under'))
    expect([await warn('read:invoice'), await warn('read:invoice'), await warn('read:other')]).toEqual([true, false, false])
    expect((await days('call')).map(({ tool, warned }) => [tool, warned])).toEqual([['action:refund', null], ['read:invoice', 'under']])
    const all = (area: string) => inArea(async (tx) => [await listKindDays(tx, { from: DAY, to: DAY }), await listJudgedPieces(tx, {})].map((one) => one.length), area)
    expect([await all('sales'), await all('finance')]).toEqual([[0, 0], [2, 2]])
  })

  test('list the worst first, page by page, for one tool and one reason', async () => {
    await raw(async (sql) => { for (let n = 0; n < 30; n++) await addCalls(sql, { id: `r${n}`, endedAt: '2026-12-10T09:00:00Z' }, [{ tool: n % 2 ? 'read:invoice' : 'action:refund', ends: DONE }]) })
    await calls()
    for (let n = 0; n < 30; n++) await judged((await take(CALLS))!, [5, 3, 1][n % 3]!)
    const found: Array<Awaited<ReturnType<typeof listJudgedPieces>>[number]> = []
    for (;;) {
      const last = found.at(-1)
      const page = await inArea((tx) => listJudgedPieces(tx, { of, kind: 'call', low: true, worstFirst: true, limit: 7, before: last && { day: last.day, id: last.id, severity: last.severity } }))
      found.push(...page)
      if (page.length < 7) break
    }
    expect(found.map(({ score }) => score)).toEqual([...Array.from({ length: 10 }, () => 1), ...Array.from({ length: 10 }, () => 3)])
    expect(new Set(found.map(({ id }) => id)).size).toBe(20)
    const some = await inArea((tx) => listJudgedPieces(tx, { of, kind: 'call', tool: 'read:invoice', judge: 'ready:reached-the-goal@1', result: 1, limit: 100 }))
    expect(some.length).toBeGreaterThan(0)
    expect(new Set(some.map(({ tool, score }) => `${tool} ${score}`))).toEqual(new Set(['read:invoice 1']))
    expect(await inArea((tx) => listJudgedPieces(tx, { of, kind: 'call', forPerson: 'prs_mia' }))).toEqual([])
  })
})
