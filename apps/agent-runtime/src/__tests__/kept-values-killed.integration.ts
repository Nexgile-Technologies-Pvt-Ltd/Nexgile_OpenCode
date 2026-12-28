/**
 * What workflows keep between their runs, in the real program as a process of its own (#2084): many runs change the same value at the same
 * moment, and the program is killed while they do. Nothing is counted twice, nothing is lost, and every run comes to its end once.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { activeLetters } from './letters.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

setDefaultTimeout(120_000)

const LETTERS = 100
let t: TestInstallation
let settings = ''
let olga: TestCaller
/** The program that runs now. Null: it was killed, and the next one is not there yet. */
let now: OwnProcess | null = null

beforeAll(async () => {
  t = await createInstallation((text) => (settings = withFeatures('memory')(text).replace('https://sign-in.example.com', 'http://127.0.0.1:1').replace('https://studio.example.com', 'http://127.0.0.1:1')))
  const program = await t.start({ fetch: undefined })
  await activeLetters(program)
  olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  await program.stop()
  now = await startProcess(t, settings)
})
afterAll(async () => {
  killAll()
  await t?.drop()
})

/** Asks as a browser does: the same request with the same key, until somebody answers it. */
async function ask(method: string, path: string, body?: unknown): Promise<any> {
  const key = crypto.randomUUID()
  let got = 'nobody was there'
  for (const last = Date.now() + 60_000; Date.now() < last; await Bun.sleep(50)) {
    const answer = now && (await call({ url: now.url } as Program, olga, method, `/api/v1/areas/finance${path}`, body, { 'idempotency-key': key }).catch(() => null))
    if (answer && answer.status < 300) return answer.body
    if (answer) got = `${answer.status} ${JSON.stringify(answer.body)}`
    if (answer && answer.status < 500) break
  }
  throw new Error(`${method} ${path}: ${got}`)
}
async function ended(runId: string): Promise<any> {
  for (const last = Date.now() + 90_000; ; await Bun.sleep(200)) {
    const run = await ask('GET', `/runs/${runId}`)
    if (['done', 'failed', 'cancelled', 'overdue'].includes(run.state)) return run
    if (Date.now() > last) throw new Error(`The run is ${run.state}`)
  }
}
async function killedAndBack(times: number): Promise<void> {
  for (let n = 0; n < times; n++) {
    await Bun.sleep(300 + Math.random() * 500)
    const gone = now!
    now = null
    await killProcess(gone)
    now = await startProcess(t, settings)
  }
}

test(`${LETTERS} letters of one customer at the same moment, and the program is killed four times: they are ${LETTERS}, and each run has a number of its own`, async () => {
  const numbers = Array.from({ length: LETTERS }, (_, at) => at + 1)
  const work = Promise.all(numbers.map(async (number) => ended((await ask('POST', '/workflows/one-letter/runs', { input: { number, customer: 'C-1' } })).runId)))
  const [runs] = await Promise.all([work, killedAndBack(4)])
  expect(runs.filter(({ state }) => state !== 'done')).toEqual([])
  const said = await Promise.all(runs.map(async ({ id }) => (await ask('GET', `/runs/${id}/events`)).events.map(({ event }: { event: any }) => event).find(({ type }: { type: string }) => type === 'run.finished').output.letters))
  expect(said.sort((a, b) => a - b)).toEqual(numbers)

  const kept = Object.fromEntries((await ask('GET', '/kept?workflow=one-letter')).values.map(({ name, ...rest }: { name: string }) => [name, rest]))
  expect(kept).toMatchObject({ 'letters-of-customer': { value: LETTERS, version: LETTERS, key: { value: 'C-1' } }, customers: { value: ['C-1'] } })
  // one line for each run, and each goes on from the one before
  const { changes } = await ask('GET', `/kept/${kept['letters-of-customer'].id}`)
  expect(changes.map(({ before, after }: { before: number; after: number }) => [before, after])).toEqual(Array.from({ length: 50 }, (_, at) => [LETTERS - at - 1, LETTERS - at]))
  const [{ n }] = (await t.owner`select count(distinct run_id)::int as n from kept_changes where value_id = ${kept['letters-of-customer'].id}`) as [{ n: number }]
  expect(n).toBe(LETTERS)
})
