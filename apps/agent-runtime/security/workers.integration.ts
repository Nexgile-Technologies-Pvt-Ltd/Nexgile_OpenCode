/**
 * The door for action workers (P5 and D2 of docs/security/agents-threat-model.md): the key of a worker was taken from the customer's machine.
 * Whoever has it may answer for the functions that it names, and tries to get further: into the rest of the API, into the calls of others, and
 * to hold up the Runtime for everybody.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { ROLES } from '@nexgile/agent-runtime/store'
import { addTestRelease, addTestRun } from '@nexgile/agent-runtime/store/testing'
import { addKey, addPerson, call, type TestCaller } from '../src/__tests__/callers.ts'
import { madeUpChannels } from '../src/__tests__/made-up-channels.ts'
import { ROUTE_FIXTURES } from '../src/__tests__/route-fixtures.ts'
import { createInstallation, type TestInstallation, withFeatures } from '../src/__tests__/test-program.ts'
import { AREA_FEATURES } from '../src/features.ts'
import type { Program } from '../src/program.ts'
import { ROUTES } from '../src/routes/index.ts'

const TAX = { name: 'tax', version: '1', kind: 'read' as const }
const CONNECTIONS = `    connectionHosts: [127.0.0.1]
    connections:
      prices: { kind: worker }
`

let t: TestInstallation
let program: Program
let operator: TestCaller
/** The key that was taken. */
let stolen: TestCaller
/** Another worker of the same connection, with a key of its own. */
let honest: TestCaller
/** A worker of another area whose connection has the same name. */
let elsewhere: TestCaller
let releaseId: string

beforeAll(async () => {
  t = await createInstallation((text) => withFeatures(...AREA_FEATURES)(text).replace('  sales:\n', `${CONNECTIONS}  sales:\n${CONNECTIONS}`))
  program = await t.start({ channels: madeUpChannels() })
  operator = await addPerson(program, 'operator', { finance: [...ROLES] })
  const worker = { worker: { connection: 'prices', functions: ['tax'] } }
  stolen = await addKey(program, 'finance', 'worker', worker)
  honest = await addKey(program, 'finance', 'worker', worker)
  elsewhere = await addKey(program, 'sales', 'worker', worker)
  releaseId = await addTestRelease(program.runtime.store, 'finance')
}, 60_000)
afterAll(() => t?.drop())

const next = (by: TestCaller, more: Record<string, unknown> = {}) => call(program, by, 'POST', '/api/v1/worker/next', { worker: 'w', connection: 'prices', functions: [TAX], waitSeconds: 0, ...more })
const ask = async (): Promise<string> => {
  const runId = await addTestRun(program.runtime.store, 'finance', { releaseId })
  return program.runtime.workers.ask({ scope: { areaId: 'finance', runId }, question: 'step', step: 'tax', connection: 'prices', input: { amount: '100.00' }, outputSchema: null, endsWithRun: true, ...TAX }, { repeatKey: runId, timeoutMs: 60_000, beginWithinMs: null })
}
const ended = (id: string) => program.runtime.workers.wait('finance', id, 0)
const msOf = async (work: () => Promise<unknown>): Promise<number> => {
  const from = performance.now()
  await work()
  return performance.now() - from
}

test('P5 the key of a worker opens no other door: every other route refuses it, also when it writes its area or another one', async () => {
  let tried = 0
  for (const { id, method, who } of ROUTES) {
    if (who.kind === 'worker' || who.kind === 'anyone') continue
    const { path, body } = await ROUTE_FIXTURES[id]!.request(program, ROLES)
    for (const caller of [stolen, elsewhere]) {
      const { status } = await call(program, caller, method, path, body)
      expect([id, status]).toEqual([id, who.kind === 'signed_in' ? status : 403])
      expect([id, status >= 400]).toEqual([id, true])
    }
    tried++
  }
  expect(tried).toBeGreaterThan(50)
  // more than 500 routes, one after the other
}, 240_000)

test('P5 the ticket of another worker is worth nothing: not with another key of the same connection, not from another area, and not when it is changed', async () => {
  const id = await ask()
  const { ticket } = (await next(honest)).body.call as { ticket: string }
  const changed = [ticket.slice(0, -1) + (ticket.endsWith('A') ? 'B' : 'A'), `${ticket.slice(0, 36)}${'A'.repeat(22)}`, ticket.toUpperCase(), `${ticket}A`, `${ticket}%00`, `${ticket}/`, `..%2f${ticket}`]
  for (const [by, one] of [[stolen, ticket], [elsewhere, ticket], ...changed.map((one) => [honest, one] as const)] as Array<[TestCaller, string]>) {
    for (const [what, body] of [['alive', {}], ['result', { output: { tax: '0.00' } }]] as const) {
      const answer = await call(program, by, 'POST', `/api/v1/worker/calls/${one}/${what}`, body)
      // a refusal of the address, or the words for a call that is not the worker's own
      const isRefused = answer.status === 200 ? (answer.body.goOn ?? answer.body.taken) === false : answer.status >= 400 && answer.status < 500
      expect([one, what, isRefused, JSON.stringify(answer.body).includes('100.00')]).toEqual([one, what, true, false])
    }
  }
  expect(await ended(id)).toBeNull()
  // and the worker that has it goes on as if nothing had been
  expect((await call(program, honest, 'POST', `/api/v1/worker/calls/${ticket}/alive`, {})).body).toEqual({ goOn: true })
  expect((await call(program, honest, 'POST', `/api/v1/worker/calls/${ticket}/result`, { output: { tax: '20.00' } })).body).toEqual({ taken: true })
  expect(await ended(id)).toMatchObject({ state: 'done', output: { tax: '20.00' } })
})

