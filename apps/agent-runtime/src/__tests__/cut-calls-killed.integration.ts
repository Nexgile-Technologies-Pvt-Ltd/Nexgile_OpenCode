/**
 * Runs that are stopped in the middle of a call of a model (SEE-7) in the real program: two of them, as processes of their own, are killed again and again
 * while people write and an operator ends their runs. Each call that a stopped run was in stands in its record once, with a cost, and behind the end of the
 * run comes nothing. `KILLS=50` says how often.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { helpdeskIn, HelpdeskWorld } from './helpdesk.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const KILLS = Number(process.env.KILLS ?? 10)
setDefaultTimeout(120_000 + KILLS * 10_000)

const world = new HelpdeskWorld()
let settings = ''
let t: TestInstallation
let people: TestCaller[]
let otto: TestCaller
const running = new Set<OwnProcess>()

beforeAll(async () => {
  t = await createInstallation((text) => (settings = world.settingsOfProcess(text).replace('features: [chat]', 'features: [chat, models]')))
  const program = await t.start({ fetch: undefined })
  await helpdeskIn(program)
  people = await Promise.all(Array.from({ length: 10 }, (_, n) => addPerson(program, `Person ${n}`, { finance: ['employee'] })))
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  await program.stop()
}, 60_000)
afterAll(async () => {
  killAll()
  await t?.drop()
  await world.stop()
})

const random = (most: number): number => Math.random() * most
async function start(): Promise<void> {
  running.add(await startProcess(t, settings))
}
/** Asks as a browser does: the same request with the same key, until somebody answers it. */
async function ask(who: TestCaller, method: string, path: string, body?: unknown): Promise<any> {
  const key = crypto.randomUUID()
  let got = 'nobody was there'
  for (const last = Date.now() + 90_000; Date.now() < last; await Bun.sleep(50)) {
    const program = [...running][Math.floor(random(running.size))]
    const answer = program && (await call({ url: program.url } as Program, who, method, `/api/v1/areas/finance${path}`, body, { 'idempotency-key': key }).catch(() => null))
    if (answer && answer.status < 300) return answer.body
    if (answer) got = `${answer.status} ${JSON.stringify(answer.body)}`
    if (answer && answer.status < 500) break
  }
  throw new Error(`${method} ${path}: ${got}`)
}

const LONG = { pieces: Array.from({ length: 60 }, (_, n) => `word${n} `), everyMs: 30 }
interface Called { failure: string | null; costUsd: string | null; usage: { output: number; estimated: boolean }; measured?: { ms: number; firstWordMs: number | null } }
const recordOf = async (run: string): Promise<Array<{ type: string; details: Called }>> =>
  ((await t.owner`select type, details::text as details from run_events where run_id = ${run} order by number`) as Array<{ type: string; details: string }>).map(({ type, details }) => ({ type, details: JSON.parse(details) as Called }))
const callsOf = (events: Awaited<ReturnType<typeof recordOf>>): Called[] => events.flatMap(({ type, details }) => (type === 'model.called' ? [details] : []))

test('a stop that comes in at the other program breaks the call off at once, and what it has used until then counts', async () => {
  world.script = () => LONG
  await Promise.all([start(), start()])
  const [one, other] = [...running] as [OwnProcess, OwnProcess]
  const at = async (program: OwnProcess, who: TestCaller, path: string, body: unknown) => {
    const answer = await call({ url: program.url } as Program, who, 'POST', `/api/v1/areas/finance${path}`, body, { 'idempotency-key': crypto.randomUUID() })
    expect(answer.status).toBeLessThan(300)
    return answer.body
  }
  const took: number[] = []
  for (let n = 0; n < 6; n++) {
    const { run } = (await at(one, people[n]!, '/conversations', { package: 'helpdesk', agent: 'refunds', text: `message ${n}` })) as { run: string }
    await until('its call', async () => world.heard.length > n)
    await Bun.sleep(300)
    const began = performance.now()
    await at(n % 2 === 0 ? other : one, otto, '/stops', { covers: 'run', id: run, form: 'end', reason: 'Not needed any more.' })
    await until('its end', async () => (await recordOf(run)).at(-1)!.type === 'run.finished')
    took.push(Math.round(performance.now() - began))
    const calls = callsOf(await recordOf(run))
    expect(calls).toMatchObject([{ failure: 'canceled', usage: { estimated: true }, measured: { firstWordMs: expect.any(Number) } }])
    expect(calls[0]!.measured!.ms).toBeGreaterThan(200)
    expect(calls[0]!.usage.output).toBeWithin(10, 400)
  }
  console.log(`From the stop to the end of the run: ${took.join(', ')} ms`)
  expect(Math.max(...took)).toBeLessThan(1_500)

  // the program with the calls dies, and the stops come in at the other one a moment later: nobody can say what the calls have used
  const runs = (await Promise.all(people.slice(6, 9).map((who, n) => at(one, who, '/conversations', { package: 'helpdesk', agent: 'refunds', text: `message ${6 + n}` })))).map(({ run }) => run as string)
  await until('their calls', async () => world.heard.length === 9)
  await killProcess(one)
  const began = performance.now()
  for (const run of runs) await at(other, otto, '/stops', { covers: 'run', id: run, form: 'end', reason: 'Not needed any more.' })
  for (const run of runs) await until('its end', async () => (await recordOf(run)).at(-1)!.type === 'run.finished')
  const ms = Math.round(performance.now() - began)
  console.log(`From the stop to the end of three runs whose program was killed: ${ms} ms`)
  expect(ms).toBeLessThan(4_000)
  for (const run of runs) {
    const [only, ...more] = callsOf(await recordOf(run))
    expect([more, only!.measured]).toEqual([[], undefined])
    expect(only).toMatchObject({ failure: 'canceled', usage: { estimated: true } })
    expect(only!.usage.output).toBeGreaterThan(1_000)
    expect(Number(only!.costUsd)).toBeGreaterThan(0.01)
  }
  running.clear()
  await killProcess(other)
})

