/** Two records of one customer are made one over there (END-5, #2215), and a run has the number of the one that is gone: Salesforce, Dynamics 365 and HubSpot, against their made-up copies. */
import { beforeEach, describe, expect, test } from 'bun:test'
import { deskToken } from '../../../../../../../infra/dev/fake-apps/desk.ts'
import { DEV_DYNAMICS } from '../../../../../../../infra/dev/fake-apps/dynamics.ts'
import { DEV_ENTRA } from '../../../../../../../infra/dev/fake-apps/microsoft.ts'
import { DEV_SALESFORCE } from '../../../../../../../infra/dev/fake-apps/salesforce.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { madeUpWorld, MINUTE } from './world.ts'

const DAY = 24 * 60 * MINUTE
const note = (gone: string, left: string, system: string) => `The record "${gone}" was merged into "${left}" in ${system}. This is the one that is left.`
const refused = (gone: string, left: string, system: string) => `The record "${gone}" was merged into "${left}" in ${system}. Nothing was changed. Read "${left}", the one that is left, and decide with what stands there.`

const told = (found: unknown): { output: JsonObject[] } => {
  const { ok, entries } = found as { ok: boolean; entries: Array<{ output: JsonObject }> }
  if (!ok) throw new Error(JSON.stringify(found))
  return { output: entries.map(({ output }) => output) }
}

describe('Salesforce', () => {
  const w = madeUpWorld({ app: 'salesforce', service: 'salesforce', signIn: { area: { client_id: DEV_SALESFORCE.clientId } }, secretOf: (person) => deskToken('salesforce', person), person: 'mia', fields: { site: DEV_SALESFORCE.site } })
  const merge = (gone: string, into: string) => w.apps.do('salesforce', 'merge', { gone, into })
  const person = (at: number): string => w.apps.state('salesforce').contacts[at].Id
  const company = (at: number): string => w.apps.state('salesforce').accounts[at].Id

  test('a read by the old number gives the record that is left, and says so', async () => {
    const [gone, left] = [person(0), person(1)]
    await merge(gone, left)
    const found = await w.answered('read-contact', { contact: gone })
    expect(found).toMatchObject({ output: { contact: left }, notes: [note(gone, left, 'Salesforce')] })
    expect(found.version).toBe((await w.answered('read-contact', { contact: left })).version)
    // also as a record of any kind, and with the short form of the number
    expect(await w.answered('read-record', { object: 'Contact', record: gone.slice(0, 15) })).toMatchObject({ output: { record: left }, notes: [note(gone.slice(0, 15), left, 'Salesforce')] })
  })
  test('one after the other: the last one that is left is the one that is meant', async () => {
    const [first, second, third] = [person(0), person(1), person(2)]
    await merge(first, second)
    await merge(second, third)
    expect(await w.answered('read-contact', { contact: first })).toMatchObject({ output: { contact: third }, notes: [note(first, third, 'Salesforce')] })
  })
  test('what belonged to the company that was given up is found with the one that is left', async () => {
    const [gone, left] = [company(0), company(1)]
    const before = await w.read<JsonObject[]>('find-contacts', { company: gone })
    expect(before.length).toBeGreaterThan(0)
    await merge(gone, left)
    const found = await w.answered('find-contacts', { company: gone })
    expect((found.output as JsonObject[]).map((one) => one.contact)).toEqual(expect.arrayContaining(before.map((one) => one.contact!)))
    expect(found.notes).toEqual([note(gone, left, 'Salesforce')])
  })
  test('a change of the old number changes nothing and names the one that is left', async () => {
    const [gone, left, oldCompany, newCompany] = [person(0), person(1), company(0), company(1)]
    await merge(gone, left)
    await merge(oldCompany, newCompany)
    await w.notDone('change-contact', { contact: gone, jobTitle: 'CFO' }, refused(gone, left, 'Salesforce'), 'merged_into')
    await w.notDone('delete-contact', { contact: gone }, refused(gone, left, 'Salesforce'), 'merged_into')
    // not the record itself, but one that it is to belong to
    await w.notDone('make-opportunity', { name: 'Ten printers', company: oldCompany, stage: 'Prospecting', closesOn: '2027-06-30' }, refused(oldCompany, newCompany, 'Salesforce'), 'merged_into')
    await w.done('change-contact', { contact: left, jobTitle: 'CFO' })
  })
  test('a record that was deleted is not one that was merged', async () => {
    const gone = person(0)
    await w.done('delete-contact', { contact: gone })
    await w.notRead('read-contact', { contact: gone }, /deleted|not/i, 'not_found')
    await w.notDone('change-contact', { contact: gone, jobTitle: 'CFO' }, /deleted|not/i, 'not_found')
  })
  test('after the bin is empty, nobody can say what became of it', async () => {
    const [gone, left] = [person(0), person(1)]
    await merge(gone, left)
    w.later(16 * DAY)
    w.as('mia')
    await w.notRead('read-contact', { contact: gone }, /not/i, 'not_found')
  })
  test('a start hears of it, and not of a record that was deleted', async () => {
    const [gone, left, deleted] = [person(0), person(1), person(2)]
    await merge(gone, left)
    await w.done('delete-contact', { contact: deleted })
    w.later(MINUTE)
    const { output } = told(await w.happened('records-merged', { object: 'Contact' }))
    expect(output).toEqual([{ object: 'Contact', gone, record: left, name: 'Kim Kunde', mergedAt: '2027-03-31T09:00:00.000Z' }])
    expect(told(await w.happened('records-merged', { object: 'Account' })).output).toEqual([])
    const [one, other] = w.apps.state('salesforce').cases.map(({ Id }: { Id: string }) => Id)
    await merge(one, other)
    expect(told(await w.happened('records-merged', { object: 'Case' })).output).toMatchObject([{ gone: one, record: other, name: expect.any(String) }])
  })
  test('nothing more is asked when the record is there, and nothing when it is of another kind', async () => {
    const asked: string[] = []
    w.onTheWay(([method, { pathname }], send) => { asked.push(`${method} ${pathname.split('/').slice(4).join('/')}`); return send() })
    await w.read('read-contact', { contact: person(0) })
    await w.done('change-contact', { contact: person(0), jobTitle: 'CFO' })
    await w.notRead('read-opportunity', { opportunity: '006000000000001AAA' }, /not/i, 'not_found')
    expect(asked.filter((one) => one.includes('queryAll'))).toEqual([])
  })
})

