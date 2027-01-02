/**
 * Action workers under load (ADK-4), all of them programs of their own as in an installation: the Runtime, and 20 workers that are killed,
 * wait through a restart, and lose their key.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { started, type StartedWorker } from '@nexgile/adk/worker/__tests__'
import { startTcpProxy, type TcpProxy } from '@nexgile/db/src/testing.ts'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { freePort } from './free-port.ts'
import { SOUND } from './sound-settings.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'
import { openShop, SHOP_SETTINGS } from './worker-shop.ts'

const WORKERS = 20
const TEXT = '{ type: string, maxLength: 200 }'
/** Up to 100 orders beside each other, each with one step. */
const many = (id: string, step: string): Record<string, string> => ({
  [`workflows/${id}.yaml`]: `id: ${id}
title: Many orders
time_zone: Europe/Berlin
case: { key: "\${input.batch}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { batch: ${TEXT}, orders: { type: array, maxItems: 100, items: { type: object, properties: { order: ${TEXT}, amount: { type: string, format: decimal, currency: EUR } }, required: [order, amount] } } }, required: [batch, orders] }
steps:
  - { id: all, title: Each order, kind: each, items: "\${input.orders}", at_once: 50, max: 100, steps: [${step}] }
  - { id: done, title: Done, kind: end, result: taken }
output: { batch: "\${input.batch}" }
deadline: 1d
`,
})

let t: TestInstallation
let runtime: { url: string; process: StartedWorker }
let mia: TestCaller
let key: TestCaller
/** Between the Runtime and its database. */
let database: TcpProxy
let folder: string
let settings: string
let text: string
const workers: StartedWorker[] = []

const api = async (method: string, path: string, body?: unknown) => {
  const answer = await call(runtime as unknown as Program, mia, method, `/api/v1/areas/finance/${path}`, body)
  if (answer.status >= 300) throw new Error(`${answer.status} ${JSON.stringify(answer.body)}`)
  return answer.body
}
const port = await freePort()
async function startRuntime(): Promise<void> {
  const throughProxy = new URL(t.env.DB_URL!)
  throughProxy.host = `127.0.0.1:${database.port}`
  const process = started(['bun', resolve(import.meta.dir, '../main.ts'), 'run', '--settings', settings], { ...t.env, DB_URL: throughProxy.href })
  runtime = { url: `http://127.0.0.1:${port}`, process }
  await until('the Runtime listens', () => process.output().includes('"listening"'))
}
function worker(): StartedWorker {
  const one = started(['bun', resolve(import.meta.dir, 'shop-worker.ts')], { NEXGILE_RUNTIME: runtime.url, NEXGILE_ACCESS_KEY: key.headers.authorization!.slice(7), SHOP_FOLDER: folder })
  workers.push(one)
  return one
}

beforeAll(async () => {
  t = await createInstallation()
  const direct = new URL(t.env.DB_URL!)
  database = startTcpProxy({ host: direct.hostname, port: Number(direct.port || 5432) })
  text = `${SOUND.replace('listen: 127.0.0.1:0', `listen: 127.0.0.1:${port}`).replace('  sales:\n', `${SHOP_SETTINGS}  sales:\n`)}releases:
  keys:
    - { name: Test, publicKey: { file: ./release-key.pem } }
models:
  connections: { nobody: { kind: openai-compatible, address: "http://127.0.0.1:9/v1", key: none } }
  exchangeRates: { EUR: "1.10" }
  areas:
    finance:
      main: { connection: nobody, model: made-up, prices: { input: "1.00", output: "5.00" } }
`
  settings = join(t.folder, 'runtime.yaml')
  writeFileSync(settings, text)
  folder = join(t.folder, 'shop')
  mkdirSync(folder)
  writeFileSync(join(folder, 'noted'), '')
  // what a person does in the Console before
  const program = await t.start({ parts: () => [] }, t.settings(() => text))
  await openShop(
    program,
    { 'tests/comes-back.yaml': 'id: comes-back\ntitle: Orders come back\nworkflow: taxes\ninput: { batch: b, orders: [{ order: A-1, amount: "1.00" }] }\nmust: true\nexpect: { result: taken }\n' },
    many('taxes', '{ id: tax, title: Compute the tax, kind: code, connection: shop, function: computeTax, version: "1.2", with: { amount: "${item.amount}" }, output: { type: object, properties: { tax: { type: string, format: decimal, currency: EUR } }, required: [tax] } }'),
    many('refunds', '{ id: book, title: Pay it back, kind: action, action: book-refund, with: { order: "${item.order}", amount: "${item.amount}" }, on_failure: stop }'),
  )
  mia = await addPerson(program, 'Mia', { finance: ['operator'] })
  key = await addKey(program, 'finance', 'worker', { worker: { connection: 'shop', functions: ['getOrder', 'computeTax', 'getRefund', 'bookRefund'] } })
  await program.stop()
  await startRuntime()
  for (let i = 0; i < WORKERS; i++) worker()
  await until('all workers are there', async () => (await api('GET', 'workers')).workers.length === WORKERS)
}, 90_000)
afterAll(async () => {
  for (const one of [...workers, ...(runtime ? [runtime.process] : [])]) one.kill('SIGKILL')
  await Promise.all(workers.map((one) => one.exited))
  await runtime?.process.exited
  database?.stop()
  await t?.drop()
}, 30_000)

