/**
 * What a model finds worth keeping, in the real program as a process of its own (#2081): letters come in and somebody says yes, while the
 * program is killed again and again, and while the database is away. Every fact waits once, is kept once, and none is lost.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import { type ScriptAnswer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { memoryLetters } from './proposing-letters.ts'
import { lettersIn } from './quality-world.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

setDefaultTimeout(600_000)

/** How often the program is killed. The numbers of the plan are for 50 (`KILLS=50`). */
const KILLS = Number(process.env.KILLS ?? 6)
/** How long the database is away. Tried once with 30 seconds too. */
const AWAY_MS = Number(process.env.AWAY_MS ?? 5_000)
/** How often it is away for a moment after that. */
const OFTEN = Number(process.env.OFTEN ?? 8)
const model = startScriptedModel()
let t: TestInstallation
let settings = ''
let line: Proxy
let olga: TestCaller
/** The program that runs now. Null: it was killed, and the next one is not there yet. */
let now: OwnProcess | null = null
let number = 0

beforeAll(async () => {
  model.script = async (request): Promise<ScriptAnswer> => {
    const { system, asked } = request
    // long enough that a kill often comes while the model is thinking
    await Bun.sleep(Math.random() * 200)
    if (!system.startsWith('An agent has just worked on a case.')) return { says: { answer: `Dear customer, thank you for: ${String(request.input.letter)}` } }
    const own = /only call me on line \d+/.exec(asked[0]!)![0]
    return { says: { facts: [{ kind: 1, text: `Wants calls: ${own}.`, quote: `Please ${own}` }, { kind: 2, text: 'Never wants a catalogue.', quote: 'Never send me a catalogue' }] } }
  }
  t = await createInstallation((text) => (settings = `${withFeatures('memory')(text).replace('https://sign-in.example.com', 'http://127.0.0.1:1').replace('https://studio.example.com', 'http://127.0.0.1:1')}models:\n  exchangeRates: { EUR: "1.10" }\n  connections:\n    own: { kind: openai-compatible, address: "${model.url}", key: none }\n  areas:\n    finance: { main: { connection: own, model: made-up, prices: { input: "1.00", output: "2.00" } } }\n`))
  const program = await t.start({ fetch: undefined })
  await lettersIn(program, memoryLetters())
  olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  await program.stop()
  const database = new URL(t.env.DB_URL!)
  line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
  database.host = `127.0.0.1:${line.port}`
  t.env.DB_URL = database.href
  now = await startProcess(t, settings)
}, 60_000)
afterAll(async () => {
  killAll()
  await line?.close()
  await t?.drop()
  await model.stop()
}, 60_000)

/** Asks as a browser does: the same request with the same key, until somebody answers it. */
async function ask(method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const key = crypto.randomUUID()
  let got = 'nobody was there'
  for (const last = Date.now() + 90_000; Date.now() < last; await Bun.sleep(50)) {
    const answer = now && (await call({ url: now.url } as Program, olga, method, `/api/v1/areas/finance${path}`, body, { 'idempotency-key': key }).catch(() => null))
    if (answer && answer.status < 500) return answer
    if (answer) got = `${answer.status} ${JSON.stringify(answer.body)}`
  }
  throw new Error(`${method} ${path}: ${got}`)
}
/** Each of them of a customer of its own. It says how the customer wants to be reached, and nothing about a catalogue. */
async function letter(): Promise<string> {
  const own = ++number
  const { status, body } = await ask('POST', '/workflows/letter/runs', { input: { number: `C-${own}`, letter: `My order came late. Please only call me on line ${own}.` } })
  // 200: the program was killed after it had started the run, and before it could say so
  if (status > 201) throw new Error(`${status} ${JSON.stringify(body)}`)
  return body.runId
}
async function ended(runId: string): Promise<string> {
  for (const last = Date.now() + 120_000; ; await Bun.sleep(200)) {
    const { state } = (await ask('GET', `/runs/${runId}`)).body
    if (['done', 'failed', 'cancelled', 'overdue'].includes(state)) return state
    if (Date.now() > last) throw new Error(`The run is ${state}`)
  }
}
const waiting = async () => (await ask('GET', '/memory-proposals?limit=100')).body.proposals as Array<{ id: string; run: string; text: string }>

