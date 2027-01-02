/** Whom an area for tests reaches for real (#2215, docs/agents/only-a-test.md): what is looked at, without a gateway around it. */
import { describe, expect, test } from 'bun:test'
import type { TestsReach } from '@nexgile/agent-spec/tests-reach'
import type { JsonObject } from '../../contracts/index.ts'
import { RealPeopleInTests, type RealPeopleAsked } from '../index.ts'

const NOTHING: RealPeopleAsked['there'] = { everybody: false, answers: false, ours: [], to: [] }
const SCOPE = { areaId: 'trials', caseId: 'c', runId: 'r', releaseDigest: 'd' } as RealPeopleAsked['scope']
/** `northwind.eu` is the company. `read`: who stands in the mails that were read. */
function looker({ people = [], connections = [], read = [], isReal = false }: Partial<TestsReach> & { read?: string[]; isReal?: boolean } = {}) {
  return new RealPeopleInTests({
    of: () => (isReal ? null : { people, connections }),
    recipients: { outside: async (_area, all, ours) => [...new Set(all)].filter((one) => !one.endsWith('@northwind.eu') && !ours.includes(one)), inMailsRead: async () => read },
  })
}
interface Asked { id?: string; title?: string; app?: string; operation?: JsonObject; there?: Partial<RealPeopleAsked['there']>; asker?: string | null; rule?: Parameters<typeof looker>[0] }
const look = (input: JsonObject, { id = 'send-mail', title = 'Send', app, operation = { method: 'POST', path: '/mails' }, there = {}, asker = null, rule }: Asked = {}) =>
  looker(rule).look({ scope: SCOPE, observationIds: [], action: { id, title, connection: 'mailer', app, operation }, input, there: { ...NOTHING, ...there }, asker })
const [ANNA, BEN] = ['anna@lampworld.com', 'ben@gmail.com']
const TEXT = { subject: 'Your lamps', text: 'They are on their way.' }

describe('which connections are looked at', () => {
  test('those through which something can go to somebody, in an area for tests', () => {
    const at = (kind: string, rule?: Parameters<typeof looker>[0], connection: string | undefined = 'mail') => looker(rule).isFor('trials', { kind, connection })
    for (const kind of ['http', 'mcp', 'a2a', 'app', 'servicenow', 'worker']) expect([kind, at(kind), at(kind, { isReal: true }), at(kind, { connections: ['mail'] }), at(kind, { connections: ['other'] })]).toEqual([kind, true, false, false, true])
    for (const kind of ['sql', 'sharepoint', 'documents', 'knowledge', 'web', 'sftp', 'git', 'tables']) expect([kind, at(kind)]).toEqual([kind, false])
  })
})

describe('who gets something from an action of a system of the company', () => {
  test('whoever stands in a field for that, and nobody of the company', async () => {
    expect(await look({ to: [ANNA, 'mia@northwind.eu'], cc: BEN, ...TEXT })).toEqual({ at: ['/to/0', '/cc'], inPackage: false, answers: false, everybody: false })
    expect(await look({ to: 'mia@northwind.eu', ...TEXT })).toBeNull()
  })
  test('and every other address of an action that writes to somebody, but not the one that sends it', async () => {
    expect(await look({ invoice: 'R-1', customerMail: ANNA, from: 'shop@lampworld.com', replyTo: BEN }, { id: 'send-reminder' })).toMatchObject({ at: ['/customerMail'] })
    expect(await look({ customerMail: ANNA, message: 'They are here.' }, { id: 'make-ticket' })).toMatchObject({ at: ['/customerMail'] })
    expect(await look({ customerMail: ANNA, name: 'Anna' }, { id: 'make-customer' })).toBeNull()
  })
  test('an address in the middle of a text gets nothing, and neither does one in what is only written down', async () => {
    expect(await look({ to: 'mia@northwind.eu', subject: 'A letter', text: `${ANNA} has written.` })).toBeNull()
    expect(await look({ to: ANNA, ...TEXT }, { id: 'draft-mail' })).toBeNull()
    expect(await look({ customerMail: ANNA, text: 'Called.' }, { id: 'write-down-call' })).toBeNull()
  })
  test('several in one field, and one with a name in front', async () => {
    expect(await look({ to: `Anna Hill <${ANNA}>; mia@northwind.eu`, ...TEXT })).toMatchObject({ at: ['/to'] })
    expect(await look({ recipients: [{ name: 'Mia', mail: 'mia@northwind.eu' }, { name: 'Ben', mail: BEN }], ...TEXT })).toMatchObject({ at: ['/recipients/1/mail'] })
  })
  test('an address that stands in the package itself', async () => {
    expect(await look({ invoice: 'R-1' }, { id: 'send-invoice', operation: { method: 'POST', path: '/mails', body: { to: 'tax@office-miller.com', from: 'no-reply@lampworld.com' } } })).toEqual({ at: [], inPackage: true, answers: false, everybody: false })
    expect(await look({ invoice: 'R-1' }, { id: 'send-invoice', operation: { method: 'POST', path: '/mails', body: { to: 'books@northwind.eu' } } })).toBeNull()
  })
  test('a telephone, with its country and without, because nobody can say that it is one of ours', async () => {
    for (const to of ['+49 170 1234567', '0170 1234567', '491701234567']) expect([to, await look({ to, text: 'They are here.' }, { id: 'send-sms' })]).toEqual([to, { at: ['/to'], inPackage: false, answers: false, everybody: false }])
    expect(await look({ customer: '4711', amount: '40.00' }, { id: 'send-text' })).toBeNull()
  })
})