describe('Dynamics 365', () => {
  let token = ''
  const w = madeUpWorld({ app: 'dynamics', service: 'dynamics', signIn: { area: { client_id: DEV_ENTRA.connections.clientId } }, secretOf: () => token, person: 'mia', fields: { environment: DEV_DYNAMICS.environment, tenant: DEV_DYNAMICS.tenant } })
  beforeEach(async () => {
    token = (await w.apps.do('dynamics', 'token', { person: 'mia' }) as { access_token: string }).access_token
    w.as('mia')
  })
  const merge = (gone: string, into: string, table = 'contact') => w.apps.do('dynamics', 'merge', { table, gone, into })
  const person = (at: number): string => w.apps.state('dynamics').contacts[at].id
  const company = (at: number): string => w.apps.state('dynamics').accounts[at].id

  test('the old record is still there, and a read gives the one that is left all the same', async () => {
    const [gone, left] = [person(0), person(1)]
    await merge(gone, left)
    const found = await w.answered('read-contact', { contact: gone })
    expect(found).toMatchObject({ output: { contact: left, state: 'active' }, notes: [note(gone, left, 'Dynamics 365')] })
    expect(await w.answered('read-record', { object: 'contacts', record: gone.toUpperCase() })).toMatchObject({ output: { record: left } })
  })
  test('one after the other, and two cases', async () => {
    const [first, second, third] = [person(0), person(1), person(2)]
    await merge(first, second)
    await merge(second, third)
    expect(await w.answered('read-contact', { contact: first })).toMatchObject({ output: { contact: third } })
    const [gone, left] = w.apps.state('dynamics').cases.map(({ id }: { id: string }) => id)
    await merge(gone, left, 'incident')
    expect(await w.answered('read-case', { case: gone })).toMatchObject({ output: { case: left }, notes: [note(gone, left, 'Dynamics 365')] })
    await w.notDone('write-note', { record: gone, title: 'Called', text: 'She called.' }, refused(gone, left, 'Dynamics 365'), 'merged_into')
  })
  test('a start hears of it', async () => {
    const [gone, left] = [person(0), person(1)]
    await merge(gone, left)
    w.later(MINUTE)
    expect(told(await w.happened('records-merged', { object: 'contacts' })).output).toEqual([{ object: 'contacts', gone, record: left, name: 'Kim Kunde', mergedAt: '2027-03-31T09:00:00.000Z' }])
    expect(told(await w.happened('records-merged', { object: 'accounts' })).output).toEqual([])
  })
  test('the people of a company that was given up are found with the one that is left', async () => {
    const [gone, left] = [company(0), company(1)]
    const before = await w.read<JsonObject[]>('find-contacts', { company: gone })
    expect(before.length).toBeGreaterThan(0)
    await merge(gone, left, 'account')
    const found = await w.answered('find-contacts', { company: gone })
    expect((found.output as JsonObject[]).map((one) => one.contact)).toEqual(expect.arrayContaining(before.map((one) => one.contact!)))
    expect(found.notes).toEqual([note(gone, left, 'Dynamics 365')])
  })
  test('a change would go to a record that nobody looks at any more, and so it does not go', async () => {
    const [gone, left, oldCompany, newCompany] = [person(0), person(1), company(0), company(1)]
    const { version } = await w.answered('read-contact', { contact: gone })
    await merge(gone, left)
    await merge(oldCompany, newCompany, 'account')
    await w.notDone('change-contact', { contact: gone, jobTitle: 'CFO' }, refused(gone, left, 'Dynamics 365'), 'merged_into')
    await w.notDone('delete-contact', { contact: gone }, refused(gone, left, 'Dynamics 365'), 'merged_into')
    await w.notDone('make-contact', { lastName: 'Neu', company: oldCompany }, refused(oldCompany, newCompany, 'Dynamics 365'), 'merged_into')
    // with the version that somebody has seen, it has changed: then it is read once more
    await w.notDone('change-contact', { contact: gone, jobTitle: 'CFO' }, /changed/, 'version_changed', { expectVersion: version })
    await w.done('change-contact', { contact: left, jobTitle: 'CFO' })
  })
})

