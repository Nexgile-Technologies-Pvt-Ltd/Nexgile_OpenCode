/**
 * What is wrong in the memory of an area, through HTTP and with the part of the program that looks for it (REM-3, #2167): the numbers, the list, each repair,
 * who sees and does it, and a model that says what the words do not. The rules themselves: packages/agent-runtime/src/agent-memory/__tests__/health.integration.ts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { fillMemory } from '@nexgile/agent-runtime/agent-memory'
import { deactivatePerson, listAreaEvents } from '@nexgile/agent-runtime/store'
import { startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { memoryLetters } from './proposing-letters.ts'
import { lettersIn } from './quality-world.ts'
import { createInstallation, quietSignInService, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
const model = startScriptedModel()
const settingsWith = (health: string, features = 'memory') => (text: string): string =>
  `${withFeatures(...(features.split(', ') as ['memory']))(text).replace(/^( {4})timeZone: /gm, `$1memory: { people: { employee_id: { group: "staff-*" } }, kinds: { warranty: { words: [warranty], roles: [operator] } }, health: ${health} }\n$1timeZone: `)}models:\n  connections:\n    own: { kind: openai-compatible, address: "${model.url}", key: none }\n  areas:\n    finance: { main: { connection: own, model: made-up, prices: { input: "1.00", output: "2.00" } } }\n`
const net = { fetch: ((url, init) => (String(url).startsWith(model.url) ? fetch(url, init) : quietSignInService(url, init))) as typeof quietSignInService }
let t: TestInstallation
let program: Program
const who = {} as Record<'ann' | 'eve' | 'bob' | 'grace', TestCaller>

beforeAll(async () => {
  t = await createInstallation(settingsWith('{ days: 30, usd: 0.5 }'))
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
  model.script = () => ({ says: '1 no' })
  model.calls = 0
  await t.owner`delete from legal_holds`
  await t.owner`delete from agent_memories`
})

const get = async (path: string, caller = who.ann) => (await call(program, caller, 'GET', `${AREA}${path}`)).body
const send = async (method: string, path: string, body?: object, caller = who.ann): Promise<unknown> => {
  const { status, body: said } = await call(program, caller, method, `${AREA}${path}`, body)
  return status >= 400 ? [status, said.error.reason ?? said.error.fields?.map(({ field, message }: { field: string; message: string }) => `${field} ${message}`) ?? said.error.code] : status === 204 ? 204 : said
}
/** Entries of an agent of the package that is in use, unless it is another one. */
async function remember(value: string, texts: readonly string[], { agent = 'writer', field = 'customer' } = {}): Promise<string> {
  const { store, clock, content, settings } = program.runtime
  await fillMemory({ store, clock, content, keys: settings.encryptionKeys }, 'finance', texts.map((text) => ({ package: 'letters', agent, about: { field, value }, text, keepMs: 86_400_000 })))
  return (await get(`/memory?search=${encodeURIComponent(value)}&agent=${agent}`)).memories[0].id
}
async function look(): Promise<void> {
  const before = (await get('/memory-health')).lookedAt
  expect(await send('POST', '/memory-health/look')).toBe(204)
  await until('the look is over', async () => (await get('/memory-health')).lookedAt !== before)
}
const textsOf = (findings: Array<{ entries: Array<{ text: string }> }>): string[][] => findings.map(({ entries }) => entries.map(({ text }) => text))

test('nothing waits before the first look, and it says when the next one is', async () => {
  const health = await get('/memory-health')
  expect(health).toMatchObject({ open: { same: 0, against: 0, old: 0, no_source: 0, left: 0 }, undecided: 0, notRead: 0, isLooking: false, rules: { at: '02:00', days: 30, usd: 0.5 }, timeZone: 'Europe/Berlin' })
  await until('the night is known', async () => (await get('/memory-health')).nextAt !== null)
  expect(await get('/memory-findings?what=same')).toEqual({ findings: [], next: null, timeZone: 'Europe/Berlin' })
})

