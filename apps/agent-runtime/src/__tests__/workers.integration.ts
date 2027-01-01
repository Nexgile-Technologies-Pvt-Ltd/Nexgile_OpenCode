/** Action workers and the API of a running program: their connection in the settings, their keys, and the three requests. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PROBE, started, until, type StartedWorker } from '@nexgile/adk/worker/__tests__'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { listConnections, listSecrets } from '@nexgile/agent-runtime/store'
import { addTestRun, addTestRelease } from '@nexgile/agent-runtime/store/testing'
import type { AskedCall, CallInput } from '@nexgile/agent-runtime/workers'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { ALL_ON } from './all-parts.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until as comesTrue } from './test-runs.ts'

const CONNECTIONS = `    connections:
      probe:
        kind: worker
        settings: { functions: { careless: { secrets: [table] }, about: { secrets: [bank, lost] } } }
        secrets: { table: { env: TABLE_KEY }, bank: { file: ./bank-key }, lost: { env: NOT_THERE } }
      other: { kind: worker }
      ledger: { kind: http, settings: { url: https://ledger.example.com, sign_in: none } }
`
const TABLE = 'made-up-key-of-the-table'
const FUNCTIONS = ['add', 'careless', 'about', 'waits']
const ADD = { name: 'add', version: '1', kind: 'read' as const }

let t: TestInstallation
let program: Program
let admin: TestCaller
let key: TestCaller
let releaseId: string
const workers: StartedWorker[] = []

beforeAll(async () => {
  t = await createInstallation((text) => text.replace('  sales:\n', `${CONNECTIONS}  sales:\n`))
  await writeFile(join(t.folder, 'bank-key'), 'made-up-key-of-the-bank\n')
  program = await start()
  admin = await addPerson(program, 'Ada', { finance: ['administrator'] })
  key = await addKey(program, 'finance', 'worker', { worker: { connection: 'probe', functions: FUNCTIONS } })
  releaseId = await addTestRelease(program.runtime.store, 'finance')
})
afterAll(async () => {
  for (const worker of workers) worker.kill('SIGKILL')
  await t.drop()
})

const start = (settings = t.settings()) => t.start({ parts: ({ workers: part }) => [part], env: { TABLE_KEY: TABLE } }, settings)
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString()
const next = (more: Record<string, unknown> = {}, by = key, at = program) => call(at, by, 'POST', '/api/v1/worker/next', { worker: 'w-1', connection: 'probe', functions: [ADD], waitSeconds: 0, ...more })
const alive = (ticket: string, by = key) => call(program, by, 'POST', `/api/v1/worker/calls/${ticket}/alive`, {})
const result = (ticket: string, body: unknown, by = key) => call(program, by, 'POST', `/api/v1/worker/calls/${ticket}/result`, body)
const ask = async (more: Partial<AskedCall & CallInput> = {}): Promise<string> => {
  const { repeatKey = 'key-1', timeoutMs = 60_000, beginWithinMs = null, ...rest } = more
  const scope = { areaId: 'finance', runId: await addTestRun(program.runtime.store, 'finance', { releaseId }) }
  return program.runtime.workers.ask({ scope, question: 'step', step: 'tax', connection: 'probe', input: { a: 2, b: 3 }, outputSchema: null, endsWithRun: true, ...ADD, ...rest }, { repeatKey, timeoutMs, beginWithinMs })
}
const done = (output: unknown) => ({ state: 'done' as const, output: output as never, at: expect.any(Date) as Date })
const ended = (id: string, withinMs = 0) => program.runtime.workers.wait('finance', id, withinMs)
/** A begun call, with its ticket. */
const begun = async (more: Parameters<typeof ask>[0] = {}): Promise<{ id: string; ticket: string }> => {
  const id = await ask(more)
  const { ticket } = (await next({ functions: [{ ...ADD, ...(more.kind ? { kind: more.kind } : {}) }] })).body.call
  expect((await alive(ticket)).body).toEqual({ goOn: true })
  return { id, ticket }
}

