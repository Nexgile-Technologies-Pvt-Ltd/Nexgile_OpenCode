/**
 * Rounds of judging in the real program (EVA-4, #2189), as processes of their own: three of them share the runs of one round, they are killed at moments that nobody chose, and their database goes
 * away. Every run is judged, counts once, and the judges never cost more than they may.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import { call } from './callers.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { answered, lettersIn, peopleOf, POLITE, QualityWorld } from './quality-world.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(240_000)

const RUNS = 80
/** Every fifth gets 1 from the two judges that a model answers, and 5 from the program. */
const BAD = RUNS / 5
const PROGRAMS = 3
const KILLS = 50
/** A question costs a twentieth of a cent, and half a cent is set aside for it. Of a program that is killed all of that counts as spent, because a model may have answered. */
const MONEY = 2

const world = new QualityWorld()
let settings = ''
let t: TestInstallation
let line: Proxy
let round = ''
const running = new Set<OwnProcess>()

beforeAll(async () => {
  t = await createInstallation((text) => (settings = ofProcess(world.settings({ letters: POLITE })(text).replace('  sales:\n', `    qualityRounds: { money: "${MONEY}.00" }\n  sales:\n`))))
  world.writes = (_, letter) => `Letter ${letter}.`
  world.says = (text) => ({ level: Number(/Letter lamp (\d+)/.exec(text)![1]) % 5 === 0 ? 1 : 5, reason: 'So it is' })
  // somebody starts it, and the program ends before a judge has answered
  const program = await t.start({ qualityTimes: { everyMs: 86_400_000 } })
  const { olga } = await peopleOf(program)
  await lettersIn(program)
  await answered(program, olga, Array.from({ length: RUNS }, (_, index) => `lamp ${index}`))
  const { promise, resolve } = Promise.withResolvers<void>()
  world.before = () => promise
  const started = await call(program, olga, 'POST', '/api/v1/areas/finance/quality/rounds', { filter: {}, judges: [{ package: 'letters', judge: 'polite' }, { package: 'letters', judge: 'short' }, { ready: 'tone', version: 1 }] })
  expect(started).toMatchObject({ status: 201, body: { runs: RUNS } })
  round = started.body.id
  const stopped = program.stop()
  resolve()
  await stopped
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
const rows = async <T>(query: Promise<unknown>): Promise<T[]> => [...((await query) as T[])]
const judged = async (): Promise<number> => (await rows<{ judged: number }>(t.owner`select judged from quality_rounds`))[0]!.judged
const spent = async () => (await rows<{ usd: number; held: number }>(t.owner`select coalesce((select sum(usd) from quality_round_costs), 0)::float8 as usd, coalesce((select sum(held_usd) from quality_round_works), 0)::float8 as held`))[0]!

test(`${RUNS} runs are judged once each, while ${PROGRAMS} programs are killed ${KILLS} times and the database goes away`, async () => {
  world.asked.length = 0
  world.before = () => Bun.sleep(300 + Math.random() * 900)
  let mostSpent = 0
  const look = async () => {
    const { usd, held } = await spent()
    mostSpent = Math.max(mostSpent, usd + held)
  }
  // the minute for which a piece of work belongs to a program that is gone, without the wait for it. The others lose what they have too, and hear of it
  const aMinuteLater = async () => {
    await t.owner`update quality_round_works set taken_until = case when taken_until is not null then now() end, next_at = null where state = 'waits'`
    await t.owner`update quality_rounds set next_at = null where state = 'working'`
  }
  let kills = 0
  await Promise.all(Array.from({ length: PROGRAMS }, async () => {
    for (await start(); kills < KILLS; await start()) {
      await Bun.sleep(100 + Math.random() * 700)
      if (++kills > KILLS) return
      const [one] = running
      running.delete(one!)
      await killProcess(one!)
      await look()
      await aMinuteLater()
    }
  }))
  const before = await judged()
  await line.fault('not_reachable')
  await Bun.sleep(3_000)
  await line.fault('none')
  let began = Date.now()
  await until('the round is over', async () => {
    await look()
    if (Date.now() - began > 5_000) {
      began = Date.now()
      await aMinuteLater()
    }
    return (await rows<{ state: string }>(t.owner`select state from quality_rounds`))[0]!.state === 'done'
  }, 90_000).catch(async (error: Error) => {
    const stood = await t.owner`select state, problem, tries, count(*)::int as n, sum(held_usd)::text as held, max(next_at) as next from quality_round_works group by 1, 2, 3`
    throw new Error(`${error.message}: ${JSON.stringify([stood, await t.owner`select problem, next_at, pauses from quality_rounds`, await spent(), [...running].map(({ child, lines }) => [child.exitCode, lines.filter(({ level }) => level !== 'info').slice(-4)])])}`)
  })
  console.log(`${RUNS} runs, ${kills} kills (${before} judged then), ${world.asked.length} questions to the judge, ${mostSpent.toFixed(4)} US dollars at most`)

  const mean = (1 + 5 + 1) / 3
  const [row, ...others] = await rows<Record<string, unknown>>(t.owner`select id::text, runs, works, judged, no_result, left_over, low, score_sum::float8 as sum, spread from quality_rounds`)
  expect([row, others]).toEqual([{ id: round, runs: RUNS, works: RUNS, judged: RUNS, no_result: 0, left_over: 0, low: BAD, sum: expect.closeTo((RUNS - BAD) * 5 + BAD * mean, 5), spread: [0, BAD, 0, 0, RUNS - BAD] }, []])
  expect(await rows(t.owner`select judge, judged, low, no_result, score_sum::float8 as sum from quality_round_judges order by place`)).toEqual([['judge:letters/polite', BAD, RUNS * 5 - BAD * 4], ['judge:letters/short', 0, RUNS * 5], ['ready:tone@1', BAD, RUNS * 5 - BAD * 4]].map(([judge, low, sum]) => ({ judge, judged: RUNS, low, no_result: 0, sum })))
  expect(await rows(t.owner`select count(*)::int as n, count(distinct (run_id, agent, judge))::int as each from quality_round_scores`)).toEqual([{ n: RUNS * 3, each: RUNS * 3 }])
  expect((await spent()).held).toBe(0)
  expect(mostSpent).toBeLessThanOrEqual(MONEY + 1e-9)
  // it was over once, and Olga is told once
  expect(await rows(t.owner`select type, count(*)::int as n from area_events where type like 'quality.%' group by type order by type`)).toEqual([{ type: 'quality.round_ended', n: 1 }, { type: 'quality.round_started', n: 1 }])
  expect(await rows(t.owner`select kind, count(*)::int as n from notices where about = 'round' group by kind`)).toEqual([{ kind: 'over', n: 1 }])
  // the sample of the day has nothing of it
  expect(await rows(t.owner`select 1 from quality_runs union all select 1 from quality_days union all select 1 from quality_costs`)).toEqual([])
})
