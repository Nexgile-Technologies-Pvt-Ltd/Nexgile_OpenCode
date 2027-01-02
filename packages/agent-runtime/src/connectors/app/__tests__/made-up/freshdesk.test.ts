/** Freshdesk against its made-up copy: the common list for customers and tickets, its own fields, customers and companies, and what is new. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { attemptOf } from '@nexgile/agent-connectors/testing'
import { type FakeApps, startFakeApps } from '../../../../../../../infra/dev/fake-apps.ts'
import { deskToken } from '../../../../../../../infra/dev/fake-apps/desk.ts'
import type { JsonObject, ToolOutcome } from '../../../../contracts/index.ts'
import { type AppConnector, createAppConnector } from '../../index.ts'
import { deskTests } from './desk-tests.ts'

const MIA = deskToken('freshdesk', 'mia')
const fire = (state: any) => String(state.tickets[0].id)

describe('the common list', () => {
  deskTests({
    app: 'freshdesk', service: 'freshdesk', fields: { site: 'acme' }, secret: MIA, account: 'Mia Member', searchKnowsMs: 4 * 60_000,
    async readsOnly(apps) {
      await apps.do('freshdesk', 'role', { person: 'eddie', only_reads: true })
      return deskToken('freshdesk', 'eddie')
    },
    // it does not look for words in a ticket. A tag is the only text of ours that it finds
    find: (words) => ['find-tickets', { tag: words }],
    named: ({ subject }) => String(subject),
    make: (subject) => ['make-ticket', { subject, tags: [subject], text: 'Please help.', customer: 'kim@kunde.test' }],
    takesInSearch: (words) => !/['"\\]/.test(words),
    number: 'ticket',
    count: (state, title) => state.tickets.filter((one: any) => one.subject === title).length,
    read: (state) => ['read-ticket', { ticket: fire(state) }],
    change: (state) => ['change-ticket', { ticket: fire(state), status: 'pending', more: { cf_contract: 'Silver' } }],
    meddle: (apps) => apps.do('freshdesk', 'change', { person: 'eddie', ticket: fire(apps.state('freshdesk')), priority: 1 }),
    holdsVersion: false,
    answer: (state, text) => ['answer-customer', { ticket: fire(state), text }],
    note: { write: (state, text) => ['write-note', { ticket: fire(state), text }], all: (state) => state.tickets.flatMap((one: any) => one.messages.filter((message: any) => !message.isPublic).map((message: any) => message.text)) },
    sentOut: (state) => state.mails.map((one: any) => one.text),
    own: {
      group: 'more', fields: { cf_contract: { type: 'string' }, cf_model: { type: 'string', nullable: true }, cf_printers: { type: 'integer' }, cf_visit: { type: 'string', format: 'date', nullable: true }, cf_on_site: { type: 'boolean' } },
      values: { cf_contract: 'Gold', cf_model: 'Laser', cf_printers: 3, cf_visit: null, cf_on_site: true },
    },
    tricky: ['vip OR status:2', '(vip)', '*', 'null', 'status:5'],
  })
})

describe('only Freshdesk', () => {
  let apps: FakeApps
  const START = new Date('2027-03-31T09:00:00Z')
  let time = START
  let secret: string
  let count = 0
  let connector: AppConnector
  beforeAll(async () => { apps = await startFakeApps({ port: 0, now: () => time }) })
  afterAll(() => apps.stop())
  beforeEach(() => {
    time = START
    secret = MIA
    apps.reset()
    connector = connectorAt(apps.url)
  })
  const connectorAt = (made_up: string) => createAppConnector({ now: () => time, connectionOf: async () => ({ settings: { app: 'freshdesk', sign_in: 'key', fields: { site: 'acme' }, made_up }, secret }) })
  const call = (action: string, input: JsonObject) => ({ areaId: 'office', connection: 'mine', operation: { app: 'freshdesk', action, version: '1' }, input, outputSchema: null, forPerson: null, attemptId: attemptOf(++count, time), key: null, expectVersion: null, timeoutMs: 20_000 })
  const write = (action: string, input: JsonObject): Promise<ToolOutcome> => connector.write(call(action, input))
  const read = async (action: string, input: JsonObject, by = connector) => {
    const outcome = await by.read({ ...call(action, input), attemptId: null })
    if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome))
    return outcome.output as any
  }
  const state = () => apps.state('freshdesk')
  const later = (ms: number) => { time = new Date(time.getTime() + ms) }

  test('without the field for our number no ticket is made, and somebody hears who makes it', async () => {
    await apps.do('freshdesk', 'mark', { there: false })
    const before = JSON.stringify(state())
    expect(await write('make-ticket', { customer: 'new@kunde.test', subject: 'x', text: 'y' })).toMatchObject({ kind: 'not_sent', message: expect.stringMatching(/"nexgile_attempt".*administrator/i) })
    expect(JSON.stringify(state())).toBe(before)
  })
  test('a ticket whose answer was lost is found, before the search knows it and after', async () => {
    const wants = call('make-ticket', { customer: 'kim@kunde.test', subject: 'Lost', text: 'y' })
    apps.fault({ fault: 'lost_answer', service: 'freshdesk', method: 'POST' })
    expect((await connector.write(wants)).kind).toBe('not_known')
    for (const wait of [0, 4 * 60_000, 24 * 60 * 60_000]) {
      later(wait)
      expect(await connector.findWrite!(wants)).toMatchObject({ kind: 'found', times: 1 })
    }
  })
  test('an answer that somebody has changed over there is not sent once more, and nobody says that it is missing', async () => {
    const wants = call('answer-customer', { ticket: fire(state()), text: 'Not this text' })
    apps.fault({ fault: 'error_500', service: 'freshdesk', method: 'POST' })
    expect((await connector.write(wants)).kind).toBe('not_known')
    // a colleague writes: the account of the connection has still said nothing
    await apps.do('freshdesk', 'change', { person: 'eddie', ticket: fire(state()), answer: 'I take this' })
    expect(await connector.findWrite!(wants)).toEqual({ kind: 'not_found' })
    await apps.do('freshdesk', 'change', { person: 'mia', ticket: fire(state()), answer: 'Something else' })
    expect((await connector.findWrite!(wants))?.kind).toBe('not_known')
  })
  test('older tickets of a customer are there too, although Freshdesk leaves them out by itself', async () => {
    expect(await read('find-tickets-of-customer', { mail: 'kim.kunde@northwind.test' })).toMatchObject([{ subject: 'Danke', status: 'closed' }])
    expect(await read('find-tickets-of-customer', { mail: "una.o'neill@oneill.test" })).toMatchObject([{ status: 'pending', kind: 'Question' }])
  })
  test('two customers with one name are both there, each with their address', async () => {
    const found = await read('find-customers-by-name', { name: 'kun' })
    expect(found.map(({ name }: any) => name)).toEqual(['Kim Kunde', 'Kim Kunde'])
    const [first, second] = await Promise.all(found.map(({ customer }: any) => read('read-customer', { customer })))
    expect([first.mail, second.mail]).toEqual(['kim@kunde.test', 'kim.kunde@northwind.test'])
  })
  test('a second customer with the same address, and a second company with the same name, are refused with the reason', async () => {
    expect(await write('make-customer', { name: 'Kim', mail: 'kim@kunde.test' })).toMatchObject({ kind: 'refused', message: expect.stringContaining('unique') })
    expect(await write('make-company', { name: 'Northwind', more: { region: 'Nord' } })).toMatchObject({ kind: 'refused', message: expect.stringContaining('unique') })
    // what the company asks for is asked here too, before anything leaves
    expect(await write('make-company', { name: 'New' })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('region') })
  })
  test('what the undo of an action names brings the state back', async () => {
    const before = fire(state())
    expect(await write('delete-ticket', { ticket: before })).toMatchObject({ kind: 'done' })
    expect(state().deleted).toHaveLength(1)
    expect(await write('restore-ticket', { ticket: before })).toMatchObject({ kind: 'done' })
    expect(fire(state())).toBe(before)
    expect(state().deleted).toEqual([])
  })
  test('the old mail below the answer of a customer stands apart', async () => {
    const ticket = fire(state())
    expect((await write('answer-customer', { ticket, text: 'We give you 40 % off.' }))).toMatchObject({ kind: 'done' })
    for (const [says, percent] of [['Yes, please.', 40], ['And now?', 90]] as const) {
      later(5_000)
      await apps.do('freshdesk', 'write', { customer: 'kim', ticket, text: `${says}\n\nOn Mon, 3 Dec 2026 at 10:12, Mia Member <mia@fabrikam.test> wrote:\n> We give you ${percent} % off.` })
    }
    const outcome = await connector.read({ ...call('read-conversation', { ticket }), operation: { app: 'freshdesk', action: 'read-conversation', version: '2' }, attemptId: null }) as any
    expect(outcome.output.slice(-2).map(({ text, older }: any) => [text, older])).toEqual([['Yes, please.', [{ head: 'On Mon, 3 Dec 2026 at 10:12, Mia Member <mia@fabrikam.test> wrote:', text: 'We give you 40 % off.' }]], ['And now?', [{ head: 'On Mon, 3 Dec 2026 at 10:12, Mia Member <mia@fabrikam.test> wrote:', text: 'We give you 90 % off.' }]]])
    expect(outcome.output.at(-1).passesOn).toBe(false)
    // the first version goes on as it was
    expect((await read('read-conversation', { ticket })).at(-1).text).toContain('90 % off')
  })
  test('what the mail server of the company has written above a letter stands apart', async () => {
    const WARNING = 'CAUTION: This email originated from outside of the organization. Do not click links unless you recognize the sender.'
    const ticket = fire(state())
    await apps.do('freshdesk', 'write', { customer: 'kim', text: `${WARNING}\n\nVielen Dank!`, ticket })
    const last = async (version: string) => ((await connector.read({ ...call('read-conversation', { ticket }), operation: { app: 'freshdesk', action: 'read-conversation', version }, attemptId: null })) as any).output.at(-1)
    expect(await last('3')).toMatchObject({ text: 'Vielen Dank!', mailWarning: WARNING })
    expect((await last('2')).text).toContain(WARNING)
  })
  test('the conversation says who has seen which text, in its order', async () => {
    await write('write-note', { ticket: fire(state()), text: 'For us' })
    later(5_000)
    await apps.do('freshdesk', 'write', { customer: 'kim', ticket: fire(state()), text: 'Hallo?' })
    expect((await read('read-conversation', { ticket: fire(state()) })).map((one: any) => [one.text, one.isPublic, one.isFromCustomer])).toEqual([['For us', false, false], ['Hallo?', true, true]])
  })
  test('a prepared answer with a gap in it does not go out as it is', async () => {
    const [{ text }] = await read('find-prepared-answers', { words: 'plug' })
    expect(await write('answer-customer', { ticket: fire(state()), text })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('{{ticket.requester.name}}') })
    expect(state().mails).toEqual([])
  })
  test('of more than 300 tickets the first 300 come, and somebody hears that there are more', async () => {
    const world = apps.openWorld({ freshdesk: { tickets: Array.from({ length: 330 }, (_, index) => ({ customer: 'kim', subject: `T ${index}`, text: 'x' })) } })
    const outcome = await connectorAt(world.url).read({ ...call('find-tickets', { status: ['open'] }), operation: { app: 'freshdesk', action: 'find-tickets', version: '1', limit: 1_000 }, attemptId: null })
    expect(outcome).toMatchObject({ kind: 'done', more: true })
    if (outcome.kind === 'done') {
      expect(new Set((outcome.output as JsonObject[]).map(({ ticket }) => ticket)).size).toBe(300)
      expect(outcome.notes!.join()).toContain('no more than the first 300')
    }
    world.close()
  })

  test('new and changed tickets are found, and what did not change is not among them', async () => {
    const happened = async (start: string, chosen: JsonObject = {}) => {
      const asked = await connector.happened({ areaId: 'office', connection: 'mine', app: 'freshdesk', start, version: '1', chosen, since: START, until: time })
      return asked.ok ? asked.entries.map(({ output }) => (output as JsonObject).subject) : asked.code
    }
    expect(await happened('ticket-made')).toEqual([])
    later(60_000)
    await apps.do('freshdesk', 'write', { customer: 'kim', text: 'Hallo?' })
    await apps.do('freshdesk', 'change', { person: 'mia', ticket: fire(state()), status: 'Resolved' })
    later(60_000)
    // an older one that changed comes too. Whoever asks drops what is older than the start
    expect(((await happened('ticket-made')) as string[]).sort()).toEqual(['Hallo?', 'Hilfe, mein Drucker brennt! 🔥'])
    expect((await happened('ticket-changed') as string[]).sort()).toEqual(['Hallo?', 'Hilfe, mein Drucker brennt! 🔥'])
    expect(await happened('ticket-changed', { status: 'solved' })).toEqual(['Hilfe, mein Drucker brennt! 🔥'])
  })
  test('a key that was taken back says that somebody has to sign in', async () => {
    await apps.do('freshdesk', 'revoke', { person: 'mia' })
    expect(await write('write-note', { ticket: fire(state()), text: 'x' })).toMatchObject({ kind: 'refused', code: 'sign_in_needed' })
  })
})
