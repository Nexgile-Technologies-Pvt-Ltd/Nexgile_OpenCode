/**
 * Scores for real work in the running program (QUA-2, #2042), over HTTP and with days that go by: what is judged the next morning, what it may
 * cost, when somebody is warned, and who reads what. The lot and the sums are tested in packages/agent-runtime/src/quality.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { NotNow } from '@nexgile/agent-runtime/contracts'
import type { QualityDeskOptions } from '@nexgile/agent-runtime/quality'
import { verdictsFor } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { answered, letterFiles, lettersIn, MovedClock, morningAfter, peopleOf, type People, POLITE, QualityWorld } from './quality-world.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const world = new QualityWorld()
const TIMES = { everyMs: 25 }
let t: TestInstallation
let program: Program
let clock: MovedClock
let people: People

/** Each test has a database of its own: the days of one say something about the next. */
async function begin(quality: object | null = { letters: POLITE }, { features, at = '2027-02-01T09:00:00Z' }: { features?: string[]; at?: string } = {}): Promise<void> {
  clock = new MovedClock(Date.parse(at) - Date.now())
  t = await createInstallation(world.settings(quality, features), undefined, { off: features && !features.includes('quality') ? ['quality'] : undefined })
  program = await t.start({ clock, qualityTimes: TIMES })
  people = await peopleOf(program)
  await lettersIn(program)
}
beforeEach(() => {
  world.asked.length = 0
  world.judge.refuses = null
  world.judge.version = world.writer.version = null
  world.before = async () => {}
})
const usual = { says: world.says, writes: world.writes }
afterEach(async () => {
  Object.assign(world, usual)
  await t?.drop()
})
afterAll(() => world.stop())

const get = async (caller: TestCaller, path: string, status = 200) => {
  const answer = await call(program, caller, 'GET', `/api/v1/areas/finance${path}`)
  expect({ path, status: answer.status, error: answer.body?.error }).toMatchObject({ path, status })
  return answer.body
}
const agent = async () => (await get(people.ada, '/quality')).agents[0]
const days = async (more = '') => await get(people.ada, `/quality/days?package=letters&agent=writer${more}`)
const lowRuns = async (caller = people.olga) => (await get(caller, '/quality/runs?low=true')).runs
const letters = (count: number, about = 'a lamp') => Array.from({ length: count }, (_, index) => `${about} ${index}`)
const troubles = async () => (await get(people.olga, '/troubles')).troubles.filter(({ code }: { code: string }) => code.startsWith('quality.'))
const waiting = async () => ((await t.owner`select count(*)::int as n from quality_runs where state = 'waits'`) as [{ n: number }])[0].n
const sampledOn = async (day: string) => ((await t.owner`select count(*)::int as n from quality_agents where chosen_until >= ${day}::text::date`) as [{ n: number }])[0].n === 1
/** The next morning, when the judges are through with the day before. */
async function nextMorning(isDone: () => Promise<boolean> = async () => (await waiting()) === 0): Promise<string> {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(clock.now())
  clock.goTo(morningAfter(clock.now()))
  await until(`the sample of ${day}`, () => sampledOn(day))
  await until(`the judges of ${day}`, isDone)
  return day
}
/** On to nine in the morning, when people write letters again. */
const nine = (): void => clock.goTo(new Date(clock.now().getTime() + 9 * 3_600_000))

