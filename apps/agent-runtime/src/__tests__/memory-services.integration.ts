/**
 * Where the memory of an area is kept, through HTTP and with the parts of the program at work (#2083): who may connect a memory service of another
 * company, what has to be right before a text leaves, and what everybody sees as long as it is so. What the service itself can do wrong:
 * packages/agent-runtime/src/agent-memory/service/__tests__.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { fillMemory, MEMORY_SERVICES } from '@nexgile/agent-runtime/agent-memory'
import { madeUpMem0 } from '@nexgile/agent-runtime/testing'
import { main } from '../main.ts'
import type { Program } from '../program.ts'
import { readSettings } from '../settings.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { SOUND } from './sound-settings.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

const PATH = '/api/v1/areas/finance/memory-service'
const SETTING = '/api/v1/areas/finance/settings/memoryServices.mem0'
const DAY = 86_400_000
let t: TestInstallation
let program: Program
let made: ReturnType<typeof madeUpMem0>
let ann: TestCaller
let olga: TestCaller
let adam: TestCaller
let ada: TestCaller
let eve: TestCaller

const IN_FILE = (text: string): string => withFeatures('memory', 'settings')(text).replace(/^( {2}finance:\n)/m, '$1    connectionHosts: [127.0.0.1]\n')
const PARTS: NonNullable<Parameters<TestInstallation['start']>[0]>['parts'] = ({ memoryServices, areaSettingsPart }) => [areaSettingsPart, memoryServices]
beforeAll(async () => {
  made = madeUpMem0({ keys: { 'm0-first': 'first', 'm0-again': 'first', 'm0-other': 'other' } })
  await made.service.open()
  t = await createInstallation(IN_FILE)
  program = await t.start({ parts: PARTS, fetch: undefined })
  ann = await addPerson(program, 'Ann', { finance: ['operator'] })
  olga = await addPerson(program, 'Olga', { finance: ['auditor'] })
  adam = await addPerson(program, 'Adam', { finance: ['administrator', 'operator'] })
  ada = await addPerson(program, 'Ada', { finance: ['administrator', 'operator'] })
  eve = await addPerson(program, 'Eve', { sales: ['administrator', 'operator'] })
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await made?.service.close()
})

const at = async (caller = ann, running = program) => (await call(running, caller, 'GET', PATH)).body
const keep = (texts: string[], value = 'C-1', running = program) => {
  const { store, clock, content, settings } = running.runtime
  return fillMemory({ store, clock, content, keys: settings.encryptionKeys }, 'finance', texts.map((text) => ({ package: 'refund', agent: 'helper', about: { field: 'customer_id', value }, text, keepMs: 90 * DAY })))
}
const body = (more: Record<string, unknown> = {}) => ({ address: made.service.url, key: { value: 'm0-first' }, textsLeaveTheNetwork: true, replaces: null, reason: 'The group has a contract with them.', ...more })
const connect = (caller = adam, more: Record<string, unknown> = {}, running = program) => call(running, caller, 'PUT', `${PATH}/mem0`, body(more))
const back = async (caller = adam, running = program) => call(running, caller, 'POST', `${SETTING}/back`, { to: 0, replaces: (await at(ann, running)).offers[0].change, reason: 'The contract has ended.' })
async function until<T>(ask: () => Promise<T>, is: (value: T) => boolean, withinMs = 15_000): Promise<T> {
  for (const last = Date.now() + withinMs; ; await Bun.sleep(50)) {
    const value = await ask()
    if (is(value)) return value
    if (Date.now() > last) throw new Error(`It did not become so: ${JSON.stringify(value)}`)
  }
}
const inState = (state: string | null, running = program) => until(() => at(ann, running), ({ service }) => (service?.state ?? null) === state)
const eventsOf = async (type: string) => ((await t.owner`select actor_id as by, details from area_events where area_id = 'finance' and type = ${type} order by number`) as Array<{ by: string | null; details: Record<string, unknown> }>)
/** Nothing of a service, and nothing remembered. */
async function clean(running = program): Promise<void> {
  made.service.fault = 'none'
  Object.assign(made.does, { showsLateMs: 0, deletesLateMs: 0, changes: null, joins: false })
  if ((await at(ann, running)).service?.state !== undefined) {
    if ((await at(ann, running)).service.state !== 'leaving') expect((await back(adam, running)).status).toBe(200)
    await inState(null, running)
  }
  await t.owner`delete from agent_memories where area_id = 'finance'`
}

