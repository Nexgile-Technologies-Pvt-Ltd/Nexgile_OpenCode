/**
 * Cases that waited at a stop go on with the repaired version (#2215), with the real program as processes of its own: two of them share the work and are killed
 * again and again while they end the old runs and begin the new ones. Each case is done once, by the repaired version, and none is lost. docs/agents/stops.md#cases-that-wait
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { call, type TestCaller } from './callers.ts'
import { killAll, killProcess, startProcess } from './own-process.ts'
import { letterFiles, lettersIn, peopleOf, QualityWorld } from './quality-world.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(240_000)

const CASES = 60
const PROGRAMS = 2
/** At most: when all have gone on, nothing is left to be killed. */
const KILLS = 16
const world = new QualityWorld()
let settings = ''
let t: TestInstallation
let [wrong, repaired, stop] = ['', '', '']
let olga: TestCaller
const rows = async <T>(query: Promise<unknown>): Promise<T[]> => (await query) as T[]

beforeAll(async () => {
  // without a sign-in service and without Studio: nothing outside this machine is asked
  t = await createInstallation((text) => (settings = world.settings(null, ['runs', 'flows', 'settings'])(text).replace('https://studio.example.com', 'http://127.0.0.1:1')))
  world.writes = (told, letter) => `${told.includes('Be friendly') ? 'Wrong' : 'Right'}: ${letter}`
  const program = await t.start()
  ;({ olga } = await peopleOf(program))
  const ask = async (method: string, path: string, body?: unknown): Promise<any> => {
    const answer = await call(program, olga, method, `/api/v1/areas/finance${path}`, body)
    if (answer.status >= 300) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
    return answer.body
  }
  wrong = await lettersIn(program, letterFiles('Be friendly.'))
  stop = (await ask('POST', '/stops', { covers: 'agent', id: 'writer', form: 'pause', reason: 'It names a wrong discount.' })).stop.stopId
  await Promise.all(Array.from({ length: CASES }, (_, at) => ask('POST', '/workflows/letter/runs', { input: { number: `lamp-${at}`, letter: `lamp ${at}` } })))
  await until('all of them wait', async () => (await ask('GET', `/stops/${stop}/cases`)).counts.waiting === CASES, 60_000)
  repaired = await lettersIn(program, letterFiles('Name the right price.'))
  await program.stop()
}, 120_000)
afterAll(async () => {
  killAll()
  await t?.drop()
  await world.stop()
})

test(`${CASES} cases go on with the repaired version, each once, while ${PROGRAMS} programs are killed in the middle of it, again and again`, async () => {
  // the stop is taken away, as the page does it. Nobody has carried out anything of it yet
  const lift = await startProcess(t, settings)
  const answer = await fetch(`${lift.url}/api/v1/areas/finance/stops/${stop}`, { method: 'DELETE', headers: { ...olga.headers, 'content-type': 'application/json' }, body: JSON.stringify({ reason: 'It is repaired.', waiting: 'today' }) })
  expect(answer.status).toBe(204)
  await Bun.sleep(40)
  await killProcess(lift)

  const moved = async (): Promise<number> => (await rows<{ n: number }>(t.owner`select count(*)::int as n from held_runs where done_at is not null`))[0]!.n
  const seen: number[] = [await moved()]
  let falls = 1
  for (; falls < KILLS && seen.at(-1)! < CASES; falls++) {
    const running = await Promise.all(Array.from({ length: PROGRAMS }, () => startProcess(t, settings)))
    // as soon as some more have gone on, both fall at once: then others are half done, and nobody is there to go on with them
    const end = performance.now() + 20_000
    for (const enough = seen.at(-1)! + 1 + Math.floor(Math.random() * 3); (await moved()) < enough && performance.now() < end; ) await Bun.sleep(1)
    await Promise.all(running.map((one) => killProcess(one)))
    seen.push(await moved())
  }
  const last = await startProcess(t, settings)
  await until('every case is done', async () => (await rows<{ n: number }>(t.owner`select count(*)::int as n from runs where state = 'done'`))[0]!.n === CASES, 120_000)
  await until('the stop holds nothing any more', async () => (await rows(t.owner`select 1 from stops where old_releases is not null`)).length === 0)
  await killProcess(last, 'SIGTERM')

  // each case has its old run, which ended and did nothing, and one new run with the repaired version
  const all = await rows<{ key: string; state: string; release: string; answer: string | null; repeats: string | null }>(t.owner`
    select c.key, r.state, r.release_id as release, r.output::text as answer, r.repeats_run_id as repeats from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where r.parent_run_id is null`)
  const byCase = Map.groupBy(all, ({ key }) => key)
  expect(byCase.size).toBe(CASES)
  for (const [key, runs] of byCase) {
    expect({ key, runs: runs.toSorted((a, b) => (a.repeats === null ? -1 : 1) - (b.repeats === null ? -1 : 1)).map(({ state, release }) => [state, release]) }).toEqual({ key, runs: [['canceled', wrong], ['done', repaired]] })
    expect(runs.find(({ state }) => state === 'done')!.answer).toContain(`Right: lamp ${key.slice('lamp-'.length)}`)
  }
  expect(await rows(t.owner`select 1 from held_runs where next_at is not null or problem is not null`)).toEqual([])
  // they were killed in the middle of it, or this test has shown nothing
  expect(seen.filter((some) => some > 0 && some < CASES).length).toBeGreaterThan(1)
  console.log(`${falls} falls, after each of them so many had gone on: ${seen.join(', ')}`)
})