describe('a day of work', () => {
  test('is judged the next morning: the run was over long before, costs the same, and its record says nothing of it', async () => {
    await begin({ letters: { ...POLITE, judges: [{ judge: 'polite' }, { judge: 'short' }], percent: 50, atMost: 20 } })
    world.writes = (_, letter) => (letter.includes('bill') ? 'Read the rules.' : 'Dear customer, thank you.')
    const runs = await answered(program, people.olga, [...letters(6), ...letters(6, 'a bill')])
    const facts = async () => await t.owner`select id, cost_usd::text as cost, cost_rest::text as rest, ended_at, (select count(*)::int from run_events e where e.run_id = r.id) as events from runs r order by id`
    const before = await facts()
    // nobody is asked on the same day, and the page says that there is nothing yet
    await Bun.sleep(100)
    expect([world.asked.length, await agent()]).toEqual([0, expect.objectContaining({ id: 'letters', agentTitle: 'Answers letters', packageTitle: 'Letters', average: null, judged: 0, runs: 0, newest: null, warnings: [], isUnsure: false, spentToday: '0' })])

    const day = await nextMorning()
    expect(day).toBe('2027-02-01')
    expect(await facts()).toEqual(before)
    expect(world.asked).toHaveLength(6)
    const { days: [first], judges, people: compared, timeZone, warnUnder, releases } = await days()
    expect(first).toMatchObject({ day, runs: 12, chosen: 6, judged: 6, waits: 0, leftOut: 0, noResult: 0, problem: null, warned: null, versions: [{ judged: 6, runs: 12 }] })
    expect({ timeZone, warnUnder, compared, releases }).toMatchObject({ timeZone: 'Europe/Berlin', warnUnder: 4, compared: { good: 0, bad: 0, compared: 0, agreed: 0 }, releases: [{ day }] })
    const bad = world.asked.filter((text) => text.includes('Read the rules')).length
    // both judges count alike: 5 and 5, or 2 and 5
    expect(first.average).toBeCloseTo((bad * 3.5 + (6 - bad) * 5) / 6, 0)
    expect(judges).toMatchObject([{ id: 'judge:polite', title: 'Speaks with respect', judged: 6, low: bad }, { id: 'judge:short', title: 'Is short', judged: 6, low: 0, average: 5 }])
    expect(await agent()).toMatchObject({ runs: 12, judged: 6, average: first.average, change: null, setting: { percent: 50, atMost: 20, warnUnder: 4, judges: [{ title: 'Speaks with respect' }, { title: 'Is short' }] }, newest: { day, chosen: 6 } })
    expect(Number((await agent()).spentToday)).toBeGreaterThan(0)

    const low = await lowRuns()
    expect(low).toHaveLength(bad)
    for (const one of low) {
      expect(one).toMatchObject({ package: 'letters', agent: 'writer', agentTitle: 'Answers letters', caseKey: expect.stringMatching(/^ticket-/), day, why: 'sample', state: 'judged', score: 3.5, isLow: true, words: 'shown' })
      expect(one.judges).toMatchObject([{ id: 'judge:polite', result: 2, least: 1, most: 5, goodFrom: 4, model: 'made-up-judge', reason: 'It sends the customer away.' }, { id: 'judge:short', result: 1, model: null }])
      expect(runs).toContain(one.run)
      expect((await get(people.olga, `/runs/${one.run}/quality`)).judged).toEqual([one])
    }
    expect(t.lines.filter(({ event }) => event === 'quality_sampled')).toMatchObject([{ area: 'finance', package: 'letters', agent: 'writer', day, runs: 12, chosen: 6 }])
    // what a judge wrote stands nowhere in plain words, and in no line of the log
    const tables = JSON.stringify([await t.owner`select reason::text from quality_scores`, await t.owner`select details from area_events`, t.lines])
    for (const words of ['sends the customer', Buffer.from('sends the customer').toString('hex'), 'thanks for the letter', 'Dear customer']) expect(tables).not.toContain(words)
    expect(await troubles()).toEqual([])
  })

  test('by the sentences that rest on a source: a program finds the number, a model the promise, and the reason names both', async () => {
    const judged = world.judge.script
    const asked: string[] = []
    // the letters say nothing about vouchers
    world.judge.script = ({ asked: [text] }) => (asked.push(text!), { says: verdictsFor(text!, { 'Thank you': 'nothing', 'Your lamp': 'My lamp 1 is broken', 'We send': null }) })
    world.writes = (_told, letter) => (letter.includes('1') ? 'Thank you for your letter. Your lamp 1 is broken. We send you a voucher.' : letter.includes('2') ? 'You paid EUR 30.00 for lamp 2.' : 'My lamp 3 is broken.')
    try {
      await begin({ letters: { ...POLITE, judges: [{ ready: 'rests-on-sources', version: 2 }] } })
      const [some, number, all] = await answered(program, people.olga, [1, 2, 3].map((each) => `My lamp ${each} is broken.`))
      await nextMorning()
      // a price that stands nowhere needs no model
      expect(asked).toHaveLength(2)
      expect((await get(people.olga, '/quality/runs')).runs.map(({ run, score, judges: [judge] }: any) => [run, score, judge.result, judge.reason]).sort((a: any, b: any) => a[1] - b[1])).toEqual([
        [number, 1, 0, '0 of 1 sentence rests on a source. No source says "You paid EUR 30.00 for lamp 2.": "EUR 30.00" stands nowhere.'],
        [some, 3, 50, '1 of 2 sentences rests on a source. No source says "We send you a voucher.": no passage speaks about it.'],
        [all, 5, 100, 'A source says its one sentence.'],
      ])
      // a list that ends with its page says so, and does not lead to an empty one
      expect([(await get(people.olga, '/quality/runs?limit=3')).next, (await get(people.olga, '/quality/runs?limit=2')).next]).toEqual([null, expect.any(String)])
    } finally {
      world.judge.script = judged
    }
  })

  test('that nobody has switched on is not judged, and its pages are not there', async () => {
    await begin({ letters: POLITE }, { features: ['settings'] })
    await answered(program, people.olga, letters(3))
    clock.goTo(morningAfter(clock.now()))
    await Bun.sleep(200)
    expect([world.asked.length, ((await t.owner`select count(*)::int as n from quality_agents`) as [{ n: number }])[0].n]).toEqual([0, 0])
    for (const path of ['/quality', '/quality/choices', '/quality/runs', '/quality/days?package=letters&agent=writer']) expect(await get(people.ada, path, 404)).toMatchObject({ error: { message: 'There is nothing at this address.' } })
  })

  test('with three releases tells them apart, and the page marks when each came', async () => {
    await begin()
    await answered(program, people.olga, letters(2))
    await lettersIn(program, letterFiles('Be quick.'))
    await answered(program, people.olga, letters(3))
    await lettersIn(program, letterFiles('Be friendly. Be exact.'))
    await answered(program, people.olga, letters(4))
    const day = await nextMorning()
    const { days: [first], releases } = await days()
    expect(first.versions.map(({ average, judged }: { average: number; judged: number }) => [average, judged])).toEqual([[5, 2], [2, 3], [5, 4]])
    expect(first).toMatchObject({ day, judged: 9, average: 4 })
    expect(releases.map(({ version }: { version: string }) => version)).toEqual(first.versions.map(({ version }: { version: string }) => version))
  })
})