/** Letters come in, and somebody says yes to all that waits, until `over` has ended and nothing is left. Gives the runs, and how often each answer was taken. */
async function lettersWhile(over: Promise<unknown>): Promise<{ runs: string[]; kept: Map<string, number> }> {
  let open = true
  void over.finally(() => (open = false)).catch(() => {})
  const runs: string[] = []
  const kept = new Map<string, number>()
  const post = async () => {
    while (open) runs.push(await letter())
  }
  const answer = async () => {
    const known = [...kept.keys()].length
    for (const { id } of await waiting()) {
      const { status, body } = await ask('POST', `/memory-proposals/${id}`, { does: 'keep' })
      // the program was killed after it had written it, and before it could say so
      if (status === 409 && body.error.reason === 'decided') kept.set(id, kept.get(id) ?? 0)
      else if (status === 200) kept.set(id, (kept.get(id) ?? 0) + 1)
      else throw new Error(`${status} ${JSON.stringify(body)}`)
    }
    return kept.size > known
  }
  const clerk = async () => {
    for (; open; await Bun.sleep(100)) await answer()
  }
  await Promise.all([over, post(), post(), post(), clerk()])
  expect((await Promise.all(runs.map(ended))).filter((state) => state !== 'done')).toEqual([])
  while (await answer()) await Bun.sleep(100)
  return { runs, kept }
}

/** Each run has proposed its one fact once, the one without a sentence never, and each fact is one entry of its own customer. */
async function allOnce(runs: string[], kept: Map<string, number>): Promise<void> {
  const ids = JSON.stringify(runs)
  const proposed = await t.owner`select run_id as run, id, decision from agent_memory_proposals where run_id in (select jsonb_array_elements_text(${ids}::text::jsonb))`
  expect(proposed.map(({ run }: { run: string }) => run).sort()).toEqual([...runs].sort())
  expect(proposed.filter(({ decision }: { decision: string }) => decision !== 'kept')).toEqual([])
  expect(new Set(proposed.map(({ id }: { id: string }) => id))).toEqual(new Set(kept.keys()))
  // no answer was taken twice
  expect([...kept.values()].filter((times) => times > 1)).toEqual([])
  const entries = await t.owner`select e.run_id as run, m.subject, e.text, e.version from agent_memory_entries e join agent_memories m on m.area_id = e.area_id and m.id = e.memory_id where e.run_id in (select jsonb_array_elements_text(${ids}::text::jsonb))`
  expect(entries.map(({ run }: { run: string }) => run).sort()).toEqual([...runs].sort())
  for (const { subject, text, version } of entries) expect([text, version]).toEqual([`Wants calls: only call me on line ${/\d+$/.exec(subject)![0]}.`, 1])
  const events = await t.owner`select run_id as run, count(*)::int as count from run_events where type = 'memory.proposed' and run_id in (select jsonb_array_elements_text(${ids}::text::jsonb)) group by run_id`
  expect([events.length, events.filter(({ count }: { count: number }) => count !== 1)]).toEqual([runs.length, []])
}

test(`letters come in and somebody says yes, and the program is killed at a random moment, ${KILLS} times: each fact waits once and is kept once`, async () => {
  const killed = async () => {
    for (let n = 0; n < KILLS; n++) {
      await Bun.sleep(300 + Math.random() * 900)
      const gone = now!
      now = null
      await killProcess(gone)
      now = await startProcess(t, settings)
    }
    await Bun.sleep(500)
  }
  const { runs, kept } = await lettersWhile(killed())
  console.log(`${runs.length} letters, ${KILLS} kills, ${[...kept.values()].filter((times) => times === 0).length} answers of which nobody heard`)
  expect(runs.length).toBeGreaterThan(KILLS)
  await allOnce(runs, kept)
}, 120_000 + KILLS * 20_000)

test('the database goes away in the middle, once for long and then often for a moment, a program is killed while it waits, and a second one works on the same: each fact waits once and is kept once', async () => {
  const second = await startProcess(t, settings)
  const away = async () => {
    await Bun.sleep(1_000)
    // each time another moment of some runs is hit: whatever a run asks just then waits, and none of them fails (#1865)
    for (const [n, ms] of [AWAY_MS, ...Array.from({ length: OFTEN }, () => 200 + Math.random() * 1_000)].entries()) {
      await line.fault('not_reachable')
      await Bun.sleep(ms)
      // now and then the program is killed while it waits: the next one reads at once what this one could not
      const gone = n % 3 === 2 ? now : null
      if (gone) {
        now = null
        await killProcess(gone)
      }
      await line.fault('none')
      if (gone) now = await startProcess(t, settings)
      await Bun.sleep(700 + Math.random() * 1_300)
    }
  }
  const { runs, kept } = await lettersWhile(away())
  await killProcess(second)
  await allOnce(runs, kept)
}, 240_000)