describe('the connection of a worker in the settings', () => {
  test('stands in the database with where its secrets are, and never with a secret', async () => {
    const { store } = program.runtime
    const [connections, secrets] = await store.inArea('finance', async (tx) => [await listConnections(tx), await listSecrets(tx)])
    expect(connections.find(({ name }) => name === 'probe')).toMatchObject({ kind: 'worker', settings: { functions: { careless: { secrets: ['table'] }, about: { secrets: ['bank', 'lost'] } } }, secret: null })
    expect(secrets.map(({ name, source }) => [name, source]).sort()).toEqual([['probe-bank', 'file'], ['probe-lost', 'environment'], ['probe-table', 'environment']])
    const kept = JSON.stringify([await t.owner`select * from connections`, await t.owner`select * from secrets`, t.lines])
    expect(kept).not.toContain('made-up-key')
    expect(t.lines.filter(({ event }) => event === 'connection_secret_missing')).toMatchObject([{ field: 'areas.finance.connections.probe.secrets.lost', why: 'The variable "NOT_THERE" is not set.' }])
    // what the page of the connections says of it
    const listed = (await call(program, admin, 'GET', '/api/v1/areas/finance/connections')).body
    expect(listed.connections.find(({ name }: { name: string }) => name === 'probe')).toEqual({
      name: 'probe', kind: 'worker', pausedAt: null, isOfPeople: false, secret: null,
      functionSecrets: [{ name: 'table', source: 'environment', kept: null, named: null }, { name: 'bank', source: 'file', kept: null, named: null }, { name: 'lost', source: 'environment', kept: null, named: null }],
      // what "connections" says of it besides
      ...(ALL_ON ? { from: 'file', system: null, test: false, usedBy: [], lastTest: null, waiting: 0 } : {}),
    })
    expect(listed.unused).toEqual([])
    // each function has its own, and where the file says that they lie, a page puts none
    const put = async (body: JsonObject) => (await call(program, admin, 'PUT', '/api/v1/areas/finance/connections/probe/secret', body)).status
    expect([await put({ value: 'x' }), await put({ parts: { bank: 'x' } }), await put({ parts: { strange: 'x' } })]).toEqual([400, 409, 400])
  })

  test('a secret that the settings do not name any more is gone at the next start, and a connection can have its name', async () => {
    const rows = async () => (await program.runtime.store.inArea('finance', (tx) => listSecrets(tx))).map(({ name }) => name).sort()
    const less = t.settings((text) => text.replace(', about: { secrets: [bank, lost] }', '').replace(', bank: { file: ./bank-key }, lost: { env: NOT_THERE }', '').replace('      ledger:', '      probe-bank:'))
    await (await start(less)).stop()
    expect(await rows()).toEqual(['probe-table'])
    await (await start(t.settings((text) => text.replace(CONNECTIONS, '')))).stop()
    expect(await rows()).toEqual([])
    await (await start()).stop()
    expect(await rows()).toEqual(['probe-bank', 'probe-lost', 'probe-table'])
  })
})

describe('the key of a worker', () => {
  const path = '/api/v1/areas/finance/access-keys'
  const worker = { connection: 'probe', functions: ['add', 'add', 'about'] }

  test('names a connection and functions, and stands so in the list and in the record', async () => {
    const made = await call(program, admin, 'POST', path, { name: 'prices', role: 'worker', worker, endsAt: inDays(30) })
    expect(made.status).toBe(201)
    const caller: TestCaller = { id: made.body.id, headers: { authorization: `Bearer ${made.body.key}` } }
    expect((await next({}, caller)).body).toEqual({ call: null })
    const what = { connection: 'probe', functions: ['add', 'about'] }
    const listed = (await call(program, admin, 'GET', path)).body.keys as Array<Record<string, unknown>>
    expect(listed.find(({ id }) => id === made.body.id)).toMatchObject({ role: 'worker', worker: what })
    const [event] = await t.owner`select details from area_events where type = 'key.created' and details->>'id' = ${made.body.id}`
    expect(event.details).toEqual({ id: made.body.id, name: 'prices', role: 'worker', worker: what, endsAt: expect.any(String) })
    expect((await call(program, admin, 'DELETE', `${path}/${made.body.id}`)).status).toBe(204)
    expect((await next({}, caller)).status).toBe(401)
  })

  test.each<[string, Record<string, unknown>, string]>([
    ['without what it may offer', { role: 'worker' }, 'worker'],
    ['another role with it', { role: 'operator', worker }, 'worker'],
    ['no function', { role: 'worker', worker: { connection: 'probe', functions: [] } }, 'worker.functions'],
    ['a connection that is not there', { role: 'worker', worker: { ...worker, connection: 'nothing' } }, 'worker.connection'],
    ['a connection of another kind', { role: 'worker', worker: { ...worker, connection: 'ledger' } }, 'worker.connection'],
  ])('is not made: %s', async (_, more, field) => {
    const { status, body } = await call(program, admin, 'POST', path, { name: 'x', endsAt: inDays(1), ...more })
    expect({ status, field: body.error.fields[0].field }).toEqual({ status: 400, field })
  })

  test('asks only for its connection and its functions', async () => {
    for (const [more, says] of [[{ connection: 'other' }, 'for the connection "probe", and not for "other"'], [{ functions: [ADD, { ...ADD, name: 'book' }] }, 'may not offer the function "book"']] as const) {
      const { status, body } = await next(more)
      expect({ status, message: body.error.message }).toEqual({ status: 403, message: expect.stringContaining(says) })
    }
    const operator = await addKey(program, 'finance', 'administrator')
    expect((await next({}, operator)).status).toBe(403)
    expect((await next({}, admin)).status).toBe(403)
  })
})

