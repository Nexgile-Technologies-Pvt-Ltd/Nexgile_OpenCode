/**
 * Claims with a letter, a table and a note (FIL-4), in the real program as a process of its own that is killed again and again while it writes and
 * prints them and while people answer, or that loses its database: each claim goes out once, with the version that was approved, and no file is there
 * twice or missing. `KILLS=50 RUNS=50` say how much, `AWAY_MS=30000` how long the database is away.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { sha256 } from '@nexgile/agent-runtime/store'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { activeClaims, AREA, delivery, type Desk, forClaims, type MadeUpOffice, startMadeUpOffice, startSuppliers, type Suppliers, writeKey } from './claims-desk.ts'
import { call, type TestCaller } from './callers.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

const KILLS = Number(process.env.KILLS ?? 6)
const RUNS = Number(process.env.RUNS ?? 10)
const AWAY_MS = Number(process.env.AWAY_MS ?? 3_000)
setDefaultTimeout(180_000 + KILLS * 20_000)

let t: TestInstallation
let settings = ''
let suppliers: Suppliers
let office: MadeUpOffice
let line: Proxy
let desk: Desk
/** The program that runs now. Null: it was killed, and the next one is not there yet. */
let now: OwnProcess | null = null

beforeAll(async () => {
  ;[suppliers, office] = [startSuppliers(), startMadeUpOffice()]
  t = await createInstallation((text) => (settings = forClaims(suppliers, office)(text).replace('https://sign-in.example.com', 'http://127.0.0.1:1')))
  await writeKey(t.folder)
  const program = await t.start({ fetch: undefined })
  desk = await activeClaims(program)
  await program.stop()
  const database = new URL(t.env.DB_URL!)
  line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
  database.host = `127.0.0.1:${line.port}`
  t.env.DB_URL = database.href
  now = await startProcess(t, settings)
  Object.assign(office, { slowMs: 120 })
  Object.assign(suppliers, { slowMs: 60 })
})
afterAll(async () => {
  killAll()
  await line?.close()
  await t?.drop()
  await Promise.all([suppliers?.stop(), office?.stop()])
})

/** Asks as a browser does: the same request with the same key, until somebody answers it. */
async function ask(who: TestCaller, method: string, path: string, body?: unknown): Promise<any> {
  const key = crypto.randomUUID()
  let got = 'nobody was there'
  for (const last = Date.now() + 90_000; Date.now() < last; await Bun.sleep(50)) {
    const answer = now && (await call({ url: now.url } as Program, who, method, `${AREA}${path}`, body, { 'idempotency-key': key }).catch(() => null))
    if (answer && answer.status < 300) return answer.body
    if (answer) got = `${answer.status} ${JSON.stringify(answer.body)}`
    if (answer && answer.status < 500) break
  }
  throw new Error(`${method} ${path}: ${got}`)
}

/** Begins a claim and does what the people do, until it is out: the first letter gets a sentence more. */
async function claimed(order: string): Promise<{ runId: string; letter: string; table: string }> {
  const { runId } = await ask(desk.olga, 'POST', '/workflows/claim-delivery/runs', { input: delivery(order, { short: 3 }) })
  const done = new Set<string>()
  let letters = 0
  let approved = { letter: '', table: '' }
  for (const last = Date.now() + 150_000 + KILLS * 5_000; ; await Bun.sleep(80)) {
    const run = await ask(desk.olga, 'GET', `/runs/${runId}`)
    if (run.state === 'done') return { runId, ...approved }
    if (run.endedAt !== null || Date.now() > last) throw new Error(`The claim ${order} is ${run.state}: ${JSON.stringify([run.error, run.waitsFor])}`)
    for (const { about, id } of run.waitsFor as Array<{ about: string; id: string }>) {
      if (done.has(id)) continue
      if (about === 'question') await ask(desk.paul, 'POST', `/questions/${id}/answer`, { answer: letters++ === 0 ? { answer: 'again', sentence: `Tape for ${order}.` } : { answer: 'send' } })
      if (about === 'approval') {
        const { input } = await ask(desk.fiona, 'GET', `/approvals/${id}`)
        approved = { letter: input.letter, table: input.table }
        await ask(desk.fiona, 'POST', `/approvals/${id}/decide`, { answer: 'yes' })
      }
      done.add(id)
    }
  }
}

