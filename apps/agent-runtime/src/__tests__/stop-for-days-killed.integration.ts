/**
 * Cases that waited at a stop go on with the repaired version (#2215), with the real program as processes of its own: two of them share the work and are killed
 * again and again while they end the old runs and begin the new ones. Each case is done once, by the repaired version, and none is lost. docs/agents/stops.md#cases-that-wait
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { withDesk } from './answering-desk.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { killAll, killProcess, startProcess } from './own-process.ts'
import { lettersIn, peopleOf, QualityWorld } from './quality-world.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(240_000)

const CASES = 60
/** And so many conversations in which somebody waits for an answer. */
const TALKS = 30
const PROGRAMS = 2
/** At most: when all have gone on, nothing is left to be killed. */
const KILLS = 16
const world = new QualityWorld()
let settings = ''
let t: TestInstallation
let [wrong, repaired, stop] = ['', '', '']
let olga: TestCaller
let mia: TestCaller
/** A program that waits for the cases. */
let erp: TestCaller
const talks: string[] = []
const rows = async <T>(query: Promise<unknown>): Promise<T[]> => (await query) as T[]

beforeAll(async () => {
  // without a sign-in service and without Studio: nothing outside this machine is asked
  t = await createInstallation((text) => (settings = world.settings(null, ['runs', 'flows', 'settings', 'chat'])(text).replace('https://studio.example.com', 'http://127.0.0.1:1')))
  world.writes = (told, letter) => `${told.includes('Be friendly') ? 'Wrong' : 'Right'}: ${letter}`
  const letter = world.writer.script
  world.writer.script = (asked) => (asked.system.includes('people of a shop') ? { says: `${/Version \w+/.exec(asked.system)![0]}: ${asked.asked.at(-1)!.split('\n')[0]}` } : letter(asked))
  const program = await t.start()
  ;({ olga } = await peopleOf(program))
  mia = await addPerson(program, 'Mia', { finance: ['clerk'] })
  erp = await addKey(program, 'finance', 'operator')
  const ask = async (method: string, path: string, body?: unknown, who = olga): Promise<any> => {
    const answer = await call(program, who, method, `/api/v1/areas/finance${path}`, body)
    if (answer.status >= 300) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
    return answer.body
  }
  wrong = await lettersIn(program, withDesk('Version one'))
  stop = (await ask('POST', '/stops', { covers: 'area', form: 'pause', reason: 'It names a wrong discount.' })).stop.stopId
  await Promise.all(Array.from({ length: CASES }, (_, at) => ask('POST', '/workflows/letter/runs', { input: { number: `lamp-${at}`, letter: `lamp ${at}` } })))
  talks.push(...(await Promise.all(Array.from({ length: TALKS }, (_, at) => ask('POST', '/conversations', { package: 'letters', agent: 'desk', text: `Shade ${at}` }, mia)))).map(({ conversation }) => conversation))
  await until('all of them wait', async () => (({ waiting, talks }) => waiting === CASES && talks === TALKS)((await ask('GET', `/stops/${stop}/cases`)).counts), 60_000)
  repaired = await lettersIn(program, withDesk('Version two', 'Name the right price.'))
  await program.stop()
}, 120_000)
afterAll(async () => {
  killAll()
  await t?.drop()
  await world.stop()
})

