/**
 * Entries of the memory from before an area had kinds get one, through HTTP and with the part of the program that does it (REM-3, #2167): what it costs is
 * said before, who sees and does it, and what a model gets to read. The rules themselves: packages/agent-runtime/src/agent-memory/__tests__/old-kinds.integration.ts.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { fillMemory } from '@nexgile/agent-runtime/agent-memory'
import { listAreaEvents } from '@nexgile/agent-runtime/store'
import { startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { memoryLetters } from './proposing-letters.ts'
import { lettersIn } from './quality-world.ts'
import { createInstallation, quietSignInService, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
const OLD = `${AREA}/memory-old-kinds`
const model = startScriptedModel()
/** Without `memory` settings, as it was before there were kinds. */
const plain = (models: string) => (text: string): string => `${withFeatures('memory')(text)}models:\n  connections:\n    own: { kind: openai-compatible, address: "${model.url}", key: none }\n${models}`
const settings = (text: string): string => plain('  areas:\n    finance: { main: { connection: own, model: made-up, prices: { input: "1.00", output: "2.00" } } }\n')(text)
  .replace(/^( {4})timeZone: /gm, '$1memory: { kinds: { warranty: { words: [warranty], roles: [operator] } } }\n$1content: { places: { to_model: { email: hide } }, own: [{ name: Project, words: [Bluebird], then: refuse }] }\n$1timeZone: ')
const net = { fetch: ((url, init) => (String(url).startsWith(model.url) ? fetch(url, init) : quietSignInService(url, init))) as typeof quietSignInService }
let t: TestInstallation
let program: Program
const who = {} as Record<'ann' | 'eve' | 'bob' | 'grace', TestCaller>
/** What the model has read. */
const read: string[] = []

beforeAll(async () => {
  t = await createInstallation(settings)
  program = await t.start({ ...net, parts: (base) => [base.memoryHealth] })
  await lettersIn(program, memoryLetters())
  who.ann = await addPerson(program, 'Ann', { finance: ['operator'] })
  who.eve = await addPerson(program, 'Eve', { finance: ['auditor'] })
  who.bob = await addPerson(program, 'Bob', { finance: ['administrator', 'builder', 'approver', 'employee'] })
  who.grace = await addPerson(program, 'Grace', { sales: ['operator', 'auditor'] })
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await model.stop()
})
beforeEach(async () => {
  model.script = ({ system, asked }) => {
    expect(system).toStartWith('A company keeps short notes about its customers')
    read.push(...asked[0]!.split('\n'))
    return { says: asked[0]!.split('\n').map((line, at) => `${at + 1} ${line.includes('Pays') ? 'agreement' : line.includes('Wants') ? 'preference' : '-'}`).join('\n') }
  }
  model.calls = 0
  model.refuses = null
  read.length = 0
  await t.owner`delete from agent_memories`
  await t.owner`delete from agent_memory_kind_jobs`
})

const get = async (path = OLD, caller = who.ann) => (await call(program, caller, 'GET', path)).body
const send = async (body: object, caller = who.ann): Promise<any> => {
  const { status, body: said } = await call(program, caller, 'POST', OLD, body)
  return status >= 400 ? [status, said.error.reason ?? said.error.code] : said
}
/** As agents have kept them before the area had kinds. */
async function remember(value: string, texts: readonly string[]): Promise<void> {
  const { store, clock, content, settings: { encryptionKeys: keys } } = program.runtime
  await fillMemory({ store, clock, content, keys }, 'finance', texts.map((text) => ({ package: 'letters', agent: 'writer', about: { field: 'customer', value }, text, keepMs: 86_400_000 })))
  await t.owner`update agent_memory_state set kind = null, kind_by = null`
}
const over = (state = 'done') => until(`the work is ${state}`, async () => (await get()).job?.state === state)

