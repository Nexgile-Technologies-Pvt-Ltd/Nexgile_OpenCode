/** Which runs are judged (QUA-2), in a database with 10,000 runs of one day. `SAMPLE_RUNS=100000` takes a day with so many. */
import { severityOf } from '@nexgile/agent-spec/judges'
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import {
  type AreaTx, compareMarks, endJudging, holdJudgingMoney, type JudgedRunRow, judgingMoneySpent, letJudgingWait, listFoundByJudges, listJudgedRuns, listJudgesOfDays, listJudgingCosts, listMarks, listQualityDays, noteWarned, payForJudging, putMark, putPerson, putScore, takeSample, takeWorkToJudge,
  takeWrongRuns, type WorkToJudge,
} from '../../store/index.ts'
import { addTestRelease, createTestStore, type TestStore } from '../../store/testing/index.ts'

const RUNS = Number(process.env.SAMPLE_RUNS ?? 10_000)
const of = { package: 'refunds', agent: 'writer' }
/** The day on which all of them ended, in Berlin, and the morning after it. */
const DAY = '2026-12-10'
const at = new Date('2026-12-10T23:10:00Z')
const STARTERS = ['event', 'api', 'person', 'schedule']

let t: TestStore
let owner: SQL
let releaseId: string
beforeAll(async () => {
  t = await createTestStore()
  owner = new SQL(t.ownerUrl, { max: 1 })
  await owner`update areas set time_zone = 'Europe/Berlin' where id = 'finance'`
  releaseId = await addTestRelease(t.store, 'finance')
  await owner.begin(async (sql) => {
    // the rows are written as they stand at last, and triggers ask for the way to there
    await sql`set local session_replication_role = replica`
    // they end all day long, three in the first and the last minute too, and one kind of start comes only at night
    await sql`create temporary table made on commit drop as
      select 'run-' || i as id, '2026-12-09T23:00:00Z'::timestamptz + (i - 1) * (interval '24 hours' / ${RUNS}::int) as at, (array['event', 'api', 'person', 'schedule'])[case when i <= ${RUNS}::int / 10 then 4 else 1 + i % 3 end] as starter, i from generate_series(1, ${RUNS}::int) i`
    await sql`insert into cases (area_id, id, package, workflow, key, run_id, key_until, created_at) select 'finance', id, 'refunds', 'refund', id, id, at, at from made`
    await sql`insert into runs (area_id, id, case_id, release_id, package, workflow, state, started_by_kind, started_by, input, created_at, started_at, ended_at) select 'finance', id, id, ${releaseId}, 'refunds', 'refund', 'done', starter, 'x', '{}', at, at, at from made`
    await sql`insert into run_facts (area_id, run_id, case_id, at, package, workflow, release_id, state, started_by_kind, started_by, worked_ms, uses) select 'finance', id, id, at, 'refunds', 'refund', ${releaseId}, 'done', starter, 'x', 1, array['agent:reader', 'agent:writer'] from made`
  })
  await owner`vacuum analyze`
}, 300_000)
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})
beforeEach(async () => {
  for (const table of ['quality_agents', 'quality_runs', 'quality_days', 'quality_costs', 'run_marks']) await owner`delete from ${owner(table)}`
})

