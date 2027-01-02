/**
 * Rounds of judging in the running program (EVA-4, #2189), over HTTP: which runs are taken, what it costs before and after, what the daily sample notices of it (nothing), the money of a day,
 * and who may do and read what. The program as processes of its own that are killed: `quality-rounds-killed.integration.ts`.
 */
import { afterAll, afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { RoundDeskOptions } from '@nexgile/agent-runtime/quality'
import { forgetCase } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { asksForSources, verdictsFor } from '@nexgile/agent-runtime/testing'
import { answered, lettersIn, letterFiles, MovedClock, peopleOf, type People, POLITE, QualityWorld } from './quality-world.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const world = new QualityWorld()
const TIMES = { everyMs: 25, roundEveryMs: 50 }
let t: TestInstallation
let program: Program
let clock: MovedClock
let people: People

async function begin({ quality = { letters: POLITE }, features, rounds, text = (one) => one }: { quality?: object | null; features?: string[]; rounds?: string; text?: (settings: string) => string } = {}): Promise<void> {
  clock = new MovedClock(Date.parse('2027-02-01T09:00:00Z') - Date.now())
  const settings = world.settings(quality, features)
  t = await createInstallation((base) => text(settings(base).replace('  sales:\n', `${rounds === undefined ? '' : `    qualityRounds: { money: "${rounds}" }\n`}  sales:\n`)), undefined, { off: features && !features.includes('quality') ? ['quality'] : undefined })
  program = await t.start({ clock, qualityTimes: TIMES })
  people = await peopleOf(program)
  await lettersIn(program)
}
const usual = { says: world.says, writes: world.writes }
const usualJudge = world.judge.script
beforeEach(() => {
  world.asked.length = 0
  world.judge.refuses = null
  world.before = async () => {}
})
afterEach(async () => {
  Object.assign(world, usual)
  world.judge.script = usualJudge
  await t?.drop()
})
afterAll(() => world.stop())

const send = async (caller: TestCaller, method: string, path: string, body?: unknown, status = 200, area = 'finance') => {
  const answer = await call(program, caller, method, `/api/v1/areas/${area}${path}`, body)
  expect({ path, status: answer.status, error: answer.body?.error }).toMatchObject({ path, status })
  return answer.body
}
const get = (caller: TestCaller, path: string, status = 200) => send(caller, 'GET', path, undefined, status)
const look = (body: object, caller = people.olga, status = 200) => send(caller, 'POST', '/quality/rounds/look', body, status)
const start = (body: object, caller = people.olga, status = 201) => send(caller, 'POST', '/quality/rounds', body, status)
const over = async (id: string): Promise<any> => {
  let found: any
  await until(`the end of the round ${id}`, async () => (found = await get(people.olga, `/quality/rounds/${id}`)).round.state !== 'working')
  return found
}
const letters = (count: number, about = 'a lamp') => Array.from({ length: count }, (_, index) => `${about} ${index}`)
const JUDGES = [{ package: 'letters', judge: 'polite' }, { package: 'letters', judge: 'short' }, { ready: 'tone', version: 1 }]
const rows = async <T = any>(query: Promise<unknown>): Promise<T[]> => [...((await query) as T[])]

describe('runs that somebody chooses', () => {
  test('are judged at once by the judges that were named, and the daily sample notices nothing of it', async () => {
    await begin()
    world.writes = (_, letter) => (letter.includes('bill') ? 'Read the rules.' : 'Dear customer, thank you.')
    const runs = await answered(program, people.olga, [...letters(9), ...letters(3, 'a bill')])
    const sample = async () => [await rows(t.owner`select * from quality_days`), await rows(t.owner`select * from quality_day_scores`), await rows(t.owner`select * from quality_costs`), await rows(t.owner`select * from quality_runs`), (await get(people.ada, '/quality')).agents]
    const before = await sample()

    const seen = await look({ filter: { last: '24h' } })
    expect(seen).toMatchObject({
      found: 12, able: 12, runs: 12, pieces: 12, leftOut: {}, agents: [{ package: 'letters', agent: 'writer', title: 'Answers letters', pieces: 12 }], money: { limit: '5.00', spentToday: '0', left: '5' },
      filter: { from: '2027-01-31T10:00:00.000Z', to: '2027-02-01T10:00:00.000Z' },
    })
    // the one of the daily sample comes first, and a program costs nothing
    expect(seen.judges[0]).toMatchObject({ id: 'judge:letters/polite', judge: { package: 'letters', judge: 'polite' }, isOfArea: true, model: 'made-up-judge', problem: null, pieces: 12, scale: { least: 1, most: 5, goodFrom: 4 } })
    expect(seen.judges.find(({ id }: any) => id === 'judge:letters/short')).toMatchObject({ isOfArea: false, model: null, costUsd: 0 })
    expect(seen.judges.map(({ id }: any) => id)).toContain('ready:tone@2')
    expect(world.asked).toHaveLength(0)

    const started = await start({ filter: { last: '24h' }, judges: JUDGES, name: 'Since noon' })
    expect(started).toMatchObject({ name: 'Since noon', by: { id: people.olga.id, name: 'Olga' }, state: 'working', runs: 12, pieces: 12, found: 12, mayStop: true, mayChange: true, chosen: { filter: { from: '2027-01-31T10:00:00.000Z', to: '2027-02-01T10:00:00.000Z' }, searched: false, named: null } })
    const { round, beside, money } = await over(started.id)
    expect(round).toMatchObject({ state: 'done', judged: 12, waits: 0, noResult: 0, leftOver: 0, gone: 0, low: 3, critical: 0, problem: null, leftMs: null, mayStop: false })
    // 9 with 5, and 3 with 2, 5 and what the ready one says of 2 of 5
    expect(round.judges).toMatchObject([{ id: 'judge:letters/polite', title: 'Speaks with respect', judged: 12, low: 3, average: expect.closeTo((9 * 5 + 3 * 2) / 12, 1), spread: [0, 3, 0, 0, 9] }, { id: 'judge:letters/short', judged: 12, average: 5, costUsd: '0' }, { id: 'ready:tone@1', judged: 12 }])
    expect(round.spread.reduce((sum: number, one: number) => sum + one, 0)).toBe(12)
    expect(world.asked).toHaveLength(24)
    expect(beside).toEqual({ sample: { days: 30, judged: 0, average: null, judges: [] }, round: null })
    expect(Number(money.spentToday)).toBeCloseTo(Number(round.costUsd), 6)
    expect(await sample()).toEqual(before)

    const list = await get(people.olga, `/quality/rounds/${round.id}/runs`)
    expect(list.runs).toHaveLength(12)
    expect(list.next).toBeNull()
    expect(list.runs.map(({ score }: any) => score)).toEqual(list.runs.map(({ score }: any) => score).toSorted())
    expect(list.runs[0]).toMatchObject({ package: 'letters', agent: 'writer', agentTitle: 'Answers letters', caseKey: expect.stringMatching(/^ticket-/), state: 'judged', isLow: true, words: 'shown' })
    expect(list.runs[0].judges[0]).toMatchObject({ id: 'judge:letters/polite', result: 2, reason: 'It sends the customer away.', model: 'made-up-judge' })
    const low = await get(people.olga, `/quality/rounds/${round.id}/runs?low=true`)
    expect(low.runs.map(({ run }: any) => run).toSorted()).toEqual(runs.slice(9).toSorted())
    // a run says nothing of it on its own page of the sample
    expect((await get(people.olga, `/runs/${runs[9]}/quality`)).judged).toEqual([])

    const { reasons, others } = await get(people.olga, `/quality/rounds/${round.id}/reasons`)
    expect(reasons.map(({ judge, text, pieces, lowest }: any) => [judge.id, text, pieces, lowest])).toEqual([['judge:letters/polite', 'It sends the customer away.', 3, 2], ['ready:tone@1', 'It sends the customer away.', 3, 2]])
    expect(others).toBe(0)
    // the two with the lowest marks stand beside it with their names
    for (const { runs: named } of reasons) {
      expect(named).toHaveLength(2)
      for (const { run, caseKey } of named) expect([runs.slice(9).includes(run), /^ticket-/.test(caseKey)]).toEqual([true, true])
    }
    expect((await get(people.olga, `/quality/rounds/${round.id}`)).improve).toEqual({ studio: null, whyNot: 'not_taken' })
    expect((await get(people.olga, `/quality/rounds/${round.id}/runs?reason=${encodeURIComponent(reasons[0].id)}`)).runs).toHaveLength(3)
    // what stands in the record of the area names no filter, no title and no words
    const events = await rows(t.owner`select type, details from area_events where type like 'quality.round%' order by at, number`)
    expect(events).toMatchObject([{ type: 'quality.round_started', details: { round: round.id, runs: 12, found: 12, judges: ['judge:letters/polite', 'judge:letters/short', 'ready:tone@1'] } }, { type: 'quality.round_ended', details: { round: round.id, state: 'done', judged: 12, noResult: 0, leftOver: 0, low: 3 } }])
    const tables = JSON.stringify([await t.owner`select reason::text from quality_round_scores`, await t.owner`select details from area_events`, t.lines])
    for (const words of ['sends the customer', Buffer.from('sends the customer').toString('hex'), 'Since noon', 'Dear customer']) expect(tables).not.toContain(words)
  })

  test('are drawn by lot when there are more than somebody wants, and the lot is the same each time', async () => {
    await begin()
    await answered(program, people.olga, letters(12))
    expect(await look({ filter: {}, most: 5 })).toMatchObject({ found: 12, able: 12, runs: 5, pieces: 5 })
    const take = async () => {
      const { id } = await start({ filter: {}, most: 5, judges: [JUDGES[1]] })
      expect((await over(id)).round).toMatchObject({ found: 12, runs: 5, judged: 5, chosen: { filter: {}, most: 5 } })
      return (await get(people.olga, `/quality/rounds/${id}/runs`)).runs.map(({ run }: any) => run).toSorted()
    }
    expect(await take()).toEqual(await take())
  })

  test('can be named one by one. Those that cannot be judged are counted with the reason, and are no part of the round', async () => {
    await begin()
    const runs = await answered(program, people.olga, letters(7)) as [string, string, string, string, string, string, string]
    const [good, , going, tested, outside, idle] = runs
    const caseOf = async (run: string) => (await rows<{ id: string }>(t.owner`select case_id as id from runs where id = ${run}`))[0]!.id
    await program.runtime.store.inArea('finance', async (tx) => forgetCase(tx, await caseOf(runs[1])))
    await t.owner`alter table runs disable trigger all`
    await t.owner`update runs set state = 'running', ended_at = null where id = ${going}`
    await t.owner`update runs set is_test = true where id = ${tested}`
    await t.owner`update runs set door_agent = 'claims-clerk', door_case = true where id = ${outside}`
    await t.owner`update run_facts set uses = '{}' where run_id = ${idle}`
    const leftOut = { deleted: 1, at_work: 1, test: 1, outside: 1, no_agent: 1 }
    expect(await look({ runs })).toMatchObject({ found: 7, able: 2, runs: 2, leftOut, filter: null })
    const started = await start({ runs, judges: [JUDGES[0]] })
    expect(started).toMatchObject({ found: 7, runs: 2, leftOut, chosen: { filter: null, named: 7 } })
    expect((await over(started.id)).round).toMatchObject({ judged: 2, noResult: 0 })
    expect((await get(people.olga, `/quality/rounds/${started.id}/runs`)).runs.map(({ run }: any) => run).toSorted()).toEqual([good, runs[6]].toSorted())
    // none at all, by a filter and by name
    expect(await look({ runs: [going] })).toMatchObject({ found: 1, able: 0, runs: 0, agents: [], judges: [] })
    expect(await start({ runs: [going], judges: [JUDGES[0]] }, people.olga, 409)).toMatchObject({ error: { reason: 'nothing_to_judge' } })
    expect(await look({ filter: { from: '2020-01-01', to: '2020-01-02' } })).toMatchObject({ found: 0, able: 0, runs: 0, pieces: 0, leftOut: {} })
    // a number that is no run of this area counts as nothing
    expect(await look({ runs: ['nobody-knows-it'] })).toMatchObject({ found: 0, runs: 0 })
  })

  test('that went wrong are found by the filter. Their agent has written nothing, so there is no result, and nobody pays for one', async () => {
    await begin()
    await answered(program, people.olga, letters(2))
    // longer than the answer may be, however often it is asked
    world.writes = () => 'x'.repeat(2_001)
    const { runId } = await send(people.olga, 'POST', '/workflows/letter/runs', { input: { number: 'ticket-long', letter: 'a long one' } }, 201)
    await until('the run went wrong', async () => (await get(people.olga, `/runs/${runId}`)).state === 'failed')
    const filter = { state: 'failed', last: '24h' }
    expect(await look({ filter })).toMatchObject({ found: 1, able: 1, runs: 1 })
    const { id } = await start({ filter, judges: JUDGES })
    expect((await over(id)).round).toMatchObject({ state: 'done', judged: 0, noResult: 1, average: null, costUsd: '0' })
    expect((await get(people.olga, `/quality/rounds/${id}/runs`)).runs).toMatchObject([{ run: runId, state: 'none', problem: 'nothing_written', score: null }])
    expect(world.asked).toEqual([])
  })

  test('whose release cannot be read any more are left out, and one that goes while it waits has no result', async () => {
    await begin()
    await answered(program, people.olga, letters(2))
    const second = await lettersIn(program, letterFiles('Be friendly. Use short words.'))
    await answered(program, people.olga, letters(3))
    const desk = program.runtime.qualityRounds as unknown as { options: RoundDeskOptions }
    const { releases } = desk.options
    const [{ digest }] = await rows<{ digest: string }>(t.owner`select digest from releases where id = ${second}`) as [{ digest: string }]
    desk.options = { ...desk.options, releases: { load: async (area, asked) => (asked === digest ? releases.load(area, asked) : null) } }
    expect(await look({ filter: {} })).toMatchObject({ found: 5, able: 3, runs: 3, leftOut: { no_release: 2 } })
    desk.options = { ...desk.options, releases }
    const { promise, resolve } = Promise.withResolvers<void>()
    world.before = () => promise
    const { id } = await start({ filter: {}, judges: [JUDGES[0]] })
    await until('the judge is asked', async () => world.asked.length === 4)
    desk.options = { ...desk.options, releases: { load: async () => null } }
    resolve()
    expect((await over(id)).round).toMatchObject({ pieces: 5, judged: 4, noResult: 1 })
    expect((await get(people.olga, `/quality/rounds/${id}/runs`)).runs.at(-1)).toMatchObject({ state: 'none', problem: 'no_release', score: null, judges: [] })
  })

  test('are asked for twice with the same number: it is one round. The number of somebody else is refused', async () => {
    await begin()
    await answered(program, people.olga, letters(3))
    const id = crypto.randomUUID()
    const [one, two] = await Promise.all([start({ id, filter: {}, judges: [JUDGES[0]] }), start({ id, filter: {}, judges: [JUDGES[0]] })])
    expect([one.id, two.id]).toEqual([id, id])
    await over(id)
    expect((await start({ id, filter: {}, judges: [JUDGES[0]] })).state).toBe('done')
    expect(await start({ id, filter: {}, judges: [JUDGES[0]] }, people.bo, 409)).toMatchObject({ error: { reason: 'id_taken' } })
    // two people at the same moment have a round each
    const both = await Promise.all([people.olga, people.bo].map((caller) => start({ filter: {}, judges: [JUDGES[0]] }, caller)))
    for (const { id } of both) expect((await over(id)).round.judged).toBe(3)
    expect(world.asked).toHaveLength(9)
    expect((await get(people.olga, '/quality/rounds')).rounds).toHaveLength(3)
    expect((await get(people.bo, '/quality/rounds?mine=true')).rounds.map(({ by }: any) => by.name)).toEqual(['Bo'])
  })

  test('cannot be asked for in a way that means nothing: the answer names the field', async () => {
    await begin()
    await answered(program, people.olga, letters(1))
    const wrong = async (body: object) => (await start(body, people.olga, 400)).error.fields.map(({ field }: any) => field)
    expect(await wrong({ judges: [JUDGES[0]] })).toEqual(['filter'])
    expect(await wrong({ filter: {}, runs: ['a'], judges: [JUDGES[0]] })).toEqual(['filter'])
    expect(await wrong({ filter: {}, judges: [] })).toEqual(['judges'])
    expect(await wrong({ filter: {}, judges: [JUDGES[0], JUDGES[0]] })).toEqual(['judges'])
    expect(await wrong({ filter: {}, judges: [{ judge: 'polite' }] })).toEqual(['judges.0.package'])
    expect(await wrong({ filter: {}, judges: [{ ready: 'tone', version: 99 }] })).toEqual(['judges.0.version'])
    expect(await wrong({ filter: {}, judges: [{ ready: 'like-the-known-answer', version: 1 }] })).toEqual(['judges.0.ready'])
    expect(await wrong({ filter: {}, most: 501, judges: [JUDGES[0]] })).toEqual(['most'])
    expect(await wrong({ filter: { state: 'nothing' }, judges: [JUDGES[0]] })).toEqual(['filter.state.0'])
    expect(await start({ filter: {}, judges: [{ package: 'letters', judge: 'nobody' }] }, people.olga, 409)).toMatchObject({ error: { reason: 'does_not_fit' } })
    expect((await get(people.olga, '/quality/rounds')).rounds).toEqual([])
  })
})

describe('what it costs', () => {
  test('is said before, close to what it is then: from the words of these runs, and from the last times once there are some', async () => {
    await begin()
    world.writes = (_, letter) => `Dear customer, thank you for your letter about ${letter}. ${'We look at it, and we write to you by Friday at noon. '.repeat(1 + (letter.length % 7))}`
    await answered(program, people.olga, Array.from({ length: 20 }, (_, index) => `${'a lamp and a chair '.repeat(1 + (index % 5))}${index}`))
    const judges = [...JUDGES, { ready: 'rests-on-sources', version: 2 }]
    // one judge holds each sentence against the sources, and answers in another shape
    world.judge.script = (call) => (asksForSources(call.system) ? { says: verdictsFor(call.asked[0]!, { 'Dear customer': 'a lamp and a chair', 'We look at it': null }) } : usualJudge(call))
    const costOf = (seen: any, id: string) => seen.judges.find((one: any) => one.id === id).costUsd as number
    const first = await look({ filter: {} })
    const started = await start({ filter: {}, judges })
    const { round } = await over(started.id)
    const off = (said: number, was: number) => Math.abs(said - was) / was
    console.log(`Said before: ${started.expectedUsd}, then: ${round.costUsd}`)
    for (const { id, costUsd } of round.judges.filter(({ id }: any) => id !== 'ready:tone@1' && id !== 'judge:letters/short')) {
      console.log(`${id}: ${costOf(first, id)}, then: ${costUsd}`)
      expect(off(costOf(first, id), Number(costUsd))).toBeLessThan(0.2)
    }
    expect(off(Number(started.expectedUsd), Number(round.costUsd))).toBeLessThan(0.2)
    // now the last times are known
    const second = await look({ filter: {} })
    expect(off(costOf(second, 'judge:letters/polite'), Number(round.judges[0].costUsd))).toBeLessThan(0.01)
    // a model that nobody has set up, or whose price nobody knows, cannot be taken
    expect(second.judges.every(({ problem }: any) => problem === null)).toBe(true)
  })

  test('never passes the money of a day. What is left waits, says so, and goes on at once when an administrator allows more', async () => {
    await begin({ rounds: '0.01' })
    await answered(program, people.olga, letters(30))
    const seen = await look({ filter: {} })
    expect(seen.money).toEqual({ limit: '0.01', spentToday: '0', left: '0.01' })
    expect(seen.judges[0].costUsd).toBeGreaterThan(0.01)
    const { id } = await start({ filter: {}, judges: [JUDGES[0]] })
    const now = async () => (await get(people.olga, `/quality/rounds/${id}`))
    await until('the money is used up', async () => (await now()).round.problem === 'no_money')
    await until('nobody is asked any more', async () => (await rows(t.owner`select 1 from quality_round_works where taken_by is not null`)).length === 0)
    const { round, money } = await now()
    expect(round).toMatchObject({ state: 'working', leftMs: null, nextAt: '2027-02-01T23:00:00.000Z' })
    expect(round.judged).toBeGreaterThan(0)
    expect(round.judged + round.waits).toBe(30)
    expect(Number(money.spentToday)).toBeLessThanOrEqual(0.01)
    // the daily sample has its own money, and the other way round
    expect((await get(people.ada, '/quality')).agents[0].spentToday).toBe('0')
    // the next day has new money
    clock.goTo(new Date('2027-02-02T00:30:00Z'))
    await until('more are judged on the next day', async () => (await now()).round.judged > round.judged)
    for (const { usd } of await rows<{ usd: number }>(t.owner`select usd::float8 as usd from quality_round_costs`)) expect(usd).toBeLessThanOrEqual(0.01)
    await until('the money is used up again', async () => (await now()).round.problem === 'no_money')
    await send(people.ada, 'PUT', '/settings/qualityRounds', { value: { money: '3.00' }, replaces: null, reason: 'Customers complain' })
    expect((await over(id)).round).toMatchObject({ state: 'done', judged: 30, problem: null })
    expect((await rows<{ held: number }>(t.owner`select sum(held_usd)::float8 as held from quality_round_works`))[0]!.held).toBe(0)
  })

  test('of a judge that is a program is nothing, so it goes on without any money', async () => {
    await begin({ rounds: '0.000001' })
    await answered(program, people.olga, letters(5))
    const { id } = await start({ filter: {}, judges: [JUDGES[1]] })
    expect((await over(id)).round).toMatchObject({ judged: 5, costUsd: '0', expectedUsd: '0.000000' })
  })

  test('and nobody can choose a judge whose model is not set up, or has no price', async () => {
    await begin({ text: (settings) => settings.replace(/, judge: \{ connection: judges.*?\} \}/, '') })
    await answered(program, people.olga, letters(2))
    const { judges } = await look({ filter: {} })
    expect(judges.find(({ id }: any) => id === 'judge:letters/polite')).toMatchObject({ problem: 'no_judge', model: null, costUsd: null })
    expect(judges.find(({ id }: any) => id === 'judge:letters/short')).toMatchObject({ problem: null, costUsd: 0 })
    expect(await start({ filter: {}, judges: [JUDGES[0]] }, people.olga, 409)).toMatchObject({ error: { reason: 'no_judge' } })
    await t.drop()
    await begin({ text: (settings) => settings.replace('model: made-up-judge, prices: { input: "1.00", output: "2.00" }', 'model: made-up-judge') })
    await answered(program, people.olga, letters(2))
    expect((await look({ filter: {} })).judges[0]).toMatchObject({ problem: 'no_price', model: 'made-up-judge', costUsd: null })
    expect(await start({ filter: {}, judges: [JUDGES[0]] }, people.olga, 409)).toMatchObject({ error: { reason: 'no_price' } })
  })
})

