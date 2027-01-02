/** Everybody in the company gets another email address (#2215): who gets which one from a list of both. The command itself is tested in `apps/agent-runtime`. */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { giveRole, putArea, putPerson, takeNewAddresses } from '../index.ts'
import { createTestStore, type TestStore } from '../testing/index.ts'

const SERVICE = 'https://login.example.com'
const day = (date: string): Date => new Date(`${date}T08:00:00Z`)
const TODAY = day('2027-03-01')

let t: TestStore
let owner: SQL
beforeAll(async () => {
  t = await createTestStore({ connections: 4 })
  owner = new SQL(t.ownerUrl, { max: 1 })
  for (const id of ['finance', 'claims']) await t.store.asAdministrator((tx) => putArea(tx, { id, name: id, timeZone: 'UTC', at: TODAY }))
})
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})
beforeEach(async () => {
  await owner`delete from area_roles`
  await owner`delete from people`
})

const person = (id: string, email: string | null, { issuer = SERVICE, at = day('2027-02-26') }: { issuer?: string; at?: Date } = {}) =>
  t.store.asAdministrator((tx) => putPerson(tx, { id, issuer, subject: id, email, name: 'Mia', at }))
const list = (text: string) => text.trim().split(/\s*\n\s*/).map((line) => {
  const [before, now] = line.split(' ') as [string, string]
  return { before: `${before}@before.test`, now: now.includes('@') ? now : `${now}@now.test` }
})
const take = (text: string, { write = true, at = TODAY }: { write?: boolean; at?: Date } = {}) => t.store.asAdministrator((tx) => takeNewAddresses(tx, list(text), { at, write }))
const states = async (text: string, options = {}) => (await take(text, options)).map(({ state }) => state)
const addresses = async (): Promise<Record<string, string | null>> => Object.fromEntries((await owner`select id, email from people order by id`).map(({ id, email }: { id: string; email: string | null }) => [id, email]))

test('whoever has the address of before gets the new one, as it is written, and since now. A look changes nothing, and a second time nothing is left to do', async () => {
  await person('mia', 'Mia.Meier@Before.test')
  await person('ben', 'ben@before.test')
  await person('kim', 'kim@elsewhere.test')
  await t.store.inArea('finance', (tx) => giveRole(tx, { personId: 'mia', role: 'auditor', by: 'test', at: TODAY }))
  await t.store.inArea('finance', (tx) => giveRole(tx, { personId: 'mia', role: 'approver', by: 'test', at: TODAY }))
  await t.store.inArea('claims', (tx) => giveRole(tx, { personId: 'mia', role: 'auditor', by: 'test', at: TODAY }))
  const all = `
    mia.meier M.Meier
    ben ben
    zoe zoe`
  const looked = [
    { before: 'mia.meier@before.test', now: 'M.Meier@now.test', state: 'new', people: [{ id: 'mia', areas: ['claims', 'finance'] }] },
    { before: 'ben@before.test', now: 'ben@now.test', state: 'new', people: [{ id: 'ben', areas: [] }] },
    { before: 'zoe@before.test', now: 'zoe@now.test', state: 'nobody', people: [] },
  ] as const
  expect(await take(all, { write: false })).toEqual(looked as never)
  expect(await addresses()).toEqual({ ben: 'ben@before.test', kim: 'kim@elsewhere.test', mia: 'Mia.Meier@Before.test' })
  expect(await take(all)).toEqual(looked as never)
  expect(await addresses()).toEqual({ ben: 'ben@now.test', kim: 'kim@elsewhere.test', mia: 'M.Meier@now.test' })
  const since = await owner`select id, email_since, name from people order by id`
  expect(since.map(({ id, email_since, name }: { id: string; email_since: Date; name: string }) => [id, email_since.toISOString().slice(0, 10), name])).toEqual([['ben', '2027-03-01', 'Mia'], ['kim', '2027-02-26', 'Mia'], ['mia', '2027-03-01', 'Mia']])
  expect(await states(all, { at: day('2027-03-02') })).toEqual(['has_it', 'has_it', 'nobody'])
  expect((await owner`select max(email_since) as last from people`)[0].last).toEqual(TODAY)
})

test('somebody who keeps their address stays as they are, also when only its letters are larger', async () => {
  await person('mia', 'mia@before.test')
  expect(await states('mia Mia@Before.test')).toEqual(['has_it'])
  expect(await addresses()).toEqual({ mia: 'mia@before.test' })
})