const inArea = <T>(work: (tx: AreaTx) => Promise<T>, area = 'finance'): Promise<T> => t.store.inArea(area, work)
const size = (percent: number, atLeast = 0, atMost = 1_000) => ({ percent, atLeast, atMost })
const sample = (percent: number, atLeast?: number, atMost?: number, day = DAY) => inArea((tx) => takeSample(tx, of, day, size(percent, atLeast, atMost), at))
const chosen = async (): Promise<string[]> => ((await owner`select run_id as id from quality_runs order by place`) as Array<{ id: string }>).map(({ id }) => id)
const PROGRAM = { program: 'one', today: '2026-12-11', at, until: new Date(at.getTime() + 60_000) }
const take = (more: Partial<typeof PROGRAM> = {}, whose = of) => inArea((tx) => takeWorkToJudge(tx, whose, { ...PROGRAM, ...more }))
/** 1 is critical, 2 is high, and 3 is low. */
const HOW_BAD = { critical: 1, high: 2 }
const score = (result: number | null, judge = 'judge:polite') => ({ judge, title: 'Polite', result, least: 1, most: 5, goodFrom: 4, severity: severityOf(HOW_BAD, result, 4), problem: result === null ? 'judge_unclear' : null, model: 'large', reason: null, costUsd: '0.01' })
async function judged(run: WorkToJudge, result: number | null): Promise<void> {
  await inArea(async (tx) => {
    expect(await putScore(tx, run, score(result), PROGRAM)).toBe(true)
    expect(await endJudging(tx, run, { program: 'one', score: result === null ? null : String(result), scores: result === null ? [] : [{ judge: 'judge:polite', title: 'Polite', score: String(result), isLow: result < 4, severity: severityOf(HOW_BAD, result, 4) }], problem: result === null ? 'judge_unclear' : null, at })).toBe(true)
  })
}

describe('the sample of a day', () => {
  test(`is fair: of ${RUNS} runs, every hour and every kind of start is in it as often as in the whole`, async () => {
    const began = performance.now()
    expect(await sample(10)).toEqual({ runs: RUNS, chosen: Math.min(1_000, RUNS / 10) })
    const took = performance.now() - began
    console.log(`the sample of a day with ${RUNS} runs is taken in ${took.toFixed(0)} ms`)
    expect(took).toBeLessThan(5_000)
    const taken = new Set(await chosen())
    expect(taken.size).toBe(Math.min(1_000, RUNS / 10))
    const all = (await owner`select id, extract(hour from ended_at)::int as hour, started_by_kind as starter from runs`) as Array<{ id: string; hour: number; starter: string }>
    // far from what chance does: by chi squared, one sample of a thousand would be so far off
    const far = (keyOf: (run: (typeof all)[number]) => string | number): { groups: number; chi: number } => {
      const groups = [...Map.groupBy(all, keyOf).values()]
      const chi = groups.reduce((sum, group) => {
        const expected = (group.length * taken.size) / all.length
        return sum + (group.filter(({ id }) => taken.has(id)).length - expected) ** 2 / expected
      }, 0)
      return { groups: groups.length, chi }
    }
    const hours = far(({ hour }) => hour)
    const starters = far(({ starter }) => starter)
    expect([hours.groups, starters.groups]).toEqual([24, STARTERS.length])
    expect(hours.chi).toBeLessThan(49.7)
    expect(starters.chi).toBeLessThan(16.3)
  })
  test('has as many as the settings say: a part of them, at least and at most, and never more than there are', async () => {
    const sizes: Array<[[number, number, number], number]> = [[[0, 0, 1_000], 0], [[0, 3, 1_000], 3], [[0.001, 0, 1_000], 1], [[50, 0, 20], 20], [[100, 0, 1_000], Math.min(1_000, RUNS)]]
    for (const [asked, count] of sizes) {
      expect((await sample(...asked))!.chosen).toBe(count)
      expect(await chosen()).toHaveLength(count)
      await owner`delete from quality_agents`
      await owner`delete from quality_runs`
    }
    // three runs a day, and all of them are wanted
    await inArea((tx) => takeSample(tx, { ...of, agent: 'nobody' }, DAY, size(100, 5), at))
    expect(await chosen()).toEqual([])
  })
  test('is taken once, also when two programs begin at the same moment, and a part of it is a fair sample too', async () => {
    const both = await Promise.all([sample(1), sample(1), sample(1)])
    expect(both.filter((one) => one !== null)).toEqual([{ runs: RUNS, chosen: RUNS / 100 }])
    expect(await sample(100)).toBeNull()
    const inLot = await chosen()
    expect(inLot).toEqual(inLot.toSorted((a, b) => (Bun.MD5.hash(a, 'hex') < Bun.MD5.hash(b, 'hex') ? -1 : 1)))
    // whichever part of the day it is judged in: they come in the order of the lot
    expect([(await take())!.runId, (await take({ program: 'two' }))!.runId]).toEqual(inLot.slice(0, 2))
    // an earlier day is not taken afterwards
    expect(await sample(100, 0, 10, '2026-12-09')).toBeNull()
  })
  test('holds only runs that ended well on this day, with an agent of this name, and whose data is there', async () => {
    const [first, ...others] = ['run-1', 'run-2', 'run-3', 'run-4', 'run-5', 'run-6', 'run-7']
    const before = (await owner`select * from runs where id in ${owner([first, ...others])}`) as object[]
    expect(before).toHaveLength(7)
    await owner.begin(async (sql) => {
      await sql`set local session_replication_role = replica`
      await sql`update runs set ended_at = '2026-12-09T22:59:59Z' where id = 'run-1'`
      await sql`update runs set ended_at = '2026-12-10T23:00:00Z' where id = 'run-2'`
      await sql`update runs set state = 'failed' where id = 'run-3'`
      await sql`update runs set is_test = true where id = 'run-4'`
      await sql`update cases set data_key_destroyed_at = now() where id = 'run-5'`
      await sql`update cases set is_try = true where id = 'run-6'`
      await sql`update run_facts set uses = '{agent:reader}' where run_id = 'run-7'`
    })
    expect(await sample(100)).toEqual({ runs: RUNS - 7, chosen: Math.min(1_000, RUNS - 7) })
    expect((await chosen()).filter((id) => [first, ...others].includes(id))).toEqual([])
    await owner.begin(async (sql) => {
      await sql`set local session_replication_role = replica`
      await sql`update runs set ended_at = created_at, state = 'done', is_test = false`
      await sql`update cases set data_key_destroyed_at = null, is_try = false`
      await sql`update run_facts set uses = '{agent:reader,agent:writer}'`
    })
  })
})

