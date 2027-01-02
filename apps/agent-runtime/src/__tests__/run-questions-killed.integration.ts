/**
 * Questions about runs (OBS-6) with the real program as processes of its own, a model behind HTTP and real times: three programs are killed again and again
 * while fifty people ask, and the database goes away. Everybody gets one answer, no look is made twice, and what was spent is counted.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import { addTestRelease } from '@nexgile/agent-runtime/store/testing'
import type { Program } from '../program.ts'
import { makeRuns, NOW } from '../run-questions/__tests__/made-up-runs.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

const PEOPLE = 50
const KILLS = Number(process.env.KILLS ?? 50)
const AWAY_MS = Number(process.env.AWAY_MS ?? 30_000)
setDefaultTimeout(600_000)

const PAGE = '/api/v1/areas/finance/run-questions'
let t: TestInstallation
let text = ''
let vendor: Bun.Server<undefined>
let line: Proxy
const people: TestCaller[] = []
const running = new Set<OwnProcess>()
/** How far each question was, each time the model was asked for it. */
const asked = new Map<string, number[]>()
let answersAfterMs = 150

/** The answer of a vendor that speaks as OpenAI does. */
const toolCall = (id: string, name: string, input: object): Response => {
  const pieces = [
    { choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(input) } }] }, finish_reason: null }] },
    { choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] }, { choices: [], usage: { prompt_tokens: 1_000, completion_tokens: 100, total_tokens: 1_100 } },
  ]
  return new Response(`${pieces.map((piece) => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', model: 'made-up', ...piece })}\n\n`).join('')}data: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
}

beforeAll(async () => {
  vendor = Bun.serve({
    port: 0, hostname: '127.0.0.1', idleTimeout: 60,
    async fetch(request) {
      const { messages } = (await request.json()) as { messages: Array<{ role: string; content: unknown }> }
      const said = JSON.stringify(messages)
      const who = /question number (\d+)/.exec(said)
      if (!who) return toolCall('t', 'note', { word: 'ready' })
      const place = messages.filter(({ role }) => role === 'assistant').length
      asked.set(who[1]!, [...(asked.get(who[1]!) ?? []), place])
      await Bun.sleep(answersAfterMs * (0.5 + Math.random()))
      if (place < 2) return toolCall(`c${place}`, 'count_runs', { filter: { state: place === 0 ? 'done' : 'bad' } })
      return toolCall('c2', 'answer', { language: 'en', sentences: [`There were ${[...said.matchAll(/These runs: (\{f\d+\})=/g)].at(-1)![1]} runs with an error.`] })
    },
  })
  t = await createInstallation((sound) => (text = `${sound.replace('    name: Finance\n', '    name: Finance\n    features: [runs, run_questions]\n')}network: { insideHosts: ["127.0.0.1"] }
models:
  connections: { house: { kind: openai-compatible, address: "http://127.0.0.1:${vendor.port}/v1", key: { env: CLIENT_SECRET } } }
  areas: { finance: { main: { connection: house, model: large, prices: { input: "1", output: "5" } } } }
`))
  const program = await t.start({ parts: () => [] })
  for (const version of ['1.7.2']) await addTestRelease(program.runtime.store, 'finance', version)
  await makeRuns(t.owner, 'finance', [{ days: [3, 0], perDay: 20, fails: { each: 4, error: 'unavailable' } }])
  // the tests above are made for a day of their own, and these programs have the clock of the machine
  await t.owner`update run_facts set at = at + (now() - ${NOW}::timestamptz)`
  for (let n = 0; n < PEOPLE; n++) people.push(await addPerson(program, `p${n}`, { finance: ['auditor'] }))
  await program.stop()
  const database = new URL(t.env.DB_URL!)
  line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
  database.host = `127.0.0.1:${line.port}`
  t.env.DB_URL = database.href
}, 60_000)
afterAll(async () => {
  killAll()
  await line?.close()
  await t?.drop()
  await vendor?.stop(true)
})

