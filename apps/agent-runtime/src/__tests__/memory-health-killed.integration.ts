/**
 * The nightly look in the real program as a process of its own (REM-3, #2167): it is killed at a random moment again and again, the database goes away in the
 * middle, and a second program works on the same thing. Every pair is found once, a model is paid for each once, and no entry is changed.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import { startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(900_000)

/** How often the program is killed. The numbers of the plan are for 50 (`KILLS=50`). */
const KILLS = Number(process.env.KILLS ?? 6)
/** How long the database is away. Tried once with 30 seconds too. */
const AWAY_MS = Number(process.env.AWAY_MS ?? 5_000)
/** Each has two entries in the same words, two that contradict each other, and two that only a model can judge. */
const CUSTOMERS = 200 + KILLS * 20
const model = startScriptedModel()
let t: TestInstallation
let settings = ''
let line: Proxy
let now: OwnProcess | null = null
/** How often the model has seen the pair of each customer. */
let seen = new Map<number, number>()

beforeAll(async () => {
  model.script = async ({ asked }) => {
    // long enough that a kill often comes while the model is thinking
    await Bun.sleep(Math.random() * 200)
    return { says: asked[0]!.split('\n\n').map((pair, at) => {
      const customer = Number(/^A: Order (\d+) /m.exec(pair)![1])
      seen.set(customer, (seen.get(customer) ?? 0) + 1)
      return `${at + 1} ${customer % 2 === 0 ? 'same' : 'no'}`
    }).join('\n') }
  }
  t = await createInstallation((text) => (settings = `${withFeatures('memory')(text).replace(/^( {4})timeZone: /gm, '$1memory: { health: { usd: 100 } }\n$1timeZone: ').replace('https://sign-in.example.com', 'http://127.0.0.1:1').replace('https://studio.example.com', 'http://127.0.0.1:1')}models:\n  connections:\n    own: { kind: openai-compatible, address: "${model.url}", key: none }\n  areas:\n    finance: { main: { connection: own, model: made-up, prices: { input: "1.00", output: "2.00" } } }\n`))
  await (await t.start({ fetch: undefined, parts: () => [] })).stop()
  const database = new URL(t.env.DB_URL!)
  line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
  database.host = `127.0.0.1:${line.port}`
  t.env.DB_URL = database.href
}, 60_000)
afterAll(async () => {
  killAll()
  await line?.close()
  await t?.drop()
  await model.stop()
}, 60_000)

beforeEach(async () => {
  if (now) await killProcess(now)
  now = null
  seen = new Map()
  await t.owner`delete from agent_memories`
  await t.owner`insert into agent_memories (area_id, id, package, agent, field, subject, last_number) select 'finance', 'memory-' || i, 'letters', 'writer', 'customer', 'C-' || i, 6 from generate_series(1, ${CUSTOMERS}::int) i`
  await t.owner`
    insert into agent_memory_entries (area_id, memory_id, number, version, text, person, reason, written_at, until)
    select 'finance', 'memory-' || i, n, 1, (array['Wants mails.', 'wants mails', 'Pays within 30 days.', 'Pays within 45 days.', 'Order ' || i || ' goes to Bern.', 'All of order ' || i || ' goes to Bern now.'])[n], 'p', 'r', now(), now() + interval '1 year'
    from generate_series(1, ${CUSTOMERS}::int) i, generate_series(1, 6) n`
  await t.owner`analyze agent_memories, agent_memory_entries, agent_memory_state`
  // somebody does not wait for the night
  await t.owner`insert into agent_memory_looks (area_id, next_at, said_by) values ('finance', now(), '02:00 Europe/Berlin') on conflict (area_id) do update set next_at = now(), last_ended_at = null`
})

interface Look { step: string | null; held_by: string | null; is_over: boolean; calls: number; usd: string; number: number }
const look = async (): Promise<Look> => ((await t.owner`select step, held_by, last_ended_at is not null as is_over, calls, usd::text as usd, number from agent_memory_looks where area_id = 'finance'`) as [Look])[0]
const isOver = async (): Promise<boolean> => (await look()).is_over
/** A program that is gone keeps the look from the others for a minute. */
const minuteLater = () => t.owner`update agent_memory_looks set held_until = now() where area_id = 'finance' and began_at is not null`

/** Every pair is there once with what is right, and nothing else is. */
async function allOnce(): Promise<void> {
  const found = (await t.owner`select what, state, count(*)::int as count, count(distinct memory_id)::int as memories from agent_memory_findings where area_id = 'finance' and what in ('same', 'against') group by what, state order by what, state`) as unknown[]
  const half = CUSTOMERS / 2
  expect([...found]).toEqual([
    { what: 'against', state: 'open', count: CUSTOMERS, memories: CUSTOMERS },
    { what: 'same', state: 'nothing', count: half, memories: half },
    { what: 'same', state: 'open', count: CUSTOMERS + half, memories: CUSTOMERS },
  ])
  expect((await t.owner`select count(*)::int as count from agent_memory_state where compared_at is null`)[0].count).toBe(0)
  expect((await t.owner`select count(*)::int as count, max(version) as version from agent_memory_entries`)[0]).toEqual({ count: CUSTOMERS * 6, version: 1 })
  expect(seen.size).toBe(CUSTOMERS)
}

test(`the program is killed at a random moment of the look, ${KILLS} times: the next one goes on where it stopped`, async () => {
  const steps: string[] = []
  for (let n = 0; n < KILLS; n++) {
    now = await startProcess(t, settings)
    await until('it is at the look', async () => (await look()).held_by !== null || (await isOver()))
    await Bun.sleep(Math.random() * 500)
    await killProcess(now)
    steps.push((await look()).step ?? 'over')
    await minuteLater()
  }
  now = await startProcess(t, settings)
  await until('the look is over', isOver, 300_000)
  const often = [...seen.values()].reduce((sum, times) => sum + times - 1, 0)
  const { calls, number } = await look()
  console.log(`${CUSTOMERS} customers, ${KILLS} kills in the steps ${JSON.stringify(Object.fromEntries(Object.entries(Object.groupBy(steps, (step) => step)).map(([step, all]) => [step, all!.length])))}, ${calls} calls, ${often} pairs asked twice`)
  // it was one look, and at each kill at most the pairs that the model had at that moment are asked again
  expect([number, steps.filter((step) => step !== 'over').length > KILLS / 2, often <= KILLS * 20]).toEqual([1, true, true])
  await allOnce()
}, 120_000 + KILLS * 20_000)

test('the database goes away in the middle, and a second program is there: one of them goes on, and no pair is asked twice', async () => {
  const second = await startProcess(t, settings)
  now = await startProcess(t, settings)
  await until('the model is asked', async () => seen.size > 0, 60_000)
  await line.fault('not_reachable')
  await Bun.sleep(AWAY_MS)
  const before = seen.size
  await line.fault('none')
  // once: whoever has the look from now on keeps it
  await minuteLater()
  await until('it goes on', async () => seen.size > before || (await isOver()), 120_000)
  await until('the look is over', isOver, 300_000)
  await killProcess(second)
  // what the model has said while the database was away is lost with it
  expect([...seen.values()].reduce((sum, times) => sum + times - 1, 0)).toBeLessThanOrEqual(20)
  await allOnce()
}, 600_000)