test(`two programs are killed ${KILLS} times while an operator ends runs: no call is told twice, none is lost, and each one has its cost`, async () => {
  const heard = new Map<number, number>()
  world.script = ({ asked }) => {
    const number = Number(/message (\d+)/.exec(asked.at(-1)!)![1])
    heard.set(number, (heard.get(number) ?? 0) + 1)
    return LONG
  }
  await Promise.all([start(), start()])
  let kills = 0
  const killing = [0, 1].map(async () => {
    while (kills < KILLS) {
      await Bun.sleep(random(1_500))
      const program = [...running][0]
      if (!program || kills >= KILLS) continue
      running.delete(program)
      kills++
      await killProcess(program)
      await start()
    }
  })
  const isOver = Promise.all(killing).then(() => true)
  const runs: string[] = []
  const writing = Array.from({ length: 6 }, async () => {
    while (!(await Promise.race([isOver, Bun.sleep(0).then(() => false)]))) {
      const number = runs.push('') - 1
      const { run } = (await ask(people[number % people.length]!, 'POST', '/conversations', { package: 'helpdesk', agent: 'refunds', text: `message ${number}` })) as { run: string }
      runs[number] = run
      // two of three stops come while the vendor answers, also on a machine on which a call begins late; the others at any moment
      for (let waited = 0; number % 3 !== 0 && !heard.has(number) && waited < 30_000; waited += 25) await Bun.sleep(25)
      await Bun.sleep(random(1_200))
      await ask(otto, 'POST', '/stops', { covers: 'run', id: run, form: 'end', reason: 'Not needed any more.' })
    }
  })
  await Promise.all([...killing, ...writing])
  expect(kills).toBe(KILLS)
  const open = async () => ((await t.owner`select count(*)::int as n from runs where ended_at is null`) as [{ n: number }])[0].n
  await until('all runs are over', async () => (await open()) === 0, 60_000)

  const seen = { answered: 0, canceled: 0, unmeasured: 0, noCall: 0 }
  for (const [number, run] of runs.entries()) {
    const events = await recordOf(run)
    const [row] = (await t.owner`select state, cost_usd::float8 as cost from runs where id = ${run}`) as [{ state: string; cost: number | null }]
    const calls = callsOf(events)
    expect(events.at(-1)!.type).toBe('run.finished')
    expect(events.filter(({ type }) => type === 'run.finished')).toHaveLength(1)
    // each message is one call. When the vendor has heard it, it stands there, and never twice
    expect(calls.length).toBeLessThanOrEqual(1)
    if (heard.has(number)) expect({ number, calls: calls.length }).toEqual({ number, calls: 1 })
    const [one] = calls
    expect(row.cost ?? 0).toBeCloseTo(Number(one?.costUsd ?? 0), 9)
    if (one) expect(Number(one.costUsd)).toBeGreaterThan(0)
    expect(one?.failure ?? null).toBe(one && row.state === 'canceled' ? one.failure : null)
    if (!one) seen.noCall++
    else if (one.failure === null) seen.answered++
    else {
      expect([row.state, one.failure]).toEqual(['canceled', 'canceled'])
      seen.canceled++
      if (!one.measured) seen.unmeasured++
    }
  }
  console.log(`${runs.length} runs, ${kills} kills: ${JSON.stringify(seen)}`)
  expect(seen.canceled).toBeGreaterThan(KILLS / 2)
  expect(((await t.owner`select count(*)::int as n from calls_at_work`) as [{ n: number }])[0].n).toBe(0)
  const [sums] = (await t.owner`select coalesce(sum(cost_usd), 0)::float8 as used, (select coalesce(sum(cost_usd), 0)::float8 from runs) as runs from run_uses where kind = 'model'`) as [{ used: number; runs: number }]
  expect(sums.used).toBeCloseTo(sums.runs, 9)
})