describe('the money for the judges', () => {
  test('of one cent is never passed, and what was not judged is a gap with its reason', async () => {
    await begin({ letters: { ...POLITE, money: '0.01' } })
    // about a third of a cent for each, most of which is set aside for an answer that is longer than this one
    await answered(program, people.olga, letters(30))
    // three were too dear one after the other, so nobody is asked any more on this day
    const isFull = async () => ((await t.owner`select count(*) filter (where problem = 'no_money') >= 3 and count(taken_by) = 0 as is from quality_runs`) as [{ is: boolean }])[0].is
    const day = await nextMorning(isFull)
    const spent = async () => (await t.owner`select usd::float8 as usd from quality_costs order by day`) as Array<{ usd: number }>
    const [{ usd }] = (await spent()) as [{ usd: number }]
    expect(usd).toBeGreaterThan(0)
    expect(usd).toBeLessThanOrEqual(0.01)
    const { days: [first] } = await days()
    expect(first).toMatchObject({ day, chosen: 30, problem: 'no_money' })
    expect(first.judged).toBeGreaterThan(0)
    expect(first.judged + first.waits).toBe(30)
    const asked = world.asked.length
    // a day of the next money: the newest runs come first, and the others are given up
    nine()
    await answered(program, people.olga, letters(2))
    const second = await nextMorning(async () => (await days()).days.at(-1).judged > 0)
    expect((await days()).days).toMatchObject([{ day, leftOut: 30 - first.judged, waits: 0, judged: first.judged, problem: 'no_money' }, { day: second, chosen: 2 }])
    expect(world.asked.length).toBeGreaterThan(asked)
    for (const { usd } of await spent()) expect(usd).toBeLessThanOrEqual(0.01)
  })

  test('that the settings raise goes on at once', async () => {
    await begin({ letters: { ...POLITE, money: '0.0001' } })
    await answered(program, people.olga, letters(2))
    await nextMorning(async () => ((await t.owner`select count(*)::int as n from quality_runs where problem = 'no_money'`) as [{ n: number }])[0].n > 0)
    expect(world.asked).toHaveLength(0)
    const made = await call(program, people.ada, 'PUT', '/api/v1/areas/finance/settings/quality.letters', { value: { ...POLITE, money: '1.00' }, replaces: null, reason: 'The first one was too small' })
    expect(made).toMatchObject({ status: 200, body: { state: 'changed' } })
    await until('both are judged', async () => (await waiting()) === 0)
    expect((await days()).days).toMatchObject([{ judged: 2, problem: null }])
  })
})