describe('who gets something from a ready connection', () => {
  const GOOGLE = { app: 'google-workspace', id: 'invite', operation: { action: 'make-event', version: '1' } }
  test('whoever its description names, whatever the package calls the field', async () => {
    expect(await look({ customers: [ANNA, 'mia@northwind.eu'], subject: 'Lamps' }, { ...GOOGLE, there: { to: [ANNA, 'mia@northwind.eu'] } })).toMatchObject({ at: ['/customers/0'] })
    expect(await look({ subject: 'Lamps' }, { ...GOOGLE, there: { to: [ANNA] } })).toMatchObject({ at: [], inPackage: true })
    // the address of a customer in a field of a record gets nothing
    expect(await look({ mail: ANNA, name: 'Anna' }, { app: 'hubspot', id: 'make-contact', operation: { action: 'make-contact', version: '1' } })).toBeNull()
  })
  test('nobody from a draft, and nobody who is taken out', async () => {
    for (const action of ['draft-mail', 'remove-member', 'delete-mail']) expect([action, await look({ to: [ANNA], person: BEN }, { app: 'google-workspace', id: 'note', operation: { action, version: '1' }, there: { to: [ANNA, BEN] } })]).toEqual([action, null])
    // what the package calls it does not count
    expect(await look({ to: [ANNA] }, { app: 'google-workspace', id: 'draft-and-save', operation: { action: 'send-mail', version: '2' }, there: { to: [ANNA] } })).toMatchObject({ at: ['/to/0'] })
  })
  test('nobody from a made-up copy of the system', async () => expect(await look({ customers: [ANNA] }, { ...GOOGLE, there: { to: [ANNA], answers: true, everybody: true, isMadeUp: true } })).toBeNull())
  test('one person in a chat program', async () => {
    const telegram = { app: 'telegram', id: 'tell', operation: { action: 'send-message', version: '1' } }
    expect(await look({ chat: '8123456', text: 'They are here.' }, telegram)).toMatchObject({ at: ['/chat'] })
    expect(await look({ chat: '-100812345', text: 'They are here.' }, telegram)).toBeNull()
  })
  test('whoever is answered, as far as the letters say who that is', async () => {
    const zendesk = { app: 'zendesk', id: 'answer', operation: { action: 'answer-customer', version: '1' }, there: { answers: true } }
    const answer = { ticket: '35', text: 'They are on their way.' }
    expect(await look(answer, zendesk)).toEqual({ at: [], inPackage: false, answers: true, everybody: false })
    expect(await look(answer, { ...zendesk, rule: { read: [ANNA, 'mia@northwind.eu'] } })).toMatchObject({ answers: true })
    for (const read of [['mia@northwind.eu'], ['tester@agency.com'], ['anna@shop.test']]) expect([read, await look(answer, { ...zendesk, rule: { people: ['agency.com'], read } })]).toEqual([read, null])
  })
  test('everybody', async () => expect(await look({ text: 'New lamps!' }, { app: 'linkedin', id: 'post', operation: { action: 'write-post', version: '1' }, there: { everybody: true } })).toEqual({ at: [], inPackage: false, answers: false, everybody: true }))
})

describe('who knows that it is a test', () => {
  const rule = { people: ['agency.com', 'ben.test@gmail.com', '+49 170 1234567'] }
  test('is asked about no more: a domain with those below it, an address however it is written, a telephone', async () => {
    for (const to of ['x@agency.com', 'X@mail.Agency.com', 'bentest@googlemail.com', 'ben.test+two@gmail.com']) expect([to, await look({ to, ...TEXT }, { rule })]).toEqual([to, null])
    for (const to of ['+49 (0)170 1234567', '0049 170 1234567', '0170 1234567', '491701234567']) expect([to, await look({ to, text: 'Here.' }, { id: 'send-sms', rule })]).toEqual([to, null])
    for (const to of ['x@myagency.com', 'x@agency.com.evil.org', 'ben@gmail.com']) expect([to, await look({ to, ...TEXT }, { rule })]).toMatchObject([to, { at: ['/to'] }])
    expect(await look({ to: '+49 170 7654321', text: 'Here.' }, { id: 'send-text', rule })).toMatchObject({ at: ['/to'] })
  })
  test('only the others are named', async () => expect(await look({ to: ['x@agency.com', ANNA], ...TEXT }, { rule })).toMatchObject({ at: ['/to/1'] }))
  test('nobody lives at a domain of the standards, and whoever asked for it gets it', async () => {
    for (const to of ['anna@shop.test', 'anna@example.com', 'anna@x.invalid']) expect([to, await look({ to, ...TEXT })]).toEqual([to, null])
    expect(await look({ to: BEN, ...TEXT }, { asker: 'Ben@Gmail.com' })).toBeNull()
    expect(await look({ to: 'eva@lampworld.com', ...TEXT }, { asker: ANNA })).toMatchObject({ at: ['/to'] })
  })
})