test('what it costs is said before, and the kinds are there afterwards, once and for all', async () => {
  expect(await get()).toEqual({ entries: 0, mostUsd: null, why: null, job: null, isStopped: false, timeZone: 'Europe/Berlin' })
  expect(await send({ does: 'begin', mostUsd: 1 })).toEqual([409, 'none'])
  await remember('K-1', ['Pays within 45 days.', 'Wants letters on paper.', 'ok', 'Has 2 years of warranty.'])
  expect(await get()).toEqual({ entries: 4, mostUsd: '0.01', why: null, job: null, isStopped: false, timeZone: 'Europe/Berlin' })
  const begun = await send({ does: 'begin', mostUsd: 0.25 })
  expect(begun.job).toMatchObject({ number: 1, entries: 4, mostUsd: '0.25', by: { id: who.ann.id, name: 'Ann' } })
  await over()
  expect(await get()).toMatchObject({ entries: 0, mostUsd: null, job: { state: 'done', why: null, byWords: 1, byModel: 2, without: 1, endedAt: expect.any(String) } })
  const { usd } = (await get()).job
  expect([Number(usd) > 0, Number(usd) < 0.01, model.calls]).toEqual([true, true, 1])
  // what a word has said nobody pays for
  expect(read).toEqual(['1 Pays within 45 days.', '2 Wants letters on paper.', '3 ok'])
  const { all, none, kinds } = await get(`${AREA}/memory-kinds`)
  expect([all, none, Object.fromEntries(kinds.filter(({ entries }: { entries: number }) => entries > 0).map(({ kind, entries }: { kind: string; entries: number }) => [kind, entries]))]).toEqual([4, 1, { agreement: 1, preference: 1, warranty: 1 }])
  expect(await send({ does: 'begin', mostUsd: 1 })).toEqual([409, 'none'])
  expect(await send({ does: 'stop' })).toEqual([409, 'not_waiting'])
  expect(await send({ does: 'go_on', mostUsd: 1 })).toEqual([409, 'not_waiting'])

  const events = (await program.runtime.store.inArea('finance', (tx) => listAreaEvents(tx))).filter(({ type }) => type.startsWith('memory.kinds'))
  expect(events.map(({ type, actor }) => [type, actor.kind]).reverse()).toEqual([['memory.kinds_begun', 'person'], ['memory.kinds_given', 'system']])
  // the record and the log say how many, and never what stands in them
  for (const text of ['letters on', 'Pays']) expect(JSON.stringify([events, t.lines])).not.toContain(text)
  // and the list of what was done has one line of the Runtime itself
  expect((await get(`${AREA}/memory-calls`)).calls).toMatchObject([{ by: 'runtime', did: 'changed', why: 'kinds', count: 3 }])
})

test('what the area hides from models is hidden from this one, and what it keeps back altogether is left without a kind', async () => {
  await remember('K-2', ['Wants mails to anna@example.test.', 'Works on Bluebird.', 'Pays at once.'])
  await send({ does: 'begin', mostUsd: 1 })
  await over()
  expect(read.join('\n')).toContain('Pays at once.')
  expect(read.join('\n')).not.toContain('anna@example.test')
  expect(read.join('\n')).not.toContain('Bluebird')
  expect((await get()).job).toMatchObject({ byModel: 2, without: 1 })
})

test('it waits for a person when the model does not answer, and is ended or goes on as they say', async () => {
  await remember('K-3', ['Pays within 45 days.', 'Has 2 years of warranty.'])
  model.refuses = 500
  await send({ does: 'begin', mostUsd: 1 })
  // the same call is made a few times before the work rests, which takes some seconds
  await until('it rests', async () => (await get()).job?.restsUntil !== null)
  const { state, restsUntil } = (await get()).job
  expect([state, Date.parse(restsUntil) - program.runtime.clock.now().getTime() > 50_000]).toEqual(['open', true])
  expect((await send({ does: 'stop' })).job).toMatchObject({ state: 'stopped', restsUntil: null })
  await t.owner`update agent_memory_state set kind = null, kind_by = null where kind_by is distinct from 'person'`
  model.refuses = 400
  // a text that no vendor takes is no reason to wait: only this one stays without a kind
  await send({ does: 'begin', mostUsd: 0 })
  await over()
  expect(await get()).toMatchObject({ entries: 1, mostUsd: '0.01', job: { byWords: 1, byModel: 0, without: 0, usd: '0' } })
  await t.owner`update agent_memory_kind_jobs set state = 'paused', why = 'away', ended_at = null, most_usd = 0.5, usd = 0.02, step = 'ask'`
  expect(await get()).toMatchObject({ entries: 1, mostUsd: '0.01', job: { state: 'paused', why: 'away' } })
  expect(await send({ does: 'begin', mostUsd: 1 })).toEqual([409, 'under_way'])
  expect(await send({ does: 'go_on', mostUsd: 0.01 })).toEqual([409, 'too_little'])
  model.refuses = null
  expect((await send({ does: 'go_on', mostUsd: 0.5 })).job.state).toMatch(/^(open|done)$/)
  await over()
  expect((await get()).job).toMatchObject({ byWords: 1, byModel: 1 })
  await remember('K-4', ['Wants no calls.'])
  await t.owner`update agent_memory_kind_jobs set state = 'paused', why = 'no_money', ended_at = null`
  expect(await send({ does: 'go_on', mostUsd: 0.5 })).toEqual([409, 'too_little'])
  expect((await send({ does: 'stop' })).job).toMatchObject({ state: 'stopped', why: null, endedAt: expect.any(String) })
  expect((await get()).entries).toBeGreaterThan(0)
}, 60_000)