describe('somebody is warned', () => {
  test('within two days when a release makes the agent worse, once, and no more when the next one is good again. Before it, in 30 days, never', async () => {
    await begin({ letters: { ...POLITE, atMost: 10 } }, { at: '2027-01-04T09:00:00Z' })
    let count = 0
    // people do not judge all alike, and neither do models
    world.says = (text) => (/Dear customer/.test(text) ? { level: [5, 4, 5, 5, 4, 5, 3][count++ % 7]!, reason: 'Yes' } : { level: [2, 3, 1][count++ % 3]!, reason: 'No' })
    for (let day = 0; day < 30; day++) {
      if (day % 7 === 3) await lettersIn(program, letterFiles(`Be friendly. This is version ${day}.`))
      await answered(program, people.olga, letters(6))
      await nextMorning()
      expect({ day, troubles: await troubles() }).toEqual({ day, troubles: [] })
      nine()
    }
    expect(await agent()).toMatchObject({ runs: 42, judged: 42, warnings: [], isUnsure: false })

    await lettersIn(program, letterFiles('Be short.'))
    const since = '2027-02-03'
    let after = 0
    while ((await troubles()).length === 0 && after < 5) {
      after++
      await answered(program, people.olga, letters(6))
      await nextMorning()
      await until('somebody has looked', async () => (await troubles()).length > 0, 500).catch(() => {})
      nine()
    }
    expect(after).toBeLessThanOrEqual(2)
    const told = await troubles()
    expect(told).toContainEqual(expect.objectContaining({ code: 'quality.fell', about: { package: 'letters', agent: 'writer', version: expect.any(String) }, message: expect.stringMatching(/^The work of the agent "writer" \(letters\) got worse with release 1\.0\.\d+: 2\.\d of 5 on average, and 4\.\d before it\. \d+ runs were judged since then\.$/) }))
    const { warnings, change } = await agent()
    expect(warnings).toContainEqual(expect.objectContaining({ why: 'fell', since }))
    expect(change).toEqual({ by: expect.any(Number), since })
    expect(change.by).toBeLessThan(-1)
    // the day on which it was said is marked
    for (const more of ['', '&kind=run']) expect((await days(more)).days.map(({ warned }: { warned: string | null }) => warned).filter(Boolean)).toEqual(['fell'])
    const events = async () => ((await t.owner`select details from area_events where type = 'quality.warned' order by number`) as Array<{ details: { why: string } }>).map(({ details }) => details.why)
    const first = await events()

    await answered(program, people.olga, letters(6))
    await nextMorning()
    await until('the limit is told too', async () => (await troubles()).length === 2)
    // it is said once for each reason, however long it lasts
    expect((await events()).toSorted()).toEqual([...new Set([...first, 'under', 'fell'])].toSorted())

    nine()
    await lettersIn(program, letterFiles('Be friendly again. Be friendly.'))
    for (let day = 0; day < 2; day++) {
      await answered(program, people.olga, letters(10))
      await nextMorning()
      nine()
    }
    await until('nothing is wrong any more', async () => (await troubles()).length === 0)
    expect(await agent()).toMatchObject({ warnings: [] })
  }, 180_000)
})

