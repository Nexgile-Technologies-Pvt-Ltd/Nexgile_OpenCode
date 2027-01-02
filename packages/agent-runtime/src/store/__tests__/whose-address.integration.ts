/** An address goes to somebody else (#2215): a new colleague gets the one of somebody who has left, and the sign-in service gives each of them a number. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { SQL } from 'bun'
import { addAreaEvent } from '../../record/index.ts'
import {
  addressesOfLeft, countKnownReaders, getPersonInArea, giveRole, isOfArea, listAreaPeople, listEverybody, listPeopleFor, namesOfIds, putPerson, renamePerson, rolesMark, rolesOfWhoLeft,
} from '../index.ts'
import { createTestStore, type TestStore } from '../testing/index.ts'

const IDP = 'https://id.example.com'
const LENA = 'lena.meier@acme.test'
const day = (date: string): Date => new Date(`${date}T08:00:00Z`)
let t: TestStore
let owner: SQL
beforeAll(async () => {
  t = await createTestStore({ connections: 4 })
  owner = new SQL(t.ownerUrl, { max: 1 })
})
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})
beforeEach(async () => {
  await owner`delete from area_roles`
  await owner`delete from area_events`
  await owner`delete from people`
})

const comes = (id: string, at: string, { email = LENA, issuer = IDP, name = 'Lena Meier', directoryId }: { email?: string | null; issuer?: string; name?: string; directoryId?: string } = {}) =>
  t.store.asAdministrator((tx) => putPerson(tx, { id, issuer, subject: id, email, name, at: day(at), ...(directoryId && { directoryId }) }))
const gets = (personId: string, role: string) => t.store.inArea('finance', (tx) => giveRole(tx, { personId, role, by: personId, at: day('2026-03-01') }))
const inFinance = <T>(work: Parameters<typeof t.store.inArea<T>>[1]): Promise<T> => t.store.inArea('finance', work)
const addressOf = async (id: string): Promise<string | null | undefined> => (await inFinance((tx) => getPersonInArea(tx, id)))?.email
const named = async (...people: string[]): Promise<string[]> => (await inFinance((tx) => listPeopleFor(tx, { roles: [], people }))).map(({ id }) => id)

/** The first one was here last in March and has a role that somebody gave her by hand. The next one comes in June, for the first time. */
async function two(): Promise<void> {
  await comes('first', '2026-03-02')
  await gets('first', 'finance-lead')
  await comes('next', '2026-06-01')
}

test('the address is the one of whoever came with it for the first time after the other one was here last', async () => {
  await two()
  expect([await addressOf('first'), await addressOf('next')]).toEqual([null, LENA])
  await gets('next', 'builder')
  expect(await named(LENA)).toEqual(['next'])
  expect(await named('LENA.Meier@acme.test', 'first')).toEqual(['first', 'next'])
  // an email to a role goes to no mailbox of somebody else
  expect((await inFinance((tx) => listPeopleFor(tx, { roles: ['finance-lead', 'builder'], people: [] }))).map(({ id, email }) => [id, email])).toEqual([['first', null], ['next', LENA]])
  expect((await inFinance(listEverybody)).map(({ id, email }) => [id, email])).toEqual([['first', null], ['next', LENA]])
})

test('both have it once both are here: two accounts that share a mailbox', async () => {
  await two()
  await comes('first', '2026-06-02')
  await gets('next', 'builder')
  expect([await addressOf('first'), await addressOf('next'), await named(LENA)]).toEqual([LENA, LENA, ['first', 'next']])
})

test('another sign-in service, a made-up person of a try and a visitor take no address away', async () => {
  await comes('first', '2026-03-02')
  await comes('moved', '2026-06-01', { issuer: 'https://new.example.com' })
  await comes('tester', '2026-06-01', { issuer: 'nexgile' })
  await comes('visitor', '2026-06-01', { issuer: 'visitors' })
  await comes('other', '2026-06-01', { email: 'lena@acme.test' })
  await comes('none', '2026-06-01', { email: null })
  expect(await addressOf('first')).toBe(LENA)
})

test('a new colleague with the address of somebody who has left is not taken for the one who left', async () => {
  await two()
  const left = async () => [...(await inFinance((tx) => addressesOfLeft(tx, [LENA, 'nobody@acme.test'])))]
  await owner`update people set deactivated_at = ${day('2026-04-01')} where id = 'first'`
  expect(await left()).toEqual([])
  await owner`update people set deactivated_at = ${day('2026-07-01')} where id = 'next'`
  expect(await left()).toEqual([LENA])
  await owner`delete from people where id = 'next'`
  expect(await left()).toEqual([LENA])
})

test('the page "People" says since when somebody else has the address, and a change of it is a change of the area', async () => {
  await comes('first', '2026-03-02')
  await gets('first', 'finance-lead')
  const [before, page] = [await inFinance((tx) => rolesMark(tx, day('2026-03-02'))), () => inFinance((tx) => listAreaPeople(tx))]
  expect(await page()).toMatchObject([{ id: 'first', email: LENA, addressTakenAt: null }])
  await comes('next', '2026-06-01')
  await comes('third', '2026-09-01')
  expect(await page()).toMatchObject([{ id: 'first', email: LENA, addressTakenAt: day('2026-06-01') }])
  expect(await inFinance((tx) => rolesMark(tx, day('2026-03-02')))).not.toBe(before)
  await gets('next', 'builder')
  expect(await inFinance((tx) => countKnownReaders(tx, 'emails', [LENA]))).toBe(0)
  await gets('third', 'builder')
  expect(await inFinance((tx) => countKnownReaders(tx, 'emails', [LENA]))).toBe(1)
  expect(await inFinance((tx) => isOfArea(tx, LENA, []))).toBe(true)
  await owner`delete from area_roles where person_id = 'third'`
  expect(await inFinance((tx) => isOfArea(tx, LENA, []))).toBe(false)
})

