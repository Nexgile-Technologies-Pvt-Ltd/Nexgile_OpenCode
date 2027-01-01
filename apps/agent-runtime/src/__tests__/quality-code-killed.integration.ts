/**
 * A judge that is a program (EVA-5, #2190) and the runs of a day, in the real program as processes of their own: three of them share the sample, fifty of them are killed at moments that nobody chose,
 * and their database is away for 30 seconds. Every run is judged, stands there once with the mark that is right for it, and nothing was paid.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { ProcessBoxes } from '@nexgile/agent-runtime/box/testing'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import { answeringBoxes } from './made-up-boxes.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { answered, letterFiles, lettersIn, MovedClock, peopleOf, QualityWorld } from './quality-world.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(240_000)

const [RUNS, PROGRAMS, KILLS] = [60, 3, 50]
/** Every fifth letter is about a number that the program marks as wrong. */
const isBad = (index: number): boolean => index % 5 === 0
const FIFTH = `import re

def judge(seen, each=2):
    number = int(re.search(r"lamp (\\d+)", seen["output"]["answer"]).group(1))
    return {"mark": "wrong" if number % each == 0 else "right", "reason": f"lamp {number}"}
`
const FILES = letterFiles(undefined, {
  'judges/fifth.yaml': 'id: fifth\ntitle: No fifth lamp\ncode: { language: python, script: fifth, values: { each: 2 } }\nsees: []\nseverity: { critical: 0 }\n',
  'scripts/fifth.py': FIFTH,
})
const QUALITY = { letters: { package: 'letters', agent: 'writer', judges: [{ judge: 'fifth', values: { each: 5 } }], percent: 100, atMost: RUNS, money: '1.00', warnUnder: 1 } }

const world = new QualityWorld()
const boxes = new ProcessBoxes()
let service: Awaited<ReturnType<typeof answeringBoxes>>
let settings = ''
let t: TestInstallation
let line: Proxy
const running = new Set<OwnProcess>()

beforeAll(async () => {
  // long enough that a program is killed while it waits for its box
  service = await answeringBoxes(async (asked) => {
    await Bun.sleep(150 + Math.random() * 450)
    return boxes.run(asked)
  })
  t = await createInstallation((text) => (settings = `${world.settings(QUALITY, ['quality', 'settings', 'sealed_box'])(text)}${service.settings}`.replace('https://studio.example.com', 'http://127.0.0.1:1')))
  Object.assign(t.env, service.env)
  world.writes = (_, letter) => `Letter ${letter}.`
  // yesterday people wrote letters, and nobody has looked at the answers yet
  const program = await t.start({ clock: new MovedClock(-86_400_000), qualityTimes: { everyMs: 86_400_000 }, env: t.env })
  const { olga } = await peopleOf(program)
  await program.runtime.code.turn('finance', true, 'The judge of the letters is a program', { kind: 'person', id: 'test' })
  await lettersIn(program, FILES)
  await answered(program, olga, Array.from({ length: RUNS }, (_, index) => `lamp ${index}`))
  await program.stop()
  const database = new URL(t.env.DB_URL!)
  line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
  database.host = `127.0.0.1:${line.port}`
  t.env.DB_URL = database.href
}, 90_000)
afterAll(async () => {
  killAll()
  await line?.close()
  await t?.drop()
  await Promise.all([world.stop(), service?.stop()])
})

const start = async (): Promise<void> => void running.add(await startProcess(t, settings))
const rows = async <T>(query: Promise<unknown>): Promise<T[]> => (await query) as T[]
const judged = async (): Promise<number> => (await rows<{ n: number }>(t.owner`select count(*)::int as n from quality_runs where state = 'judged'`))[0]!.n

test(`${RUNS} runs go through a program once each, while the database is away for 30 seconds and ${PROGRAMS} programs are killed ${KILLS} times`, async () => {
  // the time for which a run belongs to a program that is gone, without the wait for it. The others lose what they have too, and hear of it
  const aQuarterLater = () => t.owner`update quality_runs set taken_until = case when taken_until is not null then now() end, next_at = null where state = 'waits'`
  await Promise.all(Array.from({ length: PROGRAMS }, start))
  await until('they have begun', async () => (await judged()) > 0)
  await line.fault('not_reachable')
  await Bun.sleep(30_000)
  await line.fault('none')
  const before = await judged()
  expect(before).toBeLessThan(RUNS)
  let kills = 0
  await Promise.all(Array.from({ length: PROGRAMS }, async () => {
    for (; kills < KILLS; await start()) {
      await Bun.sleep(100 + Math.random() * 700)
      if (++kills > KILLS) return
      const [one] = running
      running.delete(one!)
      await killProcess(one!)
      await aQuarterLater()
    }
  }))
  let began = Date.now()
  await until('all are judged', async () => {
    if (Date.now() - began > 5_000) {
      began = Date.now()
      await aQuarterLater()
    }
    return (await judged()) === RUNS
  }, 90_000).catch(async (error: Error) => {
    const stood = await t.owner`select state, problem, tries, count(*)::int as n, max(next_at) as next from quality_runs group by 1, 2, 3`
    throw new Error(`${error.message}: ${JSON.stringify([stood, [...running].map(({ child, lines }) => [child.exitCode, lines.filter(({ level }) => level !== 'info').slice(-4)])])}`)
  })
  console.log(`${RUNS} runs, ${kills} kills, ${before} judged when the database came back, ${boxes.seen.length} boxes`)

  const bad = Array.from({ length: RUNS }, (_, index) => index).filter(isBad).length
  expect(await rows(t.owner`select count(*)::int as n, count(distinct run_id)::int as runs, count(*) filter (where result = 0)::int as bad, count(*) filter (where severity = 'critical')::int as critical, count(problem)::int as problems from quality_scores`))
    .toEqual([{ n: RUNS, runs: RUNS, bad, critical: bad, problems: 0 }])
  expect(await rows(t.owner`select runs, chosen, judged, critical, no_result, left_out from quality_days`)).toEqual([{ runs: RUNS, chosen: RUNS, judged: RUNS, critical: bad, no_result: 0, left_out: 0 }])
  expect(await rows(t.owner`select coalesce(sum(usd), 0)::float8 as usd from quality_costs`)).toEqual([{ usd: 0 }])
  expect(await rows(t.owner`select count(*)::int as n from area_events where type = 'quality.sampled'`)).toEqual([{ n: 1 }])
})