describe('the three requests', () => {
  test('give a call out, let it begin, and take its result', async () => {
    const id = await ask({ step: 'tax/1', repeatKey: 'key-7', timeoutMs: 1_500 })
    const { status, body } = await next()
    expect(status).toBe(200)
    expect(body).toEqual({ call: { ticket: expect.stringMatching(/^wkt_[0-9a-f]{32}[A-Za-z0-9_-]{22}$/), function: 'add', version: '1', kind: 'read', input: { a: 2, b: 3 }, secrets: {}, key: 'key-7', attempt: 1, timeoutSeconds: 1.5, run: expect.any(String), step: 'tax/1' } })
    expect((await alive(body.call.ticket)).body).toEqual({ goOn: true })
    expect((await result(body.call.ticket, { output: { sum: 5 } })).body).toEqual({ taken: true })
    expect((await result(body.call.ticket, { output: { sum: 5 } })).body).toEqual({ taken: true })
    expect(await ended(id)).toEqual(done({ sum: 5 }))
    expect((await alive(body.call.ticket)).body).toEqual({ goOn: false, why: 'too_late' })
    expect((await alive('wkt_unknown')).body).toEqual({ goOn: false, why: 'unknown' })
    expect((await result('wkt_unknown', { output: 1 })).body).toEqual({ taken: false, why: 'unknown' })
  })

  test('take everything that is JSON, and an output that cannot be kept does not hide that the function ran', async () => {
    const values = [null, 0, '', [], 'Größe 漢字 🧾 \u0000 \\ "', { ' ': { __proto__x: 1, constructor: [1.5e300] } }]
    for (const output of values) {
      const { id, ticket } = await begun()
      expect((await result(ticket, { output })).body).toEqual({ taken: true })
      expect(await ended(id)).toEqual(done(output))
    }
    // a hundred thousand lists in each other: refused or kept as nothing, and never an error of the Runtime
    const { id, ticket } = await begun()
    const deep = new Blob([`{"output":${'['.repeat(100_000)}${']'.repeat(100_000)}}`], { type: 'application/json' })
    const { status } = await call(program, key, 'POST', `/api/v1/worker/calls/${ticket}/result`, deep)
    expect([200, 400]).toContain(status)
    if (status === 200) expect(await ended(id)).toEqual(done(null))
    else expect((await result(ticket, { output: null })).body).toEqual({ taken: true })
  })

  test('take an error with its words, and without those that the database cannot keep', async () => {
    const { id, ticket } = await begun()
    expect((await result(ticket, { error: { code: 'no_table', message: 'a\u0000b\ud800', again: false } })).body).toEqual({ taken: true })
    expect(await ended(id)).toEqual({ state: 'failed', error: { code: 'no_table', message: 'a\uFFFDb\uFFFD', again: false, nothingHappened: false } })
    const action = await begun({ kind: 'action', question: 'attempt' })
    await result(action.ticket, { error: { code: 'failed', message: 'The line was cut' } })
    expect(await ended(action.id)).toEqual({ state: 'unknown', error: { code: 'failed', message: 'The line was cut', again: true, nothingHappened: false } })
  })

  test('a result of 9 MB goes through, and one that is larger is refused, and then the worker says so', async () => {
    const { id, ticket } = await begun()
    expect((await result(ticket, { output: 'x'.repeat(10_000_000) })).status).toBe(413)
    expect((await result(ticket, { error: { code: 'too_large', message: 'It is too large.', again: false } })).body).toEqual({ taken: true })
    expect(await ended(id)).toMatchObject({ state: 'failed', error: { code: 'too_large' } })
    const large = await begun()
    expect((await result(large.ticket, { output: 'x'.repeat(9_000_000) })).body).toEqual({ taken: true })
    expect(((await ended(large.id)) as { output: string }).output.length).toBe(9_000_000)
  })

  test.each<[string, Record<string, unknown>, string]>([
    ['no worker', { worker: '' }, 'worker'],
    ['a long name', { worker: 'x'.repeat(101) }, 'worker'],
    ['no functions', { functions: [] }, 'functions'],
    ['too many functions', { functions: Array.from({ length: 201 }, (_, i) => ({ ...ADD, version: String(i) })) }, 'functions'],
    ['the same function twice', { functions: [ADD, ADD] }, 'functions.1'],
    ['another kind', { functions: [{ ...ADD, kind: 'write' }] }, 'functions.0.kind'],
    ['a field that nobody knows', { functions: [{ ...ADD, colour: 'red' }] }, 'functions.0'],
    ['a shape that is none', { functions: [{ ...ADD, input: { type: 'string' } }] }, 'functions.0.input.type'],
    ['a longer wait', { waitSeconds: 26 }, 'waitSeconds'],
    ['a wait before now', { waitSeconds: -1 }, 'waitSeconds'],
  ])('refuse %s', async (_, more, field) => {
    const { status, body } = await next(more)
    expect(status).toBe(400)
    expect(body.error.fields[0].field).toContain(field)
  })

  test('take shapes of 64,000 bytes for one function, and of a million for all, and say which one is too large', async () => {
    const sizeOf = (value: unknown) => Buffer.byteLength(JSON.stringify(value))
    /** A shape of exactly so many bytes. The sign "ä" has two. */
    const shape = (bytes: number) => {
      const made = { type: 'object', properties: {} as Record<string, { type: string; description: string }> }
      while (sizeOf(made) < bytes - 500) made.properties[`field_${Object.keys(made.properties).length}`] = { type: 'string', description: 'ä'.repeat(200) }
      Object.values(made.properties)[0]!.description += 'x'.repeat(bytes - sizeOf(made))
      return made
    }
    const wide = (bytes: number) => ({ ...ADD, input: shape(bytes / 2), output: shape(bytes / 2) })
    expect((await next({ functions: [wide(64_000)] })).status).toBe(200)
    const { status, body } = await next({ functions: [{ ...ADD, version: '2' }, wide(64_002)] })
    expect([status, body.error.fields]).toEqual([400, [{ field: 'functions.1', message: 'has shapes of 64002 bytes, and at most 64000 go' }]])
    const all = await next({ functions: Array.from({ length: 16 }, (_, at) => ({ ...wide(64_000), version: `${at}` })) })
    expect([all.status, all.body.error.code]).toEqual([413, 'too_large'])
  })

  test('large answers wait for each other on their connection, and a wrong one gives its place back', async () => {
    const send = (ticket: string, body: string) => fetch(`${program.url}/api/v1/worker/calls/${ticket}/result`, { method: 'POST', headers: { ...key.headers, 'content-type': 'application/json' }, body }).then(({ status }) => status)
    const { ticket: first } = await begun()
    const long = 'x'.repeat(1_100_000)
    expect(new Set(await Promise.all(Array.from({ length: 20 }, () => send(first, `{"output":"${long}`))))).toEqual(new Set([400]))
    const calls = [first, ...(await Promise.all(Array.from({ length: 14 }, () => begun()))).map(({ ticket }) => ticket)]
    expect(await Promise.all(calls.map((ticket) => send(ticket, JSON.stringify({ output: long }))))).toEqual(calls.map(() => 200))
  })

  test('a key with 200 workers takes no other one, and says so in a way that a worker asks again', async () => {
    const full = await addKey(program, 'finance', 'worker', { worker: { connection: 'probe', functions: [ADD.name] } })
    for (let at = 0; at < 200; at++) expect((await next({ worker: `w-${at}` }, full)).status).toBe(200)
    const answer = await fetch(`${program.url}/api/v1/worker/next`, { method: 'POST', headers: { ...full.headers, 'content-type': 'application/json' }, body: JSON.stringify({ worker: 'late', connection: 'probe', functions: [ADD], waitSeconds: 0 }) })
    expect([answer.status, answer.headers.get('retry-after'), ((await answer.json()) as any).error]).toEqual([429, '30', { code: 'too_many', message: expect.stringMatching(/^This access key already has 200 workers that are there/), requestId: expect.any(String) }])
    // each of the 200 gets work, and so does a worker with another key
    const id = await ask()
    expect((await result((await next({ worker: 'w-0' }, full)).body.call.ticket, { output: { sum: 5 } }, full)).body).toEqual({ taken: true })
    expect(await ended(id)).toEqual(done({ sum: 5 }))
    expect((await next()).status).toBe(200)
  }, 60_000)

  test.each<[string, unknown]>([
    ['neither an output nor an error', {}],
    ['both', { output: 1, error: { code: 'x', message: '' } }],
    ['a code with a space', { error: { code: 'a b', message: '' } }],
    ['a message that is too long', { error: { code: 'x', message: 'ä'.repeat(2_001) } }],
    ['another field', { output: 1, also: 2 }],
    ['a call that comes back with an output', { output: 1, givenBack: true }],
    ['a call that does not come back', { givenBack: false }],
  ])('refuse %s as a result, and the call goes on', async (_, body) => {
    const { id, ticket } = await begun()
    expect((await result(ticket, body)).status).toBe(400)
    expect(await ended(id)).toBeNull()
    expect((await result(ticket, { error: { code: 'x', message: '🧾'.repeat(2_000) } })).body).toEqual({ taken: true })
  })

  test('a call that a worker gives back waits for another one', async () => {
    const { id, ticket } = await begun()
    expect((await result(ticket, { givenBack: true })).body).toEqual({ taken: true })
    expect(await ended(id)).toBeNull()
    const { call: again } = (await next()).body
    expect([again.attempt, again.ticket === ticket]).toEqual([2, false])
    expect((await result(ticket, { output: {} })).body).toEqual({ taken: false, why: 'too_late' })
  })
})