describe('connecting one', () => {
  beforeEach(() => clean(), 30_000)

  test('an administrator says yes with a reason, the entries go there, and everybody who looks after the memory sees since when, who and why', async () => {
    await keep(['Has a dog.', 'Pays with an invoice.'])
    const others = Object.keys(MEMORY_SERVICES).filter((id) => id !== 'mem0')
    expect(await at()).toMatchObject({ entries: 2, service: null, offers: [{ id: 'mem0', title: 'Mem0', address: 'https://api.mem0.ai' }, ...others.map((id) => ({ id }))], others: [], waits: null, canChange: true, timeZone: 'Europe/Berlin' })
    expect(await connect()).toMatchObject({ status: 200, body: { state: 'connected', foundAfterMs: expect.any(Number) } })
    const now = await inState('used')
    expect(now).toMatchObject({
      entries: 2,
      service: {
        id: 'mem0', title: 'Mem0', address: made.service.url, state: 'used', counts: { there: 2, waiting: 0, kept: 0, changed: 0, deleting: 0 }, key: 'kept', keyGivenAt: expect.any(String), away: null, isBroken: false,
        change: { by: { id: adam.id, name: 'Adam' }, approvedBy: null, reason: 'The group has a contract with them.' },
      },
    })
    expect(await at(olga)).toEqual(now)
    expect(made.shown().map(({ memory }) => memory).toSorted()).toEqual(['Has a dog.', 'Pays with an invoice.'])
    expect((await eventsOf('setting.changed')).at(-1)).toMatchObject({ by: adam.id, details: { name: 'memoryServices.mem0', reason: 'The group has a contract with them.' } })
    expect((await eventsOf('memory.moved')).at(-1)!.details).toEqual({ service: 'mem0', entries: 2, there: 2, stays: 0, differs: 0 })
    // the key is in no answer, no event and no line of the log
    expect(JSON.stringify([now, await t.owner`select details from area_events`, await t.owner`select value from area_settings`, await t.owner`select * from secrets`, t.lines])).not.toContain('m0-first')
  }, 40_000)

  test.each([
    ['without a yes', { textsLeaveTheNetwork: false }, 400, 'textsLeaveTheNetwork'],
    ['without a reason', { reason: ' ' }, 400, 'reason'],
    ['with an empty key', { key: { value: ' ' } }, 400, 'key'],
    ['with a wrong key', { key: { value: 'm0-wrong' } }, 400, 'key'],
    ['with a place that this Runtime cannot read', { key: { vault: 'agents/mem0#key' } }, 400, 'key'],
    ['with an address in the network of the Runtime', { address: 'https://10.0.0.7' }, 400, 'value.address'],
    ['with an address without encryption', { address: 'http://memory.example' }, 400, 'value.address'],
    ['with something else at the address', { address: 'http://127.0.0.1:1' }, 400, 'address'],
  ])('not %s: nothing leaves, and nothing is saved', async (_how, more, status, field) => {
    await keep(['Has a dog.'])
    const answer = await connect(adam, more)
    expect([answer.status, answer.body.error.fields?.[0]?.field]).toEqual([status, field])
    expect([(await at()).service, made.memories.size]).toEqual([null, 0])
  })

  test('one that changes the text of the trial is not connected, and nothing of the trial stays there', async () => {
    made.does.changes = (text) => `The user said: ${text}`
    expect((await connect()).body.error).toMatchObject({ reason: 'changes', fields: [{ field: 'address', message: 'It makes another text out of what it is given.' }] })
    expect([(await at()).service, made.memories.size]).toEqual([null, 0])
  })

  test('nobody else may, and whoever is of another area hears that there is none', async () => {
    for (const caller of [ann, olga]) expect((await connect(caller)).status).toBe(403)
    expect((await connect(eve)).status).toBe(404)
    expect((await call(program, eve, 'GET', PATH)).status).toBe(404)
    expect((await call(program, adam, 'PUT', `${PATH}/zep`, body())).status).toBe(404)
  })

  test('two administrators at once: one of them connects it, and the entries go there once', async () => {
    await keep(['Has a dog.'])
    const answers = await Promise.all([connect(adam), connect(ada)])
    expect(answers.map(({ status }) => status).toSorted()).toEqual([200, 409])
    await inState('used')
    expect(made.memories.size).toBe(1)
  }, 40_000)

  test('it stays where it is: another address needs the way back first', async () => {
    await connect()
    await inState('used')
    const { offers } = await at()
    const answer = await connect(adam, { address: `${made.service.url}/other`, replaces: offers[0].change })
    expect([answer.status, answer.body.error.reason]).toEqual([409, 'in_use'])
  }, 40_000)
})