describe('a run that waits for its judges', () => {
  test('belongs to one program at a time, and to another one when that one is gone', async () => {
    await sample(0, 1)
    const run = (await take())!
    expect(run).toMatchObject({ ...of, day: DAY, why: 'sample', tries: 0, said: [], workflow: 'refund', caseId: run.runId })
    expect(await take({ program: 'two' })).toBeNull()
    expect(await inArea((tx) => putScore(tx, run, score(5), PROGRAM))).toBe(true)
    const later = new Date(at.getTime() + 60_000)
    // what one judge has said is not asked again
    expect(await take({ program: 'two', at: later, until: new Date(later.getTime() + 60_000) })).toMatchObject({ runId: run.runId, said: [{ judge: 'judge:polite', result: 5, problem: null }] })
    // the first one comes back, and nothing of what it brings counts
    expect(await inArea((tx) => putScore(tx, run, score(1, 'judge:late'), PROGRAM))).toBe(false)
    expect(await inArea((tx) => endJudging(tx, run, { program: 'one', score: '1', scores: [], problem: null, at }))).toBe(false)
    expect((await inArea((tx) => listJudgedRuns(tx, {}))).map(({ scores }) => scores.map(({ judge }) => judge))).toEqual([['judge:polite']])
  })
  test('comes again only after its pause, and counts how often something broke', async () => {
    await sample(0, 1)
    const run = (await take())!
    const nextAt = new Date(at.getTime() + 5_000)
    await inArea((tx) => letJudgingWait(tx, run, { program: 'one', problem: 'judge_away', nextAt, isBroken: false }))
    expect(await take()).toBeNull()
    expect(await take({ at: nextAt })).toMatchObject({ tries: 0 })
    await inArea((tx) => letJudgingWait(tx, run, { program: 'one', problem: 'broken', nextAt, isBroken: true }))
    expect(await take({ at: nextAt })).toMatchObject({ tries: 1 })
  })
  test('does not use the money of the next day, which is for the sample of this one', async () => {
    await sample(0, 2)
    expect(await take({ today: '2026-12-12' })).toBeNull()
    // the sample of a day without runs is taken too
    await sample(0, 2, 2, '2026-12-11')
    expect(await inArea((tx) => listQualityDays(tx, { from: DAY, to: DAY }))).toMatchObject([{ waits: 0, leftOut: 2 }])
    expect(await take()).toBeNull()
  })
  test('is given up when the sample of a newer day is there, and that is a gap with its reason', async () => {
    await sample(0, 5)
    const [first, second] = [(await take())!, (await take())!]
    await judged(first, 5)
    await inArea((tx) => letJudgingWait(tx, second, { program: 'one', problem: 'judge_away', nextAt: at, isBroken: false }))
    expect(await sample(5, 0, 10, '2026-12-11')).toEqual({ runs: 0, chosen: 0 })
    expect(await inArea((tx) => listQualityDays(tx, { from: DAY, to: DAY }))).toMatchObject([{ day: DAY, runs: RUNS, chosen: 5, judged: 1, leftOut: 4, waits: 0, problem: 'judge_away', noResult: 0 }])
    expect(await take({ at: new Date(at.getTime() + 3_600_000) })).toBeNull()
  })
})