test(`${CASES} cases and ${TALKS} messages go on with the repaired version, each once, while ${PROGRAMS} programs are killed in the middle of it, again and again`, async () => {
  // the stop is taken away, as the page does it. Nobody has carried out anything of it yet
  const lift = await startProcess(t, settings)
  const answer = await fetch(`${lift.url}/api/v1/areas/finance/stops/${stop}`, { method: 'DELETE', headers: { ...olga.headers, 'content-type': 'application/json' }, body: JSON.stringify({ reason: 'It is repaired.', waiting: 'today' }) })
  expect(answer.status).toBe(204)
  await Bun.sleep(40)
  await killProcess(lift)

  const moved = async (): Promise<number> => (await rows<{ n: number }>(t.owner`select (select count(*)::int from held_runs where done_at is not null) + (select count(*)::int from conversation_turns where is_newer) as n`))[0]!.n
  const seen: number[] = [await moved()]
  let falls = 1
  for (; falls < KILLS && seen.at(-1)! < CASES + TALKS; falls++) {
    const running = await Promise.all(Array.from({ length: PROGRAMS }, () => startProcess(t, settings)))
    // as soon as some more have gone on, both fall at once: then others are half done, and nobody is there to go on with them
    const end = performance.now() + 20_000
    for (const enough = seen.at(-1)! + 1 + Math.floor(Math.random() * 3); (await moved()) < enough && performance.now() < end; ) await Bun.sleep(1)
    await Promise.all(running.map((one) => killProcess(one)))
    seen.push(await moved())
  }
  const last = await startProcess(t, settings)
  await until('every case is done', async () => (await rows<{ n: number }>(t.owner`select count(*)::int as n from runs where state = 'done'`))[0]!.n === CASES + TALKS, 120_000)
  await until('the stop holds nothing any more', async () => (await rows(t.owner`select 1 from stops where old_releases is not null`)).length === 0)
  // a program has the numbers of the runs that ended, and each of them leads to the end of its case
  const ended = await rows<{ id: string }>(t.owner`select id from runs where state = 'canceled' and workflow = 'letter'`)
  const ends = await Promise.all(ended.map(async ({ id }) => ((await (await fetch(`${last.url}/api/v1/areas/finance/runs/${id}`, { headers: erp.headers })).json()) as { state: string }).state))
  expect(ends).toEqual(ended.map(() => 'done'))
  await killProcess(last, 'SIGTERM')

  // each case has its old run, which ended and did nothing, and one new run with the repaired version
  const all = await rows<{ key: string; state: string; release: string; answer: string | null; repeats: string | null }>(t.owner`
    select c.key, r.state, r.release_id as release, r.output::text as answer, r.repeats_run_id as repeats from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where r.parent_run_id is null and r.workflow = 'letter'`)
  const byCase = Map.groupBy(all, ({ key }) => key)
  expect(byCase.size).toBe(CASES)
  for (const [key, runs] of byCase) {
    expect({ key, runs: runs.toSorted((a, b) => (a.repeats === null ? -1 : 1) - (b.repeats === null ? -1 : 1)).map(({ state, release }) => [state, release]) }).toEqual({ key, runs: [['canceled', wrong], ['done', repaired]] })
    expect(runs.find(({ state }) => state === 'done')!.answer).toContain(`Right: lamp ${key.slice('lamp-'.length)}`)
  }
  // a message is answered by the run that stands at it, and no other run has answered it or goes on with it
  const answers = await rows<{ talk: string; runs: string[] }>(t.owner`
    select c.id as talk, array_agg(r.state || ' ' || (r.release_id = ${repaired}) || ' ' || (t.run_id is not null) order by r.state) as runs from conversations c join runs r on r.area_id = c.area_id and r.case_id = c.case_id
      left join conversation_turns t on t.area_id = r.area_id and t.run_id = r.id group by c.id`)
  expect(answers.map(({ talk }) => talk).toSorted()).toEqual(talks.toSorted())
  for (const { talk, runs } of answers) expect({ talk, runs }).toEqual({ talk, runs: ['canceled false false', 'done true true'] })
  expect(await rows(t.owner`select 1 from held_runs where next_at is not null or problem is not null`)).toEqual([])
  // they were killed in the middle of it, or this test has shown nothing
  expect(seen.filter((some) => some > 0 && some < CASES + TALKS).length).toBeGreaterThan(1)
  console.log(`${falls} falls, after each of them so many had gone on: ${seen.join(', ')}`)
})