test('two with one name and one address are told apart by the day on which each came first', async () => {
  const shown = async (...ids: string[]) => {
    const { people } = await inFinance((tx) => namesOfIds(tx, { people: ids }))
    return ids.map((id) => people[id])
  }
  await two()
  expect(await shown('first', 'next')).toEqual([`Lena Meier (${LENA}, 2026-03-02)`, `Lena Meier (${LENA}, 2026-06-01)`])
  // the same person, who has another number for each application that the company registers
  await comes('first', '2026-06-02', { directoryId: 'tenant/object-1' })
  await comes('next', '2026-06-02', { directoryId: 'tenant/object-1' })
  expect(await shown('first', 'next')).toEqual(['Lena Meier', 'Lena Meier'])
  await comes('next', '2026-06-03', { directoryId: 'tenant/object-2' })
  expect(await shown('first', 'next')).toEqual([`Lena Meier (${LENA}, 2026-03-02)`, `Lena Meier (${LENA}, 2026-06-01)`])
})

test('a colleague of long standing who marries and gets the address later has it from that day on', async () => {
  await comes('next', '2026-01-05', { email: 'lena.schulz@acme.test', name: 'Lena Schulz' })
  await comes('first', '2026-03-02')
  expect(await addressOf('first')).toBe(LENA)
  await t.store.asAdministrator((tx) => renamePerson(tx, 'next', { name: 'Lena Meier', email: 'Lena.Meier@acme.test' }, day('2026-06-01')))
  expect([await addressOf('first'), await addressOf('next')]).toEqual([null, 'Lena.Meier@acme.test'])
  // another name, or the same address in other letters, is no new address
  await comes('first', '2026-06-10')
  await t.store.asAdministrator((tx) => renamePerson(tx, 'next', { name: 'Lena M.', email: LENA }, day('2026-07-01')))
  await comes('next', '2026-07-02', { email: 'LENA.MEIER@acme.test' })
  expect(await addressOf('first')).toBe(LENA)
  // before this was kept: since they were here first
  await owner`update people set email_since = null`
  expect([await addressOf('first'), await addressOf('next')]).toEqual([LENA, 'LENA.MEIER@acme.test'])
})

describe('a role that the settings give to the address', () => {
  const OWN = [{ area: 'finance', role: 'administrator', through: 'email' }]
  const keptOf = (id: string, roles = OWN) => t.store.asAdministrator((tx) => rolesOfWhoLeft(tx, id, roles))
  const note = (type: 'role.given' | 'role.taken' | 'person.back', details: Record<string, unknown>) =>
    inFinance((tx) => addAreaEvent(tx, { now: () => day('2026-06-01') }, { type, v: 1, actor: { kind: 'system' }, details } as never))
  const closes = (id: string) => owner`update people set deactivated_at = ${day('2026-04-01')} where id = ${id}`

  test('is not for the next one once the one before has left: the account is closed, or an administrator has said it', async () => {
    await two()
    expect(await keptOf('next')).toEqual([])
    await note('role.taken', { person: 'first', role: 'administrator', source: 'group', hasLeft: true })
    expect(await keptOf('next')).toEqual([{ area: 'finance', role: 'administrator', before: 'first' }])
    // in another area nobody has said it
    expect(await keptOf('next', [{ area: 'sales', role: 'builder', through: 'email' }])).toEqual([])
    await note('person.back', { person: 'first' })
    expect(await keptOf('next')).toEqual([])
    await closes('first')
    expect(await keptOf('next')).toEqual([{ area: 'finance', role: 'administrator', before: 'first' }])
    // a group says who is in it today
    expect(await keptOf('next', [{ area: 'finance', role: 'administrator', through: 'group:it' }])).toEqual([])
  })

  test('stays with whoever has it, or has had it, and with an account that was here beside the closed one', async () => {
    await two()
    await closes('first')
    await owner`insert into area_roles (area_id, person_id, role, source, given_at, through) values ('finance', 'next', 'administrator', 'group', ${day('2026-06-01')}, 'email')`
    expect(await keptOf('next')).toEqual([])
    // the roles of the settings end 90 days after the last visit, and come back with the next one
    await owner`delete from area_roles where person_id = 'next'`
    expect(await keptOf('next')).toHaveLength(1)
    await note('role.given', { person: 'next', role: 'administrator', source: 'group', through: 'email' })
    expect(await keptOf('next')).toEqual([])
    await comes('beside', '2026-02-01')
    expect(await keptOf('beside')).toEqual([])
  })

  test('is the one of the same person, who has another number for each application', async () => {
    await comes('first', '2026-03-02', { directoryId: 'tenant/object-1' })
    await comes('next', '2026-06-01', { directoryId: 'tenant/object-1' })
    await closes('first')
    expect(await keptOf('next')).toEqual([])
    await comes('next', '2026-06-02', { directoryId: 'tenant/object-2' })
    expect(await keptOf('next')).toHaveLength(1)
  })
})