describe('how bad a finding is', () => {
  test('stands at the judge and at the run, and the day counts the critical ones', async () => {
    await sample(0, 6)
    for (const result of [5, 3, 1, 2, 1, null]) await judged((await take())!, result)
    const [day] = await inArea((tx) => listQualityDays(tx, { from: DAY, to: DAY, of }))
    expect(day).toMatchObject({ judged: 5, low: 4, critical: 2 })
    expect(await inArea((tx) => listJudgesOfDays(tx, of, { from: DAY, to: DAY }))).toMatchObject([{ judged: 5, low: 4, critical: 2 }])
    const all = await inArea((tx) => listJudgedRuns(tx, {}))
    expect(all.map(({ severity, scores }) => [scores[0]!.result, severity, scores[0]!.severity]).toSorted((a, b) => Number(a[0]) - Number(b[0]))).toEqual([[null, null, null], [1, 'critical', 'critical'], [1, 'critical', 'critical'], [2, 'high', 'high'], [3, 'low', 'low'], [5, null, null]])
  })

  test('puts the worst first when somebody asks for that, page by page, and leaves the others by their day', async () => {
    await sample(0, 40)
    const results = Array.from({ length: 40 }, (_, index) => [3, 1, 5, 2, 3, 2][index % 6]!)
    for (const result of results) await judged((await take())!, result)
    const paged = async (worstFirst: boolean, limit: number) => {
      const found: JudgedRunRow[] = []
      for (;;) {
        const last = found.at(-1)
        const page = await inArea((tx) => listJudgedRuns(tx, { of, low: true, worstFirst, limit, before: last && { day: last.day, runId: last.runId, agent: last.agent, severity: last.severity } }))
        found.push(...page)
        if (page.length < limit) return found
      }
    }
    const worst = await paged(true, 7)
    const low = results.filter((result) => result < 4)
    expect(worst).toHaveLength(low.length)
    expect(new Set(worst.map(({ runId }) => runId)).size).toBe(low.length)
    expect(worst.map(({ severity }) => severity)).toEqual([...low.filter((one) => one === 1).map(() => 'critical' as const), ...low.filter((one) => one === 2).map(() => 'high' as const), ...low.filter((one) => one === 3).map(() => 'low' as const)])
    const newest = await paged(false, 7)
    expect(newest.map(({ runId }) => runId)).toEqual(newest.map(({ runId }) => runId).toSorted().toReversed())
    expect(newest).toHaveLength(low.length)
    // whoever asks for the words of one judge gets no word of a case
    const found = await inArea((tx) => listFoundByJudges(tx, { from: new Date(at.getTime() - 1), to: at }))
    expect(found.map(({ severity, findings }) => [severity, findings])).toEqual([['critical', low.filter((one) => one === 1).length], ['high', low.filter((one) => one === 2).length], ['low', low.filter((one) => one === 3).length]])
    expect(found[0]).toEqual({ ...of, judge: 'judge:polite', title: 'Polite', severity: 'critical', findings: expect.any(Number), first: at, last: at })
    expect(await inArea((tx) => listFoundByJudges(tx, { from: new Date(at.getTime() - 1), to: at, package: 'other' }))).toEqual([])
    expect(await inArea((tx) => listFoundByJudges(tx, { from: at, to: new Date(at.getTime() + 1) }))).toEqual([])
    expect(await inArea((tx) => listFoundByJudges(tx, { from: new Date(0), to: at }), 'shop')).toEqual([])
  })
})