describe('as long as it is used', () => {
  beforeEach(async () => {
    await clean()
    await keep(['Has a dog.', 'Pays with an invoice.'])
    expect((await connect()).status).toBe(200)
    await inState('used')
  }, 40_000)

  test('people find entries by a question that the service compares, and by words when it does not answer', async () => {
    const find = async () => (await call(program, ann, 'GET', '/api/v1/areas/finance/memory-found?search=invoice')).body
    expect([(await find()).without, (await find()).entries.map(({ text }: { text: string }) => text)]).toEqual([null, ['Pays with an invoice.']])
    made.service.fault = { status: 503 }
    const words = await find()
    expect([words.without, words.entries.map(({ text }: { text: string }) => text)]).toEqual(['service_away', ['Pays with an invoice.']])
  })

  test('"forget this person" deletes there too, and is over when the service shows nothing any more', async () => {
    await keep(['Has moved.'], 'C-2')
    await until(async () => made.shown().length, (count) => count === 3)
    const { memories } = (await call(program, ann, 'GET', '/api/v1/areas/finance/memory?search=C-1')).body
    const begun = await call(program, ann, 'POST', `/api/v1/areas/finance/memory/${memories[0].id}/delete-subject`, { reason: 'They asked for it.' })
    expect(begun.body).toMatchObject({ entries: 2, held: 0 })
    await until(async () => (await eventsOf('memory.deleted_there')).at(-1)?.details, (details) => details?.entries === 2)
    expect(made.shown().map(({ memory }) => memory)).toEqual(['Has moved.'])
  }, 40_000)

  test('another key has to open the same account', async () => {
    const give = (value: string, caller = adam) => call(program, caller, 'PUT', '/api/v1/areas/finance/memory-service-key', { value })
    expect((await give('m0-other')).body.error).toMatchObject({ reason: 'other_account', fields: [{ field: 'key' }] })
    expect((await give('m0-wrong')).body.error.reason).toBe('key')
    expect((await give('m0-again', ann)).status).toBe(403)
    expect((await give('m0-again')).status).toBe(200)
    const asked = made.service.asked.length
    await keep(['Has a cat.'])
    program.runtime.memoryServices.ring('finance')
    await until(async () => made.shown().length, (count) => count === 3)
    expect(new Set(made.service.asked.slice(asked).map(({ headers }) => headers.authorization))).toEqual(new Set(['Token m0-again']))
    expect(JSON.stringify(await eventsOf('memory.service_key_stored'))).not.toContain('m0-')
  }, 40_000)

  test('what somebody deletes there is on the list, and an administrator decides', async () => {
    const [gone] = made.shown().filter(({ memory }) => memory === 'Has a dog.')
    made.memories.delete(gone!.id)
    // the weekly look comes for it, or an agent that reads
    await t.owner`update memory_outside set seen_at = now() - interval '8 days' where area_id = 'finance'`
    program.runtime.memoryServices.ring('finance')
    const list = async (caller = ann) => (await call(program, caller, 'GET', `${PATH}-differences`)).body
    const { entries } = await until(() => list(), (found) => found.entries.length === 1)
    expect(entries).toEqual([expect.objectContaining({ text: 'Has a dog.', is: 'deleted', about: { field: 'customer_id', is: 'plain', value: 'C-1' } })])
    expect((await at(olga)).service.counts).toMatchObject({ there: 1, changed: 1 })
    const settle = (caller: TestCaller, how: string) => call(program, caller, 'POST', `${PATH}-differences/settle`, { entries: entries.map(({ id, number }: { id: string; number: number }) => ({ memory: id, number })), how, reason: 'It was a mistake.' })
    expect((await settle(ann, 'write')).status).toBe(403)
    expect((await settle(adam, 'write')).body).toEqual({ done: 1, held: 0 })
    await until(async () => made.shown().length, (count) => count === 2)
    expect([(await list()).entries, (await eventsOf('memory.sent_again')).at(-1)!.details]).toEqual([[], { service: 'mem0', entries: 1, reason: 'It was a mistake.' }])
  }, 40_000)

  test('the way back: agents read from the database at once, the service deletes everything, and the key goes', async () => {
    expect((await back(ann)).status).toBe(403)
    expect((await back()).status).toBe(200)
    const { service, last } = await inState(null)
    expect([service, last]).toEqual([null, { title: 'Mem0', overAt: expect.any(String), deleted: 2, left: null }])
    expect([made.memories.size, (await at()).entries]).toEqual([0, 2])
    expect((await eventsOf('memory.service_key_removed')).length).toBeGreaterThan(0)
    expect((await t.owner`select count(*)::int as count from secrets where area_id = 'finance' and name like 'memory%'`)[0].count).toBe(0)
  }, 40_000)

  test('one that is away when somebody brings the memory back stays so on the page, with everything that is to go there', async () => {
    made.service.fault = { status: 503 }
    await keep(['Has a cat.'], 'C-2')
    program.runtime.memoryServices.ring('finance')
    const { away } = (await until(at, ({ service }) => service?.away !== null)).service
    expect((await back()).status).toBe(200)
    for (const last = Date.now() + 1_000; Date.now() < last; await Bun.sleep(50)) expect((await at()).service).toMatchObject({ state: 'leaving', away: { since: away.since }, counts: { deleting: 3 } })
    // the answer to the last one was a failure, and nobody knows whether the service has it: so it counts
    expect(await call(program, adam, 'POST', '/api/v1/areas/finance/memory-service-give-up', { reason: 'The company is gone.' })).toMatchObject({ status: 200, body: { left: 3 } })
    expect(await at()).toMatchObject({ service: null, last: { left: 3 } })
    made.memories.clear()
  })

  test('"settings write" leaves it with the Console, because no file can say yes to it', async () => {
    const path = join(t.folder, 'to-write.yaml')
    writeFileSync(path, IN_FILE(SOUND))
    const [out, err] = [[] as string[], [] as string[]]
    expect(await main(['settings', 'write', '--settings', path], { out: (line) => out.push(line), err: (line) => err.push(line) }, t.env)).toBe(0)
    expect(err.join('\n')).toContain('finance: memoryServices.mem0 stays with the Console, because the settings file cannot say it.')
    expect(`${out.join('\n')}\n`).toBe(IN_FILE(SOUND))
    // and a file that tries is refused
    writeFileSync(path, IN_FILE(SOUND).replace('    features:', `    memoryServices: { mem0: { address: '${made.service.url}', key: stored, textsLeaveTheNetwork: true } }\n    features:`))
    expect(() => readSettings(path, t.env)).toThrow(/memoryServices/)
  })

  test('a service that does not let go is given up, with a reason, and what stays there is said', async () => {
    made.service.fault = { status: 401 }
    const giveUp = (caller = adam) => call(program, caller, 'POST', `${PATH}-give-up`, { reason: 'The company behind it is gone.' })
    expect((await giveUp()).status).toBe(409)
    await back()
    await until(() => at(), ({ service }) => service?.away !== null)
    expect((await at()).service.away).toEqual({ since: expect.any(String), why: 'It does not take the key (401).' })
    expect((await giveUp(ann)).status).toBe(403)
    expect((await giveUp()).body).toEqual({ left: 2, conversations: 0 })
    expect((await at()).last).toMatchObject({ deleted: 0, left: 2 })
    made.memories.clear()
  }, 40_000)
})

