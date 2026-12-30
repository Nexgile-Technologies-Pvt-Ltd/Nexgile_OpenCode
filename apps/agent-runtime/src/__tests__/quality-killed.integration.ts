/**
 * Scores for real work in the real program (QUA-2, #2042), as processes of their own: three of them share the runs of one sample, they are killed
 * at moments that nobody chose, and their database goes away. Every run is judged, counts once, and the judges never cost more than they may.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { answered, lettersIn, MovedClock, peopleOf, POLITE, QualityWorld } from './quality-world.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(240_000)

const RUNS = 60
const PROGRAMS = 3
const KILLS = 24
/** A question costs a twentieth of a cent, and half a cent is set aside for it. Of a program that is killed all of that counts as spent, because a model may have answered. */
const MONEY = 1

const world = new QualityWorld()
let settings = ''
let t: TestInstallation
let line: Proxy
const running = new Set<OwnProcess>()

beforeAll(async () => {
  t = await createInstallation((text) => (settings = ofProcess(world.settings({ letters: { ...POLITE, atMost: RUNS, money: String(MONEY), judges: [{ judge: 'polite' }, { judge: 'short' }, { ready: 'tone', version: 1 }] } })(text))))
  // yesterday people wrote letters, and nobody has looked at the answers yet
  const program = await t.start({ clock: new MovedClock(-86_400_000), qualityTimes: { everyMs: 86_400_000 } })
  const { olga } = await peopleOf(program)
  await lettersIn(program)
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
  await world.stop()
})

/** Without a sign-in service and without Studio: nothing outside this machine is asked. */
const ofProcess = (text: string): string => text.replace('https://studio.example.com', 'http://127.0.0.1:1')
const start = async (): Promise<void> => void running.add(await startProcess(t, settings))
const rows = async <T>(query: Promise<unknown>): Promise<T[]> => (await query) as T[]
const count = async (state: string): Promise<number> => (await rows<{ n: number }>(t.owner`select count(*)::int as n from quality_runs where state = ${state}`))[0]!.n
const spent = async () => (await rows<{ usd: number; held: number }>(t.owner`select coalesce((select sum(usd) from quality_costs), 0)::float8 as usd, coalesce((select sum(held_usd) from quality_runs), 0)::float8 as held`))[0]!

test(`${RUNS} runs are judged once each, while ${PROGRAMS} programs are killed ${KILLS} times and the database goes away`, async () => {
  world.before = () => Bun.sleep(200 + Math.random() * 600)
  let mostSpent = 0
  const look = async () => {
    const { usd, held } = await spent()
    mostSpent = Math.max(mostSpent, usd + held)
  }
  // the time for which a run belongs to a program that is gone, or rests because something broke, without the wait for it. The others lose what they have too, and hear of it
  const aQuarterLater = () => t.owner`update quality_runs set taken_until = case when taken_until is not null then now() end, next_at = null where state = 'waits'`
  let kills = 0
  await Promise.all(Array.from({ length: PROGRAMS }, async () => {
    for (await start(); kills < KILLS; await start()) {
      await Bun.sleep(100 + Math.random() * 900)
      if (++kills > KILLS) return
      const [one] = running
      running.delete(one!)
      await killProcess(one!)
      await look()
      await aQuarterLater()
    }
  }))
  // and now the database is away for the three that are left
  expect(await count('judged')).toBeLessThan(RUNS)
  await line.fault('not_reachable')
  await Bun.sleep(3_000)
  await line.fault('none')
  let began = Date.now()
  await until('all are judged', async () => {
    await look()
    if (Date.now() - began > 5_000) {
      began = Date.now()
      await aQuarterLater()
    }
    return (await count('judged')) === RUNS
    // a program looks every 30 seconds: when none has taken the sample before the database goes away, as on a busy machine, all of it comes only then
  }, 90_000).catch(async (error: Error) => {
    const stood = await t.owner`select state, problem, tries, count(*)::int as n, sum(held_usd)::text as held, max(next_at) as next from quality_runs group by 1, 2, 3`
    throw new Error(`${error.message}: ${JSON.stringify([stood, await spent(), [...running].map(({ child, lines }) => [child.exitCode, lines.filter(({ level }) => level !== 'info').slice(-4)])])}`)
  })
  console.log(`${RUNS} runs, ${kills} kills, ${world.asked.length} questions to the judge, ${mostSpent.toFixed(4)} US dollars at most`)

  const [day, ...others] = await rows<Record<string, number>>(t.owner`select runs, chosen, judged, no_result, left_out, score_sum::float8 as sum from quality_days`)
  expect([day, others]).toEqual([{ runs: RUNS, chosen: RUNS, judged: RUNS, no_result: 0, left_out: 0, sum: expect.closeTo(RUNS * 5, 5) }, []])
  expect(await rows(t.owner`select judge, judged, score_sum::float8 as sum from quality_day_scores order by judge`)).toEqual(['judge:polite', 'judge:short', 'ready:tone@1'].map((judge) => ({ judge, judged: RUNS, sum: RUNS * 5 })))
  // and Studio gets the same for this day: every run and every score once (OBS-5)
  expect(await rows(t.owner`select started, done, judged, score_sum::float8 as sum from studio_days`)).toEqual([{ started: RUNS, done: RUNS, judged: RUNS, sum: expect.closeTo(RUNS * 5, 5) }])
  expect(await rows(t.owner`select count(*)::int as n from quality_scores`)).toEqual([{ n: RUNS * 3 }])
  expect((await spent()).held).toBe(0)
  expect(mostSpent).toBeLessThanOrEqual(MONEY + 1e-9)
  // the sample was taken once
  expect(await rows(t.owner`select count(*)::int as n from area_events where type = 'quality.sampled'`)).toEqual([{ n: 1 }])
})