describe('a request that waits', () => {
  test('is answered as soon as there is a call, and after its time with nothing', async () => {
    const waiting = next({ waitSeconds: 25 })
    await Bun.sleep(300)
    const began = performance.now()
    await ask()
    const { ticket } = (await waiting).body.call
    expect(performance.now() - began).toBeLessThan(1_000)
    await alive(ticket)
    await result(ticket, { output: {} })
    const second = performance.now()
    expect((await next({ waitSeconds: 1 })).body).toEqual({ call: null })
    expect(performance.now() - second).toBeWithin(950, 3_000)
  })

  test('is over when the worker goes away: the next call waits for another one', async () => {
    const gone = new AbortController()
    const body = JSON.stringify({ worker: 'w-1', connection: 'probe', functions: [ADD], waitSeconds: 25 })
    const cut = fetch(`${program.url}/api/v1/worker/next`, { method: 'POST', headers: { ...key.headers, 'content-type': 'application/json' }, body, signal: gone.signal }).catch(() => 'cut')
    await Bun.sleep(300)
    gone.abort()
    expect(await cut).toBe('cut')
    await Bun.sleep(300)
    const id = await ask()
    await Bun.sleep(300)
    const [row] = await t.owner`select state from worker_calls where id = ${id}`
    expect(row.state).toBe('waiting')
    expect((await next()).body.call).not.toBeNull()
  })

  test('is answered at once when its program ends, and the call of an action gets its answer first', async () => {
    const second = await start()
    const waiting = next({ waitSeconds: 25 }, key, second)
    await Bun.sleep(300)
    const id = await second.runtime.workers.ask({ scope: { areaId: 'finance', runId: await addTestRun(second.runtime.store, 'finance', { releaseId }) }, question: 'attempt', step: 's', connection: 'probe', input: {}, outputSchema: null, endsWithRun: false, name: 'waits', version: '1', kind: 'action' }, { repeatKey: 'k', timeoutMs: 60_000, beginWithinMs: null })
    const { ticket } = (await next({ functions: [{ name: 'waits', version: '1', kind: 'action' }] })).body.call
    await alive(ticket)
    const answer = second.runtime.workers.wait('finance', id, 60_000)
    const began = performance.now()
    const stopped = second.stop()
    expect((await waiting).body).toEqual({ call: null })
    expect(performance.now() - began).toBeLessThan(2_000)
    // another program takes the result while the first one ends
    await Bun.sleep(300)
    await result(ticket, { output: { done: true } })
    expect(await answer).toEqual(done({ done: true }))
    await stopped
  }, 20_000)
})

