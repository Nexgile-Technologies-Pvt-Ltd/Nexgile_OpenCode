/**
 * Kinds for entries from before in the real program as a process of its own (REM-3, #2167): it is killed at a random moment again and again, the database goes
 * away in the middle, and a second program works on the same thing. Each entry gets the right kind once, and it never costs more than a person has allowed.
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
/** How long the database is away. */
const AWAY_MS = Number(process.env.AWAY_MS ?? 5_000)
/** A fifth has a word of the area, a fifth no kind, and the others are for the model. */
const ENTRIES = 1_000 + KILLS * 200
/** What a program has with the model when it is killed: four calls with 20 entries each. */
const AT_WORK = 80
const model = startScriptedModel()
let t: TestInstallation
let settings = ''
let line: Proxy
let now: OwnProcess | null = null
/** How often the model has seen each entry. */
let seen = new Map<string, number>()
const TEXTS = ['Has 2 years of warranty on order', 'Pays within 45 days for order', 'Wants a call before order', 'Nothing is known about order', 'Bought a pump with order']
const KINDS = ['warranty', 'agreement', 'preference', null, 'product'] as const

beforeAll(async () => {
  model.script = async ({ asked }) => {
    // long enough that a kill often comes while the model is thinking
    await Bun.sleep(Math.random() * 200)
    return { says: asked[0]!.split('\n').map((row, at) => {
      const text = row.replace(/^\d+ /, '')
      seen.set(text, (seen.get(text) ?? 0) + 1)
      return `${at + 1} ${KINDS[TEXTS.findIndex((start) => text.startsWith(start))] ?? '-'}`
    }).join('\n') }
  }
  t = await createInstallation((text) => (settings = `${withFeatures('memory')(text).replace(/^( {4})timeZone: /gm, '$1memory: { kinds: { warranty: { words: [warranty] } } }\n$1timeZone: ').replace('https://sign-in.example.com', 'http://127.0.0.1:1').replace('https://studio.example.com', 'http://127.0.0.1:1')}models:\n  connections:\n    own: { kind: openai-compatible, address: "${model.url}", key: none }\n  areas:\n    finance: { main: { connection: own, model: made-up, prices: { input: "1.00", output: "2.00" } } }\n`))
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
  await t.owner`delete from agent_memory_calls`
  await t.owner`delete from agent_memory_kind_jobs`
  await t.owner`insert into agent_memories (area_id, id, package, agent, field, subject, last_number) select 'finance', 'memory-' || i, 'letters', 'writer', 'customer', 'C-' || i, 100 from generate_series(0, ${ENTRIES / 100}::int) i`
  await t.owner`
    insert into agent_memory_entries (area_id, memory_id, number, version, text, person, reason, written_at, until)
    select 'finance', 'memory-' || i / 100, 1 + i % 100, 1, (array[${TEXTS[0]!}, ${TEXTS[1]!}, ${TEXTS[2]!}, ${TEXTS[3]!}, ${TEXTS[4]!}]::text[])[1 + i % 5] || ' ' || i || '.', 'p', 'r', now(), now() + interval '1 year' from generate_series(0, ${ENTRIES - 1}::int) i`
  await t.owner`analyze agent_memories, agent_memory_entries, agent_memory_state`
  // a person has said that it is to begin
  await t.owner`insert into agent_memory_kind_jobs (area_id, number, state, step, entries, most_usd, begun_by, begun_at) values ('finance', 1, 'open', 'words', ${ENTRIES}, 5, 'olga', now())`
})

interface Job { state: string; step: string; held_by: string | null; by_words: number; by_model: number; without: number; calls: number; usd: string }
const job = async (): Promise<Job> => ((await t.owner`select state, step, held_by, by_words, by_model, without, calls, usd::text as usd from agent_memory_kind_jobs where area_id = 'finance'`) as [Job])[0]
const isOver = async (): Promise<boolean> => (await job()).state !== 'open'
/** A program that is gone keeps the work from the others for a minute. */
const minuteLater = () => t.owner`update agent_memory_kind_jobs set held_until = now() where area_id = 'finance' and state = 'open'`

/** Each entry has what is right for it, and was counted and written down once. */
async function allOnce(): Promise<void> {
  const fifth = ENTRIES / 5
  const kinds = (await t.owner`select s.kind, s.kind_by, regexp_replace(e.text, ' [0-9]+[.]$', '') as text, count(*)::int as count from agent_memory_state s join agent_memory_entries e using (area_id, memory_id, number, version) group by 1, 2, 3`) as Array<{ kind: string | null; kind_by: string; text: string; count: number }>
  expect(kinds.toSorted((one, other) => TEXTS.indexOf(one.text) - TEXTS.indexOf(other.text))).toEqual(TEXTS.map((text, at) => ({ kind: KINDS[at]!, kind_by: at === 0 ? 'rule' : 'model', text, count: fifth })))
  const { state, by_words, by_model, without, usd } = await job()
  expect({ state, by_words, by_model, without, isPaid: Number(usd) <= 5 }).toEqual({ state: 'done', by_words: fifth, by_model: 3 * fifth, without: fifth, isPaid: true })
  expect([...(await t.owner`select did, why, sum(count)::int as count from agent_memory_calls group by did, why`)]).toEqual([{ did: 'changed', why: 'kinds', count: 4 * fifth }])
  expect((await t.owner`select count(*)::int as count from area_events where type = 'memory.kinds_given' and details->>'entries' = ${String(ENTRIES)} and at > now() - interval '10 minutes'`)[0].count).toBeGreaterThanOrEqual(1)
  // no word of the area goes to the model
  expect([seen.size, [...seen.keys()].some((text) => text.startsWith(TEXTS[0]!))]).toEqual([4 * fifth, false])
}
const askedAgain = (): number => [...seen.values()].reduce((sum, times) => sum + times - 1, 0)

test(`the program is killed at a random moment of the work, ${KILLS} times: the next one goes on where it stopped`, async () => {
  const steps: string[] = []
  for (let n = 0; n < KILLS; n++) {
    now = await startProcess(t, settings)
    await until('it is at work', async () => (await job()).held_by !== null || (await isOver()))
    await Bun.sleep(Math.random() * 500)
    await killProcess(now)
    const { state, step } = await job()
    steps.push(state === 'open' ? step : state)
    await minuteLater()
  }
  now = await startProcess(t, settings)
  await until('it is over', isOver, 300_000)
  const { calls, usd } = await job()
  console.log(`${ENTRIES} entries, ${KILLS} kills in the steps ${JSON.stringify(Object.fromEntries(Object.entries(Object.groupBy(steps, (step) => step)).map(([step, all]) => [step, all!.length])))}, ${calls} calls, ${askedAgain()} entries asked twice, ${usd} US dollars`)
  expect([steps.filter((step) => step !== 'done').length > KILLS / 2, askedAgain() <= KILLS * AT_WORK]).toEqual([true, true])
  await allOnce()
}, 120_000 + KILLS * 20_000)

test('the database goes away in the middle, and a second program is there: one of them goes on', async () => {
  const second = await startProcess(t, settings)
  now = await startProcess(t, settings)
  await until('the model is asked', async () => seen.size > 0, 60_000)
  await line.fault('not_reachable')
  await Bun.sleep(AWAY_MS)
  const before = seen.size
  await line.fault('none')
  await minuteLater()
  await until('it goes on', async () => seen.size > before || (await isOver()), 120_000)
  await until('it is over', isOver, 300_000)
  await killProcess(second)
  // what the model has said while the database was away is lost with it
  expect(askedAgain()).toBeLessThanOrEqual(AT_WORK)
  await allOnce()
}, 600_000)
