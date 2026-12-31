/**
 * Code of an area runs in machines of an account outside (APP-4, #2149), and the real program, as two processes of its own, is killed at moments that nobody
 * chose. Every run works out an amount in such a machine and pays it. Each run comes to its end, each amount is paid once, nothing is lost, and no machine
 * stays open over there: it would cost money and hold what the step gave it. `KILLS=50 RUNS=40 AWAY_MS=30000` say how much.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type FakePlaces, PLACE_KEYS, startFakePlaces, TEMPLATES } from '../../../../infra/dev/fake-places.ts'
import type { Program } from '../program.ts'
import { bookingFiles, forBookings, type OutsideOfBookings, startOutsideOfBookings } from './agent-things.ts'
import { type Cable, cable } from './cable.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

const KILLS = Number(process.env.KILLS ?? 8)
const RUNS = Number(process.env.RUNS ?? 12)
const AWAY_MS = Number(process.env.AWAY_MS ?? 5_000)
setDefaultTimeout(300_000 + KILLS * 10_000 + AWAY_MS)

const AREA = '/api/v1/areas/finance'
/** It takes a moment, so that a kill meets it in the middle. */
const SCRIPT = `import time

def run(input):
    time.sleep(0.4)
    return {"amount": f"{float(input['base']) * 1.5:.2f}"}
`
const STEP = `  - id: work-out
    title: Work out the amount
    kind: script
    language: python
    script: work-out
    input: { type: object, properties: { base: { type: string, format: decimal } }, required: [base] }
    with: { base: "\${input.amount}" }
    output: { type: object, properties: { amount: { type: string, format: decimal, currency: EUR } }, required: [amount] }
    retry: { attempts: 5, wait: 1s }
`

let settings = ''
let places: FakePlaces
let bookings: OutsideOfBookings
let line: Cable
let t: TestInstallation
let olga: TestCaller
const running = new Set<OwnProcess>()
/** What was paid, by the key of the call: the finance system pays once for one key. */
const paid = new Map<string, unknown>()
let ledger: Bun.Server<undefined>

beforeAll(async () => {
  places = startFakePlaces()
  bookings = startOutsideOfBookings()
  ledger = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      const body = request.method === 'GET' ? null : await request.text()
      const key = request.headers.get('idempotency-key')
      if (request.method === 'POST' && pathname.startsWith('/ledgerly')) {
        if (!key) return Response.json({ error: 'A payment needs an Idempotency-Key.' }, { status: 400 })
        if (paid.has(key)) return Response.json(paid.get(key))
      }
      const response = await fetch(`${bookings.origin}${pathname}${search}`, { method: request.method, headers: { 'content-type': 'application/json' }, body })
      const answer = (await response.json()) as object
      if (key && response.ok) paid.set(key, answer)
      return Response.json(answer, { status: response.status })
    },
  })
  t = await createInstallation((text) => (settings = withFeatures('sealed_box', 'settings', 'connections')(forBookings(ledger.url.origin)(text)).replaceAll(/^( {4})timeZone: /gm, '$1connectionHosts: [127.0.0.1]\n$1timeZone: ')))
  // what an administrator does once, in a program that ends before the first run begins
  const program = await t.start({ env: t.env, fetch: undefined })
  olga = await addPerson(program, 'Olga', { finance: ['operator', 'administrator'] })
  const why = { reason: 'For a test.' }
  expect((await call(program, olga, 'POST', `${AREA}/secrets`, { name: 'e2b-key', value: PLACE_KEYS.e2b[0], ...why })).status).toBe(201)
  const value = { address: places.e2bUrl, key: { named: 'e2b-key' }, template: TEMPLATES.box, leavesTheNetwork: true }
  expect((await call(program, olga, 'PUT', `${AREA}/settings/outsidePlaces.e2b`, { value, replaces: null, ...why })).status).toBe(200)
  expect((await call(program, olga, 'PUT', `${AREA}/box`, { isOn: true, ...why })).status).toBe(200)
  const files = bookingFiles({ pays: true, limit: '{ sum_of: "${input.amount}", currency: EUR, max: "900000.00", per: day, for: agent }' })
  const [encoder, decoder] = [new TextEncoder(), new TextDecoder()]
  const pay = decoder.decode(files.get('workflows/pay.yaml')).replace('steps:\n', `steps:\n${STEP}`).replace('amount: "${input.amount}" }, on_failure', 'amount: "${steps.work-out.output.amount}" }, on_failure')
  files.set('workflows/pay.yaml', encoder.encode(pay))
  files.set('scripts/work-out.py', encoder.encode(SCRIPT))
  const releaseId = await installedRelease(program, { files })
  expect(await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'New' })).toMatchObject({ kind: 'active' })
  const lastDay = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  expect(await program.runtime.identities.put('finance', { kind: 'workflow', package: 'bookings', id: 'pay', sponsor: olga.id, until: lastDay, connections: { ledgerly: 'ledgerly' } }, { kind: 'person', id: olga.id })).not.toMatchObject({ kind: 'refused' })
  await program.stop()
  line = await cable(t.env.DB_URL!)
  t.env.DB_URL = line.through(t.env.DB_URL!)
}, 90_000)
afterAll(async () => {
  killAll()
  line?.close()
  await t?.drop()
  await Promise.all([places?.close(), bookings?.stop(), ledger?.stop(true)])
}, 60_000)