describe('the numbers of a day', () => {
  test('name a judge that never gave a result, also when another one judged the same runs', async () => {
    await sample(0, 2)
    for (const [index, result] of [5, 4].entries()) {
      const run = (await take())!
      await inArea((tx) => putScore(tx, run, { ...score(null), judge: 'ready:tone@1', title: 'Tone', problem: index === 0 ? 'judge_away' : 'judge_unclear' }, PROGRAM))
      await judged(run, result)
    }
    expect(await inArea((tx) => listQualityDays(tx, { from: DAY, to: DAY, of }))).toMatchObject([{ judged: 2, noResult: 0, problem: null }])
    const judges = (from: string) => inArea((tx) => listJudgesOfDays(tx, of, { from, to: '2026-12-12' }))
    expect(await judges(DAY)).toEqual([
      { judge: 'judge:polite', title: 'Polite', judged: 2, low: 0, critical: 0, sum: 9, noResult: 0, problem: null },
      { judge: 'ready:tone@1', title: 'Tone', judged: 0, low: 0, critical: 0, sum: 0, noResult: 2, problem: expect.stringMatching(/^judge_(away|unclear)$/) },
    ])
    expect(await judges('2026-12-11')).toEqual([])
  })

  test('are the sums of its sample, without a link to any run, and stay when the runs are deleted', async () => {
    await sample(0, 3)
    for (const result of [5, 2, null]) await judged((await take())!, result)
    const days = () => inArea((tx) => listQualityDays(tx, { from: DAY, to: DAY, of }))
    const [day] = await days()
    expect(day).toMatchObject({ ...of, chosen: 3, judged: 2, low: 1, sum: 7, squares: 29, noResult: 1, leftOut: 0, waits: 0, problem: 'judge_unclear', installedAt: expect.any(Date) })
    expect(await inArea((tx) => listJudgesOfDays(tx, of, { from: DAY, to: DAY }))).toEqual([{ judge: 'judge:polite', title: 'Polite', judged: 2, low: 1, critical: 0, sum: 7, noResult: 1, problem: 'judge_unclear' }])
    const runs = await inArea((tx) => listJudgedRuns(tx, {}))
    expect(runs).toHaveLength(3)
    await owner`select forget_rest_of_runs('finance', array(select id from runs where area_id = 'finance'))`
    expect(await days()).toEqual([day!])
    expect((await owner`select (select count(*) from quality_runs)::int as runs, (select count(*) from quality_scores)::int as scores`)[0]).toEqual({ runs: 0, scores: 0 })
    // no number and no text of the table says which runs they were
    const kept = JSON.stringify([await owner`select * from quality_days`, await owner`select * from quality_day_scores`])
    for (const { runId } of runs) expect(kept).not.toContain(`"${runId}"`)
  })
  test('another area sees nothing of them', async () => {
    await sample(0, 1)
    await judged((await take())!, 1)
    const all = (area: string) => inArea(async (tx) => [await listQualityDays(tx, { from: DAY, to: DAY }), await listJudgedRuns(tx, {}), await listJudgesOfDays(tx, of, { from: DAY, to: DAY }), await listJudgingCosts(tx, { from: DAY, to: '2026-12-12' })].map((one) => one.length), area)
    expect(await all('sales')).toEqual([0, 0, 0, 0])
    expect(await all('finance')).toEqual([1, 1, 1, 0])
  })
  test('a warning is noted once, at its day', async () => {
    await sample(0, 1)
    const { version } = (await inArea((tx) => listQualityDays(tx, { from: DAY, to: DAY })))[0]!
    expect([await inArea((tx) => noteWarned(tx, { ...of, day: DAY, version }, 'under')), await inArea((tx) => noteWarned(tx, { ...of, day: DAY, version }, 'fell'))]).toEqual([true, false])
    expect(await inArea((tx) => listQualityDays(tx, { from: DAY, to: DAY }))).toMatchObject([{ warned: 'under' }])
  })
})

