/**
 * The real program as a process of its own, with agents whose memory is in a service of another company (#2083): they get what stands there, a slow
 * service costs a run two seconds at the most, and the program is killed again and again while letters come in and people delete what was kept.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { madeUpMem0, type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import { type ScriptAnswer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { memoryLetters } from './proposing-letters.ts'
import { lettersIn } from './quality-world.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

setDefaultTimeout(600_000)

/** How often the program is killed. The numbers of the plan are for 50 (`KILLS=50`). */
const KILLS = Number(process.env.KILLS ?? 5)
/** How long the database is away. Tried once with 30 seconds too. */
const AWAY_MS = Number(process.env.AWAY_MS ?? 4_000)
const model = startScriptedModel()
const made = madeUpMem0()
/** What the agent was given of its memory, by the letter that it has read. */
const given = new Map<string, string>()
let t: TestInstallation
let settings = ''
let line: Proxy
let olga: TestCaller
/** The program that runs now. Null: it was killed, and the next one is not there yet. */
let now: OwnProcess | null = null
let number = 0

beforeAll(async () => {
  await made.service.open()
  model.script = async (request): Promise<ScriptAnswer> => {
    await Bun.sleep(Math.random() * 100)
    if (!request.system.startsWith('An agent has just worked on a case.')) {
      const [memory] = request.answers
      if (memory === undefined) return { tool: 'recall', input: { words: 'How does the customer want to be written to?' } }
      given.set(String(request.input.letter), memory)
      return { says: { answer: 'Thank you.' } }
    }
    const wish = /Please only write to me by \w+/.exec(request.asked[0]!)?.[0]
    return { says: { facts: wish ? [{ kind: 1, text: `Wants to be written to by ${wish.split(' ').at(-1)}.`, quote: wish }] : [] } }
  }
  t = await createInstallation((text) => (settings = `${withFeatures('memory', 'settings')(text).replace(/^( {2}finance:\n)/m, '$1    connectionHosts: [127.0.0.1]\n').replace('https://sign-in.example.com', 'http://127.0.0.1:1').replace('https://studio.example.com', 'http://127.0.0.1:1')}models:\n  exchangeRates: { EUR: "1.10" }\n  connections:\n    own: { kind: openai-compatible, address: "${model.url}", key: none }\n  areas:\n    finance: { main: { connection: own, model: made-up, prices: { input: "1.00", output: "2.00" } } }\n`))
  const program = await t.start({ fetch: undefined })
  await lettersIn(program, memoryLetters((writer) => writer.replace(', ask: true', ', ask: false')))
  olga = await addPerson(program, 'Olga', { finance: ['operator', 'administrator'] })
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
  await made.service.close()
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
async function write(customer: string, wish: string | null): Promise<{ run: string; letter: string }> {
  const letter = `Letter ${++number}. ${wish === null ? 'Where is my order?' : `Please only write to me by ${wish}.`}`
  const { status, body } = await ask('POST', '/workflows/letter/runs', { input: { number: customer, letter } })
  // 200: the program was killed after it had started the run, and before it could say so
  if (status > 201) throw new Error(`${status} ${JSON.stringify(body)}`)
  return { run: body.runId, letter }
}
async function ended(run: string): Promise<string> {
  for (const last = Date.now() + 120_000; ; await Bun.sleep(50)) {
    const { state } = (await ask('GET', `/runs/${run}`)).body
    if (['done', 'failed', 'cancelled', 'overdue'].includes(state)) return state
    if (Date.now() > last) throw new Error(`The run is ${state}`)
  }
}
/** One letter from its beginning to its end: what the agent knew of the customer, what the record says of it, and how long it took. */
async function letter(customer: string, wish: string | null = null) {
  const began = performance.now()
  const { run, letter: text } = await write(customer, wish)
  expect(await ended(run)).toBe('done')
  const tookMs = performance.now() - began
  const [event] = await t.owner`select details from run_events where run_id = ${run} and type = 'memory.used'`
  return { tookMs, knew: given.get(text)!, used: event!.details as Record<string, unknown> }
}
const service = async () => (await ask('GET', '/memory-service')).body.service
const until = async (is: () => Promise<boolean>, withinMs = 30_000): Promise<void> => {
  for (const last = Date.now() + withinMs; !(await is()); await Bun.sleep(100)) if (Date.now() > last) throw new Error(`It did not become so: ${JSON.stringify(await service())}`)
}
const isSettled = async () => ((await t.owner`select count(*)::int as count from memory_outside where state in ('waits', 'doubt', 'goes')`) as [{ count: number }])[0].count === 0
/** A program that was killed keeps its entries from the others for three minutes, and what was lost on the way is looked for after two: here nobody waits for that. */
const minutesLater = async () => {
  for (let at = 0; at < 3; at++) {
    await t.owner`update memory_outside set held_until = held_until - interval '4 minutes', tried_at = tried_at - interval '4 minutes', after = after - interval '4 minutes'`
    await Bun.sleep(1_000)
  }
}
/** What stands here, and what the service has: each entry once, with its text. */
const both = async () => {
  const here = (await t.owner`select s.memory_id || '/' || s.number || ' ' || e.text as entry from agent_memory_state s join agent_memory_entries e using (area_id, memory_id, number, version) where s.deletion_id is null`) as Array<{ entry: string }>
  return { here: here.map(({ entry }) => entry).toSorted(), there: [...made.memories.values()].map(({ memory, metadata }) => `${String(metadata!.nexgile_key ?? Object.values(metadata!).find((value) => /^memory-.*\/\d+$/.test(String(value))))} ${memory}`).toSorted() }
}

test('an agent gets what the service has, not what somebody has deleted there, and a slow service costs its run two seconds at the most', async () => {
  await letter('C-1', 'mail')
  await letter('C-2', 'fax')
  expect((await letter('C-1')).knew).toContain('Wants to be written to by mail.')
  expect(await ask('PUT', '/memory-service/mem0', { address: made.service.url, key: { value: 'm0-first' }, textsLeaveTheNetwork: true, replaces: null, reason: 'The group has a contract with them.' })).toMatchObject({ status: 200 })
  await until(async () => (await service())?.state === 'used')
  expect((await both()).there).toEqual((await both()).here)

  const usual = await letter('C-1')
  expect(usual.knew).toContain('Wants to be written to by mail.')
  expect(usual.used).toMatchObject({ does: 'recall', model: 'Mem0', found: { both: 1 } })
  // somebody deletes it in the service: from now on no agent gets it
  for (const [id, { memory }] of made.memories) if (memory.includes('by fax')) made.memories.delete(id)
  await t.owner`update memory_outside set seen_at = seen_at - interval '6 minutes'`
  expect((await letter('C-2')).knew).not.toContain('Wants to be written to')
  await until(async () => (await service()).counts.changed === 1)

  // two seconds for the first one, nothing for the next ones, and both know the customer from the copy
  made.service.fault = 'no_answer'
  const slow = await letter('C-1')
  const next = await letter('C-1')
  console.log(`a run takes ${Math.round(usual.tookMs)} ms, with a service that says nothing ${Math.round(slow.tookMs)} ms, and the next one ${Math.round(next.tookMs)} ms`)
  for (const { knew, used } of [slow, next]) expect([knew, used]).toEqual([expect.stringContaining('Wants to be written to by mail.'), expect.objectContaining({ does: 'recall', only_words: 'service_away' })])
  expect(slow.tookMs).toBeLessThan(usual.tookMs + 3_000)
  expect(next.tookMs).toBeLessThan(usual.tookMs + 1_500)
  made.service.fault = 'none'
  await until(async () => (await service()).away === null, 60_000)
})

/** Letters come in, and somebody deletes some of what was kept, until `over` has ended and nothing is left to be done. */
async function lettersWhile(over: Promise<unknown>): Promise<number> {
  let open = true
  void over.finally(() => (open = false)).catch(() => {})
  const runs: string[] = []
  const post = async () => {
    while (open) runs.push((await write(`C-${number + 10}`, ['mail', 'phone', 'letter'][number % 3]!)).run)
  }
  const clerk = async () => {
    for (; open; await Bun.sleep(150)) {
      const { memories } = (await ask('GET', '/memory?limit=20')).body
      const one = memories[Math.floor(Math.random() * memories.length)]
      if (one) expect([204, 404]).toContain((await ask('POST', `/memory/${one.id}/delete`, { reason: 'The customer asked for it.' })).status)
    }
  }
  await Promise.all([over, post(), post(), clerk()])
  expect((await Promise.all(runs.map(ended))).filter((state) => state !== 'done')).toEqual([])
  await until(async () => (await minutesLater(), await isSettled()), 90_000)
  return runs.length
}
async function killedOnce(): Promise<void> {
  await Bun.sleep(300 + Math.random() * 900)
  const gone = now!
  now = null
  await killProcess(gone)
  now = await startProcess(t, settings)
}

test(`the program is killed at a random moment, ${KILLS} times: what stands here stands there once, and what was deleted is gone`, async () => {
  made.service.answersAfterMs = 30
  const letters = await lettersWhile((async () => {
    for (let n = 0; n < KILLS; n++) await killedOnce()
  })())
  const { here, there } = await both()
  console.log(`${letters} letters, ${KILLS} kills, ${here.length} entries are left`)
  expect(here.length).toBeGreaterThan(0)
  // the one that somebody has deleted in the service stands here alone
  expect(there).toEqual(here.filter((entry) => !entry.includes('by fax')))
}, 120_000 + KILLS * 20_000)

test('the database goes away in the middle: the same', async () => {
  await lettersWhile((async () => {
    await Bun.sleep(1_000)
    await line.fault('not_reachable')
    await Bun.sleep(AWAY_MS)
    await line.fault('none')
    await Bun.sleep(2_000)
  })())
  const { here, there } = await both()
  expect(there).toEqual(here.filter((entry) => !entry.includes('by fax')))
}, 240_000)

test('and killed on the way back: the service has nothing of this area any more, and nothing is lost here', async () => {
  const { here } = await both()
  const { offers: [{ change }] } = (await ask('GET', '/memory-service')).body
  expect((await ask('POST', '/settings/memoryServices.mem0/back', { to: 0, replaces: change, reason: 'The contract has ended.' })).status).toBe(200)
  for (let n = 0; n < 2; n++) await killedOnce()
  await until(async () => (await service()) === null, 60_000)
  expect([made.memories.size, (await both()).here]).toEqual([0, here])
  expect((await t.owner`select count(*)::int as count from secrets where area_id = 'finance' and name like 'memory%'`)[0].count).toBe(0)
})
