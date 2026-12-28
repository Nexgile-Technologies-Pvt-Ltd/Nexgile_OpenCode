/** 1,000 runs, and how long it takes until another program hears of an event (OPN-2): two programs with one database, and the one that is asked does not work. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addKey, call, type TestCaller } from './callers.ts'
import { doubles, EventReader } from './event-reader.ts'
import { activate } from './orders.ts'
import { calls, type CallingWorld, callingWorld, FOLLOWS, STARTS, TWO_WORKFLOWS } from './programs-world.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(180_000)

const RUNS = 1_000
let w: CallingWorld
let works: Program
let shows: Program
let shop: TestCaller

beforeAll(async () => {
  w = await callingWorld()
  works = await w.t.start({ fetch: undefined })
  shows = await w.t.start({ fetch: undefined, parts: ({ programs }) => [programs] })
  await activate(works, TWO_WORKFLOWS)
  shop = await addKey(works, 'finance', 'operator')
  await calls(works, w.receiver)
}, 60_000)
afterAll(async () => {
  await w?.t.drop()
  await w?.receiver.stop()
})

const start = async (order: string): Promise<string> => (await call(works, shop, 'POST', STARTS(), { input: { order } })).body.runId
const quantile = (times: number[], share: number): number => times.toSorted((a, b) => a - b)[Math.ceil(times.length * share) - 1]!

test('an event is at whoever follows in less than half a second', async () => {
  const area = new EventReader(() => shows, shop, FOLLOWS)
  await area.open()
  const took: number[] = []
  for (let n = 0; n < 100; n++) {
    const run = await start(`quick ${n}`)
    const own = new EventReader(() => shows, shop, `/api/v1/areas/finance/runs/${run}/events`)
    await own.open()
    await own.end()
    // what was there when it began to follow says nothing about how fast it hears
    took.push(own.events.at(-1)!.heardAt - Date.parse(own.events.at(-1)!.data.at))
  }
  await until('the stream of the area has all', () => area.types().filter((type) => type === 'run.done').length === 100)
  const inArea = area.events.map(({ heardAt, data }) => heardAt - Date.parse(data.at))
  console.log(`one run: p50 ${quantile(took, 0.5)} ms, p95 ${quantile(took, 0.95)} ms. All runs of a key: p50 ${quantile(inArea, 0.5)} ms, p95 ${quantile(inArea, 0.95)} ms`)
  expect(quantile(took, 0.95)).toBeLessThan(500)
  expect(quantile(inArea, 0.95)).toBeLessThan(500)
  area.close()
})

test(`every event of ${RUNS} runs is in the stream once, whole and in its order, and every end is called`, async () => {
  w.receiver.got.length = 0
  const area = new EventReader(() => shows, shop, FOLLOWS)
  const stays = area.stay()
  await until('it is open', () => area.last !== null)
  // the line breaks from time to time
  const breaks = setInterval(() => area.cut(), 700)
  const runs: string[] = []
  await Promise.all(Array.from({ length: 20 }, async (_, worker) => {
    for (let n = worker; n < RUNS; n += 20) runs.push(await start(`many ${n}`))
  }))
  await until('all are over', () => area.types().filter((type) => type === 'run.done').length >= RUNS, 120_000)
  clearInterval(breaks)
  expect(doubles(area.events)).toEqual([])
  const seen = new Map<string, number[]>()
  for (const { data: { run, number } } of area.events) seen.set(run, [...(seen.get(run) ?? []), number])
  expect(seen.size).toBe(RUNS)
  for (const run of runs) expect(seen.get(run)).toEqual([1, 2, 3, 4])
  expect(area.times).toBeGreaterThan(3)
  await until('all are called', () => new Set(w.receiver.got.map(({ body }) => body.data.run)).size === RUNS, 120_000)
  // nobody was killed, so nobody was called twice
  expect([w.receiver.got.length, new Set(w.receiver.got.map(({ id }) => id)).size]).toEqual([RUNS, RUNS])
  area.close()
  await stays
})