async function start(): Promise<OwnProcess> {
  const program = await startProcess(t, text)
  running.add(program)
  return program
}
async function end(program: OwnProcess, signal: 'SIGKILL' | 'SIGTERM'): Promise<void> {
  running.delete(program)
  await killProcess(program, signal)
}
/** Asks as a page does that sends the same once more when nothing came back. */
async function ask(caller: TestCaller, method: string, path: string, body?: unknown): Promise<any> {
  for (const last = Date.now() + 90_000; Date.now() < last; await Bun.sleep(50)) {
    const all = [...running]
    const program = all[Math.floor(Math.random() * all.length)]
    const answer = program && (await call({ url: program.url } as Program, caller, method, path, body).catch(() => null))
    if (!answer || answer.status >= 500) continue
    if (answer.status >= 400) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
    return answer.body
  }
  throw new Error(`Nobody has answered ${method} ${path}`)
}
/** When the last program fell: on a slow computer the falls alone take minutes, and the patience for an answer counts from the last one on. */
let fellAt = 0
async function answered(caller: TestCaller, id: string): Promise<any> {
  for (const since = Date.now(); Date.now() - Math.max(since, fellAt) < 150_000; await Bun.sleep(300)) {
    const found = (await ask(caller, 'GET', PAGE)).questions.find((one: { id: string }) => one.id === id)
    if (!found) throw new Error('The question is gone')
    if (found.state !== 'works') return found
  }
  throw new Error('No answer came')
}

test(`three programs are killed ${KILLS} times while fifty people ask: each gets one answer, no look is made twice, and what was spent is counted`, async () => {
  let falls = 0
  let isDone = false
  const loops = Array.from({ length: 3 }, async (_, n) => {
    await Bun.sleep(n * 400)
    for (;;) {
      const began = performance.now()
      const program = await start()
      // a program that needs longer to start lives longer too, as in falling-programs.ts: otherwise none gets to its work on a slow computer
      await Bun.sleep((50 + Math.random() * 900) * Math.max(1, (performance.now() - began) / 2_000))
      if (isDone || falls >= KILLS) return program
      await end(program, falls++ % 5 === 4 ? 'SIGTERM' : 'SIGKILL')
      fellAt = Date.now()
    }
  })
  const questions = await Promise.all(people.map(async (caller, n) => {
    const id = crypto.randomUUID()
    // some begin at once, and others while programs fall
    await Bun.sleep(n * 400)
    await ask(caller, 'POST', PAGE, { id, text: `How many runs failed? This is question number ${n}.`, filter: {} })
    return answered(caller, id)
  }))
  isDone = true
  const programs = await Promise.all(loops)
  expect(falls).toBe(KILLS)
  for (const question of questions) {
    expect(question).toMatchObject({ state: 'answered', reason: null })
    expect(question.answer.facts.map(({ kind, value }: { kind: string; value: number }) => [kind, value])).toEqual([['count', 15]])
  }
  // a look that was written down is never made again: only the one that was on its way comes a second time
  const again = [...asked.values()].map((places) => places.length - 3)
  for (const places of asked.values()) expect(places).toEqual(places.toSorted((a, b) => a - b))
  // each once in the record
  const events = await t.owner`select details ->> 'question' as id, count(*)::int as n from area_events where area_id = 'finance' and type = 'run_question.asked' group by 1`
  expect([events.length, Math.max(...events.map(({ n }: { n: number }) => n))]).toEqual([PEOPLE, 1])
  // each question cost its three calls, and the day has these and at most the most that a lost one can have cost
  const [{ usd, calls }] = await t.owner`select sum(usd)::float as usd, sum(calls)::int as calls from run_question_costs`
  const sum = questions.reduce((all, { costUsd }) => all + Number(costUsd), 0)
  expect(usd).toBeGreaterThanOrEqual(sum - 1e-9)
  expect(calls).toBeGreaterThanOrEqual(PEOPLE * 3)
  console.log(`${falls} falls, ${again.reduce((all, n) => all + n, 0)} of ${calls} calls of the model came twice, ${sum.toFixed(4)} US dollars for the answers and ${usd.toFixed(4)} counted`)
  for (const program of programs) await end(program, 'SIGTERM')
})

test(`the database is away for ${AWAY_MS / 1000} seconds in the middle: the answer comes when it is back`, async () => {
  const program = await start()
  answersAfterMs = 2_000
  const id = crypto.randomUUID()
  const [caller] = people as [TestCaller]
  await ask(caller, 'DELETE', PAGE).catch(() => {})
  await ask(caller, 'POST', PAGE, { id, text: 'How many runs failed? This is question number 77.', filter: {} })
  while (!asked.has('77')) await Bun.sleep(20)
  await line.fault('not_reachable')
  await Bun.sleep(AWAY_MS)
  await line.fault('none')
  const back = Date.now()
  expect(await answered(caller, id)).toMatchObject({ state: 'answered', answer: { facts: [{ kind: 'count', value: 15 }] } })
  expect(Date.now() - back).toBeLessThan(60_000)
  expect(asked.get('77')).toEqual(asked.get('77')!.toSorted((a, b) => a - b))
  await end(program, 'SIGTERM')
})