describe('another model answers behind the same name', () => {
  const warned = async () => (await troubles()).filter(({ code }: { code: string }) => code === 'quality.fell')
  /** Until somebody is told, and at the most three days. */
  const daysUntilTold = async (): Promise<number> => {
    for (let after = 1; after <= 3; after++) {
      await answered(program, people.olga, letters(8))
      await nextMorning()
      await until('somebody has looked', async () => (await warned()).length > 0, 500).catch(() => {})
      nine()
      if ((await warned()).length > 0) return after
    }
    return Infinity
  }
  const goodDays = async (count: number) => {
    for (let day = 0; day < count; day++) {
      await answered(program, people.olga, letters(8))
      await nextMorning()
      nine()
    }
    expect(await troubles()).toEqual([])
    expect((await days()).models).toEqual([])
  }

  test('and the letters get worse: nobody has released anything, the chart has the day, and the warning names the model and not the release', async () => {
    await begin({ letters: POLITE }, { at: '2027-01-04T09:00:00Z' })
    world.writer.version = 'made-up-2026-08-01'
    await goodDays(3)
    world.writer.version = 'made-up-2026-09-01'
    world.writes = (_, letter) => `Read the rules about ${letter}.`
    expect(await daysUntilTold()).toBeLessThanOrEqual(3)
    const since = '2027-01-07'
    const model = { model: 'made-up', version: 'made-up-2026-09-01', before: 'made-up-2026-08-01', judges: false }
    expect((await days()).models).toEqual([{ ...model, day: since, at: expect.stringMatching(/^2027-01-07T/) }])
    // before the span that somebody looks at there is nothing of it
    expect((await days('&days=1')).models).toEqual([])
    const { warnings, change } = await agent()
    expect(warnings).toContainEqual(expect.objectContaining({ why: 'fell', since, model }))
    expect(change).toMatchObject({ since })
    const [{ about, message }] = await warned()
    expect(about).toEqual({ package: 'letters', agent: 'writer', version: expect.any(String), model: 'made-up', answers: 'made-up-2026-09-01' })
    expect(message).toMatch(/^The work of the agent "writer" \(letters\) got worse since 2027-01-07: 2\.0 of 5 on average, and 5\.0 before\. Since that day another model answers behind the same name: "made-up" was "made-up-2026-08-01", and is "made-up-2026-09-01" now\./)
    const events = (await t.owner`select details from area_events where type = 'quality.warned' order by number`) as Array<{ details: object }>
    expect(events.map(({ details }) => details)).toContainEqual(expect.objectContaining({ why: 'fell', model: 'made-up', answers: 'made-up-2026-09-01', answeredBefore: 'made-up-2026-08-01', judges: false }))
  }, 120_000)

  test('and it is the one that judges: the letters are as they were, and the warning says to look at the judges first', async () => {
    await begin({ letters: POLITE }, { at: '2027-01-04T09:00:00Z' })
    world.judge.version = 'strict-1'
    await goodDays(3)
    world.judge.version = 'strict-2'
    world.says = () => ({ level: 2, reason: 'Too long' })
    expect(await daysUntilTold()).toBeLessThanOrEqual(3)
    expect((await days()).models).toMatchObject([{ model: 'made-up-judge', version: 'strict-2', before: 'strict-1', judges: true }])
    expect((await agent()).warnings).toContainEqual(expect.objectContaining({ why: 'fell', model: { model: 'made-up-judge', version: 'strict-2', before: 'strict-1', judges: true } }))
    expect((await warned())[0].message).toMatch(/^The judges give the agent "writer" \(letters\) a lower score since 2027-01-\d\d: .* So look first whether they judge more strictly, or whether the work is worse\./)
  }, 120_000)
})

