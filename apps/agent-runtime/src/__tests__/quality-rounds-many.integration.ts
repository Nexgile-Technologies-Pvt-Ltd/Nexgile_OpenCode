/** Rounds of judging with many runs, and many rounds (EVA-4, #2189): how long 200 runs with three judges take, whether the bar tells the truth in the middle, and how fast the pages answer. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { call } from './callers.ts'
import { answered, lettersIn, peopleOf, type People, POLITE, QualityWorld } from './quality-world.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(180_000)

const RUNS = 200
const world = new QualityWorld()
let t: TestInstallation
let program: Program
let people: People

beforeAll(async () => {
  t = await createInstallation(world.settings({ letters: POLITE }))
  program = await t.start({ qualityTimes: { everyMs: 86_400_000 } })
  people = await peopleOf(program)
  await lettersIn(program)
  world.writes = (_, letter) => (Number(/\d+$/.exec(letter)![0]) % 4 === 0 ? `Read the rules about ${letter}.` : `Dear customer, thank you for ${letter}.`)
  world.says = (text) => (/Dear customer/.test(text) ? { level: 5, reason: 'It thanks for the letter' } : { level: 2, reason: `It sends the customer away with the rules about ${/rules about (.*?)\./.exec(text)![1]}` })
  for (let first = 0; first < RUNS; first += 50) await answered(program, people.olga, Array.from({ length: 50 }, (_, index) => `lamp ${first + index}`))
}, 120_000)
afterAll(async () => {
  await t?.drop()
  await world.stop()
})

const timed = async (path: string, body?: object): Promise<{ body: any; ms: number }> => {
  const began = performance.now()
  const answer = await call(program, people.olga, body ? 'POST' : 'GET', `/api/v1/areas/finance/quality/rounds${path}`, body)
  expect({ path, status: answer.status, error: answer.body?.error }).toMatchObject({ path, status: body && path === '' ? 201 : 200 })
  return { body: answer.body, ms: performance.now() - began }
}

test(`${RUNS} runs with three judges, four at a time, are done in under two minutes, and what the page says in the middle is true`, async () => {
  // as long as a fast model takes
  world.before = () => Bun.sleep(400)
  const seen = await timed('/look', { filter: {}, most: RUNS })
  expect(seen.body).toMatchObject({ able: RUNS, runs: RUNS })
  const began = performance.now()
  const { body: { id } } = await timed('', { filter: {}, judges: [{ package: 'letters', judge: 'polite' }, { package: 'letters', judge: 'short' }, { ready: 'tone', version: 1 }] })
  const steps: number[] = []
  let guess: number | null = null
  for (;;) {
    const before = ((await t.owner`select count(*)::int as n from quality_round_works where state <> 'waits'`) as [{ n: number }])[0].n
    const { body: { round } } = await timed(`/${id}`)
    const after = ((await t.owner`select count(*)::int as n from quality_round_works where state <> 'waits'`) as [{ n: number }])[0].n
    expect(round.judged).toBeWithin(before, after + 1)
    expect(round.judged + round.waits).toBe(RUNS)
    steps.push(round.judged)
    if (round.state !== 'working') break
    if (guess === null && round.judged >= RUNS / 2) guess = performance.now() + round.leftMs
    await Bun.sleep(500)
  }
  const took = performance.now() - began
  console.log(`${RUNS} runs with 3 judges: ${Math.round(took / 100) / 10} s. Asked before the start: ${Math.round(seen.ms)} ms. In the middle it said the end up to ${Math.round(Math.abs(guess! - performance.now()) / 100) / 10} s right`)
  expect(took).toBeLessThan(120_000)
  expect(Math.abs(guess! - performance.now())).toBeLessThan(took / 4)
  expect(steps.at(-1)).toBe(RUNS)
  expect(steps).toEqual(steps.toSorted((a, b) => a - b))
  expect(new Set(steps).size).toBeGreaterThan(10)
  expect(world.asked).toHaveLength(RUNS * 2)

  // the page with all of it
  const [runs, reasons, page] = [await timed(`/${id}/runs`), await timed(`/${id}/reasons`), await timed(`/${id}`)]
  expect(reasons.body).toMatchObject({ reasons: [{ pieces: 50 }, { pieces: 50 }], others: 0 })
  const some = await timed(`/${id}/runs?reason=${encodeURIComponent(reasons.body.reasons[0].id)}`)
  expect(some.body.runs).toHaveLength(50)
  console.log(`The page: ${Math.round(page.ms)} ms, its lowest runs ${Math.round(runs.ms)} ms, its reasons ${Math.round(reasons.ms)} ms, the runs of one reason ${Math.round(some.ms)} ms`)
  for (const { ms } of [runs, reasons, page, some, seen]) expect(ms).toBeLessThan(2_000)
})

test('a thousand rounds are found and listed fast', async () => {
  await t.owner`insert into quality_rounds (area_id, id, name, made_by_kind, made_by, asked_at, chosen, found, runs, works, left_out, agents, state, ended_at)
    select area_id, gen_random_uuid(), 'Round ' || n, made_by_kind, made_by, asked_at - n * interval '1 hour', chosen, found, runs, works, left_out, agents, 'done', asked_at from (select * from quality_rounds limit 1) q, generate_series(1, 1000) n`
  const times = []
  for (let nth = 0; nth < 20; nth++) times.push((await timed(nth % 2 === 0 ? '' : '?search=round%2077')).ms)
  const slowest = times.toSorted((a, b) => a - b)[18]!
  console.log(`A page out of 1,001 rounds: ${Math.round(slowest)} ms (p95)`)
  expect(slowest).toBeLessThan(500)
  expect((await timed('?search=round%20777')).body.rounds.map(({ name }: any) => name)).toEqual(['Round 777'])
})