interface Noted {
  name: string
  what: string
  key: string
  attempt: number
  pid: number
}
let seen = 0
/** What the functions noted since the last test. */
const noted = (): Noted[] => readFileSync(join(folder, 'noted'), 'utf8').split('\n').filter(Boolean).slice(seen).map((line) => JSON.parse(line) as Noted)
const forget = (): void => void (seen += noted().length)
const refunds = (): string[] => readdirSync(folder).filter((name) => name.startsWith('refund-')).map((name) => readFileSync(join(folder, name), 'utf8'))

let batches = 0
/** So many runs with 50 orders each. */
async function begin(workflow: 'taxes' | 'refunds', runs: number, orders = 50): Promise<string[]> {
  return Promise.all(Array.from({ length: runs }, async () => {
    const batch = `b${batches++}`
    return (await api('POST', `workflows/${workflow}/runs`, { input: { batch, orders: Array.from({ length: orders }, (_, i) => ({ order: `${batch}-${i}`, amount: `${i + 1}.00` })) } })).runId as string
  }))
}
const stateOf = async (runId: string) => (await api('GET', `runs/${runId}`)) as { state: string; error: unknown }
const allDone = (runIds: string[], withinMs: number) => until('all runs are done', async () => {
  const states = await Promise.all(runIds.map(stateOf))
  const failed = states.find(({ state }) => state === 'failed')
  if (failed) throw new Error(JSON.stringify(failed.error))
  return states.every(({ state }) => state === 'done')
}, withinMs)
/** How often each call has begun. */
const begins = (calls: Noted[]): Map<string, number> => {
  const times = new Map<string, number>()
  for (const { name, key } of calls) times.set(`${name} ${key}`, (times.get(`${name} ${key}`) ?? 0) + 1)
  return times
}

test('20 workers and 1,000 calls at once: each is done once', async () => {
  const began = performance.now()
  const runs = await Promise.all([begin('taxes', 10), begin('refunds', 10)])
  await allDone(runs.flat(), 90_000)
  const calls = noted()
  console.log(`[load] 500 steps of code and 500 actions with their checks: ${((performance.now() - began) / 1_000).toFixed(1)} s with ${WORKERS} workers`)
  expect(calls).toHaveLength(1_000)
  expect(begins(calls).size).toBe(1_000)
  expect(new Set(calls.map(({ pid }) => pid)).size).toBe(WORKERS)
  expect(new Set(refunds()).size).toBe(500)
  forget()
}, 120_000)

test('5 of the 20 are killed while they work: no call is lost, and only a read that one of them had is done again', async () => {
  const runs = await Promise.all([begin('taxes', 10), begin('refunds', 10)])
  await until('they are in the middle of it', () => noted().length > 100)
  const killed = workers.splice(0, 5)
  const before = noted().length
  writeFileSync(join(folder, 'slow'), '')
  await until('each of the five has a read in hand', () => killed.every((one) => noted().slice(before).some(({ name, pid }) => name === 'computeTax' && pid === one.pid)))
  for (const one of killed) one.kill('SIGKILL')
  rmSync(join(folder, 'slow'))
  await allDone(runs.flat(), 120_000)
  const calls = noted()
  const byKilled = calls.filter(({ pid }) => killed.some((one) => one.pid === pid))
  const again = [...begins(calls)].filter(([, times]) => times > 1).map(([call]) => call)
  console.log(`[load] the 5 killed ones had begun ${byKilled.length} calls, and ${again.length} of all were begun again`)
  expect(begins(calls).size).toBe(1_000)
  expect(again.length).toBeGreaterThanOrEqual(killed.length)
  expect(again.every((call) => call.startsWith('computeTax ') && byKilled.some(({ name, key }) => call === `${name} ${key}`))).toBe(true)
  // and it knows that
  expect(again.every((call) => calls.some(({ name, key, attempt }) => attempt > 1 && call === `${name} ${key}`))).toBe(true)
  // each refund once, also those whose worker was gone before it could say so: the check found them
  expect(refunds()).toHaveLength(1_000)
  expect(new Set(refunds()).size).toBe(1_000)
  for (let i = 0; i < killed.length; i++) worker()
  forget()
}, 150_000)