describe('HubSpot', () => {
  const w = madeUpWorld({ app: 'hubspot', service: 'hubspot', secretOf: (person) => deskToken('hubspot', person), person: 'mia' })
  const [GONE, LEFT] = ['kim@kunde.test', "una.o'neill@oneill.test"]
  const numbered = (mail: string): string => String(w.apps.state('hubspot').contacts.find((one: { email: string }) => one.email === mail).id)

  test('HubSpot answers with the record that is left, and whoever asked hears that it is another one', async () => {
    const [gone, left] = [numbered(GONE), numbered(LEFT)]
    await w.apps.do('hubspot', 'merge', { contact: GONE, into: LEFT })
    expect(await w.answered('read-contact', { contact: gone })).toMatchObject({ output: { contact: left }, notes: [note(gone, left, 'HubSpot')] })
    expect(await w.answered('read-object', { object: 'contacts', record: gone })).toMatchObject({ output: { record: left }, notes: [note(gone, left, 'HubSpot')] })
    expect((await w.answered('read-object', { object: 'contacts', record: LEFT, by: 'email' })).notes).toEqual([])
  })
  test('a change by the old number would go to another record than the one that a person has seen, and so it does not go', async () => {
    const [gone, left] = [numbered(GONE), numbered(LEFT)]
    await w.apps.do('hubspot', 'merge', { contact: GONE, into: LEFT })
    for (const [action, input] of [
      ['change-contact', { contact: gone, jobTitle: 'CFO' }], ['delete-contact', { contact: gone }], ['write-note-on-contact', { contact: gone, text: 'She called.' }], ['change-object', { object: 'contacts', record: gone, more: { jobtitle: 'CFO' } }],
      ['make-ticket', { subject: 'Broken', text: 'It is broken.', stage: '1', contact: gone }],
    ] as Array<[string, JsonObject]>) await w.notDone(action, input, refused(gone, left, 'HubSpot'), 'merged_into')
    await w.done('change-contact', { contact: left, jobTitle: 'CFO' })
  })
  test('a start hears of each, with the time of its own, and not of one from before', async () => {
    const [first, left] = [numbered(GONE), numbered(LEFT)]
    await w.apps.do('hubspot', 'merge', { contact: GONE, into: LEFT })
    w.later(MINUTE)
    expect(told(await w.happened('records-merged', { object: 'contacts' })).output).toEqual([{ object: 'contacts', gone: first, record: left, name: "Una O'Neill", mergedAt: '2027-03-31T09:00:00.000Z' }])
    w.later(60 * MINUTE)
    const second = numbered('kim.kunde@northwind.test')
    await w.apps.do('hubspot', 'merge', { contact: 'kim.kunde@northwind.test', into: LEFT })
    w.later(MINUTE)
    expect(told(await w.happened('records-merged', { object: 'contacts' })).output).toMatchObject([{ gone: second, record: left, mergedAt: '2027-03-31T10:01:00.000Z' }])
  })
  test('without the right to read contacts the change goes as before', async () => {
    const left = numbered(LEFT)
    w.onTheWay(([method, { pathname }], send) => (method === 'GET' && pathname.endsWith(`/contacts/${left}`) ? Promise.resolve(Response.json({ category: 'MISSING_SCOPES', message: 'no' }, { status: 403 })) : send()))
    await w.done('change-contact', { contact: left, jobTitle: 'CFO' })
  })
  test('nothing is changed while nobody can say whether it is still the same record', async () => {
    const left = numbered(LEFT)
    w.onTheWay(([method, { pathname }], send) => (method === 'GET' && pathname.endsWith(`/contacts/${left}`) ? Promise.resolve(new Response('', { status: 503 })) : send()))
    await w.notDone('change-contact', { contact: left, jobTitle: 'CFO' }, /Nothing was changed/, 'system_away')
  })
})