describe('with the library', () => {
  test('a function gets its own secrets, and a call without a secret that is not there is not made', async () => {
    const all = await addKey(program, 'finance', 'worker', { worker: { connection: 'probe', functions: ['add', 'echo', 'about', 'careless', 'fails', 'refuses', 'wrong', 'large', 'waits', 'deaf', 'blocks', 'copies'] } })
    const worker = started([process.execPath, PROBE], { NEXGILE_RUNTIME: program.url, NEXGILE_ACCESS_KEY: all.headers.authorization!.slice(7) })
    workers.push(worker)
    const own = await ask({ name: 'careless', input: { fails: false } })
    const none = await ask({ name: 'add' })
    expect(await ended(own, 20_000)).toEqual(done({ names: 'table' }))
    expect(await ended(none, 20_000)).toEqual(done({ sum: 5 }))
    expect(worker.output()).toContain('the secrets are')
    expect(worker.output()).not.toContain(TABLE)
    const missing = await ended(await ask({ name: 'about', input: {} }), 20_000)
    expect(missing).toMatchObject({ state: 'failed', error: { code: 'no_secret', nothingHappened: true } })
    expect(JSON.stringify(missing)).not.toContain('made-up-key')

    // people see it, with what waits for another one
    await ask({ name: 'add', version: '9' })
    const operator = await addPerson(program, 'Otto', { finance: ['operator'] })
    const seen = (await call(program, operator, 'GET', '/api/v1/areas/finance/workers')).body
    const [shown] = seen.workers.filter(({ key: one }: { key: string }) => one === all.id)
    expect(shown).toMatchObject({ connection: 'probe', functions: expect.arrayContaining([{ name: 'add', version: '2', kind: 'read' }]) })
    expect(seen.waiting).toEqual([{ connection: 'probe', function: 'add', version: '9', kind: 'read', count: 1, since: expect.any(String) }])
    worker.kill('SIGTERM')
    await worker.exited
    await until(() => worker.output().includes('The worker has ended'))
  }, 40_000)
})