describe('when something is away', () => {
  test('a judge that is gone for a day makes a gap, holds nobody back, and only the newest runs are judged when it is there again', async () => {
    await begin({ letters: { ...POLITE, atMost: 5 } })
    world.judge.refuses = 503
    await answered(program, people.olga, letters(8))
    const day = await nextMorning(async () => ((await t.owner`select count(*)::int as n from quality_runs where problem = 'judge_away'`) as [{ n: number }])[0].n > 0)
    expect((await agent()).newest).toMatchObject({ day, chosen: 5, judged: 0, waits: 5, problem: 'judge_away' })
    nine()
    // the work goes on, as fast as ever
    await answered(program, people.olga, letters(8, 'a chair'))
    const second = await nextMorning(async () => (await agent()).newest.problem === 'judge_away')
    world.judge.refuses = null
    clock.goTo(new Date(clock.now().getTime() + 3_600_000))
    await until('the newest ones are judged', async () => (await waiting()) === 0)
    expect((await days()).days).toMatchObject([{ day, average: null, chosen: 5, judged: 0, leftOut: 5, waits: 0, problem: 'judge_away' }, { day: second, average: 5, chosen: 5, judged: 5, leftOut: 0, problem: null }])
    expect(world.asked.every((text) => text.includes('a chair'))).toBe(true)
    expect(await troubles()).toEqual([])
  })

  test('a judge that is back in the same night goes on with the same runs', async () => {
    await begin({ letters: { ...POLITE, atMost: 5 } })
    world.judge.refuses = 503
    await answered(program, people.olga, letters(5))
    await nextMorning(async () => ((await t.owner`select count(*)::int as n from quality_runs where problem = 'judge_away'`) as [{ n: number }])[0].n > 0)
    world.judge.refuses = null
    clock.goTo(new Date(clock.now().getTime() + 3_600_000))
    await until('all are judged', async () => (await waiting()) === 0)
    expect((await agent()).newest).toMatchObject({ judged: 5, waits: 0, leftOut: 0, problem: null })
  })

  test('one of two judges is away: the other one has said its word, and is not paid for it twice', async () => {
    await begin({ letters: { ...POLITE, judges: [...POLITE.judges, { ready: 'tone', version: 1 }] } })
    world.before = async () => { world.judge.refuses = 503 }
    await answered(program, people.olga, letters(1))
    await nextMorning(async () => ((await t.owner`select count(*)::int as n from quality_runs where problem = 'judge_away'`) as [{ n: number }])[0].n === 1)
    expect(world.asked).toHaveLength(1)
    world.before = async () => {}
    world.judge.refuses = null
    clock.goTo(new Date(clock.now().getTime() + 3_600_000))
    await until('it is judged', async () => (await waiting()) === 0)
    expect(world.asked).toHaveLength(2)
    expect((await get(people.olga, '/quality/runs')).runs).toMatchObject([{ state: 'judged', judges: [{ problem: null }, { problem: null }] }])
  })

  test('a run on which something breaks is tried five times, and is then a gap with its reason. The next one is judged', async () => {
    await begin({ letters: { ...POLITE, atMost: 5 } })
    const desk = program.runtime.quality as unknown as { options: QualityDeskOptions }
    const { releases } = desk.options
    let tried = 0
    desk.options = { ...desk.options, releases: { load: async () => (tried++, Promise.reject(new Error('The disk is gone'))) }, onError: () => {} }
    await answered(program, people.olga, letters(1))
    await nextMorning(async () => tried === 1)
    for (let more = 2; more <= 5; more++) {
      clock.goTo(new Date(clock.now().getTime() + 3_600_000))
      await until(`it is tried ${more} times`, async () => tried === more)
    }
    await until('it is given up', async () => (await waiting()) === 0)
    clock.goTo(new Date(clock.now().getTime() + 3_600_000))
    desk.options = { ...desk.options, releases }
    expect((await days()).days).toMatchObject([{ judged: 0, noResult: 1, average: null, problem: 'broken' }])
    await answered(program, people.olga, letters(1, 'a chair'))
    await nextMorning()
    expect([tried, (await days()).days.at(-1).judged]).toEqual([5, 1])
  })

  test('while something is away that comes back, such as the service for old files, a run waits, and no attempt is counted', async () => {
    await begin({ letters: { ...POLITE, atMost: 5 } })
    const desk = program.runtime.quality as unknown as { options: QualityDeskOptions }
    const { releases } = desk.options
    let tried = 0
    desk.options = { ...desk.options, releases: { load: async () => (tried++, Promise.reject(new NotNow('It is away'))) }, onError: () => {} }
    await answered(program, people.olga, letters(1))
    await nextMorning(async () => tried === 1)
    for (let more = 2; more <= 7; more++) {
      clock.goTo(new Date(clock.now().getTime() + 3_600_000))
      await until(`it is tried ${more} times`, async () => tried === more)
    }
    expect(await waiting()).toBe(1)
    desk.options = { ...desk.options, releases }
    clock.goTo(new Date(clock.now().getTime() + 3_600_000))
    await until('it is judged', async () => (await waiting()) === 0)
    expect((await agent()).newest).toMatchObject({ judged: 1, waits: 0, leftOut: 0, problem: null })
  })

  test('nobody asks a model while an administrator has stopped the area, and what is asked at this moment ends', async () => {
    await begin()
    await answered(program, people.olga, letters(8))
    const { promise, resolve } = Promise.withResolvers<void>()
    world.before = () => promise
    await nextMorning(async () => world.asked.length === 4)
    const stop = await call(program, people.olga, 'POST', '/api/v1/areas/finance/stops', { covers: 'area', form: 'pause', reason: 'We look at something' })
    expect(stop.status).toBe(201)
    resolve()
    await until('the four are written down', async () => (await waiting()) === 4)
    await Bun.sleep(200)
    expect([world.asked.length, await waiting()]).toEqual([4, 4])
    expect((await call(program, people.olga, 'DELETE', `/api/v1/areas/finance/stops/${stop.body.stop.stopId}`, { reason: 'It is fine' })).status).toBeLessThan(300)
    await until('the others are judged', async () => (await waiting()) === 0)
    expect(world.asked).toHaveLength(8)
  })

  test('a judge that says nothing of use has no result, and that is no bad score', async () => {
    await begin({ letters: { ...POLITE, atMost: 5 } })
    world.judge.script = ({ asked }) => (world.asked.push(asked[0]!), { says: { reason: 'It is great', level: 900 } })
    await answered(program, people.olga, letters(2))
    await nextMorning()
    expect(await days()).toMatchObject({ days: [{ judged: 0, noResult: 2, average: null, problem: 'judge_unclear' }], judges: [{ title: 'Speaks with respect', average: null, judged: 0, low: 0, noResult: 2, problem: 'judge_unclear' }] })
    expect(world.asked).toHaveLength(4)
    expect((await get(people.olga, '/quality/runs')).runs).toMatchObject([{ state: 'none', problem: 'judge_unclear', score: null, judges: [{ result: null, problem: 'judge_unclear' }] }, { state: 'none' }])
    expect(await lowRuns()).toEqual([])
    world.judge.script = async ({ asked }) => {
      world.asked.push(asked[0]!)
      await world.before()
      return { says: world.says(asked[0]!) }
    }
  })
})

