/** HubSpot against its made-up copy: the common list for customers and tickets, its own properties, conversations, and what is new. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { attemptOf } from '@nexgile/agent-connectors/testing'
import { DEV_HUBSPOT, type FakeApps, startFakeApps } from '../../../../../../../infra/dev/fake-apps.ts'
import { deskToken } from '../../../../../../../infra/dev/fake-apps/desk.ts'
import type { JsonObject, ToolOutcome } from '../../../../contracts/index.ts'
import { type AppConnector, createAppConnector } from '../../index.ts'
import { deskTests } from './desk-tests.ts'

const MIA = deskToken('hubspot', 'mia')
const fire = (state: any) => String(state.tickets[0].id)
/** The access of an app for which a person has agreed to fewer rights. */
async function accessFor(apps: FakeApps, scopes: readonly string[]): Promise<string> {
  const back = 'http://127.0.0.1:1/callback'
  const query = new URLSearchParams({ client_id: DEV_HUBSPOT.clientId, redirect_uri: back, response_type: 'code', scope: scopes.join(' '), as: 'mia' })
  const agreed = await fetch(`${apps.at('app.hubspot.com')}/oauth/authorize?${query}`, { redirect: 'manual' })
  const code = new URL(agreed.headers.get('location')!).searchParams.get('code')!
  const answer = await fetch(`${apps.at('api.hubspot.com')}/oauth/2026-09/token`, { method: 'POST', body: new URLSearchParams({ client_id: DEV_HUBSPOT.clientId, client_secret: DEV_HUBSPOT.clientSecret, grant_type: 'authorization_code', code, redirect_uri: back }) })
  return ((await answer.json()) as { access_token: string }).access_token
}

describe('the common list', () => {
  deskTests({
    app: 'hubspot', service: 'hubspot', secret: MIA, account: 'app-eu1.hubspot.com', searchKnowsMs: 60_000,
    readsOnly: (apps) => accessFor(apps, ['oauth', 'crm.objects.tickets.read']),
    find: (words) => ['find-tickets', { words }],
    named: ({ subject }) => String(subject),
    make: (subject) => ['make-ticket', { subject, text: 'Please help.', stage: '1' }],
    number: 'ticket',
    count: (state, title) => state.tickets.filter((one: any) => one.subject === title).length,
    read: (state) => ['read-ticket', { ticket: fire(state) }],
    change: (state) => ['change-ticket', { ticket: fire(state), stage: '2', more: { contract_level: 'silver' } }],
    meddle: (apps) => apps.do('hubspot', 'change', { person: 'eddie', ticket: fire(apps.state('hubspot')), properties: { hs_ticket_priority: 'LOW' } }),
    holdsVersion: false,
    answer: (state, text) => ['answer-customer', { ticket: fire(state), text }],
    note: { write: (state, text) => ['write-note-on-ticket', { ticket: fire(state), text }], all: (state) => state.notes.map((one: any) => one.hs_note_body) },
    sentOut: (state) => state.mails.map((one: any) => one.text),
    own: {
      group: 'more', hidden: 'secret_word',
      fields: { contract_level: { type: 'string' }, serial: { type: 'string', maxLength: 40 }, printers: { type: 'integer' }, visit: { type: 'string', format: 'date', nullable: true }, on_site: { type: 'boolean' }, parts: { type: 'array', items: { type: 'string' } } },
      values: { contract_level: 'gold', serial: 'DR-4711', printers: 3, visit: null, on_site: true, parts: ['paper', 'ink'] },
    },
    tricky: ['status:open', '-refund danke', 'druck*', 'zzz OR drucker'],
  })
})