test('somebody looks now: what the words say and what a model says waits for a person, and each is repaired with one request', async () => {
  const id = await remember('K-1', ['Wants invoices by email.', 'wants invoices by email', 'Pays within 30 days.', 'Pays within 45 days.', 'The invoices go to the main office in Bern.', 'All the invoices go to the main office Bern now.'])
  model.script = ({ system, asked }) => {
    expect(system).toStartWith('A company keeps short notes')
    return { says: asked[0]!.split('\n\n').map((pair, at) => `${at + 1} ${/A: The invoices.*\nB: All the invoices/.test(pair) ? 'same' : 'no'}`).join('\n') }
  }
  await look()
  expect(model.calls).toBe(1)
  expect(await get('/memory-health')).toMatchObject({ open: { same: 2, against: 1, old: 0, no_source: 0, left: 0 }, undecided: 0, why: null, isLooking: false })
  const { findings: same } = await get('/memory-findings?what=same')
  expect(textsOf(same).sort()).toEqual([['The invoices go to the main office in Bern.', 'All the invoices go to the main office Bern now.'], ['Wants invoices by email.', 'wants invoices by email']])
  expect(same.map(({ byModel }: { byModel: boolean }) => byModel).sort()).toEqual([false, true])
  const first = same.find(({ byModel }: { byModel: boolean }) => !byModel)
  expect(first).toMatchObject({ what: 'same', likeness: null, entries: [{ memory: id, number: 1, version: 1, package: 'letters', agent: 'writer', about: { field: 'customer', is: 'plain', value: 'K-1' }, usedAt: null }, { number: 2 }], stays: { memory: id } })
  const { findings: [against] } = await get('/memory-findings?what=against')
  expect(textsOf([against])).toEqual([['Pays within 30 days.', 'Pays within 45 days.']])
  expect(against.stays).toBeNull()

  expect(await send('PUT', `/memory-findings/${first.id}`, { does: 'join', stays: { memory: id, number: 1 } })).toBe(204)
  expect(await send('PUT', `/memory-findings/${first.id}`, { does: 'join', stays: { memory: id, number: 1 } })).toEqual([409, 'gone'])
  expect(await send('PUT', `/memory-findings/${against.id}`, { does: 'choose', stays: { memory: id, number: 4 } })).toBe(204)
  const other = same.find(({ byModel }: { byModel: boolean }) => byModel)
  expect(await send('PUT', `/memory-findings/${other.id}`, { does: 'keep' })).toBe(204)
  expect((await get(`/memory/${id}`)).entries.map(({ versions: [{ text }] }: { versions: [{ text: string }] }) => text).sort()).toEqual(['All the invoices go to the main office Bern now.', 'Pays within 45 days.', 'The invoices go to the main office in Bern.', 'Wants invoices by email.'])
  // what was looked at is neither told nor paid again
  await look()
  expect(model.calls).toBe(1)
  expect((await get('/memory-health')).open).toEqual({ same: 0, against: 0, old: 0, no_source: 0, left: 0 })

  const events = (await program.runtime.store.inArea('finance', (tx) => listAreaEvents(tx))).filter(({ type }) => ['memory.entry_deleted', 'memory.finding_kept'].includes(type))
  expect(events.map(({ type, actor, details }) => [type, actor.kind === 'person' && actor.id, (details as { found: string }).found]).reverse()).toEqual([['memory.entry_deleted', who.ann.id, 'same'], ['memory.entry_deleted', who.ann.id, 'against'], ['memory.finding_kept', who.ann.id, 'same']])
  // the record and the log say which entries, and never what stands in them
  for (const text of ['nvoices', 'Pays', 'Bern']) expect(JSON.stringify([events, t.lines])).not.toContain(text)
})