const start = async (): Promise<OwnProcess> => {
  const program = await startProcess(t, settings)
  running.add(program)
  return program
}
const end = async (program: OwnProcess, signal: 'SIGKILL' | 'SIGTERM' = 'SIGKILL'): Promise<void> => {
  running.delete(program)
  await killProcess(program, signal)
}
/** Asks as a page does: the same request with the same key, until somebody answers it. */
async function begin(name: string, amount: string): Promise<void> {
  const key = crypto.randomUUID()
  let got = 'nobody was there'
  for (const last = Date.now() + 90_000; Date.now() < last; await Bun.sleep(100)) {
    const program = [...running][Math.floor(Math.random() * running.size)]
    const answer = program && (await call({ url: program.url } as Program, olga, 'POST', `${AREA}/workflows/pay/runs`, { input: { invoiceId: name, amount } }, { 'idempotency-key': key }).catch(() => null))
    if (answer && answer.status < 300) return
    if (answer) got = `${answer.status} ${JSON.stringify(answer.body)}`
    if (answer && answer.status < 500) break
  }
  throw new Error(`${name}: ${got}`)
}
const states = async (word: string): Promise<Record<string, number>> =>
  Object.fromEntries((await t.owner`select r.state, count(*)::int as n from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where c.key like ${`${word}-%`} group by 1`).map(({ state, n }: { state: string; n: number }) => [state, n]))
/** The first that failed ends it, with what its record says last. */
async function allDone(word: string, count: number): Promise<void> {
  let now: Record<string, number> = {}
  for (const last = Date.now() + 180_000; Date.now() < last; await Bun.sleep(250)) {
    now = await states(word).catch(() => now)
    if (now.done === count) return
    if (now.failed) break
  }
  const said = await t.owner`select type, details from run_events where type not like 'code.%' order by at desc limit 4`
  throw new Error(`Of ${count} runs: ${JSON.stringify(now)} ${JSON.stringify(said).slice(0, 2_000)}`)
}
const names = (word: string, count: number) => Array.from({ length: count }, (_, n) => `${word}-${n}`)
/** Each once, with the amount that the machine worked out. */
const expectPaid = (word: string, count: number): void => {
  const mine = [...bookings.booked].filter(([name]) => name.startsWith(`${word}-`))
  expect(mine.map(([name]) => name).sort()).toEqual(names(word, count).sort())
}
/** An entry belongs to a program for a minute after it was renewed last, and one whose request was lost is looked for for two. */
const nothingIsOpen = () => until('nothing is open over there', async () => places.e2b.machines.size === 0 && (await t.owner`select id from outside_sessions`).length === 0, 240_000).catch(async (error: Error) => {
  throw new Error(`${error.message}: ${places.e2b.machines.size} machines, ${JSON.stringify(await t.owner`select * from outside_sessions`)}`)
})

test(`two programs are killed ${KILLS} times at random places while ${RUNS} runs work out what they pay: each pays once, and no machine stays open`, async () => {
  await Promise.all([start(), start()])
  let isOver = false
  let kills = 0
  const loops = [0, 1].map(async (n) => {
    await Bun.sleep(n * 400)
    for (; !isOver || kills < KILLS; await start()) {
      await Bun.sleep(150 + Math.random() * 900)
      const [one] = running
      if (one) await end(one, kills++ % 5 === 4 ? 'SIGTERM' : 'SIGKILL')
    }
  })
  const made = names('KILL', RUNS)
  try {
    for (const [n, name] of made.entries()) {
      await begin(name, `${10 + n}.00`)
      await Bun.sleep((KILLS * 500) / RUNS)
    }
  } finally {
    isOver = true
    await Promise.all(loops)
  }
  await allDone('KILL', RUNS)
  expectPaid('KILL', RUNS)
  await nothingIsOpen()
  expect(kills).toBeGreaterThanOrEqual(KILLS)
  // the service itself never had to end one because its longest time was over
  expect(places.e2b.timedOut).toBe(0)
  // one program that came to its end in the record of each run, wherever it was begun again
  const [{ n }] = await t.owner`select count(distinct run_id)::int as n from run_events where type = 'code.ended' and details ->> 'result' = 'done'`
  expect(n).toBe(RUNS)
  console.log(`${kills} kills, ${RUNS} runs, ${places.e2b.made} machines, ${places.e2b.ended} ended by us`)
})

test(`the database is away for ${AWAY_MS / 1000} seconds while machines are at work: the program stays, each run pays once, and nothing stays open`, async () => {
  for (const one of running) await end(one, 'SIGTERM')
  const program = await start()
  for (const name of names('AWAY', 4)) await begin(name, '20.00')
  await until('a machine is at work', () => places.e2b.machines.size > 0)
  line.cut()
  await Bun.sleep(AWAY_MS)
  line.mend()
  await allDone('AWAY', 4)
  expectPaid('AWAY', 4)
  await nothingIsOpen()
  expect(program.child.exitCode).toBeNull()
})