test('the database is away for 25 seconds in the middle of 800 calls, and then one connection after the other breaks: each run ends well, and no refund is booked twice', async () => {
  const before = refunds().length
  const runs = (await Promise.all([begin('taxes', 8), begin('refunds', 8)])).flat()
  await until('they are in the middle of it', () => noted().length > 100)
  database.down()
  await Bun.sleep(25_000)
  database.up()
  await until('the workers have work again', () => noted().length > 500, 60_000)
  for (let i = 0; i < 100; i++) {
    await t.owner`select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid() order by random() limit 1`
    await Bun.sleep(40)
  }
  // the first question afterwards can still find a connection that is cut
  await until('the Runtime answers', () => api('GET', 'workers').then(() => true, () => false))
  await allDone(runs, 90_000)
  const calls = noted()
  // a calculation may be done again when its worker could not say that it lives
  expect([...begins(calls)].filter(([call, times]) => times > 1 && call.startsWith('bookRefund '))).toEqual([])
  expect(refunds()).toHaveLength(before + 400)
  expect(new Set(refunds()).size).toBe(before + 400)
  forget()
}, 240_000)

test('the Runtime starts again while 20 workers wait: all of them come back and work', async () => {
  runtime.process.kill('SIGTERM')
  expect(await runtime.process.exited).toBe(0)
  await Bun.sleep(3_000)
  const at = Date.now()
  await startRuntime()
  await until('all 20 are there again', async () => (await api('GET', 'workers')).workers.filter(({ seenAt }: { seenAt: string }) => Date.parse(seenAt) >= at).length === WORKERS, 40_000)
  await allDone(await begin('taxes', 2), 30_000)
  expect(begins(noted()).size).toBe(100)
  forget()
}, 90_000)

test('the Runtime is killed in the middle of 400 calls: it goes on where it was, and no refund is booked twice', async () => {
  const before = refunds().length
  const runs = await Promise.all([begin('taxes', 4), begin('refunds', 4)])
  await until('they are in the middle of it', () => noted().length > 100)
  runtime.process.kill('SIGKILL')
  await runtime.process.exited
  await Bun.sleep(1_000)
  await startRuntime()
  await allDone(runs.flat(), 120_000)
  const calls = noted()
  expect([...begins(calls)].filter(([call, times]) => times > 1 && call.startsWith('bookRefund '))).toEqual([])
  expect(refunds()).toHaveLength(before + 200)
  expect(new Set(refunds()).size).toBe(before + 200)
  forget()
}, 150_000)

test('a worker dies in the middle of an action: the check proves what became of it, and without a proof nobody claims to know it', async () => {
  const start = async (order: string) => (await api('POST', 'workflows/refunds/runs', { input: { batch: order, orders: [{ order, amount: '7.00' }] } })).runId as string
  const runs: string[] = []
  // after the booking, before it, and after one that the shop cannot be asked about. One after the other: a worker takes several calls at once, and they would die together
  for (const order of ['late-7', 'early-7', 'dark-7']) {
    runs.push(await start(order))
    await until(`${order} has begun`, () => noted().filter(({ name }) => name === 'bookRefund').length === runs.length)
  }
  await until('all have ended', async () => (await Promise.all(runs.map(stateOf))).every(({ state }) => state === 'done' || state === 'failed'), 90_000)
  expect((await Promise.all(runs.map(stateOf))).map(({ state }) => state)).toEqual(['done', 'failed', 'failed'])
  const ends = (await t.owner`select run_id, state from action_attempts where run_id in ${t.owner(runs)}`) as Array<{ run_id: string; state: string }>
  expect(runs.map((run) => ends.filter(({ run_id }) => run_id === run).map(({ state }) => state))).toEqual([['done'], ['failed'], ['unknown']])
  // no other worker did one of them again
  expect(noted().filter(({ name }) => name === 'bookRefund')).toHaveLength(3)
  expect(refunds().filter((order) => /^(late|early|dark)-/.test(order)).sort()).toEqual(['dark-7', 'late-7'])
  forget()
}, 120_000)

test('the key is taken back while functions run: every worker ends and says why, and with a new key the work goes on', async () => {
  const runs = await begin('taxes', 4)
  await until('they work', () => noted().length > 20)
  await t.owner`update access_keys set revoked_at = now(), revoked_by = 'test' where id = ${key.id}`
  const old = workers.splice(0)
  const codes = await Promise.all(old.map((one) => one.exited))
  // three of them had died with their function
  expect(codes.filter((code) => code === 1)).toHaveLength(WORKERS - 3)
  // whoever waited for work in that moment hears it in other words than whoever asked anew
  expect(old.filter((one) => /This access key (?:is not known here, or it|was taken back or) has ended\./.test(one.output()))).toHaveLength(WORKERS - 3)
  expect((await Promise.all(runs.map(stateOf))).some(({ state }) => state === 'failed')).toBe(false)
  const program = await t.start({ parts: () => [] }, t.settings(() => text.replace(`127.0.0.1:${port}`, '127.0.0.1:0')))
  key = await addKey(program, 'finance', 'worker', { worker: { connection: 'shop', functions: ['getOrder', 'computeTax', 'getRefund', 'bookRefund'] } })
  await program.stop()
  worker()
  await allDone(runs, 60_000)
  expect(begins(noted()).size).toBe(200)
  expect(existsSync(folder)).toBe(true)
}, 120_000)