describe('the money of a day', () => {
  const hold = (run: WorkToJudge, most: string, limit = '1') => inArea((tx) => holdJudgingMoney(tx, run, { program: 'one', today: PROGRAM.today, most, limit }))
  test('is never more than its limit, also when ten ask at the same moment', async () => {
    await sample(0, 10)
    const runs: WorkToJudge[] = []
    for (let number = 0; number < 10; number++) runs.push((await take())!)
    const held = await Promise.all(runs.map((run) => hold(run, '0.3')))
    expect(held.filter(Boolean)).toHaveLength(3)
    const lucky = runs[held.indexOf(true)]!
    await inArea((tx) => payForJudging(tx, lucky, { program: 'one', today: PROGRAM.today, held: '0.3', spent: '0.05' }))
    expect(await inArea((tx) => judgingMoneySpent(tx, of, PROGRAM.today))).toBe('0.05')
    // 0.05 is spent and 0.6 are set aside
    expect([await hold(lucky, '0.36'), await hold(lucky, '0.35')]).toEqual([false, true])
    // another agent and another day have their own
    expect(await inArea((tx) => judgingMoneySpent(tx, { ...of, agent: 'reader' }, PROGRAM.today))).toBe('0')
    expect(await inArea((tx) => listJudgingCosts(tx, { from: '2026-12-11', to: '2026-12-11' }))).toEqual([{ ...of, day: '2026-12-11', usd: '0.05' }])
  })
  test('of a program that died counts as spent, because a model may have answered it', async () => {
    await sample(0, 1)
    const run = (await take())!
    expect(await hold(run, '0.4')).toBe(true)
    const later = new Date(at.getTime() + 60_000)
    expect(await take({ program: 'two', at: later, until: new Date(later.getTime() + 60_000) })).not.toBeNull()
    expect(await inArea((tx) => judgingMoneySpent(tx, of, PROGRAM.today))).toBe('0.4')
    // that one is gone too, and nobody judges the run any more
    await owner`update quality_runs set held_usd = 0.2`
    const muchLater = new Date(at.getTime() + 3_600_000)
    await inArea((tx) => takeSample(tx, of, '2026-12-11', size(5), muchLater))
    expect(await inArea((tx) => listJudgingCosts(tx, { from: '2026-12-11', to: '2026-12-11' }))).toMatchObject([{ usd: '0.6' }])
  })
})