describe('only HubSpot', () => {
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
    connector = createAppConnector({ now: () => time, connectionOf: async () => ({ settings: { app: 'hubspot', sign_in: 'key', made_up: apps.url, per_second: 1_000 }, secret }) })
  })
  const call = (action: string, input: JsonObject) => ({ areaId: 'office', connection: 'mine', operation: { app: 'hubspot', action, version: '1' }, input, outputSchema: null, forPerson: null, attemptId: attemptOf(++count, time), key: null, expectVersion: null, timeoutMs: 20_000 })
  const write = (action: string, input: JsonObject): Promise<ToolOutcome> => connector.write(call(action, input))
  const read = async (action: string, input: JsonObject) => {
    const outcome = await connector.read({ ...call(action, input), attemptId: null })
    if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome))
    return outcome.output as any
  }
  const state = () => apps.state('hubspot')
  const later = (ms: number) => { time = new Date(time.getTime() + ms) }

  test('the notes on a ticket, a contact, a company and a deal are read with the newest first', async () => {
    const first = (list: string) => String(state()[list][0].id)
    for (const [kind, id] of [['ticket', first('tickets')], ['contact', first('contacts')], ['company', first('companies')], ['deal', first('deals')]] as const) {
      const there = (await read(`read-notes-of-${kind}`, { [kind]: id })) as Array<{ html: string }>
      for (const text of ['Called them.', 'They call back on Monday.']) {
        later(60_000)
        expect(await write(`write-note-on-${kind}`, { [kind]: id, text })).toMatchObject({ kind: 'done' })
      }
      later(60_000)
      expect((await read(`read-notes-of-${kind}`, { [kind]: id })).map(({ html }: { html: string }) => html)).toEqual(['They call back on Monday.', 'Called them.', ...there.map(({ html }) => html)])
    }
  })

  test('without the property for our mark nothing is made, and somebody hears who makes it', async () => {
    await apps.do('hubspot', 'mark', { there: false })
    const before = JSON.stringify(state().contacts)
    expect(await write('make-contact', { mail: 'new@kunde.test' })).toMatchObject({ kind: 'not_sent', code: 'bad_input', message: expect.stringMatching(/"nexgile_attempt".*administrator/) })
    expect(JSON.stringify(state().contacts)).toBe(before)
    // what needs no mark goes on
    expect(await write('change-ticket', { ticket: fire(state()), stage: '3' })).toMatchObject({ kind: 'done' })
    await apps.do('hubspot', 'mark', { there: true })
    later(61_000)
    expect(await write('make-contact', { mail: 'new@kunde.test' })).toMatchObject({ kind: 'done' })
  })
  test('a contact, a company, a deal and a ticket belong together, and each can be taken back', async () => {
    const made: Record<string, string> = {}
    for (const [kind, input] of [
      ['company', { name: 'Fabrik "Süd" & Co.', domain: 'sued.test' }],
      ['contact', { mail: 'neu@sued.test', firstName: 'Änne', lastName: 'Neu', company: '${company}' }],
      ['deal', { name: 'Zwei Drucker', amount: '0.10', stage: 'contractsent', closesAt: '2027-05-01T08:30:00Z', contact: '${contact}', company: '${company}', more: { discount: '7.25' } }],
      ['ticket', { subject: 'Wo ist er?', stage: '71', pipeline: '7', contact: '${contact}' }],
    ] as Array<[string, JsonObject]>) {
      const filled = JSON.parse(JSON.stringify(input).replace(/\$\{(\w+)\}/g, (_, name: string) => made[name]!)) as JsonObject
      const outcome = await write(`make-${kind}`, filled)
      expect(outcome).toMatchObject({ kind: 'done' })
      made[kind] = String((outcome as { output: JsonObject }).output[kind])
    }
    expect(await read('read-deal', { deal: made.deal! })).toMatchObject({ name: 'Zwei Drucker', amount: '0.1', closesAt: '2027-05-01T08:30:00.000Z', contacts: [{ contact: made.contact }], companies: [{ company: made.company }] })
    expect(await read('read-contact', { contact: made.contact! })).toMatchObject({ firstName: 'Änne', companies: [{ company: made.company }] })
    later(60_000)
    expect((await read('find-tickets', { contact: made.contact! })).map((one: any) => one.ticket)).toEqual([made.ticket])
    for (const kind of ['ticket', 'deal', 'contact', 'company']) {
      const wants = call(`delete-${kind}`, { [kind]: made[kind]! })
      expect(await connector.findWrite!(wants)).toMatchObject({ kind: 'not_found' })
      expect(await connector.write(wants)).toMatchObject({ kind: 'done' })
      expect(await connector.findWrite!(wants)).toMatchObject({ kind: 'found' })
    }
    expect(state().deleted).toHaveLength(4)
  })
  test('a change is found by what it did, and one that somebody undid meanwhile is not taken for done', async () => {
    const wants = call('change-ticket', { ticket: fire(state()), stage: '2', more: { parts: ['ink', 'paper'], printers: 4, visit: '2027-04-02' } })
    apps.fault({ fault: 'lost_answer', service: 'hubspot', method: 'PATCH' })
    expect((await connector.write(wants)).kind).toBe('not_known')
    expect(await connector.findWrite!(wants)).toMatchObject({ kind: 'found', times: 1 })
    expect(state().tickets[0]).toMatchObject({ hs_pipeline_stage: '2', parts: 'paper;ink', printers: '4', visit: '2027-04-02' })
    await apps.do('hubspot', 'change', { person: 'eddie', ticket: fire(state()), properties: { hs_pipeline_stage: '3' } })
    expect(await connector.findWrite!(wants)).toMatchObject({ kind: 'not_found' })
  })
  test('a value that HubSpot would refuse is refused before anything leaves, with the name of the field', async () => {
    const ticket = fire(state())
    const before = JSON.stringify(state().tickets)
    for (const [more, says] of [[{ contract_level: 'Gold' }, '"gold", "silver", "none"'], [{ hours_open: '5' }, 'may not write'], [{ printers: 'many' }, 'has to be a number'], [{ Contract_level: 'gold' }, 'has no field "Contract_level"']] as const) {
      expect(await write('change-ticket', { ticket, more: more as JsonObject })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining(says) })
    }
    expect(await write('change-ticket', { ticket, stage: '71' })).toMatchObject({ kind: 'refused', message: expect.stringContaining('not valid for pipeline') })
    expect(JSON.stringify(state().tickets)).toBe(before)
  })
  test('a second contact with the same address is refused, and says which one is there', async () => {
    expect(await write('make-contact', { mail: 'kim@kunde.test' })).toMatchObject({ kind: 'refused', message: expect.stringContaining('Existing ID') })
  })

  test('words without a letter would find everything, so they are refused', async () => {
    for (const words of ['"} , {"', '*', '%%', '🔥']) expect(await connector.read({ ...call('find-tickets', { words }), attemptId: null })).toMatchObject({ kind: 'refused', code: 'bad_input' })
    expect(await connector.read({ ...call('find-tickets', {}), attemptId: null })).toMatchObject({ kind: 'refused', code: 'bad_input' })
  })
  test('HubSpot takes six conditions at once: a seventh is refused here, and none is left out in silence', async () => {
    const six = { stage: '1', pipeline: '0', priority: 'HIGH', owner: '1', changedSince: '2026-01-01T00:00:00Z', madeSince: '2026-01-01T00:00:00Z' }
    expect((await connector.read({ ...call('find-tickets', six), attemptId: null })).kind).toBe('done')
    expect(await connector.read({ ...call('find-tickets', { ...six, contact: '1' }), attemptId: null }))
      .toMatchObject({ kind: 'refused', code: 'bad_input', message: expect.stringContaining('at most six conditions') })
  })
  test('two customers with one name are both there, each with their address', async () => {
    const found = await read('find-contacts', { words: 'Kim Kunde' })
    expect(found.map((one: any) => one.mail).sort()).toEqual(['kim.kunde@northwind.test', 'kim@kunde.test'])
    expect(await read('find-contacts', { mail: "una.o'neill@oneill.test" })).toMatchObject([{ firstName: 'Una' }])
  })
  test('the old mail below the answer of a customer stands apart, and only where the conversation does not have it', async () => {
    const ticket = fire(state())
    expect((await write('answer-customer', { ticket, text: 'We give you 40 % off.' }))).toMatchObject({ kind: 'done' })
    for (const [says, percent] of [['Yes, please.', 40], ['And now?', 90]] as const) {
      later(5_000)
      await apps.do('hubspot', 'write', { customer: 'kim', ticket, text: `${says}\n\nOn Mon, 3 Dec 2026 at 10:12, Mia Member <mia@fabrikam.test> wrote:\n> We give you ${percent} % off.` })
    }
    const outcome = await connector.read({ ...call('read-conversation', { ticket }), operation: { app: 'hubspot', action: 'read-conversation', version: '2' }, attemptId: null }) as any
    expect(outcome.output.slice(-2).map(({ text, older }: any) => [text, older])).toEqual([['Yes, please.', []], ['And now?', [{ head: 'On Mon, 3 Dec 2026 at 10:12, Mia Member <mia@fabrikam.test> wrote:', text: 'We give you 90 % off.' }]]])
    expect(outcome.output.at(-1).passesOn).toBe(false)
    // the first version goes on as it was
    expect((await read('read-conversation', { ticket })).at(-1).text).toContain('90 % off')
  })
  test('what the mail server of the company has written above a letter stands apart, and its mark does not go back to the customer', async () => {
    const WARNING = 'CAUTION: This email originated from outside of the organization. Do not click links unless you recognize the sender.'
    const { ticket } = await apps.do('hubspot', 'write', { customer: 'kim', subject: '[EXTERNAL] Order 4712', text: `${WARNING}\n\nVielen Dank!` })
    const last = async (version: string) => ((await connector.read({ ...call('read-conversation', { ticket }), operation: { app: 'hubspot', action: 'read-conversation', version }, attemptId: null })) as any).output.at(-1)
    expect(await last('4')).toMatchObject({ text: 'Vielen Dank!', mailWarning: `[EXTERNAL]\n${WARNING}` })
    expect((await last('3')).text).toContain(WARNING)
    const [eddie] = await read('find-colleagues', { mail: 'editor@acme.test' })
    expect(await write('answer-customer', { ticket, text: 'It is on its way.', user: eddie.user })).toMatchObject({ kind: 'done' })
    expect(state().mails.at(-1).subject).toMatch(/Order 4712/)
    expect(state().mails.at(-1).subject).not.toContain('EXTERNAL')
  })
  test('the conversation says which text the customer has seen, and an answer goes to who wrote last', async () => {
    const ticket = fire(state())
    expect(await write('answer-customer', { ticket, text: 'Pull the plug.' })).toMatchObject({ kind: 'done' })
    later(5_000)
    await apps.do('hubspot', 'write', { customer: 'kim', ticket, text: 'Done, thanks' })
    expect((await read('read-conversation', { ticket })).map((one: any) => [one.from, one.isFromCustomer, one.text])).toEqual([['Kim Kunde', true, 'Die Farben sind sehr schön.\nWas soll ich tun?'], ['Mia Member', false, 'Pull the plug.'], ['Kim Kunde', true, 'Done, thanks']])
    expect(state().mails).toMatchObject([{ to: 'kim@kunde.test', text: 'Pull the plug.' }])
  })
  test('nobody answers in the name of nobody', async () => {
    const refund = String(state().tickets.find((one: any) => one.subject === 'Refund').id)
    expect(await write('answer-customer', { ticket: refund, text: 'Hello' })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('in whose name') })
    const [eddie] = await read('find-colleagues', { mail: 'editor@acme.test' })
    expect(await write('answer-customer', { ticket: refund, text: 'Hello', user: eddie.user })).toMatchObject({ kind: 'done' })
    expect(state().mails).toMatchObject([{ to: 'otto@northwind.test', text: 'Hello' }])
  })
  test('the same text once more is another answer', async () => {
    const ticket = fire(state())
    await write('answer-customer', { ticket, text: 'We are on it' })
    later(10 * 60_000)
    const wants = call('answer-customer', { ticket, text: 'We are on it' })
    expect(await connector.findWrite!(wants)).toMatchObject({ kind: 'not_found' })
    expect(await connector.write(wants)).toMatchObject({ kind: 'done' })
    expect(state().mails).toHaveLength(2)
  })

  test('new and changed records are found, although the search is some moments behind', async () => {
    const happened = async (start: string, chosen: JsonObject = {}) => {
      const asked = await connector.happened({ areaId: 'office', connection: 'mine', app: 'hubspot', start, version: '1', chosen, since: START, until: time })
      return asked.ok ? asked.entries.map(({ output }) => (output as JsonObject).subject) : asked.code
    }
    expect(await happened('ticket-made')).toEqual([])
    later(5_000)
    await apps.do('hubspot', 'write', { customer: 'kim', text: 'Hallo?' })
    await apps.do('hubspot', 'change', { person: 'mia', ticket: fire(state()), properties: { hs_pipeline_stage: '4' } })
    later(61_000)
    expect(await happened('ticket-made')).toEqual(['Hallo?'])
    expect(((await happened('ticket-changed')) as string[]).sort()).toEqual(['Hallo?', 'Hilfe, mein Drucker brennt! 🔥'])
    expect(await happened('ticket-changed', { stage: '4' })).toEqual(['Hilfe, mein Drucker brennt! 🔥'])
  })
  test('a day whose calls are used up is said as that', async () => {
    await apps.do('hubspot', 'day', { calls: 0 })
    expect(await connector.read({ ...call('read-ticket', { ticket: fire(state()) }), attemptId: null })).toMatchObject({ kind: 'refused', code: 'day_used_up' })
  })
})