test('an entry by itself: old, of an agent that is gone, and about somebody who has left', async () => {
  const mia = await addPerson(program, 'Mia', {}, { groups: ['staff-4711'] })
  const old = await remember('K-2', ['Has asked for the old catalogue.', 'Has two offices.'])
  await remember('K-3', ['Nobody reads this.'], { agent: 'reader' })
  await remember('4711', ['Works from home on Fridays.'], { field: 'employee_id' })
  await t.owner`update agent_memory_state set idle_since = now() - interval '31 days' where memory_id = ${old} and number = 1`
  await look()
  expect((await get('/memory-health')).open).toEqual({ same: 0, against: 0, old: 1, no_source: 1, left: 0 })
  await program.runtime.store.asAdministrator((tx) => deactivatePerson(tx, mia.id, new Date()))
  await look()
  expect((await get('/memory-health')).open).toEqual({ same: 0, against: 0, old: 1, no_source: 1, left: 1 })
  const { findings: [left] } = await get('/memory-findings?what=left')
  expect(left).toMatchObject({ entries: [{ text: 'Works from home on Fridays.' }], stays: null, likeness: null, byModel: false })
  for (const body of [{ does: 'join', stays: { memory: old, number: 1 } }, { does: 'choose', stays: { memory: old, number: 1 } }]) expect(await send('PUT', `/memory-findings/${left.id}`, body)).toMatchObject([400, [expect.stringContaining('does cannot be done here')]])
  expect(await send('PUT', `/memory-findings/${left.id}`, { does: 'delete' })).toBe(204)
  expect(await send('POST', '/memory-findings/delete', { what: 'old', reason: 'Nobody reads them.' })).toEqual({ entries: 1, held: 0, proposals: 0, left: 0 })
  expect(await send('POST', '/memory-findings/delete', { what: 'old', reason: 'Nobody reads them.' })).toEqual({ entries: 0, held: 0, proposals: 0, left: 0 })
  // what has to stay for a legal case is told, and stays
  const { findings: [gone] } = await get('/memory-findings?what=no_source')
  expect(await send('POST', `/memory/${gone.entries[0].memory}/hold`, { reason: 'A case at court.' })).toBe(204)
  expect(await send('PUT', `/memory-findings/${gone.id}`, { does: 'delete' })).toEqual([409, 'held'])
  expect(await send('POST', '/memory-findings/delete', { what: 'no_source', reason: 'Nobody reads them.' })).toMatchObject({ entries: 0 })
  expect((await get('/memory-findings?what=no_source')).findings).toHaveLength(1)
})

test('who sees and does what: by role, by kind of entry, and never from another area', async () => {
  await remember('K-4', ['Has 2 years of warranty.', 'has 2 years of warranty', 'Has a cat.', 'has a cat'])
  await t.owner`update agent_memory_state set kind = 'warranty', kind_by = 'rule' where number <= 2`
  await look()
  const { findings } = await get('/memory-findings?what=same')
  expect([(await get('/memory-health')).open.same, findings.length]).toEqual([2, 2])
  // an auditor sees nothing of a kind that only operators see, not even its number, and changes nothing
  expect([(await get('/memory-health', who.eve)).open.same, textsOf((await get('/memory-findings?what=same', who.eve)).findings)]).toEqual([1, [['Has a cat.', 'has a cat']]])
  const deeds = [['PUT', `/memory-findings/${findings[0].id}`, { does: 'keep' }], ['POST', '/memory-findings/delete', { what: 'old', reason: 'x y z' }], ['POST', '/memory-health/look', undefined]] as const
  for (const caller of [who.eve, who.bob]) for (const [method, path, body] of deeds) expect(await send(method, path, body, caller)).toEqual([403, 'forbidden'])
  for (const path of ['/memory-health', '/memory-findings?what=same']) {
    expect((await call(program, who.bob, 'GET', `${AREA}${path}`)).status).toBe(403)
    expect((await call(program, who.grace, 'GET', `${AREA}${path}`)).status).toBe(404)
    expect((await call(program, { id: '', headers: {} }, 'GET', `${AREA}${path}`)).status).toBe(401)
  }
  for (const [method, path, body] of deeds) expect((await call(program, who.grace, method, `${AREA}${path}`, body)).status).toBe(404)
  // the finding of another area is not there, also with the right role in the own one
  expect((await call(program, who.grace, 'PUT', `/api/v1/areas/sales/memory-findings/${findings[0].id}`, { does: 'keep' })).status).toBe(409)
  // a program reads the numbers and repairs nothing
  const key = await addKey(program, 'finance', 'operator')
  expect((await call(program, key, 'GET', `${AREA}/memory-health`)).status).toBe(200)
  for (const [method, path, body] of deeds) expect((await call(program, key, method, `${AREA}${path}`, body)).status).toBe(403)
})