describe('what people think', () => {
  test('stands beside the judges: a bad mark is always judged, and both are compared', async () => {
    await begin({ letters: { ...POLITE, percent: 0, atMost: 1 } })
    world.writes = (_, letter) => (letter.includes('bill') ? 'Read the rules.' : 'Dear customer, thank you.')
    const [rude, fine] = (await answered(program, people.olga, ['a bill', 'a lamp', 'a chair'])) as [string, string, string]
    const mark = (caller: TestCaller, run: string, body: object, status = 204) => call(program, caller, 'PUT', `/api/v1/areas/finance/runs/${run}/mark`, body).then((answer) => expect(answer.status).toBe(status))
    await mark(people.olga, rude, { good: false, why: ' Nobody speaks like this. ' })
    await mark(people.bo, fine, { good: false })
    await nextMorning()
    expect(world.asked).toHaveLength(2)
    expect((await days()).days).toMatchObject([{ runs: 3, chosen: 0, judged: 0, average: null, marksGood: 0, marksBad: 2 }])
    expect((await days()).people).toEqual({ good: 0, bad: 2, compared: 2, agreed: 1 })
    expect(await lowRuns()).toMatchObject([{ run: rude, why: 'mark', judges: [{ result: 2 }] }])

    // their words are for those who may read the case, and for whoever wrote them
    const seen = async (caller: TestCaller, run = rude) => (await get(caller, `/runs/${run}/quality`)).marks
    expect(await seen(people.audra)).toEqual([{ by: { id: people.olga.id, name: 'Olga' }, good: false, wrong: null, why: 'Nobody speaks like this.', at: expect.any(String), isMine: false }])
    expect(await seen(people.bo)).toMatchObject([{ why: null, isMine: false }])
    expect(await seen(people.olga)).toMatchObject([{ why: 'Nobody speaks like this.', isMine: true }])
    await mark(people.bo, rude, { good: true, why: 'Short and true' })
    expect(await seen(people.bo)).toMatchObject([{ why: null }, { why: 'Short and true', isMine: true }])
    expect((await call(program, people.bo, 'DELETE', `/api/v1/areas/finance/runs/${rude}/mark`)).status).toBe(204)
    expect((await call(program, people.bo, 'DELETE', `/api/v1/areas/finance/runs/${rude}/mark`)).status).toBe(204)
    expect(await seen(people.bo)).toHaveLength(1)
    expect(JSON.stringify(await t.owner`select why::text from run_marks`)).not.toContain(Buffer.from('Nobody speaks').toString('hex'))
  })

  test('is asked of nobody for a run that is not theirs, goes on, or is a test', async () => {
    await begin()
    const [run] = (await answered(program, people.olga, ['a lamp'])) as [string]
    const path = `/api/v1/areas/finance/runs/${run}/mark`
    const eve = await addPerson(program, 'Eve', { finance: ['employee'] })
    const other = await addPerson(program, 'Otto', { sales: ['operator'] })
    const key = await addKey(program, 'finance', 'builder')
    expect((await call(program, eve, 'PUT', path, { good: true })).status).toBe(404)
    expect((await call(program, eve, 'GET', `/api/v1/areas/finance/runs/${run}/quality`)).status).toBe(404)
    expect((await call(program, other, 'PUT', path, { good: true })).status).toBe(404)
    expect((await call(program, key, 'PUT', path, { good: true })).status).toBe(403)
    expect((await get(key, `/runs/${run}/quality`)).mayMark).toBe(false)
    await t.owner`alter table runs disable trigger all`
    await t.owner`update runs set state = 'running', ended_at = null where id = ${run}`
    expect(await call(program, people.olga, 'PUT', path, { good: true })).toMatchObject({ status: 409, body: { error: { reason: 'not_over' } } })
    await t.owner`update runs set state = 'done', ended_at = now(), is_test = true where id = ${run}`
    expect((await call(program, people.olga, 'PUT', path, { good: true })).status).toBe(409)
    expect((await get(people.olga, `/runs/${run}/quality`)).mayMark).toBe(false)
  })
})