describe('two Runtimes whose clocks differ by ten minutes', () => {
  // the last tests: each one ends the program of the others
  const giveTwo = async (right: (before?: number) => Date): Promise<[string, string]> => {
    const ids: [string, string] = [await ask(), await ask()]
    for (const _ of ids) expect((await next()).body.call).not.toBeNull()
    await program.stop()
    await t.owner`update worker_calls set given_at = ${right()}, heard_at = ${right()} where id = ${ids[0]}`
    await t.owner`update worker_calls set given_at = ${right(60_000)}, heard_at = ${right(60_000)} where id = ${ids[1]}`
    await t.owner`update workers set seen_at = ${right()}`
    return ids
  }
  for (const [words, aheadMs] of [['ahead of', 600_000], ['behind', -600_000]] as const) {
    test(`this one is ${words} the database: what was just given stays with its worker, what nobody began goes back, and the workers are there`, async () => {
      const right = (before = 0) => new Date(Date.now() - aheadMs - before)
      const [fresh, old] = await giveTwo(right)
      program = await t.start({ parts: ({ workers: part }) => [part], env: { TABLE_KEY: TABLE }, sharedTime: async () => right() })
      const stateOf = async (id: string) => (await t.owner`select state from worker_calls where id = ${id}`)[0]!.state
      await comesTrue('it goes back', async () => (await stateOf(old)) === 'waiting', 10_000)
      expect(await stateOf(fresh)).toBe('given')
      expect((await program.runtime.workers.here('finance')).map(({ connection }) => connection)).toContain('probe')
    }, 20_000)
  }
})
