/** Entries of the map whose source has changed, through HTTP: what the owner reads, and their word. `every-route` asks who may call at all. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { listAreaEvents, listEntryStates, takeRole } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { changedSource, CONFIRMED, NOTE } from './changed-source.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

const LIST = '/api/v1/areas/finance/source-changes'
let t: TestInstallation
let program: Program
beforeAll(async () => {
  t = await createInstallation()
  // without the watch, which would take away what no active release has
  program = await t.start({ parts: () => [] })
}, 30_000)
afterAll(() => t?.drop())

const stateOf = async (path: string) => program.runtime.store.inArea('finance', async (tx) => (await listEntryStates(tx, 'refunds', [path.split('/').slice(-2).join('/')])).map(({ state }) => state))
const listed = async (who: TestCaller): Promise<Array<{ entry: { id: string }; mayConfirm: boolean }>> => (await call(program, who, 'GET', LIST)).body.changes

test('the owner reads what has changed and who uses the entry, and confirms it; the record names them', async () => {
  const lead = await addPerson(program, 'Lena', { finance: ['finance-lead'] })
  const auditor = await addPerson(program, 'Aron', { finance: ['auditor'] })
  const until = new Date(program.runtime.clock.now().getTime() + 14 * 86_400_000)
  const path = await changedSource(program, { id: 'bill' })
  // the same entry rests on a document too, about which its owner is only asked
  await changedSource(program, { id: 'bill', kind: 'document', source: 'policies/refund policy.pdf', state: 'asked', foundAt: until, until, changes: [NOTE] })
  const of = { package: 'refunds', entry: { kind: 'object', id: 'bill' }, title: 'Bill', owner: 'finance-lead' }
  const gone = 'The column "amount" of the table "public.bills" is gone.'
  // the newest first
  expect((await call(program, lead, 'GET', LIST)).body).toEqual({
    changes: [
      { ...of, source: { kind: 'document', name: 'policies/refund policy.pdf' }, state: 'asked', why: NOTE.text, foundAt: until.toISOString(), until: until.toISOString(), mayConfirm: true },
      { ...of, source: { kind: 'database', name: 'erp' }, state: 'stopped', why: gone, foundAt: expect.stringMatching(/Z$/), until: null, mayConfirm: true },
    ],
    more: false,
    unseen: [],
  })
  const { body } = await call(program, auditor, 'GET', path)
  expect(body).toMatchObject({ ...of, usedBy: { workflows: [{ id: 'refund', title: 'Refund a customer' }], agents: [] } })
  expect(body.sources.find(({ source }: { source: { kind: string } }) => source.kind === 'database')).toEqual({ source: { kind: 'database', name: 'erp' }, state: 'stopped', foundAt: expect.any(String), until: null, seen: 'made-up-sum', mayConfirm: false, changes: [{ effect: 'broken', place: 'public.bills.amount', text: gone }] })

  const confirm = (who: TestCaller, change: object = {}) => call(program, who, 'POST', `${path}/confirm`, { ...CONFIRMED, ...change })
  expect((await confirm(auditor)).status).toBe(403)
  expect((await confirm(lead, { seen: 'another one' })).status).toBe(409)
  for (const wrong of [{ seen: '' }, { seen: 7 }, { source: { kind: 'tool', name: 'erp' } }, { source: { kind: 'database' } }, { by: lead.id }]) expect((await confirm(lead, wrong)).status).toBe(400)
  // another source, about which nothing is known
  expect((await confirm(lead, { source: { kind: 'service', name: 'erp' } })).status).toBe(404)
  expect(await stateOf(path)).toEqual(['outdated'])

  // two clicks at the same moment: one of them confirms it, and the record has it once
  expect((await Promise.all([confirm(lead), confirm(lead)])).map(({ status }) => status).sort()).toEqual([204, 404])
  expect(await stateOf(path)).toEqual(['approved'])
  expect((await call(program, lead, 'GET', path)).body.sources).toMatchObject([{ source: { kind: 'document' } }])
  expect((await confirm(lead, { source: { kind: 'document', name: 'policies/refund policy.pdf' } })).status).toBe(204)
  expect((await call(program, lead, 'GET', path)).status).toBe(404)
  const events = await program.runtime.store.inArea('finance', (tx) => listAreaEvents(tx, { types: ['map.confirmed'] }))
  expect(events).toMatchObject(['policies/refund policy.pdf', 'erp'].map((source) => ({ actor: { kind: 'person', id: lead.id }, details: { entry: 'object/bill', source } })))
})

test('a person who is named as the owner confirms it; one who has lost the role, a key and another area do not', async () => {
  const mia = await addPerson(program, 'Mia', { finance: ['auditor'] })
  const path = await changedSource(program, { owner: `person:${mia.id}@acme.test`.toLowerCase() })
  const lars = await addPerson(program, 'Lars', { finance: ['finance-lead', 'auditor'], sales: ['finance-lead'] })
  const his = await changedSource(program)
  await program.runtime.store.inArea('finance', (tx) => takeRole(tx, { personId: lars.id, role: 'finance-lead' }))
  expect((await call(program, lars, 'POST', `${his}/confirm`, CONFIRMED)).status).toBe(403)
  expect((await call(program, lars, 'GET', his)).body.sources[0].mayConfirm).toBe(false)
  expect((await call(program, lars, 'POST', `${his.replace('finance', 'sales')}/confirm`, CONFIRMED)).status).toBe(404)
  expect((await call(program, await addKey(program, 'finance', 'operator'), 'POST', `${path}/confirm`, CONFIRMED)).status).toBe(403)
  expect((await call(program, mia, 'GET', path)).body.sources[0].mayConfirm).toBe(true)
  expect((await call(program, mia, 'POST', `${path}/confirm`, CONFIRMED)).status).toBe(204)
})

test('a last day that is over and a table that is looked at again are shown, and cannot be confirmed', async () => {
  const lead = await addPerson(program, 'Lida', { finance: ['finance-lead'] })
  const over = await changedSource(program, { kind: 'dates', source: '', changes: [{ effect: 'broken', code: 'over', place: 'valid', text: 'Its last day was 2026-12-31.' }] })
  expect((await call(program, lead, 'GET', over)).body.sources).toMatchObject([{ source: { kind: 'dates', name: '' }, mayConfirm: false }])
  expect(await call(program, lead, 'POST', `${over}/confirm`, { ...CONFIRMED, source: { kind: 'dates', name: '' } })).toMatchObject({ status: 409, body: { error: { message: expect.stringContaining('Only a new version') } } })
  const away = await changedSource(program, { state: 'waiting', until: program.runtime.clock.now() })
  expect((await call(program, lead, 'GET', away)).body.sources).toMatchObject([{ state: 'waiting', mayConfirm: false }])
  expect((await call(program, lead, 'POST', `${away}/confirm`, CONFIRMED)).status).toBe(404)
  expect((await call(program, lead, 'GET', `${LIST}/refunds/tool/x`)).status).toBe(400)
})

test('the list has an end, and what waits for the caller comes first', async () => {
  const zoe = await addPerson(program, 'Zoe', { finance: ['auditor', 'treasurer'] })
  await changedSource(program, { id: 'of-zoe', owner: 'treasurer', foundAt: new Date('2026-01-01T00:00:00Z') })
  const add = async (many: number) => { for (let left = many; left > 0; left -= 50) await Promise.all(Array.from({ length: Math.min(left, 50) }, () => changedSource(program))) }
  const size = async () => { const { body: { changes, more } } = await call(program, zoe, 'GET', LIST); return [changes.length, more] }
  await add(500 - (await listed(zoe)).length)
  expect(await size()).toEqual([500, false])
  await add(1)
  expect(await size()).toEqual([500, true])
  const all = await listed(zoe)
  expect([all[0], all.filter(({ mayConfirm }) => mayConfirm).length]).toMatchObject([{ entry: { id: 'of-zoe' }, mayConfirm: true }, 1])
})
