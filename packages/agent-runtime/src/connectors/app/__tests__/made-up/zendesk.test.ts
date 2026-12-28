/** Zendesk against its made-up copy: the common list for customers and tickets, macros, and what is new. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { DEV_ZENDESK, type FakeApps, startFakeApps, zendeskField, zendeskMacro } from '../../../../../../../infra/dev/fake-apps.ts'
import { deskToken } from '../../../../../../../infra/dev/fake-apps/desk.ts'
import type { JsonObject, ToolOutcome } from '../../../../contracts/index.ts'
import { createAppConnector } from '../../index.ts'
import { deskTests } from './desk-tests.ts'

const [ADAM, MIA] = [deskToken('zendesk', 'adam'), deskToken('zendesk', 'mia')]
const fire = (state: any) => String(state.tickets[0].id)

describe('the common list', () => {
  deskTests({
    app: 'zendesk', service: 'zendesk', fields: { site: 'acme' }, secret: MIA, account: 'Mia Member', searchKnowsMs: 3 * 60_000,
    async readsOnly(apps) {
      const answer = await fetch(`${apps.at('acme.zendesk.com')}/oauth/tokens`, { method: 'POST', body: new URLSearchParams({ client_id: DEV_ZENDESK.clientId, client_secret: DEV_ZENDESK.clientSecret, grant_type: 'client_credentials', scope: 'tickets:read users:read' }) })
      return ((await answer.json()) as { access_token: string }).access_token
    },
    find: (words) => ['find-tickets', { words }],
    named: ({ subject }) => String(subject),
    make: (subject) => ['make-ticket', { subject, text: 'Please help.', customer: 'kim@kunde.test' }],
    number: 'ticket',
    count: (state, title) => state.tickets.filter((one: any) => one.subject === title).length,
    read: (state) => ['read-ticket', { ticket: fire(state) }],
    change: (state) => ['change-ticket', { ticket: fire(state), status: 'pending', more: { [zendeskField('contract')]: 'contract_silver' } }],
    meddle: (apps) => apps.do('zendesk', 'change', { person: 'eddie', ticket: fire(apps.state('zendesk')), priority: 'low' }),
    holdsVersion: true,
    answer: (state, text) => ['answer-customer', { ticket: fire(state), text }],
    note: { write: (state, text) => ['write-note', { ticket: fire(state), text }], all: (state) => state.tickets.flatMap((one: any) => one.comments.filter((comment: any) => !comment.isPublic).map((comment: any) => comment.body)) },
    sentOut: (state) => state.mails.map((one: any) => one.text),
    own: {
      group: 'more', fields: { [zendeskField('contract')]: { type: 'string' }, [zendeskField('serial')]: { type: 'string', maxLength: 40 }, [zendeskField('printers')]: { type: 'integer' }, [zendeskField('visit')]: { type: 'string', nullable: true } },
      values: { [zendeskField('contract')]: 'contract_gold', [zendeskField('serial')]: 'DR-4711', [zendeskField('printers')]: 3, [zendeskField('visit')]: null },
    },
    tricky: ['status:open', '-status:closed', '*', 'druck*', 'created>2020', 'zzz OR drucker'],
  })
})

describe('only Zendesk', () => {
  let apps: FakeApps
  const START = new Date('2027-03-31T09:00:00Z')
  let time = START
  let secret: string
  beforeAll(async () => { apps = await startFakeApps({ port: 0, now: () => time }) })
  afterAll(() => apps.stop())
  beforeEach(() => {
    time = START
    secret = MIA
    apps.reset()
  })
  const connector = createAppConnector({ connectionOf: async () => ({ settings: { app: 'zendesk', sign_in: 'key', fields: { site: 'acme' }, made_up: apps.url }, secret }) })
  const call = (action: string, input: JsonObject) => ({ areaId: 'office', connection: 'mine', operation: { app: 'zendesk', action, version: '1' }, input, outputSchema: null, forPerson: null, attemptId: 'attempt-1', key: null, expectVersion: null, timeoutMs: 20_000 })
  const write = (action: string, input: JsonObject): Promise<ToolOutcome> => connector.write(call(action, input))
  const read = async (action: string, input: JsonObject) => {
    const outcome = await connector.read({ ...call(action, input), attemptId: null })
    if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome))
    return outcome.output as any
  }
  const state = () => apps.state('zendesk')
  const ticket = () => fire(state())

  test('a macro that writes to the customer is used only by the action that says so', async () => {
    const before = JSON.stringify(state())
    expect(await write('use-macro', { ticket: ticket(), macro: zendeskMacro('pull') })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('This macro writes to the customer.') })
    expect(await write('answer-with-macro', { ticket: ticket(), macro: zendeskMacro('escalate') })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('This macro writes nothing to the customer.') })
    expect(await write('use-macro', { ticket: ticket(), macro: zendeskMacro('follow') })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('"followers"') })
    expect(JSON.stringify(state())).toBe(before)
  })
  test('a macro does all that it says, and nothing else', async () => {
    expect(await write('use-macro', { ticket: ticket(), macro: zendeskMacro('escalate') })).toMatchObject({ kind: 'done' })
    expect(state().tickets[0]).toMatchObject({ priority: 'urgent', status: 'open', tags: ['vip', 'second_line'], fields: { 'On site': true, Contract: 'contract_gold' }, comments: [{}, { isPublic: false, body: `Escalated, please look at ticket ${ticket()} today.` }] })
    expect(state().mails).toEqual([])
    expect(await write('answer-with-macro', { ticket: ticket(), macro: zendeskMacro('pull') })).toMatchObject({ kind: 'done' })
    expect(state().mails).toMatchObject([{ to: 'kim@kunde.test', text: expect.stringContaining('Hallo Kim Kunde') }])
  })
  test('two customers with one name are both there, each with their address', async () => {
    const found = await read('find-customers', { name: 'Kim Kunde' })
    expect(found.map((one: any) => one.mail)).toEqual(['kim@kunde.test', 'kim.kunde@northwind.test'])
    expect(await read('find-customers', { mail: "una.o'neill@oneill.test" })).toMatchObject([{ name: "Una O'Neill" }])
    expect(await read('find-tickets', { customer: 'kim@kunde.test' })).toHaveLength(1)
  })
  test('the conversation says which text the customer has seen', async () => {
    await write('write-note', { ticket: ticket(), text: 'For us' })
    expect((await read('read-conversation', { ticket: ticket() })).map((one: any) => [one.text, one.isPublic])).toEqual([['Die Farben sind sehr schön.\nWas soll ich tun?', true], ['For us', false]])
  })
  test('a choice that is not there is refused before anything leaves, with those that are', async () => {
    const outcome = await write('change-ticket', { ticket: ticket(), more: { [zendeskField('contract')]: 'Gold' } })
    expect(outcome).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('"contract_gold", "contract_silver", "contract_none"') })
    expect(await write('change-ticket', { ticket: ticket(), more: { [zendeskField('score')]: 5 } })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('may not write') })
  })
  test('an article of the help centre, and no draft', async () => {
    const [found, ...more] = await read('find-articles', { words: 'refund' })
    expect(more).toEqual([])
    expect(await read('read-article', { article: found.article })).toMatchObject({ title: 'How a refund works', html: '<p>We pay a refund within <strong>14 days</strong>.</p>' })
  })

  test('new and changed tickets are found, for an administrator, and nothing is lost in the last minute', async () => {
    const happened = async (start: string) => {
      const asked = await connector.happened({ areaId: 'office', connection: 'mine', app: 'zendesk', start, version: '1', chosen: {}, since: new Date('2027-03-31T08:59:30Z'), until: time })
      return asked.ok ? asked.entries.map(({ output }) => (output as JsonObject).subject) : asked.code
    }
    // the right alone does not help, so whoever reads this has to know whose account it takes
    const refused = await connector.happened({ areaId: 'office', connection: 'mine', app: 'zendesk', start: 'ticket-made', version: '1', chosen: {}, since: time, until: time })
    expect(refused).toMatchObject({ ok: false, code: 'not_allowed', message: expect.stringMatching(/"Forbidden" Only the account of an administrator gets the list of new and changed tickets from Zendesk\. It needs the right "Read tickets" \(tickets:read\)\./) })
    expect(await happened('ticket-made')).toBe('not_allowed')
    secret = ADAM
    // the moment in which somebody turns it on
    expect(await happened('ticket-made')).toEqual([])
    time = new Date(time.getTime() + 60_000)
    await apps.do('zendesk', 'write', { customer: 'kim', text: 'Hallo?' })
    await apps.do('zendesk', 'change', { person: 'mia', ticket: ticket(), status: 'solved' })
    time = new Date(time.getTime() + 61_000)
    expect(await happened('ticket-made')).toContain('Hallo?')
    expect((await happened('ticket-changed') as string[]).sort()).toEqual(['Hallo?', 'Hilfe, mein Drucker brennt! 🔥'])
  })
})