describe('when something is in the way', () => {
  test('a model that is away for a while: the round waits, says so, asks nobody twice and goes on', async () => {
    await begin()
    await answered(program, people.olga, letters(6))
    world.judge.refuses = 503
    const { id } = await start({ filter: {}, judges: [JUDGES[1], JUDGES[0]] })
    await until('it waits', async () => (await get(people.olga, `/quality/rounds/${id}`)).round.problem === 'judge_away')
    expect((await get(people.olga, `/quality/rounds/${id}`)).round).toMatchObject({ state: 'working', waits: 6, judged: 0, leftMs: null, nextAt: expect.any(String) })
    world.judge.refuses = null
    clock.goTo(new Date(clock.now().getTime() + 5 * 60_000))
    expect((await over(id)).round).toMatchObject({ judged: 6, noResult: 0, problem: null, judges: [{ judged: 6 }, { judged: 6 }] })
  })

  test('while somebody has stopped the area nobody is asked, and it goes on by itself', async () => {
    await begin()
    await answered(program, people.olga, letters(8))
    const { promise, resolve } = Promise.withResolvers<void>()
    world.before = () => promise
    const { id } = await start({ filter: {}, judges: [JUDGES[0]] })
    await until('four are asked', async () => world.asked.length === 4)
    const { stop } = await send(people.olga, 'POST', '/stops', { covers: 'area', form: 'pause', reason: 'We look at something' }, 201)
    resolve()
    await until('it waits for the stop', async () => (await get(people.olga, `/quality/rounds/${id}`)).round.problem === 'stopped')
    expect([world.asked.length, (await get(people.olga, `/quality/rounds/${id}`)).round.judged]).toEqual([4, 4])
    await send(people.olga, 'DELETE', `/stops/${stop.stopId}`, { reason: 'It is fine' }, 204)
    clock.goTo(new Date(clock.now().getTime() + 30_000))
    expect((await over(id)).round.judged).toBe(8)
  })

  test('something that breaks is tried five times, then it has no result. The others are judged', async () => {
    await begin()
    const [bad] = await answered(program, people.olga, letters(4)) as [string]
    const desk = program.runtime.qualityRounds as unknown as { options: RoundDeskOptions }
    const { record } = desk.options
    let tried = 0
    desk.options = { ...desk.options, record: { each: (scope, ...more) => (scope.runId === bad ? (tried++, (() => { throw new Error('The disk is gone') })()) : record.each(scope, ...more)) } as typeof record, onError: () => {} }
    const { id } = await start({ filter: {}, judges: [JUDGES[0]] })
    await until('the others are judged', async () => (await get(people.olga, `/quality/rounds/${id}`)).round.judged === 3)
    const looked = tried
    for (let more = 1; more <= 5; more++) {
      clock.goTo(new Date(clock.now().getTime() + 5 * 60_000))
      await Bun.sleep(150)
    }
    expect((await over(id)).round).toMatchObject({ judged: 3, noResult: 1 })
    expect(tried - looked).toBeLessThanOrEqual(5)
    expect((await get(people.olga, `/quality/rounds/${id}/runs`)).runs.at(-1)).toMatchObject({ run: bad, state: 'none', problem: 'broken' })
  })
})

