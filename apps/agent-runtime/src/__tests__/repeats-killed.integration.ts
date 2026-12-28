/**
 * Runs repeated from one of their steps (FLW-10), in the real program as a process of its own that is killed again and again while the new runs take
 * over what is there and go on: every new run is there once and comes to its end, and nothing is booked twice, counted twice or lost.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { forBookings } from './agent-things.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { activeRepairs, type Ledgerly, sponsorRepairs, startLedgerly } from './repairs.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

setDefaultTimeout(240_000)

const RUNS = 50
const SEED = Number(process.env.SEED ?? 2071)
let state = SEED
const random = () => (state = (state * 16_807) % 2_147_483_647) / 2_147_483_647
const oneOf = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!

let t: TestInstallation
let settings = ''
let books: Ledgerly
let otto: TestCaller
/** The program that runs now. Null: it was killed, and the next one is not there yet. */
let now: OwnProcess | null = null

beforeAll(async () => {
  books = startLedgerly()
  t = await createInstallation((text) => (settings = `${withFeatures('runs', 'flows', 'memory')(forBookings(books.origin)(text)).replace('https://sign-in.example.com', 'http://127.0.0.1:1').replace('https://studio.example.com', 'http://127.0.0.1:1')}`))
  const program = await t.start({ fetch: undefined })
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  await sponsorRepairs(program, otto.id)
  await activeRepairs(program)
  await program.stop()
  now = await startProcess(t, settings)
})
afterAll(async () => {
  killAll()
  await t?.drop()
  await books?.stop()
})

/** Asks as a browser does: the same request with the same key, until somebody answers it. */
async function ask(method: string, path: string, body?: unknown): Promise<any> {
  const key = crypto.randomUUID()
  let got = 'nobody was there'
  for (const last = Date.now() + 90_000; Date.now() < last; await Bun.sleep(50)) {
    const answer = now && (await call({ url: now.url } as Program, otto, method, `/api/v1/areas/finance${path}`, body, { 'idempotency-key': key }).catch(() => null))
    if (answer && answer.status < 300) return answer.body
    if (answer) got = `${answer.status} ${JSON.stringify(answer.body)}`
    if (answer && answer.status < 500) break
  }
  throw new Error(`${method} ${path}: ${got}`)
}
async function ended(runId: string): Promise<any> {
  for (const last = Date.now() + 120_000; ; await Bun.sleep(200)) {
    const run = await ask('GET', `/runs/${runId}`)
    if (run.endedAt !== null && run.isSettled) return run
    if (Date.now() > last) throw new Error(`The run ${runId} is ${run.state}`)
  }
}

test(`${RUNS} runs are repeated from a step by chance while the program is killed: each of them once, and nothing is booked twice or lost`, async () => {
  const cases = Array.from({ length: RUNS }, (_, at) => ({ invoiceId: `K-${at}`, others: [`K-${at}-a`, `K-${at}-b`], amount: '1.00', asks: false }))
  // half of them come to their end, and the refund of the others is refused
  const first: Array<{ id: string; state: string }> = []
  for (const [part, end] of [[cases.slice(0, RUNS / 2), 'done'], [cases.slice(RUNS / 2), 'failed']] as const) {
    books.refusesRefunds = end === 'failed'
    const runs = await Promise.all(part.map(async (input) => ended((await ask('POST', '/workflows/repair/runs', { input })).runId)))
    expect(runs.filter(({ state }) => state !== end)).toEqual([])
    first.push(...runs)
  }
  books.refusesRefunds = false
  books.slowMs = 25

  const from = first.map(({ state }) => oneOf(state === 'done' ? ['read', 'sum', 'every', 'look/1', 'aside/2', 'book', 'count', 'inner', 'note'] : ['read', 'every', 'aside/1', 'aside/2', 'book']))
  const again = new Array<any>(RUNS)
  let isOver = false
  const work = (async () => {
    // a few at a time, so that there is something to begin in the life of each program
    let next = 0
    await Promise.all(Array.from({ length: 10 }, async () => {
      for (let at = next++; at < RUNS; at = next++) again[at] = await ended((await ask('POST', `/runs/${first[at]!.id}/repeat`, { step: from[at], reason: 'It answers again' })).runId)
    }))
    isOver = true
  })()
  let killed = 0
  // the last lives are long enough to take over what one that is gone has left, which happens after ten seconds, and they end in the middle of it
  for (const life of [...Array.from({ length: 6 }, () => 150 + random() * 900), 10_200 + random() * 900, 10_200 + random() * 900]) {
    await Bun.sleep(life)
    if (isOver) break
    const gone = now!
    now = null
    await killProcess(gone)
    killed++
    now = await startProcess(t, settings)
  }
  await work
  console.log(`seed ${SEED}: killed ${killed} times; ${books.asked.length} requests to change something`)
  expect(killed).toBeGreaterThan(4)

  expect(again.flatMap(({ id, state, error }, at) => (state === 'done' ? [] : [[from[at], id, state, error]]))).toEqual([])
  // each of them stands in the books once, and whoever asked for it more often asked with the same key
  const asked = Map.groupBy(books.asked, ({ what, invoiceId }) => `${what} ${invoiceId}`)
  const wanted = cases.flatMap(({ invoiceId, others }) => [`refund ${invoiceId}`, ...others.map((other) => `aside ${other}`)])
  expect([...asked.keys()].toSorted()).toEqual(wanted.toSorted())
  expect([...asked].filter(([, requests]) => new Set(requests.map(({ key }) => key)).size !== 1)).toEqual([])
  // and each letter is counted once
  expect((await ask('GET', '/kept?workflow=repair')).values).toMatchObject([{ name: 'letters', value: RUNS }])

  const STEPS = ['read', 'sum', 'every', 'look/1', 'look/2', 'aside/1', 'aside/2', 'book', 'count', 'inner', 'word', 'note']
  await Promise.all(first.map(async ({ id }, at) => {
    expect((await ask('GET', `/runs/${id}`)).repeatedBy).toMatchObject([{ id: again[at].id }])
    const events = (await ask('GET', `/runs/${again[at].id}/events`)).events.map(({ event }: any) => event) as any[]
    const taken = events.flatMap((event) => (event.type === 'steps.taken' ? event.steps.map(({ step }: any) => step) : [])) as string[]
    const done = events.flatMap((event) => (event.type === 'step.finished' ? [event.step] : [])) as string[]
    // every step has one result: it was taken over, or it was done once. A list that is through is taken over as one
    const all = [...taken, ...done, ...(taken.includes('every') ? STEPS.slice(3, 7) : [])]
    expect([from[at], all.toSorted()]).toEqual([from[at], STEPS.toSorted()])
  }))
})