/** Each claim is out once with what somebody has said yes to, and its files are those of two letters, one table and one note. */
async function isRight({ runId, letter, table }: Awaited<ReturnType<typeof claimed>>, order: string): Promise<void> {
  expect(suppliers.claims.get(order)).toMatchObject({ order, letter, table })
  // whoever asked for it more often asked with the same key
  expect(new Set(suppliers.asked.filter((one) => one.order === order).map(({ key }) => key)).size).toBe(1)
  const events = ((await ask(desk.olga, 'GET', `/runs/${runId}/events?limit=200`)).events as Array<{ event: Record<string, any> }>).map(({ event }) => event)
  const written = events.filter(({ type }) => type === 'file.written')
  expect(written.map(({ step, name, version }) => `${step} ${name} ${version}`).toSorted()).toEqual([
    `note Note ${order}.md 1`, `table Differences ${order}.xlsx 1`,
    ...[1, 2].flatMap((n) => ['docx', 'pdf'].map((ending) => `letter/${n} Letter to Nordwind Parts.${ending} ${n}`)),
  ].toSorted())
  // no row that no line of the record knows, and none twice
  const rows = (await t.owner`select id, digest, state from files where run_id = ${runId}`) as Array<{ id: string; digest: string; state: string }>
  expect(rows.map(({ id, digest, state }) => [id, digest, state]).toSorted()).toEqual(written.map(({ file, digest }) => [file, digest, 'ready']).toSorted())
  const { file, digest } = written.find((one) => one.file === letter)!
  const response = await fetch(`${now!.url}${AREA}/files/${file}/content`, { headers: desk.olga.headers })
  expect([response.status, sha256(new Uint8Array(await response.arrayBuffer()))]).toEqual([200, digest])
  expect(events.filter(({ type }) => type === 'run.finished')).toHaveLength(1)
}

test(`the program is killed ${KILLS} times while ${RUNS} claims are written: each is out once, with the letter that was approved`, async () => {
  let isOver = false
  let killed = 0
  const falling = (async () => {
    for (; !isOver && killed < KILLS; killed++) {
      // what a program that is gone has left is taken over after ten seconds, so some lives are long enough for that
      await Bun.sleep((killed % 4 === 3 ? 10_200 : 300) + Math.random() * 1_500)
      // every second time in the middle of a letter
      if (killed % 2 === 1) for (const last = Date.now() + 2_000; office.atWork === 0 && !isOver && Date.now() < last;) await Bun.sleep(5)
      const gone = now!
      now = null
      await killProcess(gone)
      now = await startProcess(t, settings)
    }
  })()
  const orders = Array.from({ length: RUNS }, (_, at) => `K-${at}`)
  // so that there is something to write in the life of each program
  const all = await Promise.all(orders.map(async (order, at) => (await Bun.sleep((at / RUNS) * KILLS * 3_500), claimed(order))))
  isOver = true
  await falling
  expect(killed).toBeGreaterThan(Math.min(KILLS, 5) - 1)
  for (const [at, order] of orders.entries()) await isRight(all[at]!, order)
  // else no letter was in work when the program fell
  expect(office.printed).toBeGreaterThan(RUNS * 2)
  console.log(`${killed} kills, ${RUNS} claims, ${office.printed} letters printed for ${RUNS * 2}, ${suppliers.asked.length} requests for ${suppliers.claims.size} claims`)
})

test('the database goes away while claims are written: no run fails, and nothing is there twice', async () => {
  const orders = Array.from({ length: 5 }, (_, at) => `D-${at}`)
  const all = orders.map((order) => claimed(order))
  await Bun.sleep(600)
  await line.fault('not_reachable')
  await Bun.sleep(AWAY_MS)
  await line.fault('none')
  for (const [at, claim] of (await Promise.all(all)).entries()) await isRight(claim, orders[at]!)
})