describe('somebody', () => {
  test('stops it: what is judged in this moment is ended, the rest is left, and what is there stays', async () => {
    await begin()
    await answered(program, people.olga, letters(10))
    const { promise, resolve } = Promise.withResolvers<void>()
    world.before = () => promise
    const { id } = await start({ filter: {}, judges: [JUDGES[0]] })
    await until('four are asked', async () => world.asked.length === 4)
    expect(await send(people.bo, 'POST', `/quality/rounds/${id}/stop`)).toMatchObject({ state: 'working', isEnding: true, leftOver: 6, waits: 4, mayStop: false })
    resolve()
    const { round } = await over(id)
    expect(round).toMatchObject({ state: 'stopped', judged: 4, leftOver: 6, waits: 0, isEnding: false })
    expect(world.asked).toHaveLength(4)
    // once more changes nothing
    expect((await send(people.olga, 'POST', `/quality/rounds/${id}/stop`)).endedAt).toBe(round.endedAt)
    expect(await rows(t.owner`select type, actor_id from area_events where type like 'quality.round%' order by number`)).toMatchObject([{ type: 'quality.round_started' }, { type: 'quality.round_stopped', actor_id: people.bo.id }, { type: 'quality.round_ended', actor_id: null }])
    // Olga did not stop it herself, so she is told
    expect(await rows(t.owner`select person_id as person, about, about_id as id, kind from notices where about = 'round'`)).toEqual([{ person: people.olga.id, about: 'round', id, kind: 'over' }])
  })

  test('is told when their round is over, once, and not when they have stopped it. A program is told nothing', async () => {
    await begin()
    await answered(program, people.olga, letters(6))
    const told = async () => (await rows(t.owner`select about_id as id from notices where about = 'round'`)).map(({ id }) => id)
    const { id } = await start({ filter: {}, judges: [JUDGES[0]] })
    await over(id)
    expect(await told()).toEqual([id])
    const { promise, resolve } = Promise.withResolvers<void>()
    world.before = () => promise
    const own = await start({ filter: {}, judges: [JUDGES[0]] })
    await send(people.olga, 'POST', `/quality/rounds/${own.id}/stop`)
    resolve()
    await over(own.id)
    const key = await addKey(program, 'finance', 'builder')
    const ofKey = await start({ filter: {}, judges: [JUDGES[1]] }, key)
    expect(ofKey.by).toMatchObject({ id: key.id })
    await over(ofKey.id)
    expect(await told()).toEqual([id])
  })

  test('gives it a name of 200 signs and finds it again, and two who change it at once do not overwrite each other', async () => {
    await begin()
    await answered(program, people.olga, letters(1))
    const name = `<b>Größe</b> 🚲 שלום ${'ä'.repeat(180)}`.slice(0, 200)
    const { id } = await start({ filter: {}, judges: [JUDGES[1]], name })
    await start({ filter: {}, judges: [JUDGES[1]], name: 'Another one' })
    expect((await get(people.olga, `/quality/rounds?search=${encodeURIComponent('GRÖSSE'.toLowerCase().replace('ss', 'ß'))}`)).rounds.map((one: any) => [one.id, one.name])).toEqual([[id, name]])
    expect(await send(people.olga, 'PATCH', `/quality/rounds/${id}`, { name: 'After noon', was: name })).toMatchObject({ name: 'After noon' })
    expect(await send(people.ada, 'PATCH', `/quality/rounds/${id}`, { name: 'Before noon', was: name }, 409)).toMatchObject({ error: { reason: 'changed_meanwhile' } })
    await send(people.bo, 'PATCH', `/quality/rounds/${id}`, { name: 'Mine now', was: 'After noon' }, 403)
    await send(people.bo, 'DELETE', `/quality/rounds/${id}`, undefined, 403)
    await over(id)
    await send(people.ada, 'DELETE', `/quality/rounds/${id}`, undefined, 204)
    await get(people.olga, `/quality/rounds/${id}`, 404)
    for (const table of ['quality_round_works', 'quality_round_scores', 'quality_round_judges']) expect(await rows(t.owner.unsafe(`select 1 from ${table} where round_id = '${id}'`))).toEqual([])
  })

  test('deletes it in the middle: what a judge says then is thrown away, and what it cost stays counted', async () => {
    await begin()
    await answered(program, people.olga, letters(6))
    const { promise, resolve } = Promise.withResolvers<void>()
    world.before = () => promise
    const { id } = await start({ filter: {}, judges: [JUDGES[0]] })
    await until('four are asked', async () => world.asked.length === 4)
    await send(people.olga, 'DELETE', `/quality/rounds/${id}`, undefined, 204)
    resolve()
    await until('it is paid', async () => (await rows<{ n: number }>(t.owner`select count(*)::int as n from quality_round_costs where usd > 0`))[0]!.n === 1)
    await Bun.sleep(200)
    expect(world.asked).toHaveLength(4)
    expect(await rows(t.owner`select 1 from quality_round_works`)).toEqual([])
    expect(await rows(t.owner`select 1 from notices where about = 'round'`)).toEqual([])
    expect(t.lines.filter(({ level }) => level === 'error')).toEqual([])
  })
})