test('D2 two thousand requests of a stolen key that wait at once: an honest worker gets the next call, and people are answered', async () => {
  const { hostname, port } = new URL(program.url)
  const said = JSON.stringify({ worker: 'many', connection: 'prices', functions: [{ ...TAX, version: 'nobody-asks-for-this' }], waitSeconds: 25 })
  const request = `POST /api/v1/worker/next HTTP/1.1\r\nhost: x\r\nauthorization: ${stolen.headers.authorization}\r\ncontent-type: application/json\r\ncontent-length: ${said.length}\r\n\r\n${said}`
  // a process of its own, whose end cuts all of them at the same moment
  const attacker = Bun.spawn([process.execPath, '-e', `for (let i = 0; i < 2000; i++) { const s = require('node:net').connect(${port}, '${hostname}'); s.on('error', () => {}); s.write(process.env.REQUEST) }`], { env: { REQUEST: request }, stdout: 'ignore', stderr: 'ignore' })
  // all of them wait: nobody has work for them
  const waiting = () => (Reflect.get(program.runtime.workers, 'polls') as Set<unknown>).size
  for (let left = 100; waiting() < 2_000 && left > 0; left--) await Bun.sleep(100)
  expect(waiting()).toBe(2_000)
  const id = await ask()
  const given = await msOf(async () => {
    const { ticket } = (await next(honest, { waitSeconds: 10 })).body.call as { ticket: string }
    await call(program, honest, 'POST', `/api/v1/worker/calls/${ticket}/alive`, {})
    await call(program, honest, 'POST', `/api/v1/worker/calls/${ticket}/result`, { output: { tax: '20.00' } })
  })
  const page = await msOf(() => call(program, operator, 'GET', '/api/v1/areas/finance/runs'))
  expect(await ended(id)).toMatchObject({ state: 'done' })
  expect(given).toBeLessThan(5_000)
  expect(page).toBeLessThan(2_000)
  attacker.kill('SIGKILL')
  await attacker.exited
  // the program lives on, and waits for nobody who is gone
  await Bun.sleep(1_000)
  expect(waiting()).toBe(0)
  expect((await next(honest)).body).toEqual({ call: null })
  expect((await call(program, operator, 'GET', '/health/ready')).status).toBe(200)
}, 60_000)

/** With 200 fields: 19 KB for one function. */
const WIDE = Object.fromEntries(Array.from({ length: 200 }, (_, at) => [`field_${at}`, { type: 'string', description: 'x'.repeat(50) }]))

test('D2 ever new names of workers, each with four megabytes of functions: the key gets no further, and nobody else waits', async () => {
  const large = Array.from({ length: 200 }, (_, at) => ({ ...TAX, version: String(at), input: { type: 'object', properties: WIDE } }))
  for (let at = 0; at < 60; at++) await next(stolen, { worker: `name-${at}`, functions: large })
  await holdsNobodyUp()
}, 60_000)

test('D2 the same with as much as one request takes, and other shapes each time: 20 lists of functions, and no more', async () => {
  const key = await addKey(program, 'finance', 'worker', { worker: { connection: 'prices', functions: ['tax'] } })
  const answers: number[] = []
  for (let at = 0; at < 60; at++) {
    const list = Array.from({ length: 48 }, (_, of) => ({ ...TAX, version: String(of), input: { type: 'object', properties: { ...WIDE, field_0: { type: 'string', description: `only ${at}` } } } }))
    const { status, body } = await next(key, { worker: `name-${at}`, functions: list })
    answers.push(status)
    if (status !== 200) expect([status, body.error.code, body.error.message]).toEqual([429, 'too_many', expect.stringMatching(/^The workers of this access key already offer 20 different lists of functions/)])
  }
  expect(answers.filter((status) => status === 200)).toHaveLength(20)
  await holdsNobodyUp()
}, 60_000)

/** What the key has written, how long a step looks for its function, how long a person waits, and whether a worker of somebody else comes in. */
async function holdsNobodyUp(): Promise<void> {
  const [{ size }] = (await t.owner`
    select (select coalesce(sum(length(functions::text)), 0) from workers)::float8 + (select coalesce(sum(length(input::text)), 0) from worker_offers)::float8 as size`) as [{ size: number }]
  expect(size).toBeLessThan(25_000_000)
  const asked = { scope: { areaId: 'finance', runId: 'x' }, connection: 'prices', input: {}, outputSchema: null }
  expect(await msOf(() => program.runtime.workers.isThere({ ...asked, ...TAX, version: '7' }))).toBeLessThan(200)
  expect(await msOf(() => call(program, operator, 'GET', '/api/v1/areas/finance/workers'))).toBeLessThan(500)
  expect((await next(honest)).status).toBe(200)
  expect(await program.runtime.workers.isThere({ ...asked, ...TAX })).toBeTrue()
}
