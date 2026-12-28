/** The made-up Intercom (CNX-8, #2016). Each refusal of its guide has a test here; the documents are named in `infra/dev/fake-apps/intercom.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { deskToken } from '../../fake-apps/desk.ts'
import { ask } from './help.ts'

let apps: FakeApps
let time = new Date('2027-03-31T09:00:00Z')
const MINUTE = 60_000
const later = (ms: number) => void (time = new Date(time.getTime() + ms))
beforeAll(async () => { apps = await startFakeApps({ port: 0, now: () => time }) })
afterAll(() => apps.stop())
beforeEach(() => {
  time = new Date('2027-03-31T09:00:00Z')
  apps.reset()
})

const MIA = deskToken('intercom', 'mia')
const VERSION = { 'intercom-version': '2.19' }
const api = (path: string, method = 'GET', body?: unknown, headers: Record<string, string> = { ...VERSION, authorization: `Bearer ${MIA}` }) => ask(`${apps.at('api.intercom.io')}${path}`, method, body, headers)
const state = () => apps.state('intercom') as any
const code = async (answer: ReturnType<typeof api>) => { const { status, body } = await answer; return [status, body.errors?.[0]?.code] }
const seconds = () => Math.floor(time.getTime() / 1000)
const me = async (): Promise<string> => (await api('/me')).body.id
const search = (what: string, field: string, operator: string, value: unknown, more: object = {}) => api(`/${what}/search`, 'POST', { query: { field, operator, value }, ...more })
const makeTicket = (more: Record<string, unknown> = {}) => api('/tickets', 'POST', { ticket_type_id: '41', contacts: [{ email: 'kim@kunde.test' }], ticket_attributes: { _default_title_: 'New', 'Serial number': 'X-1' }, ...more })

describe('signing in', () => {
  it('takes the token of a colleague, and says whose it is', async () => {
    expect((await api('/me')).body).toMatchObject({ type: 'admin', email: 'member@acme.test', app: { id_code: 'acme' } })
  })
  it('knows no other token, none that was taken back, and none of another company', async () => {
    const wants = (token: string) => code(api('/me', 'GET', undefined, { ...VERSION, authorization: token }))
    for (const token of ['', 'Bearer x', MIA, `Bearer ${deskToken('intercom', 'grace')}`]) expect(await wants(token)).toEqual([401, 'unauthorized'])
    await apps.do('intercom', 'revoke', { person: 'mia' })
    expect(await wants(`Bearer ${MIA}`)).toEqual([401, 'unauthorized'])
  })
  it('wants the version of its API', async () => {
    for (const version of [{}, { 'intercom-version': '2.3' }]) expect(await code(api('/me', 'GET', undefined, { ...version, authorization: `Bearer ${MIA}` } as never))).toEqual([400, 'intercom_version_invalid'])
  })
  it('an app with the scopes for reading reads and searches, and changes nothing', async () => {
    await apps.do('intercom', 'scopes', { person: 'mia', only_reads: true })
    const before = JSON.stringify(state().tickets)
    expect((await search('tickets', 'open', '=', true)).status).toBe(200)
    expect(await code(makeTicket())).toEqual([401, 'token_unauthorized'])
    expect(JSON.stringify(state().tickets)).toBe(before)
  })
  it('too many calls are refused, and the time stands in a header of its own', async () => {
    let calls = 0
    while ((await api('/tags')).status === 200) calls += 1
    expect(calls).toBeGreaterThanOrEqual(166)
    const { status, headers } = await api('/tags')
    expect(status).toBe(429)
    expect([headers.get('retry-after'), Number(headers.get('x-ratelimit-reset')) > seconds()]).toEqual([null, true])
  })
})

describe('conversations', () => {
  const fire = () => state().conversations[0]
  const reply = async (more: object) => api(`/conversations/${fire().id}/reply`, 'POST', { message_type: 'comment', type: 'admin', admin_id: await me(), body: 'Hello<br>1 &lt; 2', ...more })
  it('an answer goes to the customer, and a note does not', async () => {
    expect((await reply({ message_type: 'note' })).status).toBe(200)
    expect(state().sent).toEqual([])
    expect((await reply({})).body.conversation_parts.conversation_parts.at(-1)).toMatchObject({ part_type: 'comment', author: { type: 'admin' } })
    expect(state().sent).toMatchObject([{ to: 'kim@kunde.test', text: 'Hello\n1 < 2' }])
  })
  it('an answer without a text, or in the name of nobody, is refused', async () => {
    expect(await code(reply({ body: '<p> </p>' }))).toEqual([400, 'parameter_not_found'])
    expect(await code(reply({ admin_id: '12' }))).toEqual([404, 'admin_not_found'])
    expect(state().sent).toEqual([])
  })
  it('an answer opens a closed one again, and a note does not', async () => {
    await api(`/conversations/${fire().id}/parts`, 'POST', { message_type: 'close', type: 'admin', admin_id: await me() })
    await reply({ message_type: 'note' })
    expect(fire().state).toBe('closed')
    await reply({})
    expect(fire().state).toBe('open')
  })
  it('somebody who has it already does not get it again', async () => {
    const assign = async () => code(api(`/conversations/${fire().id}/parts`, 'POST', { message_type: 'assignment', type: 'team', admin_id: await me(), assignee_id: state().teams[1].id }))
    expect(await assign()).toEqual([200, undefined])
    expect(await assign()).toEqual([422, 'conversation_already_assigned_to_assignee'])
  })
  it('is found by a whole word of its first message, by its state and its time, and refuses what it does not know', async () => {
    const mails = async (...of: Parameters<typeof search> extends [string, ...infer Rest] ? Rest : never) => (await search('conversations', ...of)).body.conversations.map((one: any) => one.source.author.email)
    expect(await mails('source.body', '=', 'farben')).toEqual(['kim@kunde.test'])
    expect(await mails('source.body', '=', 'farb')).toEqual([])
    expect(await mails('state', '=', 'closed')).toHaveLength(1)
    expect(await mails('created_at', '>', seconds() - 4 * 86_400)).toHaveLength(2)
    expect(await code(search('conversations', 'body', '=', 'x'))).toEqual([400, 'invalid_field'])
    expect(await code(search('conversations', 'state', 'LIKE', 'x'))).toEqual([400, 'invalid_operator'])
    expect(await code(api('/conversations/search', 'POST', { query: { operator: 'AND', value: Array.from({ length: 16 }, () => ({ field: 'state', operator: '=', value: 'open' })) } }))).toEqual([400, 'invalid_query'])
  })
  it('comes page by page, and the last page names no other', async () => {
    const page = (starting_after?: string) => search('conversations', 'open', '=', true, { pagination: { per_page: 1, ...(starting_after && { starting_after }) } })
    const first = (await page()).body
    const second = (await page(first.pages.next.starting_after)).body
    expect([first.conversations.length, second.conversations.length, first.total_count]).toEqual([1, 1, 2])
    expect(second.pages.next).toBeUndefined()
    expect(first.conversations[0].id).not.toBe(second.conversations[0].id)
  })
})

describe('tickets', () => {
  it('a new one has a customer, the fields of its kind and the time that it was given', async () => {
    const { status, body } = await makeTicket({ created_at: seconds() - 7, contacts: [{ email: 'new@kunde.test' }] })
    expect([status, body.created_at, body.ticket_state.category]).toEqual([200, seconds() - 7, 'submitted'])
    // somebody whom it did not know is a customer now
    expect(state().customers.at(-1).email).toBe('new@kunde.test')
    expect(await code(makeTicket({ contacts: [] }))).toEqual([400, 'parameter_not_found'])
    expect(await code(makeTicket({ ticket_type_id: '42', contacts: undefined }))).toEqual([400, 'parameter_not_found'])
    expect((await makeTicket({ ticket_type_id: '43', contacts: undefined, ticket_attributes: { _default_title_: 'Down' } })).status).toBe(200)
  })
  it('a field that is missing, that nobody has made, or a value of another kind is refused', async () => {
    const attributes = (more: object) => code(makeTicket({ ticket_attributes: { _default_title_: 'New', 'Serial number': 'X-1', ...more } }))
    for (const more of [{ 'Serial number': null }, { Colour: 'red' }, { Printers: 'two' }, { Visit: 1_806_400_800_000 }, { Machine: 'Printer' }]) expect(await attributes(more)).toEqual([400, 'parameter_invalid'])
    const { id } = (await api('/ticket_types')).body.data[0].ticket_type_attributes.data.find((one: any) => one.name === 'Machine').input_options.list_items[0]
    expect(await attributes({ Machine: id })).toEqual([200, undefined])
    expect(state().tickets.at(-1).fields).toMatchObject({ Machine: 'Printer' })
  })
  it('one that only colleagues see takes no answer to a customer', async () => {
    const { id } = (await makeTicket({ ticket_type_id: '42', ticket_attributes: { _default_title_: 'Paper' } })).body
    const say = async (message_type: string) => code(api(`/tickets/${id}/reply`, 'POST', { message_type, type: 'admin', admin_id: await me(), body: 'x' }))
    expect(await say('comment')).toEqual([400, 'parameter_mismatch'])
    expect(await say('note')).toEqual([200, undefined])
    expect(state().sent).toEqual([])
  })
  it('is found only after a minute, and is gone when somebody has deleted it', async () => {
    const { id } = (await makeTicket()).body
    const found = async () => (await search('tickets', 'title', '=', 'New')).body.tickets.length
    expect(await found()).toBe(0)
    later(2 * MINUTE)
    expect(await found()).toBe(1)
    expect((await api(`/tickets/${id}`, 'DELETE')).body).toMatchObject({ id, deleted: true })
    expect(await code(api(`/tickets/${id}`))).toEqual([404, 'not_found'])
  })
})

describe('customers and companies', () => {
  it('an address is there once, and the refusal names who has it', async () => {
    const { status, body } = await api('/contacts', 'POST', { email: 'KIM@kunde.test', role: 'user' })
    expect([status, body.errors[0].code, body.errors[0].message.includes(`id=${state().customers[0].id}`)]).toEqual([409, 'conflict', true])
  })
  it('a new one is found after some minutes, and at once by our own number', async () => {
    await api('/contacts', 'POST', { email: 'new@kunde.test', external_id: 'K 1' })
    const found = async () => (await search('contacts', 'email', '=', 'new@kunde.test')).body.data.length
    expect(await found()).toBe(0)
    expect((await api('/contacts/find_by_external_id/K%201')).body.email).toBe('new@kunde.test')
    later(4 * MINUTE)
    expect(await found()).toBe(1)
  })
  it('names come with the signs of HTML, unless somebody says otherwise', async () => {
    const { id } = (await api('/contacts', 'POST', { email: 'new@kunde.test', name: 'R&D' })).body
    expect([(await api(`/contacts/${id}`)).body.name, (await api(`/contacts/${id}?escape_identity=false`)).body.name]).toEqual(['R&amp;D', 'R&D'])
  })
  it('making a company that is there changes it, and one without a customer is in no search', async () => {
    const make = (name: string) => api('/companies', 'POST', { company_id: 'n1', name })
    const [first, second] = [(await make('First')).body, (await make('Second')).body]
    expect([second.id === first.id, second.name]).toEqual([true, 'Second'])
    later(4 * MINUTE)
    const found = async () => (await search('companies', 'company_id', '=', 'n1')).body.data.length
    expect(await found()).toBe(0)
    const { id } = state().customers[0]
    await api(`/contacts/${id}/companies`, 'POST', { id: first.id })
    expect(await found()).toBe(1)
    await api(`/contacts/${id}/companies/${first.id}`, 'DELETE')
    expect(await found()).toBe(0)
    expect(await code(api(`/contacts/${id}/companies/${first.id}`, 'DELETE'))).toEqual([404, 'company_not_found'])
  })
})

it('prepared answers, articles, tags, teams and colleagues are read, and a search for articles without one is an empty list', async () => {
  expect((await api('/macros')).body.data[0].body_text).toContain('{{user.name')
  expect((await api('/articles/search?phrase=refund&state=all')).body.data.articles).toHaveLength(2)
  expect((await api('/articles/search?phrase=refund')).body.data.articles).toHaveLength(1)
  expect((await api('/articles/search?phrase=elephant')).body.data).toEqual([])
  for (const [path, name] of [['/tags', 'data'], ['/teams', 'teams'], ['/admins', 'admins']] as const) expect((await api(path)).body[name].length).toBeGreaterThan(1)
})
it('begins with what a test names, and shows no secret', async () => {
  const world = apps.openWorld({ intercom: { conversations: [{ customer: 'kim', text: 'Only this' }] } })
  expect(JSON.stringify((await ask(`${world.url}/_dev/state`)).body)).toContain('Only this')
  world.close()
  for (const wrong of [{ intercom: { people: [] } }, { intercom: { tickets: [{ customer: 'una', title: 'x', fields: { Machine: 'Printer', Printers: 'no' } }] } }]) expect(() => apps.openWorld(wrong as never)).toThrow()
  expect(JSON.stringify(apps.state('intercom'))).not.toContain(MIA)
})