describe('who may do and read what', () => {
  test('whoever sees the costs of the area reads it, whoever builds and runs agents starts it, and the words of a judge are for those who may read the case', async () => {
    await begin()
    world.writes = () => 'Read the rules.'
    await answered(program, people.olga, letters(3))
    const { id } = await start({ filter: {}, judges: [JUDGES[0]] })
    await over(id)
    const [lead, eve, otto, builds, audits] = [await addPerson(program, 'Lena', { finance: ['approver'] }), await addPerson(program, 'Eve', { finance: ['employee'] }), await addPerson(program, 'Otto', { sales: ['administrator'] }), await addKey(program, 'finance', 'builder'), await addKey(program, 'finance', 'auditor')]
    const reads = [`/quality/rounds`, `/quality/rounds/${id}`, `/quality/rounds/${id}/runs`, `/quality/rounds/${id}/reasons`, `/quality/rounds/${id}/file`]
    for (const path of reads) {
      for (const caller of [people.olga, people.ada, people.bo, people.audra, builds, audits]) await get(caller, path)
      for (const caller of [lead, eve]) await get(caller, path, 403)
      expect((await get(otto, path, 404)).error.message).toBe('There is no such area, or you have no role in it.')
    }
    const body = { filter: {}, judges: [JUDGES[1]] }
    for (const caller of [people.ada, people.bo, builds]) await start(body, caller)
    for (const caller of [people.audra, audits, lead, eve]) {
      await start(body, caller, 403)
      await look({ filter: {} }, caller, 403)
      await send(caller, 'POST', `/quality/rounds/${id}/stop`, undefined, 403)
      await send(caller, 'DELETE', `/quality/rounds/${id}`, undefined, 403)
    }
    for (const [method, path, sent] of [['POST', '', body], ['POST', '/look', { filter: {} }], ['POST', `/${id}/stop`, undefined], ['PATCH', `/${id}`, { name: 'x', was: 'y' }], ['DELETE', `/${id}`, undefined]] as const) await send(otto, method, `/quality/rounds${path}`, sent, 404)
    // whoever may start one of their own does not change the round of somebody else, and an administrator does
    const { name } = (await get(people.olga, `/quality/rounds/${id}`)).round
    for (const caller of [people.bo, builds]) {
      expect((await get(caller, `/quality/rounds/${id}`)).round).toMatchObject({ name, mayChange: false })
      await send(caller, 'PATCH', `/quality/rounds/${id}`, { name: 'Mine now', was: name }, 403)
      await send(caller, 'DELETE', `/quality/rounds/${id}`, undefined, 403)
    }
    await send(people.ada, 'PATCH', `/quality/rounds/${id}`, { name: 'Of Ada', was: name })
    expect((await get(people.olga, `/quality/rounds/${id}`)).round).toMatchObject({ name: 'Of Ada', mayChange: true })
    // a round of the other area is not here, also for somebody with a role in both
    const both = await addPerson(program, 'Nina', { finance: ['operator'], sales: ['operator'] })
    expect((await call(program, both, 'GET', `/api/v1/areas/sales/quality/rounds/${id}`)).status).toBe(404)
    await get(both, `/quality/rounds/${crypto.randomUUID()}`, 404)

    for (const [caller, words] of [[people.olga, 'shown'], [people.audra, 'shown'], [people.ada, 'hidden'], [people.bo, 'hidden'], [builds, 'hidden']] as const) {
      const [one] = (await get(caller, `/quality/rounds/${id}/runs`)).runs
      expect(one).toMatchObject({ words, score: 2, judges: [{ result: 2, reason: words === 'shown' ? 'It sends the customer away.' : null }] })
      const { reasons } = await get(caller, `/quality/rounds/${id}/reasons`)
      expect(reasons).toMatchObject([{ text: words === 'shown' ? 'It sends the customer away.' : null, means: words === 'shown' ? null : 'It is cold.', pieces: 3, lowest: 2 }])
      expect((await get(caller, `/quality/rounds/${id}/runs?reason=${encodeURIComponent(reasons[0].id)}`)).runs).toHaveLength(3)
      const file = await get(caller, `/quality/rounds/${id}/file`)
      expect(String(file).includes('sends the customer away')).toBe(words === 'shown')
    }
  })

  test('where nobody has switched on that work is judged, none of it is there', async () => {
    await begin({ quality: null, features: ['settings', 'runs'] })
    await answered(program, people.olga, letters(1))
    for (const path of ['/quality/rounds', `/quality/rounds/${crypto.randomUUID()}`]) expect(await get(people.olga, path, 404)).toMatchObject({ error: { message: 'There is nothing at this address.' } })
    expect(await start({ filter: {}, judges: [JUDGES[0]] }, people.olga, 404)).toMatchObject({ error: { message: 'There is nothing at this address.' } })
    await send(people.ada, 'PUT', '/settings/qualityRounds', { value: { money: '3.00' }, replaces: null, reason: 'I want to' }, 404)
  })
})

