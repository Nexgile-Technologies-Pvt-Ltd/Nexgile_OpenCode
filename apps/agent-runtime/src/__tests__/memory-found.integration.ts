/**
 * People find what agents remember by its meaning, through HTTP (#2081): who may ask, what they see, and what they are told when the model does
 * not answer. The rules themselves: packages/agent-runtime/src/agent-memory/__tests__/by-meaning.integration.ts.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { fillMemory } from '@nexgile/agent-runtime/agent-memory'
import { VectorProblem } from '@nexgile/agent-runtime/search'
import { listTroubles } from '@nexgile/agent-runtime/store'
import { type MadeUpVectorModel, madeUpModels, madeUpVectorModel } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

const PATH = '/api/v1/areas/finance/memory-found'
let isOut = false
const model: MadeUpVectorModel = madeUpVectorModel({ before: () => { if (isOut) throw new VectorProblem('away', 'It is out.') } })
let t: TestInstallation
let program: Program
let ann: TestCaller
let eve: TestCaller
beforeAll(async () => {
  t = await createInstallation(withFeatures('memory'))
  program = await t.start({ search: { models: madeUpModels(model) }, parts: ({ search }) => (search ? [search] : []) })
  ann = await addPerson(program, 'Ann', { finance: ['operator'] })
  eve = await addPerson(program, 'Eve', { finance: ['auditor'], sales: ['operator'] })
}, 30_000)
afterAll(() => t?.drop())

const keep = (value: string | null, texts: string[], { agent = 'helper', area = 'finance' } = {}) => {
  const { store, clock, content, settings } = program.runtime
  return fillMemory({ store, clock, content, keys: settings.encryptionKeys, search: undefined }, area, texts.map((text) => ({ package: 'refund', agent, about: value === null ? null : { field: 'customer_id', value }, text, keepMs: 86_400_000 })))
}
const find = async (search: string, more = '', caller = ann) => (await call(program, caller, 'GET', `${PATH}?search=${encodeURIComponent(search)}${more}`)).body
const found = async (search: string, more?: string) => (await find(search, more)).entries.map(({ text, found: by }: { text: string; found: string }) => [text, by])
/** Whoever corrects an entry wakes the one that reads this area: nobody waits for its next look over all of them, which comes after 15 seconds. */
const ring = async (area: string, caller: TestCaller) => {
  await keep('ringer', ['Rings.'], { area })
  const [{ id }] = (await call(program, caller, 'GET', `/api/v1/areas/${area}/memory?search=ringer`)).body.memories
  const { entries } = (await call(program, caller, 'GET', `/api/v1/areas/${area}/memory/${id}`)).body
  expect((await call(program, caller, 'PUT', `/api/v1/areas/${area}/memory/${id}/entries/${entries[0].number}`, { version: 1, text: 'Rings again.', reason: 'For the test.' })).status).toBe(204)
}
const allRead = async (withinMs = 10_000) => {
  await ring('finance', ann)
  for (const last = Date.now() + withinMs; (await t.owner`select 1 from agent_memory_state where read_by is distinct from ${model.name}`).length > 0; await Bun.sleep(50)) if (Date.now() > last) throw new Error('Not read.')
}

test('a person asks in other words and finds the entry, with whom it is about, how it was found and where it is from', async () => {
  await keep('C-1', ['The shipping goes to the neighbour.', 'Is deaf.'])
  await keep('C-2', ['Goes on vacation in May.'], { agent: 'booker' })
  await allRead()
  const body = await find('Lieferung')
  expect(body).toEqual({
    entries: [{ memory: expect.any(String), package: 'refund', agent: 'helper', about: { field: 'customer_id', is: 'plain', value: 'C-1' }, number: 1, version: 1, text: 'The shipping goes to the neighbour.',
      at: expect.any(String), until: expect.any(String), run: null, case: null, kind: null, kindBy: null, program: null, by: { id: 'test', name: null }, isHeld: false, found: 'meaning', likeness: expect.any(Number),
      weight: { today: 0.8, worth: 0.8, age: expect.closeTo(1, 6), importance: 'usual', fades: 'never', by: 'area', isRead: false, since: expect.any(String), set: { importance: null, fades: null } } }],
    more: false, without: null, about: [], moreAbout: false, agents: [{ package: 'refund', agent: 'booker' }, { package: 'refund', agent: 'helper' }], sources: [], timeZone: 'Europe/Berlin',
  })
  expect(body.entries[0].likeness).toBeGreaterThan(0.5)
  expect(await found('shipping')).toEqual([['The shipping goes to the neighbour.', 'both']])
  expect(await found('Urlaub', '&package=refund&agent=booker')).toEqual([['Goes on vacation in May.', 'meaning']])
  expect(await found('Urlaub', '&package=refund&agent=helper')).toEqual([])
  expect((await find('Urlaub', '', eve)).entries).toHaveLength(1)
  // it is looked at like every list, so nothing of the question is in the log
  expect(JSON.stringify(t.lines)).not.toContain('Lieferung')
}, 30_000)