describe('what people think of a run', () => {
  let mia: string
  let tom: string
  beforeAll(async () => {
    [mia, tom] = (await Promise.all(['mia', 'tom'].map((name) => t.store.asAdministrator((tx) => putPerson(tx, { id: `prs_${name}`, issuer: 'https://acme.test', subject: name, email: `${name}@acme.test`, name, at }))))).map(({ id }) => id) as [string, string]
  })
  const mark = (runId: string, isGood: boolean | null, personId = mia) => inArea((tx) => putMark(tx, { runId, personId, at, mark: isGood === null ? null : { isGood, why: null } }))
  const counts = async () => (await inArea((tx) => listQualityDays(tx, { from: DAY, to: DAY, of }))).map(({ marksGood, marksBad, runs }) => [marksGood, marksBad, runs])

  test('counts once for each person, can be changed and taken back, and is there before the sample is taken', async () => {
    expect([await mark('run-9', true), await mark('run-9', true), await mark('run-9', false, tom)]).toEqual([true, true, true])
    expect(await counts()).toEqual([[1, 1, 0]])
    expect((await inArea((tx) => listMarks(tx, ['run-9', 'run-8']))).map(({ runId, personId, isGood }) => [runId, personId, isGood]).toSorted()).toEqual([['run-9', mia, true], ['run-9', tom, false]].toSorted())
    await mark('run-9', false)
    expect(await counts()).toEqual([[0, 2, 0]])
    await mark('run-9', null)
    await mark('run-9', null)
    expect(await counts()).toEqual([[0, 1, 0]])
    await sample(0, 1)
    expect(await counts()).toEqual([[0, 1, RUNS]])
    expect(await mark('no-run', true)).toBe(false)
  })
  test('ten marks of one person at the same moment are one', async () => {
    await Promise.all(Array.from({ length: 10 }, (_, number) => mark('run-9', number % 2 === 0)))
    const [[good, bad]] = (await counts()) as [[number, number]]
    expect([good + bad, (await inArea((tx) => listMarks(tx, ['run-9']))).length]).toEqual([1, 1])
  })
  test('a bad one, and a repair, are always judged, after the sample, and say nothing about the average', async () => {
    await mark('run-20', false)
    await mark('run-21', true)
    await owner.begin(async (sql) => {
      await sql`set local session_replication_role = replica`
      await sql`insert into run_events (area_id, run_id, number, key, at, type, v, actor_kind, release_digest, digest) select 'finance', 'run-22', 1, 'k', ${at}, 'step.retried', 1, 'person', digest, digest from releases where id = ${releaseId}`
      await sql`insert into action_attempts (area_id, id, run_id, request_key, action, key, input_digest, state, sends, claimed_at, sent_at, ended_at, undoes) select 'finance', 'undo-1', 'run-23', 'k', 'book', 'k', digest, 'done', 1, ${at}, ${at}, ${at}, 'first' from releases where id = ${releaseId}`
    })
    await sample(0, 1)
    const wrong = () => inArea((tx) => takeWrongRuns(tx, of, { from: DAY, to: DAY, most: 100, at }))
    expect([await wrong(), await wrong()]).toEqual([3, 0])
    const [sampled, ...others] = [(await take())!, (await take())!, (await take())!, (await take())!]
    expect(sampled!.why).toBe('sample')
    expect(others.map(({ runId, why }) => [runId, why]).toSorted()).toEqual([['run-20', 'mark'], ['run-22', 'repair'], ['run-23', 'repair']])
    await judged(sampled!, 5)
    for (const run of others) await judged(run, 1)
    expect(await inArea((tx) => listQualityDays(tx, { from: DAY, to: DAY, of }))).toMatchObject([{ judged: 1, sum: 5, low: 0 }])
    expect((await inArea((tx) => listJudgedRuns(tx, { low: true }))).map(({ runId }) => runId).toSorted()).toEqual(['run-20', 'run-22', 'run-23'])
    await owner.begin(async (sql) => {
      await sql`set local session_replication_role = replica`
      await sql`delete from run_events`
      await sql`delete from action_attempts`
    })
  })
  test('are read page by page: a run in which two agents were judged stands there twice, and a page that ends between them leaves none out', async () => {
    await sample(0, 3)
    await owner`insert into quality_runs (area_id, run_id, agent, package, day, version, why, place, chosen_at) select area_id, run_id, 'reader', package, day, version, why, place || '-reader', chosen_at from quality_runs`
    const all = (await inArea((tx) => listJudgedRuns(tx, {}))).map(({ runId, agent }) => `${runId} ${agent}`)
    expect(all).toHaveLength(6)
    const read: string[] = []
    for (let before: { day: string; runId: string; agent: string } | undefined; ;) {
      const [row] = await inArea((tx) => listJudgedRuns(tx, { ...(before && { before }), limit: 1 }))
      if (!row) break
      read.push(`${row.runId} ${row.agent}`)
      before = row
    }
    expect(read).toEqual(all)
  })
  test('can be compared with the judges: in how many runs both say the same', async () => {
    await sample(0, 4)
    const runs = [(await take())!, (await take())!, (await take())!, (await take())!]
    for (const [index, result] of [5, 1, 5, 1].entries()) await judged(runs[index]!, result)
    await mark(runs[0]!.runId, true)
    await mark(runs[1]!.runId, false)
    await mark(runs[2]!.runId, false)
    // one says yes and one says no: nobody knows what people think of it
    await mark(runs[3]!.runId, false)
    await mark(runs[3]!.runId, true, tom)
    expect(await inArea((tx) => compareMarks(tx, of, { from: DAY, to: DAY }))).toEqual({ both: 3, same: 2 })
  })
})