describe('what came of it', () => {
  test('is compared with the daily sample before it, and with another round over the same runs', async () => {
    await begin({ quality: { letters: { ...POLITE, judges: [{ judge: 'polite' }] } } })
    world.writes = (_, letter) => (letter.includes('bill') ? 'Read the rules.' : 'Dear customer, thank you.')
    await answered(program, people.olga, [...letters(6), ...letters(2, 'a bill')])
    clock.goTo(new Date('2027-02-01T23:30:00Z'))
    await until('the sample is judged', async () => (await get(people.ada, '/quality/days?package=letters&agent=writer')).days.at(-1)?.judged === 8)
    const first = await start({ filter: {}, judges: JUDGES.slice(0, 2), name: 'The first' })
    await over(first.id)
    const usually = world.says
    // the same judge is in a better mood today
    world.says = (text) => ({ ...usually(text), level: usually(text).level === 2 ? 4 : 5 })
    const second = await start({ filter: {}, judges: [JUDGES[0]], name: 'The second' })
    await over(second.id)
    const { round, beside } = await get(people.olga, `/quality/rounds/${second.id}?with=${first.id}`)
    expect(round).toMatchObject({ average: 4.8, low: 0 })
    expect(beside.sample).toEqual({ days: 30, judged: 8, average: 4.3, judges: [{ id: 'judge:letters/polite', judged: 8, average: 4.3 }] })
    expect(beside.round).toMatchObject({ id: first.id, name: 'The first', state: 'done', pieces: 8, judged: 8, low: 2, judges: [{ id: 'judge:letters/polite', judged: 8, average: 4.3 }, { id: 'judge:letters/short', judged: 8, average: 5 }], both: { pieces: 8, average: 4.8, other: 4.6 } })
    await get(people.olga, `/quality/rounds/${second.id}?with=${crypto.randomUUID()}`, 404)
  })

  test('is saved as a file: for a program with names that never change, for a person in their language, and no text in it is a formula', async () => {
    await begin()
    world.writes = () => 'Read the rules.'
    world.says = () => ({ level: 2, reason: '=HYPERLINK("http://bad.test") it says; so' })
    const [run] = await answered(program, people.olga, ['a lamp']) as [string]
    const { id } = await start({ filter: {}, judges: JUDGES.slice(0, 2) })
    await over(id)
    const answer = async (query = '') => {
      const response = await fetch(`${program.url}/api/v1/areas/finance/quality/rounds/${id}/file${query}`, { headers: people.olga.headers })
      expect([response.status, response.headers.get('content-type'), response.headers.get('content-disposition')]).toEqual([200, 'text/csv; charset=utf-8; header=present', `attachment; filename="round-finance-2027-02-01-${id.slice(-6)}.csv"`])
      return (await response.arrayBuffer().then((bytes) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes))).split('\r\n')
    }
    const [head, first, second, end] = await answer()
    expect(head).toBe('run,case,ended_at,package,agent,version,score,state,judge,result,least,most,good_from,severity,problem,model,reason,cost_usd')
    expect(first).toStartWith(`${run},ticket-`)
    expect(first).toContain(`,letters,writer,`)
    expect(first).toContain(`,judge:letters/polite,2,1,5,4,,,made-up-judge,"'=HYPERLINK(""http://bad.test"") it says; so.",0.`)
    expect(second).toContain(',judge:letters/short,1,0,1,1,,,,It has 15 characters.,0')
    expect(end).toBe('')
    const [german, line] = await answer('?language=de')
    expect(german).toStartWith('\ufeffLauf;Vorgang;Beendet;')
    expect(line).toContain(';Answers letters;')
    expect(line).toContain(';3,5;Bewertet;Speaks with respect;2;')
    expect((await rows(t.owner`select details from area_events where type = 'quality.round_saved'`))).toEqual([{ details: { round: id, pieces: 1 } }, { details: { round: id, pieces: 1 } }])
  })

  test('goes with the record of a run, and the numbers of the round stay', async () => {
    await begin()
    const [gone] = await answered(program, people.olga, letters(3)) as [string]
    const { id } = await start({ filter: {}, judges: [JUDGES[0]] })
    const { round } = await over(id)
    const [{ id: caseId }] = await rows<{ id: string }>(t.owner`select case_id as id from runs where id = ${gone}`) as [{ id: string }]
    await program.runtime.store.inArea('finance', (tx) => forgetCase(tx, caseId))
    expect((await get(people.olga, `/quality/rounds/${id}/runs`)).runs).toHaveLength(2)
    expect((await get(people.olga, `/quality/rounds/${id}`)).round).toEqual(round)
    expect(await rows(t.owner`select 1 from quality_round_scores where run_id = ${gone}`)).toEqual([])
    // deleted while it waits: it is counted apart, and the round ends
    world.asked.length = 0
    const [first, , third] = await answered(program, people.olga, letters(6)) as [string, string, string]
    const { promise, resolve } = Promise.withResolvers<void>()
    world.before = () => promise
    const next = await start({ runs: (await get(people.olga, '/runs?limit=6')).runs.map((one: any) => one.id), judges: [JUDGES[0]] })
    await until('four are asked', async () => world.asked.length === 4)
    const [{ run: waits }] = await rows<{ run: string }>(t.owner`select run_id as run from quality_round_works where round_id = ${next.id} and taken_by is null order by place limit 1`) as [{ run: string }]
    const [{ id: of }] = await rows<{ id: string }>(t.owner`select case_id as id from runs where id = ${waits}`) as [{ id: string }]
    await program.runtime.store.inArea('finance', (tx) => forgetCase(tx, of))
    resolve()
    expect((await over(next.id)).round).toMatchObject({ pieces: 6, judged: 5, gone: 1, waits: 0 })
    void first, third
  })

  test('is a list in pages, the newest first', async () => {
    await begin()
    await answered(program, people.olga, letters(1))
    const made = []
    for (let number = 0; number < 5; number++) made.push((await start({ filter: {}, judges: [JUDGES[1]], name: `Round ${number}` })).id)
    const first = await get(people.olga, '/quality/rounds?limit=2')
    const second = await get(people.olga, `/quality/rounds?limit=2&before=${encodeURIComponent(first.next)}`)
    const third = await get(people.olga, `/quality/rounds?limit=2&before=${encodeURIComponent(second.next)}`)
    expect([...first.rounds, ...second.rounds, ...third.rounds].map(({ id }: any) => id)).toEqual(made.toReversed())
    expect(third.next).toBeNull()
  })
})
