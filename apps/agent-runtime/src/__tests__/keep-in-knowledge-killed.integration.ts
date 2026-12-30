/**
 * Steps that put documents into a knowledge base, in the real program as a process of its own (KNW-10, #2164): the program is killed again and again
 * while they do, or loses its database. Each document is there once, no run changes the base twice, and every run comes to its end.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { newRelease } from './installed-release.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { SOLUTIONS, TICKET, ticketFiles } from './ticket-desk.ts'

/** Tried once with 50 kills, and once with a database that is away for 30 seconds. */
const KILLS = Number(process.env.KILLS ?? 6)
const AWAY_MS = Number(process.env.AWAY_MS ?? 5_000)
setDefaultTimeout(120_000 + KILLS * 10_000)

let t: TestInstallation
let settings = ''
let line: Proxy
let olga: TestCaller
/** The program that runs now. Null: it was killed, and the next one is not there yet. */
let now: OwnProcess | null = null

beforeAll(async () => {
  t = await createInstallation((text) => (settings = withFeatures('knowledge', 'files')(text).replace('https://sign-in.example.com', 'http://127.0.0.1:1').replace('https://studio.example.com', 'http://127.0.0.1:1')))
  const program = await t.start({ fetch: undefined })
  olga = await addPerson(program, 'Olga', { finance: ['administrator', 'operator', 'finance-head'] })
  const good = async (method: string, path: string, body: unknown): Promise<any> => {
    const answer = await call(program, olga, method, `/api/v1/areas/finance${path}`, body)
    if (answer.status >= 300) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
    return answer.body
  }
  await good('POST', '/knowledge-bases', SOLUTIONS)
  const { release } = await good('POST', '/releases', await newRelease({ files: ticketFiles() }))
  await good('POST', `/releases/${release.id}/activate`, { reason: 'It is tested' })
  await program.stop()
  const database = new URL(t.env.DB_URL!)
  line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
  database.host = `127.0.0.1:${line.port}`
  t.env.DB_URL = database.href
  now = await startProcess(t, settings)
})
afterAll(async () => {
  killAll()
  await line?.close()
  await t?.drop()
})

/** Asks as a browser does: the same request with the same key, until somebody answers it. */
async function ask(method: string, path: string, body?: unknown): Promise<any> {
  const key = crypto.randomUUID()
  let got = 'nobody was there'
  for (const last = Date.now() + 90_000 + KILLS * 4_000; Date.now() < last; await Bun.sleep(50)) {
    const answer = now && (await call({ url: now.url } as Program, olga, method, `/api/v1/areas/finance${path}`, body, { 'idempotency-key': key }).catch(() => null))
    if (answer && answer.status < 300) return answer.body
    if (answer) got = `${answer.status} ${JSON.stringify(answer.body)}`
    if (answer && answer.status < 500) break
  }
  throw new Error(`${method} ${path}: ${got}`)
}
const begin = async (number: number): Promise<string> => (await ask('POST', '/workflows/close-ticket/runs', { input: { ...TICKET, number, solution: `Way ${number} helped.` } })).runId
async function ended(runId: string): Promise<any> {
  for (const last = Date.now() + 90_000 + KILLS * 5_000; ; await Bun.sleep(200)) {
    const run = await ask('GET', `/runs/${runId}`)
    if (['done', 'failed', 'canceled', 'overdue'].includes(run.state)) return run
    if (Date.now() > last) throw new Error(`The run is ${run.state}`)
  }
}
/** Of these tickets: how many changes of the base each run has made, and which versions of each document there are. */
async function thereOnce(numbers: readonly number[], runs: ReadonlyArray<{ id: string; state: string; error: unknown }>): Promise<void> {
  expect(runs.filter(({ state }) => state !== 'done').map(({ id, state, error }) => ({ id, state, error }))).toEqual([])
  const names = numbers.map((number) => `ticket-${number}`)
  const documents = (await t.owner`select name, count(*)::int as n from search_documents where name = any(${t.owner.array(names, 'text')}) group by name`) as Array<{ name: string; n: number }>
  expect(documents.map(({ name, n }) => `${name} ${n}`).sort()).toEqual(names.map((name) => `${name} 1`).sort())
  const steps = (await t.owner`select run_id, count(*)::int as n, count(distinct change)::int as changes, min(result) as result from knowledge_from_runs where run_id = any(${t.owner.array(runs.map(({ id }) => id), 'text')}) group by run_id`) as Array<{ n: number; changes: number; result: string }>
  expect([steps.length, steps.every(({ n, changes, result }) => n === 1 && changes === 1 && result === 'answers')]).toEqual([numbers.length, true])
  // each run hears it once: one end of the step, and one line of what it has kept
  for (const { id } of runs.slice(0, 20)) {
    const events = (await ask('GET', `/runs/${id}/events`)).events.map(({ event }: any) => event)
    expect([id, events.filter(({ type }: any) => type === 'knowledge.kept').length, events.filter(({ type, step }: any) => type === 'step.finished' && step === 'keep').length]).toEqual([id, 1, 1])
  }
}

test(`the program is killed ${KILLS} times while runs keep what they have learned: each document is there once, and no run is lost`, async () => {
  const numbers: number[] = []
  const begun: Array<Promise<string>> = []
  for (let kill = 0; kill < KILLS; kill++) {
    for (let at = 0; at < 4; at++) {
      const number = 10_000 + numbers.length
      numbers.push(number)
      begun.push(begin(number))
    }
    // at another moment of the work each time: while a run begins, while its document is read, when it can be found, while the run hears it
    await Bun.sleep(100 + ((kill * 137) % 900))
    const gone = now!
    now = null
    await killProcess(gone)
    now = await startProcess(t, settings)
  }
  // nobody asks for their end before: hundreds of questions would keep a program busy that has only a moment
  await thereOnce(numbers, await Promise.all((await Promise.all(begun)).map(ended)))
  expect((await t.owner`select count(*)::int as n from knowledge_changes where base_id = 'solutions'`)[0]).toEqual({ n: numbers.length })
})

test('the database goes away while twenty runs keep something: each document is there once, and no run fails', async () => {
  const numbers = Array.from({ length: 20 }, (_, at) => 20_000 + at)
  const runs = await Promise.all(numbers.map(begin))
  await line.fault('not_reachable')
  await Bun.sleep(AWAY_MS)
  await line.fault('none')
  await thereOnce(numbers, await Promise.all(runs.map(ended)))
})