test('where the settings file asks for two, another administrator agrees first, and then somebody gives the key', async () => {
  await clean()
  await program.stop()
  program = await t.start({ parts: PARTS, fetch: undefined }, t.settings((text) => text.replace(/^( {2}finance:\n)/m, '$1    twoPeople: [memoryServices]\n')))
  await keep(['Has a dog.'])
  expect((await connect()).body).toEqual({ state: 'waits', foundAfterMs: null })
  expect(await at()).toMatchObject({ service: null, waits: { by: { id: adam.id, name: 'Adam' }, service: 'mem0' } })
  const { proposals } = (await call(program, ada, 'GET', '/api/v1/areas/finance/settings/proposals')).body
  const [{ id, digest }] = proposals
  expect((await call(program, adam, 'POST', `/api/v1/areas/finance/settings/proposals/${id}/approve`, { digest })).status).toBe(403)
  expect((await call(program, ada, 'POST', `/api/v1/areas/finance/settings/proposals/${id}/approve`, { digest })).status).toBe(200)
  const waits = await until(() => at(), ({ service }) => service !== null && service.away !== null)
  expect(waits.service).toMatchObject({ state: 'moving', key: 'missing', change: { by: { id: adam.id }, approvedBy: { id: ada.id } }, away: { why: 'Nobody has given its key yet.' } })
  expect((await call(program, ada, 'PUT', '/api/v1/areas/finance/memory-service-key', { value: 'm0-first' })).status).toBe(200)
  await inState('used')
  expect(made.shown().map(({ memory }) => memory)).toEqual(['Has a dog.'])
}, 60_000)