test('the number of a customer finds everything that is remembered about them, and no more than ten memories', async () => {
  for (let i = 0; i < 12; i++) await keep(`K-77${i}`, ['Pays late.'])
  await keep('C-900', ['Pays with an invoice.'])
  const { about, moreAbout, entries, without } = await find('C-900')
  expect([about, moreAbout, entries, without]).toEqual([[{ id: expect.any(String), package: 'refund', agent: 'helper', about: { field: 'customer_id', is: 'plain', value: 'C-900' }, entries: 1, changedAt: expect.any(String) }], false, [], 'only_codes'])
  const many = await find('K-77')
  expect([many.about.length, many.moreAbout]).toEqual([10, true])
})

test('nobody else finds anything, and whoever may not ask hears nothing of what is there', async () => {
  await keep('C-3', ['The refund goes to the second account.'])
  await keep('S-1', ['The refund goes to the third account.'], { area: 'sales' })
  await ring('sales', eve)
  await allRead()
  expect((await call(program, eve, 'GET', '/api/v1/areas/sales/memory-found?search=Erstattung')).body.entries.map(({ text }: { text: string }) => text)).toEqual(['The refund goes to the third account.'])
  expect((await call(program, ann, 'GET', '/api/v1/areas/sales/memory-found?search=Erstattung')).status).toBe(404)
  const bob = await addPerson(program, 'Bob', { finance: ['builder'] })
  expect((await call(program, bob, 'GET', `${PATH}?search=Erstattung`)).status).toBe(403)
  for (const [query, field] of [['', 'search'], ['?search=', 'search'], [`?search=${'x'.repeat(501)}`, 'search'], ['?search=a%00b', 'search']] as const) {
    const { status, body } = await call(program, ann, 'GET', `${PATH}${query}`)
    expect([query, status, body.error?.fields?.[0]?.field]).toEqual([query, 400, field])
  }
})

test('the model goes away: the words still find it, people are told, and the vectors come when it is back', async () => {
  isOut = true
  await keep('C-4', ['The delivery comes by bike.'])
  expect(await find('delivery bike')).toMatchObject({ without: 'away', entries: [{ text: 'The delivery comes by bike.', found: 'words', likeness: null }] })
  const troubles = async () => (await program.runtime.store.inArea('finance', (tx) => listTroubles(tx))).map(({ code }) => code)
  for (const last = Date.now() + 10_000; !(await troubles()).includes('search.model_away'); await Bun.sleep(50)) if (Date.now() > last) throw new Error('Nobody was told.')
  isOut = false
  // the Runtime asks the model again by itself, first after five seconds
  await allRead(40_000)
  for (const last = Date.now() + 10_000; (await troubles()).includes('search.model_away'); await Bun.sleep(50)) if (Date.now() > last) throw new Error('It still stands there.')
  expect(await found('Versand mit dem bike')).toContainEqual(['The delivery comes by bike.', 'both'])
}, 60_000)

test('an area without this part has no such page', async () => {
  const other = await createInstallation(undefined, undefined, { off: ['memory'] })
  try {
    const old = await other.start({ parts: () => [] })
    const { status, body } = await call(old, await addPerson(old, 'Ann', { finance: ['operator'] }), 'GET', `${PATH}?search=x`)
    expect([status, body.error.code]).toEqual([404, 'not_found'])
  } finally {
    await other.drop()
  }
}, 30_000)