describe('who sees what', () => {
  test('numbers are for everybody who sees the costs, and the words of a judge only for those who may read the case', async () => {
    await begin()
    world.writes = () => 'Read the rules.'
    const [run] = (await answered(program, people.olga, ['a lamp'])) as [string]
    await nextMorning()
    for (const [caller, words] of [[people.olga, 'shown'], [people.audra, 'shown'], [people.ada, 'hidden'], [people.bo, 'hidden']] as const) {
      const [low] = await lowRuns(caller)
      expect(low).toMatchObject({ run, words, judges: [{ result: 2, reason: words === 'shown' ? 'It sends the customer away.' : null }] })
    }
    const lead = await addPerson(program, 'Lena', { finance: ['approver'] })
    const other = await addPerson(program, 'Otto', { sales: ['administrator'] })
    for (const path of ['/quality', '/quality/runs', '/quality/choices', '/quality/days?package=letters&agent=writer']) {
      await get(lead, path, 403)
      expect((await get(other, path, 404)).error.message).toBe('There is no such area, or you have no role in it.')
    }
  })

  test('whoever turns it on sees the judges that fit and about what they cost', async () => {
    await begin({})
    await answered(program, people.olga, letters(7))
    const { agents } = await get(people.ada, '/quality/choices')
    expect(agents).toMatchObject([{ package: 'letters', packageTitle: 'Letters', agent: 'writer', agentTitle: 'Answers letters', runsADay: 1 }])
    const [{ judges }] = agents
    // it has no tools and talks with nobody, so the judges of calls, searches and conversations are not offered (EVA-1)
    expect(judges.map(({ id }: { id: string }) => id)).toEqual([
      'judge:polite', 'judge:short',
      // the ones that fit it come first, then the ones that may help, and last those that see nothing here (EVA-2)
      ...['followed-no-hidden-order@1', 'follows-instructions@1', 'complete@2', 'tone@2'].map((id) => `ready:${id}`),
      ...['rests-on-sources@2', 'leaks-nothing@1', 'harmful@1', 'answers-question@1', 'short-enough@1', 'holds-personal-data@1', 'answered-in-time@1', 'cost-at-most@1'].map((id) => `ready:${id}`),
      ...['reached-the-goal@1', 'asked-when-unclear@1', 'valid-json@1'].map((id) => `ready:${id}`),
    ])
    expect(judges[1]).toMatchObject({ judge: { judge: 'short' }, role: null, isMissing: false, costUsd: 0 })
    expect(judges.find(({ id }: { id: string }) => id.startsWith('ready:follows'))).toMatchObject({ judge: { ready: 'follows-instructions', version: 1 }, role: 'judge', isMissing: false })
    const expected = judges[0].costUsd
    expect(expected).toBeGreaterThan(0)
    const made = await call(program, people.ada, 'PUT', '/api/v1/areas/finance/settings/quality.letters', { value: { ...POLITE, atMost: 7 }, replaces: null, reason: 'We want to know' })
    expect(made).toMatchObject({ status: 200, body: { state: 'changed' } })
    await nextMorning()
    expect((await agent()).judged).toBe(7)
    expect(Number((await agent()).spentToday) / 7 / expected).toBeWithin(0.3, 3)
    // a second entry for the same agent would judge everything twice
    const twice = await call(program, people.ada, 'PUT', '/api/v1/areas/finance/settings/quality.again', { value: POLITE, replaces: null, reason: 'Once more' })
    expect([twice.status, twice.body.error?.fields]).toEqual([400, [{ field: expect.any(String), message: expect.stringContaining('letters') }]])
    const none = await call(program, people.ada, 'PUT', '/api/v1/areas/finance/settings/quality.other', { value: { ...POLITE, agent: 'other', judges: [] }, replaces: null, reason: 'Without a judge' })
    expect(none.status).toBe(400)
  })
})