test('while somebody has stopped the area nothing is asked, and it says that it waits for this', async () => {
  await remember('K-6', ['Wants no calls.'])
  const STOPS = `${AREA}/stops`
  const { stop } = (await call(program, who.ann, 'POST', STOPS, { covers: 'area', form: 'pause', reason: 'A test' })).body
  expect(await get()).toMatchObject({ entries: 1, isStopped: true })
  expect((await send({ does: 'begin', mostUsd: 1 })).job.state).toBe('open')
  await call(program, who.ann, 'POST', `${AREA}/memory-health/look`)
  await Bun.sleep(300)
  expect(await get()).toMatchObject({ entries: 1, isStopped: true, job: { state: 'open', byModel: 0 } })
  expect(await get(`${AREA}/memory-health`)).toMatchObject({ isStopped: true, isLooking: false, lookedAt: null })
  expect(model.calls).toBe(0)
  expect((await call(program, who.ann, 'DELETE', `${STOPS}/${stop.stopId}`, { reason: 'The test is over' })).status).toBeLessThan(300)
  expect(await get()).toMatchObject({ isStopped: false })
  expect(await get(`${AREA}/memory-health`)).toMatchObject({ isStopped: false })
  await send({ does: 'stop' })
})

test('who sees and does what, and never from another area', async () => {
  await remember('K-5', ['Wants no calls.'])
  expect((await get(OLD, who.eve)).entries).toBe(1)
  for (const caller of [who.eve, who.bob]) for (const body of [{ does: 'begin', mostUsd: 1 }, { does: 'go_on', mostUsd: 1 }, { does: 'stop' }]) expect(await send(body, caller)).toEqual([403, 'forbidden'])
  expect((await call(program, who.bob, 'GET', OLD)).status).toBe(403)
  expect((await call(program, who.grace, 'GET', OLD)).status).toBe(404)
  expect((await call(program, who.grace, 'POST', OLD, { does: 'begin', mostUsd: 1 })).status).toBe(404)
  expect((await call(program, { id: '', headers: {} }, 'GET', OLD)).status).toBe(401)
  expect((await call(program, who.grace, 'GET', '/api/v1/areas/sales/memory-old-kinds')).body).toMatchObject({ entries: 0, job: null })
  // a program reads the numbers and begins nothing
  const key = await addKey(program, 'finance', 'operator')
  expect((await call(program, key, 'GET', OLD)).status).toBe(200)
  expect((await call(program, key, 'POST', OLD, { does: 'begin', mostUsd: 1 })).status).toBe(403)
  expect(model.calls).toBe(0)
})

test.each([[{}], [{ does: 'begin' }], [{ does: 'begin', mostUsd: -1 }], [{ does: 'begin', mostUsd: 1_001 }], [{ does: 'begin', mostUsd: '1' }], [{ does: 'stop', mostUsd: 1 }], [{ does: 'burn' }], [{ does: 'begin', mostUsd: 1, why: 'x' }]])('%j is refused', async (body) => {
  expect((await call(program, who.ann, 'POST', OLD, body)).status).toBe(400)
})

test('two people press at the same time: one of them begins it', async () => {
  await remember('K-6', Array.from({ length: 30 }, (_, at) => `Wants ${at} letters.`))
  const both = await Promise.all([1, 2].map((usd) => send({ does: 'begin', mostUsd: usd })))
  expect(both.filter(Array.isArray)).toEqual([[409, expect.stringMatching(/^(under_way|none)$/)]])
  await over()
  expect(model.calls).toBe(2)
})

test('an area without a model, or with one that has no price, says so; one without the part has none of it', async () => {
  for (const [models, why] of [['  areas: {}\n', 'no_model'], ['  areas:\n    finance: { main: { connection: own, model: made-up } }\n', 'no_price']] as const) {
    const other = await createInstallation(plain(models))
    try {
      const quiet = await other.start({ ...net, parts: (base) => [base.memoryHealth] })
      const ann = await addPerson(quiet, 'Ann', { finance: ['operator'] })
      const { store, clock, content, settings: { encryptionKeys: keys } } = quiet.runtime
      await fillMemory({ store, clock, content, keys }, 'finance', [{ package: 'letters', agent: 'writer', about: null, text: 'Wants no calls.', keepMs: 86_400_000 }])
      expect((await call(quiet, ann, 'GET', OLD)).body).toMatchObject({ entries: 1, mostUsd: null, why })
      expect((await call(quiet, ann, 'POST', OLD, { does: 'begin', mostUsd: 1 })).status).toBe(200)
      await until('it waits', async () => (await call(quiet, ann, 'GET', OLD)).body.job?.why === why)
    } finally {
      await other.drop()
    }
  }
  const without = await createInstallation(withFeatures('runs'), undefined, { off: ['memory'] })
  try {
    const quiet = await without.start({ parts: (base) => [base.memoryHealth] })
    const ann = await addPerson(quiet, 'Ann', { finance: ['operator'] })
    expect((await call(quiet, ann, 'GET', OLD)).status).toBe(404)
    expect((await call(quiet, ann, 'POST', OLD, { does: 'begin', mostUsd: 1 })).status).toBe(404)
  } finally {
    await without.drop()
  }
}, 60_000)
