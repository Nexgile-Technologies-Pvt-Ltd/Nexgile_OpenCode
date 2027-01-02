/** The company takes another sign-in service (#2215): who of the people of before is the one that comes now. The way through a browser is tested in `apps/agent-runtime`. */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { type Arriving, findPersonOfToken, type FormerService, moveFormerPerson, putPerson } from '../index.ts'
import { createTestStore, type TestStore } from '../testing/index.ts'

const BEFORE = 'https://login.before.example.com'
const NOW = 'https://login.example.com'
const TENANT = '11111111-1111-4111-8111-111111111111'
const MIA = `${TENANT}/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa`
const day = (date: string): Date => new Date(`${date}T08:00:00Z`)
const TODAY = day('2027-03-01')
const byAddress = (issuer = BEFORE, until = day('2027-06-01')): FormerService => ({ issuer, people: 'address', until })
const byNumber = (issuer = BEFORE): FormerService => ({ issuer, people: 'number' })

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
beforeEach(async () => void (await owner`delete from people`))

const was = (id: string, { issuer = BEFORE, subject = id, email = 'mia@acme.test', directoryId, at = day('2027-02-26') }: { issuer?: string; subject?: string; email?: string | null; directoryId?: string; at?: Date } = {}) =>
  t.store.asAdministrator((tx) => putPerson(tx, { id, issuer, subject, email, name: 'Mia', at, ...(directoryId && { directoryId }) }))
const comes = (who: Partial<Arriving>, formerly: FormerService[] = [], at = TODAY) =>
  t.store.asAdministrator((tx) => moveFormerPerson(tx, { issuer: NOW, subject: 'mia-now', email: null, directoryId: null, ...who }, formerly, at))
const isNow = async (id: string): Promise<string> => {
  const [row] = await owner`select issuer, subject from people where id = ${id}`
  return `${row.issuer} ${row.subject}`
}

test('Microsoft Entra gives everybody another number for another application, and one in the directory: nobody has to say anything', async () => {
  await was('mia', { issuer: NOW, subject: 'mia-of-the-first-app', directoryId: MIA })
  expect(await comes({ directoryId: MIA })).toEqual({ kind: 'moved', person: 'mia', by: 'directory', from: NOW, areas: [] })
  expect(await isNow('mia')).toBe(`${NOW} mia-now`)
})

test('the number in the directory comes before the address, and holds for a service of before that the settings name', async () => {
  await was('mia', { directoryId: MIA, email: 'mia.before@acme.test' })
  await was('other', { email: 'mia@acme.test' })
  // nobody has named the service of before
  expect(await comes({ directoryId: MIA, email: 'mia@acme.test' })).toBeNull()
  expect(await comes({ directoryId: MIA, email: 'mia@acme.test' }, [byAddress()])).toMatchObject({ kind: 'moved', person: 'mia', by: 'directory' })
  expect(await isNow('other')).toBe(`${BEFORE} other`)
})

test('a number in the directory of another company finds nobody', async () => {
  await was('mia', { issuer: NOW, directoryId: MIA })
  expect(await comes({ directoryId: MIA.replace('1111', '2222') })).toBeNull()
})

test('who is here already stays who they are, whatever a service of before says', async () => {
  await was('mia', { directoryId: MIA })
  await was('mia-here', { issuer: NOW, subject: 'mia-now', email: 'mia@acme.test' })
  expect(await comes({ email: 'mia@acme.test', directoryId: MIA }, [byNumber(), byAddress()])).toBeNull()
  expect([await isNow('mia'), await isNow('mia-here')]).toEqual([`${BEFORE} mia`, `${NOW} mia-now`])
})

test('an address is one in any case, and the one of somebody else who has it by now is not', async () => {
  // the first one was here last in December, and the next one came with the address in January
  await was('first', { at: day('2026-12-01') })
  await was('next', { at: day('2027-01-15') })
  expect(await comes({ email: 'MIA@Acme.test' }, [byAddress()])).toMatchObject({ kind: 'moved', person: 'next', by: 'address' })
})

test('several services of before: the first one in the list that knows the person counts', async () => {
  await was('oldest', { issuer: 'https://first.example.com' })
  await was('middle')
  const both = [byAddress(), byAddress('https://first.example.com')]
  expect(await comes({ email: 'mia@acme.test' }, both)).toMatchObject({ person: 'middle', from: BEFORE })
  // who was known only by the oldest one is found too
  await was('tom', { issuer: 'https://first.example.com', email: 'tom@acme.test' })
  expect(await comes({ subject: 'tom-now', email: 'tom@acme.test' }, both)).toMatchObject({ person: 'tom', from: 'https://first.example.com' })
})

test('made-up people of a trial and the visitors of an agent are nobody of before', async () => {
  await was('played', { issuer: 'nexgile' })
  await was('visitor', { issuer: 'visitors' })
  expect(await comes({ email: 'mia@acme.test' }, [byAddress(), byNumber()])).toBeNull()
})

test('a token of the same service at its new address speaks for who came through the old one, until they have signed in', async () => {
  await was('mia')
  const ofToken = async (issuers: string[]) => (await t.store.asAdministrator((tx) => findPersonOfToken(tx, { issuers, subject: 'mia', directoryId: null })))?.id ?? null
  expect([await ofToken([NOW]), await ofToken([NOW, BEFORE])]).toEqual([null, 'mia'])
  // somebody else has this number at the service of today
  await was('other', { issuer: NOW, subject: 'mia' })
  expect(await ofToken([NOW, BEFORE])).toBe('other')
})
