/** Intercom against its made-up copy: the common list for customers and tickets, conversations, tickets of its kinds, customers and companies. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { attemptOf } from '@nexgile/agent-connectors/testing'
import { type FakeApps, startFakeApps } from '../../../../../../../infra/dev/fake-apps.ts'
import { deskToken } from '../../../../../../../infra/dev/fake-apps/desk.ts'
import type { JsonObject, ToolCall, ToolOutcome } from '../../../../contracts/index.ts'
import { type AppConnector, createAppConnector } from '../../index.ts'
import { deskTests } from './desk-tests.ts'

const MIA = deskToken('intercom', 'mia')
const MINUTE = 60_000
const fire = (state: any): string => state.conversations[0].id
const burns = (state: any): string => state.tickets[0].id

describe('the common list', () => {
  deskTests({
    app: 'intercom', service: 'intercom', fields: { region: 'api' }, secret: MIA, account: 'Acme', searchKnowsMs: 2 * MINUTE, missingKnownMs: 11 * MINUTE,
    async readsOnly(apps) {
      await apps.do('intercom', 'scopes', { person: 'eddie', only_reads: true })
      return deskToken('intercom', 'eddie')
    },
    find: (title) => ['find-tickets', { title }],
    named: ({ title }) => String(title),
    make: (title) => ['make-ticket', { type: '41', title, text: 'Please help.', customerMail: 'kim@kunde.test', more: { Serial_number: 'X-1' } }],
    number: 'ticket',
    count: (state, title) => state.tickets.filter((one: any) => one.title === title).length,
    read: (state) => ['read-ticket', { ticket: burns(state), type: '41' }],
    change: (state) => ['change-ticket', { ticket: burns(state), type: '41', state: '9002', more: { Machine: 'Scanner' } }],
    meddle: (apps) => apps.do('intercom', 'change', { person: 'eddie', ticket: burns(apps.state('intercom')), state: 'Resolved' }),
    holdsVersion: false,
    answer: (state, text) => ['answer-customer', { conversation: fire(state), text }],
    note: { write: (state, text) => ['write-note', { conversation: fire(state), text }], all: (state) => state.conversations.flatMap((one: any) => one.messages.filter((part: any) => !part.isPublic).map((part: any) => part.text)) },
    sentOut: (state) => state.sent.map((one: any) => one.text),
    own: {
      group: 'more',
      fields: {
        Serial_number: { type: 'string' }, Machine: { type: 'string' }, Printers: { type: 'integer' }, Refund: { type: 'string', format: 'decimal', sent_as: 'number' }, On_site: { type: 'boolean' }, Visit: { type: 'string', format: 'date-time', nullable: true },
      },
      values: { Serial_number: 'X-17', Machine: 'Printer', Printers: 3, Refund: '49.9', On_site: true, Visit: null },
    },
    tricky: ['" OR "1"="1', '*', 'null', 'title'],
  })
})

describe('only Intercom', () => {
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
  const connectorAt = (made_up: string) => createAppConnector({ now: () => time, connectionOf: async () => ({ settings: { app: 'intercom', sign_in: 'key', fields: { region: 'api' }, made_up }, secret }) })
  const call = (action: string, input: JsonObject, more: JsonObject = {}): ToolCall => ({
    areaId: 'office', connection: 'mine', operation: { app: 'intercom', action, version: '1', ...more }, input, outputSchema: null, forPerson: null, attemptId: attemptOf(++count, time), key: null, expectVersion: null, timeoutMs: 20_000,
  })
  const write = (action: string, input: JsonObject): Promise<ToolOutcome> => connector.write(call(action, input))
  const done = async (action: string, input: JsonObject): Promise<any> => {
    const outcome = await write(action, input)
    if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome))
    return outcome.output
  }
  const read = async (action: string, input: JsonObject = {}): Promise<any> => {
    const outcome = await connector.read({ ...call(action, input), attemptId: null })
    if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome))
    return outcome.output
  }
  const state = () => apps.state('intercom') as any
  const later = (ms: number) => { time = new Date(time.getTime() + ms) }
  /** Does it with an answer that gets lost, and then looks whether it was done. */
  async function lost(action: string, input: JsonObject, method: string, wait = 0): Promise<ToolOutcome | null> {
    const wants = call(action, input)
    apps.fault({ fault: 'lost_answer', service: 'intercom', method })
    expect({ action, kind: (await connector.write(wants)).kind }).toEqual({ action, kind: 'not_known' })
    later(wait)
    return await connector.findWrite!(wants) as never
  }

  test('every change whose answer was lost is found again, and one that never came is not', async () => {
    const [conversation, ticket, customer] = [fire(state()), burns(state()), state().customers[0].id]
    const { team, tag, vip, eddie } = { team: state().teams[1].id, tag: state().tags[1].id, vip: state().tags[0].id, eddie: state().colleagues.eddie }
    const company = state().companies.at(-1).id
    const changes: Array<[string, JsonObject, string]> = [
      ['close-conversation', { conversation }, 'POST'], ['open-conversation', { conversation }, 'POST'], ['assign-conversation', { conversation, team }, 'POST'], ['assign-conversation', { conversation, assignee: eddie }, 'POST'],
      ['assign-conversation', { conversation, nobody: true }, 'POST'], ['tag-conversation', { conversation, tag }, 'POST'], ['untag-conversation', { conversation, tag: vip }, 'DELETE'],
      ['change-conversation', { conversation, title: 'A & B', more: { Reason: 'Question', Order_number: '7' } }, 'PUT'], ['answer-ticket', { ticket, text: 'We come.' }, 'POST'], ['write-note-to-ticket', { ticket, text: 'Take <b>it</b>' }, 'POST'],
      ['change-ticket', { ticket, type: '41', state: '9005', title: 'Hot & <loud>', assignee: eddie, more: { Machine: 'Scanner', Visit: '2027-04-01T10:00:00+02:00', Refund: '12.50' } }, 'PUT'], ['delete-ticket', { ticket }, 'DELETE'],
      ['change-customer', { customer, name: 'Kim & Co <Nord>', mail: 'KIM.neu@kunde.test', phone: null, more: { last_visit: '2027-03-01', orders: 4 } }, 'PUT'], ['add-customer-to-company', { customer, company }, 'POST'], ['take-customer-from-company', { customer, company }, 'DELETE'],
      ['change-company', { company, name: 'New & old', plan: 'Gold', employees: 7, more: { machines: 2 } }, 'PUT'], ['delete-company', { company }, 'DELETE'], ['delete-customer', { customer }, 'DELETE'],
      ['make-company', { ourNumber: 'new', name: 'New' }, 'POST'], ['make-customer', { mail: 'nele@kunde.test', ourNumber: 'K-1' }, 'POST'],
    ]
    for (const [action, input, method] of changes) {
      // the same change that a failure of the server has kept away
      const wants = call(action, input)
      apps.fault({ fault: 'error_500', service: 'intercom', method })
      expect({ action, kind: (await connector.write(wants)).kind }).toEqual({ action, kind: 'not_known' })
      if (action.startsWith('delete')) later(11 * MINUTE)
      expect({ action, look: await connector.findWrite!(wants) }).toEqual({ action, look: { kind: 'not_found' } })
      expect({ action, look: await lost(action, input, method) }).toMatchObject({ action, look: { kind: 'found', times: 1 } })
      later(2 * MINUTE)
    }
  }, 30_000)
  test('a customer without a number of our own is found when the search knows them, and until then nobody can say', async () => {
    const wants = call('make-customer', { mail: 'Nele@kunde.test' })
    apps.fault({ fault: 'lost_answer', service: 'intercom', method: 'POST' })
    await connector.write(wants)
    expect(await connector.findWrite!(wants)).toMatchObject({ kind: 'not_known', message: expect.stringContaining('some minutes'), cannotTell: true })
    later(4 * MINUTE)
    expect(await connector.findWrite!(wants)).toMatchObject({ kind: 'found', times: 1 })
    // somebody who was there before is none of ours
    const other = call('make-customer', { mail: 'kim@kunde.test' })
    expect(await connector.write(other)).toMatchObject({ kind: 'refused', message: expect.stringContaining('already exists') })
    later(11 * MINUTE)
    expect(await connector.findWrite!(other)).toEqual({ kind: 'not_found' })
  })
  test('an answer that somebody has changed over there is not sent once more', async () => {
    const wants = call('answer-customer', { conversation: fire(state()), text: 'Not this text' })
    apps.fault({ fault: 'error_500', service: 'intercom', method: 'POST' })
    expect((await connector.write(wants)).kind).toBe('not_known')
    await apps.do('intercom', 'change', { person: 'eddie', conversation: fire(state()), answer: 'I take this' })
    // a note of our account is no answer
    await apps.do('intercom', 'change', { person: 'mia', conversation: fire(state()), note: 'Not this text' })
    expect(await connector.findWrite!(wants)).toEqual({ kind: 'not_found' })
    await apps.do('intercom', 'change', { person: 'mia', conversation: fire(state()), answer: 'Something else' })
    expect(await connector.findWrite!(wants)).toMatchObject({ kind: 'not_known', cannotTell: true })
    // nor when Intercom itself does not answer
    expect(await connectorAt('http://127.0.0.1:1').findWrite!(wants)).toMatchObject({ kind: 'not_known', cannotTell: true })
  })
  test('in the name of a colleague', async () => {
    const { eddie } = state().colleagues
    await done('answer-customer', { conversation: fire(state()), text: 'From Eddie', colleague: eddie })
    expect(state().conversations[0].messages.at(-1)).toMatchObject({ from: 'editor@acme.test', text: 'From Eddie' })
    expect(await write('answer-customer', { conversation: fire(state()), text: 'x', colleague: '12' })).toMatchObject({ kind: 'refused', code: 'not_found' })
    expect(await write('answer-customer', { conversation: fire(state()), text: 'x', colleague: 'eddie' })).toMatchObject({ kind: 'not_sent', code: 'bad_input' })
    expect(state().sent).toHaveLength(1)
  })
  test('a conversation says who has seen which text, in its order, and an answer opens it again', async () => {
    const conversation = fire(state())
    await done('close-conversation', { conversation })
    await done('write-note', { conversation, text: 'For us' })
    expect((await read('read-conversation', { conversation })).state).toBe('closed')
    later(5_000)
    await apps.do('intercom', 'write', { customer: 'kim', conversation, text: 'Hallo?\nIst da wer?' })
    await done('answer-customer', { conversation, text: 'Ja.' })
    const { state: is, messages, assignee, team } = await read('read-conversation', { conversation })
    expect([is, assignee]).toEqual(['open', null])
    expect(team).toBeString()
    expect(messages.map((one: any) => [one.text, one.isPublic, one.isFromCustomer])).toEqual([['For us', false, false], ['Hallo?\nIst da wer?', true, true], ['Ja.', true, false]])
  })
  test('assigning a closed conversation leaves it closed, and giving it to who has it already changes nothing', async () => {
    const [conversation, team] = [fire(state()), state().teams[1].id]
    await done('close-conversation', { conversation })
    await done('assign-conversation', { conversation, team })
    expect(state().conversations[0]).toMatchObject({ state: 'closed', team: 'Billing' })
    expect(await write('assign-conversation', { conversation, team })).toMatchObject({ kind: 'refused', message: expect.stringContaining('already assigned') })
    const wrong: JsonObject[] = [{}, { team, nobody: true }, { assignee: '1', team }]
    for (const input of wrong) expect(await write('assign-conversation', { conversation, ...input })).toMatchObject({ kind: 'not_sent', code: 'bad_input' })
  })
  test('a ticket that only colleagues see takes no answer to the customer', async () => {
    const { ticket } = await done('make-ticket', { type: '42', title: 'Order paper', customer: state().customers[0].id })
    expect(await write('answer-ticket', { ticket, text: 'Hello' })).toMatchObject({ kind: 'refused', message: expect.stringContaining('not allowed on Back-office tickets') })
    await done('write-note-to-ticket', { ticket, text: 'Hello' })
    expect(state().sent).toEqual([])
  })
  test('the fields of a ticket are those of its kind, and another kind is refused before anything is changed', async () => {
    const before = JSON.stringify(state())
    const ticket = burns(state())
    expect(await write('change-ticket', { ticket, type: '42', title: 'x', more: { Serial_number: 'X-2' } })).toMatchObject({ kind: 'not_sent', code: 'bad_input', message: expect.stringContaining('"Repair"') })
    expect(await write('change-ticket', { ticket, type: '41', more: { Machine: 'Toaster' } })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('Printer') })
    expect(await write('make-ticket', { type: '41', title: 'x', customerMail: 'kim@kunde.test' })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('Serial_number') })
    expect(await write('make-ticket', { type: '77', title: 'x' })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('77') })
    expect(await connector.read({ ...call('read-ticket', { ticket, type: '42' }), attemptId: null })).toMatchObject({ kind: 'refused', code: 'bad_input', message: expect.stringContaining('41') })
    expect(JSON.stringify(state())).toBe(before)
  })
  test('a company that is there already is not changed by making it', async () => {
    const [{ company_id: ourNumber, name }] = state().companies
    expect(await write('make-company', { ourNumber, name: 'Other' })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('already') })
    expect(state().companies[0].name).toBe(name)
    expect(await read('read-company-by-our-number', { ourNumber })).toMatchObject({ name, ourNumber })
    expect(await connector.read({ ...call('read-company-by-our-number', { ourNumber: 'nobody' }), attemptId: null })).toMatchObject({ kind: 'refused', code: 'not_found' })
  })
  test('a name with signs of HTML comes as people read it', async () => {
    const { customer } = await done('make-customer', { mail: "o'neill@kunde.test", name: 'R&D <Nord>' })
    expect(await read('read-customer', { customer })).toMatchObject({ mail: "o'neill@kunde.test", name: 'R&D <Nord>', role: 'user' })
    const { company } = await done('make-company', { ourNumber: 'R&D', name: 'R&D "Nord"' })
    expect(await read('read-company', { company })).toMatchObject({ name: 'R&D "Nord"', ourNumber: 'R&D' })
  })
  test('a prepared answer with a gap in it does not go out as it is', async () => {
    const [{ text }] = await read('find-prepared-answers', { words: 'plug' })
    expect(await write('answer-customer', { conversation: fire(state()), text })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('{{user.name') })
    expect(state().sent).toEqual([])
  })
  test('each word of a question has to be in the first message', async () => {
    const texts = async (input: JsonObject) => (await read('find-conversations', input)).map((one: any) => one.mail)
    expect(await texts({ words: 'Farben, SCHÖN!' })).toEqual(['kim@kunde.test'])
    expect(await texts({ words: 'Farben money' })).toEqual([])
    expect(await texts({ state: 'closed' })).toHaveLength(1)
    expect(await texts({ tag: state().tags[0].id })).toEqual(['kim@kunde.test'])
    const wrong: JsonObject[] = [{}, { words: '?!' }, { customer: 'a b' }, { team: 'Support' }, { words: Array.from({ length: 16 }, (_, index) => `w${index}`).join(' ') }]
    for (const input of wrong) expect(await connector.read({ ...call('find-conversations', input), attemptId: null })).toMatchObject({ kind: 'refused', code: 'bad_input' })
  })
  test('of many conversations as many come as are wanted, each once', async () => {
    const world = apps.openWorld({ intercom: { conversations: Array.from({ length: 330 }, (_, index) => ({ customer: 'kim', text: `T ${index}` })) } })
    for (const [limit, more] of [[400, false], [310, true]] as const) {
      const outcome = await connectorAt(world.url).read({ ...call('find-conversations', { state: 'open' }, { limit }), attemptId: null })
      expect(outcome).toMatchObject({ kind: 'done', more })
      if (outcome.kind === 'done') expect(new Set((outcome.output as JsonObject[]).map(({ conversation }) => conversation)).size).toBe(Math.min(330, limit))
    }
    world.close()
  })

  test('new and changed ones are found, also what the search has learned late, and what did not change is not among them', async () => {
    const happened = async (start: string, chosen: JsonObject = {}, since = START) => {
      const asked = await connector.happened({ areaId: 'office', connection: 'mine', app: 'intercom', start, version: '1', chosen, since, until: time })
      return asked.ok ? asked.entries.map(({ output }) => (output as any).text) : asked.code
    }
    expect(await happened('conversation-made')).toEqual([])
    await apps.do('intercom', 'write', { customer: 'kim', text: 'Hallo?' })
    // the search does not know it yet, and the next question begins a little earlier
    expect(await happened('conversation-made')).toEqual([])
    later(2 * MINUTE)
    expect(await happened('conversation-made', {}, new Date(START.getTime() + MINUTE))).toEqual(['Hallo?'])
    await done('write-note', { conversation: state().conversations[1].id, text: 'x' })
    await done('change-ticket', { ticket: burns(state()), type: '41', state: '9004' })
    expect(await happened('conversation-changed')).toEqual(['Hallo?', "Where is my order? It's been two weeks."])
    expect(await happened('conversation-changed', { assignee: state().colleagues.eddie })).toEqual(["Where is my order? It's been two weeks."])
    expect(await happened('ticket-changed', { state: 'resolved' })).toEqual(['It is hot & loud.'])
    expect(await happened('ticket-changed', { state: 'submitted' })).toEqual([])
    expect(await happened('ticket-made')).toEqual([])
  })
  test('a token that was taken back says that somebody has to sign in', async () => {
    await apps.do('intercom', 'revoke', { person: 'mia' })
    expect(await write('write-note', { conversation: fire(state()), text: 'x' })).toMatchObject({ code: 'sign_in_needed' })
    expect(await connector.account('office', 'mine', null)).toMatchObject({ ok: false })
  })
  test('what the company calls its fields and kinds is offered', async () => {
    const kinds = await connector.kinds('office', 'mine', null) as any
    expect(kinds.found.map(({ title }: any) => title)).toEqual(['Customer', 'Company', 'Conversation', 'Repair', 'Internal', 'Outage'])
    const repair = await connector.fields('office', 'mine', null, '41') as any
    expect(repair.found.fields.map(({ name, type, isNeeded }: any) => [name, type, isNeeded === true])).toEqual([
      ['Serial_number', 'text', true], ['Machine', 'choice', false], ['Printers', 'integer', false], ['Refund', 'decimal', false], ['On_site', 'boolean', false], ['Visit', 'date-time', false], ['Photos', 'other', false],
    ])
  })
})