test('what is wrong with a request is named, and a list goes on where it stopped', async () => {
  const id = await remember('K-5', Array.from({ length: 6 }, (_, at) => [`Has order ${at}.`, `has order ${at}`]).flat())
  await look()
  for (const [path, body, says] of [
    ['/memory-findings/finding-1', { does: 'join' }, ['stays is missing: name the entry that stays']],
    ['/memory-findings/finding-1', { does: 'keep', stays: { memory: id, number: 1 } }, ['stays has no meaning for "keep"']],
    ['/memory-findings/finding-1', { does: 'burn' }, null],
    ['/memory-findings/finding-1', { does: 'join', stays: { memory: id, number: 0 } }, null],
    ['/memory-findings/finding-1', { does: 'keep', why: 'x' }, null],
  ] as const) {
    const got = (await send('PUT', path, body)) as [number, string[]]
    expect([got[0], says ? got[1] : null]).toEqual([400, says && [...says]])
  }
  for (const query of ['', '?what=all', '?what=same&limit=0', '?what=same&limit=51', '?what=same&after=x']) expect((await call(program, who.ann, 'GET', `${AREA}/memory-findings${query}`)).status).toBe(400)
  expect(await send('PUT', '/memory-findings/finding-1', { does: 'keep' })).toEqual([409, 'gone'])
  const seen: string[] = []
  for (let after = '', pages = 0; pages < 4; pages++) {
    const page = await get(`/memory-findings?what=same&limit=2${after}`)
    seen.push(...textsOf(page.findings).map(([one]) => one!))
    if (page.next === null) break
    after = `&after=${encodeURIComponent(page.next)}`
  }
  expect([seen.length, new Set(seen).size]).toEqual([6, 6])
})

describe('without it', () => {
  test('an area whose settings switch the look off says so, and nobody looks', async () => {
    const other = await createInstallation(settingsWith('false'))
    try {
      const quiet = await other.start({ ...net, parts: (base) => [base.memoryHealth] })
      const ann = await addPerson(quiet, 'Ann', { finance: ['operator'] })
      expect((await call(quiet, ann, 'GET', `${AREA}/memory-health`)).body).toMatchObject({ rules: null, nextAt: null, lookedAt: null })
      expect((await call(quiet, ann, 'POST', `${AREA}/memory-health/look`)).body.error).toMatchObject({ code: 'conflict', reason: 'off' })
    } finally {
      await other.drop()
    }
  }, 30_000)

  test('an area without the part has none of it', async () => {
    const other = await createInstallation(withFeatures('runs'), undefined, { off: ['memory'] })
    try {
      const quiet = await other.start({ parts: (base) => [base.memoryHealth] })
      const ann = await addPerson(quiet, 'Ann', { finance: ['operator'] })
      for (const [method, path, body] of [['GET', '/memory-health'], ['GET', '/memory-findings?what=same'], ['POST', '/memory-health/look'], ['PUT', '/memory-findings/x', { does: 'keep' }]] as const) expect((await call(quiet, ann, method, `${AREA}${path}`, body)).status).toBe(404)
      expect(await other.owner`select 1 from agent_memory_looks`).toHaveLength(0)
    } finally {
      await other.drop()
    }
  }, 30_000)
})