test('two accounts of one sign-in service with one address: nobody can say which of them it is. Of two services they are one person', async () => {
  await person('eva', 'eva@before.test')
  await person('eva-2', 'eva@before.test')
  await person('tom', 'tom@before.test', { issuer: 'https://login.before.example.com' })
  await person('tom-now', 'tom@before.test')
  expect(await states('eva eva\n tom tom')).toEqual(['several', 'new'])
  expect(await addresses()).toEqual({ eva: 'eva@before.test', 'eva-2': 'eva@before.test', tom: 'tom@now.test', 'tom-now': 'tom@now.test' })
})

test('nobody gets an address that somebody else has', async () => {
  await person('mia', 'mia@before.test')
  await person('mia-of-the-other-company', 'mia@now.test')
  expect(await states('mia mia')).toEqual(['taken'])
  expect((await addresses()).mia).toBe('mia@before.test')
})

test('unless that one leaves it to them in the same list: two change their addresses with each other, and a row of them moves up', async () => {
  for (const id of ['ann', 'bob', 'cat', 'dan', 'eli']) await person(id, `${id}@before.test`)
  expect(await states('ann bob@before.test\n bob ann@before.test\n cat dan@before.test\n dan eli@before.test\n eli eli')).toEqual(['new', 'new', 'new', 'new', 'new'])
  expect(await addresses()).toEqual({ ann: 'bob@before.test', bob: 'ann@before.test', cat: 'dan@before.test', dan: 'eli@before.test', eli: 'eli@now.test' })
})

test('one who stays as they are keeps everybody behind them from theirs', async () => {
  for (const id of ['cat', 'dan', 'eli', 'fay']) await person(id, `${id}@before.test`)
  await person('other', 'eli@now.test')
  expect(await states('fay fay\n cat dan@before.test\n dan eli@before.test\n eli eli')).toEqual(['new', 'taken', 'taken', 'taken'])
  expect(await addresses()).toEqual({ cat: 'cat@before.test', dan: 'dan@before.test', eli: 'eli@before.test', fay: 'fay@now.test', other: 'eli@now.test' })
})

test('who has left gets nothing, and what they had is free: with a closed account, or when a colleague came with the address since', async () => {
  await person('closed', 'mia@before.test')
  await person('gone', 'ben@before.test', { at: day('2026-09-01') })
  await person('ben', 'ben@before.test', { at: day('2027-01-11') })
  await person('closed-there', 'kim@now.test')
  await person('kim', 'kim@before.test')
  await person('long-gone', 'pia@before.test', { at: day('2026-09-01') })
  await person('pia-closed', 'pia@before.test', { at: day('2027-01-11') })
  await owner`update people set deactivated_at = ${day('2027-02-01')} where id in ('closed', 'closed-there', 'pia-closed')`
  expect(await states('mia mia\n ben ben\n kim kim\n pia pia')).toEqual(['nobody', 'new', 'new', 'nobody'])
  expect(await addresses()).toMatchObject({ closed: 'mia@before.test', gone: 'ben@before.test', ben: 'ben@now.test', kim: 'kim@now.test', 'long-gone': 'pia@before.test', 'pia-closed': 'pia@before.test' })
})

test('made-up people and visitors have no part in it', async () => {
  await person('made-up', 'mia@before.test', { issuer: 'nexgile' })
  await person('visitor', 'ben@before.test', { issuer: 'visitors' })
  await person('kim', 'kim@before.test')
  await person('visitor-2', 'kim@now.test', { issuer: 'visitors' })
  expect(await states('mia mia\n ben ben\n kim kim')).toEqual(['nobody', 'nobody', 'new'])
  expect(await addresses()).toMatchObject({ 'made-up': 'mia@before.test', visitor: 'ben@before.test', kim: 'kim@now.test' })
})

test('twenty thousand people at once', async () => {
  await owner`insert into people (id, issuer, subject, email, name, created_at, last_seen_at) select 'p' || n, ${SERVICE}, 'p' || n, 'p' || n || '@before.test', 'P ' || n, ${TODAY}, ${TODAY} from generate_series(1, 20000) n`
  const began = performance.now()
  const looked = await t.store.asAdministrator((tx) => takeNewAddresses(tx, Array.from({ length: 20_000 }, (_, i) => ({ before: `p${i + 1}@before.test`, now: `p${i + 1}@now.test` })), { at: TODAY, write: true }))
  expect(looked.every(({ state }) => state === 'new')).toBe(true)
  expect((await owner`select count(*)::int as count from people where email like '%@now.test'`)[0].count).toBe(20_000)
  expect(performance.now() - began).toBeLessThan(30_000)
}, 60_000)
