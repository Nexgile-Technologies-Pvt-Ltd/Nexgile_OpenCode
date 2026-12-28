/** The made-up Freshdesk (CNX-8, #2016). Each refusal of its guide has a test here; the documents are named in `infra/dev/fake-apps/freshdesk.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { deskToken } from '../../fake-apps/desk.ts'
import { ask } from './help.ts'

let apps: FakeApps
let time = new Date('2027-03-31T09:00:00Z')
const later = (ms: number) => void (time = new Date(time.getTime() + ms))
const MINUTE = 60_000
beforeAll(async () => { apps = await startFakeApps({ port: 0, now: () => time }) })
afterAll(() => apps.stop())
beforeEach(() => {
  time = new Date('2027-03-31T09:00:00Z')
  apps.reset()
})

const MIA = deskToken('freshdesk', 'mia')
const signed = (key: string, password = 'X') => ({ authorization: `Basic ${Buffer.from(`${key}:${password}`).toString('base64')}` })
const api = (path: string, method = 'GET', body?: unknown, key = MIA) => ask(`${apps.at('acme.freshdesk.com')}/api/v2${path}`, method, body, signed(key))
const make = (ticket: Record<string, unknown> = {}) => api('/tickets', 'POST', { email: 'kim@kunde.test', subject: 'x', description: 'text', status: 2, priority: 1, ...ticket })
const state = () => apps.state('freshdesk')
const idOf = (subject: string): number => state().tickets.find((one: any) => one.subject === subject).id
const find = (query: string, more = '') => api(`/search/tickets?query=${encodeURIComponent(query)}${more}`)
const subjects = async (query: string) => (await find(`"${query}"`)).body.results.map((one: any) => one.subject)
const FIRE = 'Hilfe, mein Drucker brennt! 🔥'

describe('signing in', () => {
  it('takes the key as the name of the user, with any password', async () => {
    for (const password of ['X', '', 'whatever']) expect(await ask(`${apps.at('acme.freshdesk.com')}/api/v2/agents/me`, 'GET', undefined, signed(MIA, password))).toMatchObject({ status: 200, body: { contact: { name: 'Mia Member' } } })
  })
  it('knows no other key, no bearer token, and none that was taken back', async () => {
    const refused = { status: 401, body: { code: 'invalid_credentials' } }
    for (const headers of [{}, signed('no'), signed('X', MIA), { authorization: `Bearer ${MIA}` }, signed(deskToken('freshdesk', 'grace'))] as Array<Record<string, string>>) expect(await ask(`${apps.at('acme.freshdesk.com')}/api/v2/agents/me`, 'GET', undefined, headers)).toMatchObject(refused)
    await apps.do('freshdesk', 'revoke', { person: 'mia' })
    expect(await api('/agents/me')).toMatchObject(refused)
  })
  it('somebody whose role lets them only read changes nothing', async () => {
    await apps.do('freshdesk', 'role', { person: 'mia', only_reads: true })
    expect((await api('/tickets')).status).toBe(200)
    expect(await make()).toMatchObject({ status: 403, body: { code: 'access_denied' } })
  })
  it('too many calls are refused with a time, and what is embedded counts too', async () => {
    let calls = 0
    while ((await api('/tickets?include=stats,requester,description')).status === 200) calls += 1
    expect(calls).toBe(57)
    const refused = await api('/tickets?include=stats,requester,description')
    expect(refused.status).toBe(429)
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0)
  })
})

describe('tickets', () => {
  it('an answer goes to the customer as a mail, and a note does not', async () => {
    const id = idOf(FIRE)
    expect((await api(`/tickets/${id}/notes`, 'POST', { body: 'For us' })).body).toMatchObject({ private: true, incoming: false, body_text: 'For us' })
    expect(state().mails).toEqual([])
    expect((await api(`/tickets/${id}/reply`, 'POST', { body: 'Hello<br>1 &lt; 2 &amp; 3' })).status).toBe(201)
    expect(state().mails).toMatchObject([{ to: 'kim@kunde.test', ticket: id, text: 'Hello\n1 < 2 & 3' }])
    // one that is not private is an answer
    await api(`/tickets/${id}/notes`, 'POST', { body: 'Out', private: false })
    expect(state().mails).toHaveLength(2)
    expect((await api(`/tickets/${id}/conversations`)).body.map((one: any) => [one.body_text, one.private])).toEqual([['For us', true], ['Hello\n1 < 2 & 3', false], ['Out', false]])
  })
  it('a new one takes a customer whom nobody knows yet, and its fields', async () => {
    const made = await make({ email: 'New@kunde.test', name: 'Nele Neu', custom_fields: { cf_contract: 'Gold', cf_machine: 'Printer', cf_model: 'Ink', cf_printers: 2, cf_refund: 1.5, cf_visit: '2027-04-01', cf_on_site: true } })
    expect(made.status).toBe(201)
    expect(made.body).toMatchObject({ status: 2, company_id: expect.any(Number), description_text: 'text', custom_fields: { cf_contract: 'Gold', cf_model: 'Ink', cf_serial: null, cf_nexgile_attempt: null } })
    expect(state().customers.at(-1)).toMatchObject({ name: 'Nele Neu', email: 'new@kunde.test' })
  })
  it.each([
    [{ description: undefined }, 'description', 'missing_field'], [{ status: undefined }, 'status', 'missing_field'], [{ priority: 9 }, 'priority', 'invalid_value'], [{ status: '2' }, 'status', 'datatype_mismatch'], [{ status: 9 }, 'status', 'invalid_value'],
    [{ type: 'Fire' }, 'type', 'invalid_value'], [{ colour: 'red' }, 'colour', 'invalid_field'], [{ email: 'kim' }, 'email', 'invalid_value'], [{ group_id: 1 }, 'group_id', 'invalid_value'], [{ responder_id: 'mia' }, 'responder_id', 'datatype_mismatch'], [{ tags: 'vip' }, 'tags', 'datatype_mismatch'],
    [{ custom_fields: { cf_contract: 'gold' } }, 'cf_contract', 'invalid_value'], [{ custom_fields: { cf_printers: '3' } }, 'cf_printers', 'datatype_mismatch'], [{ custom_fields: { cf_visit: '1.4.2027' } }, 'cf_visit', 'invalid_value'], [{ custom_fields: { cf_on_site: 'yes' } }, 'cf_on_site', 'datatype_mismatch'],
    [{ custom_fields: { cf_machine: 'Scanner', cf_model: 'Ink' } }, 'cf_model', 'invalid_value'], [{ custom_fields: { cf_fax: '1' } }, 'cf_fax', 'invalid_field'], [{ custom_fields: { cf_serial: 'x'.repeat(256) } }, 'cf_serial', 'invalid_value'],
  ] as Array<[Record<string, unknown>, string, string]>)('%j is refused, and nothing is made', async (ticket, field, code) => {
    const before = JSON.stringify(state())
    expect(await make(ticket)).toMatchObject({ status: 400, body: { description: 'Validation failed', errors: [{ field, code }] } })
    expect(JSON.stringify(state())).toBe(before)
  })
  it('the field for our number is there only when an administrator has made it', async () => {
    await apps.do('freshdesk', 'mark', { there: false })
    expect(await make({ custom_fields: { cf_nexgile_attempt: 'x' } })).toMatchObject({ status: 400, body: { errors: [{ code: 'invalid_field' }] } })
    expect((await api('/ticket_fields')).body.map((one: any) => one.name)).not.toContain('cf_nexgile_attempt')
  })
  it('a deleted one is in no list, says what it is, and comes back', async () => {
    const id = idOf(FIRE)
    expect((await api(`/tickets/${id}/restore`, 'PUT')).status).toBe(404)
    expect((await api(`/tickets/${id}`, 'DELETE')).status).toBe(204)
    expect((await api(`/tickets/${id}`)).body.deleted).toBeTrue()
    expect((await api(`/tickets/${id}`, 'PUT', { priority: 1 })).status).toBe(404)
    expect((await api(`/tickets/${id}/reply`, 'POST', { body: 'x' })).status).toBe(404)
    expect((await api('/tickets')).body.map((one: any) => one.id)).not.toContain(id)
    expect((await api(`/tickets/${id}/restore`, 'PUT')).status).toBe(204)
    expect((await api(`/tickets/${id}`)).body.deleted).toBeUndefined()
  })
  it('a customer who writes again opens it', async () => {
    await apps.do('freshdesk', 'change', { person: 'mia', ticket: FIRE, status: 'Resolved', answer: 'Done' })
    expect(state().tickets[0]).toMatchObject({ status: 'Resolved', messages: [{ isPublic: true, from: 'member@acme.test' }] })
    await apps.do('freshdesk', 'write', { customer: 'kim', ticket: FIRE, text: 'No!' })
    expect(state().tickets[0]).toMatchObject({ status: 'Open', messages: [{}, { incoming: true, text: 'No!', from: 'kim@kunde.test' }] })
    expect(state().mails).toHaveLength(1)
  })
  it('a list without a time has only those of the last 30 days, and no text without "include"', async () => {
    const names = async (more: string) => (await api(`/tickets?${more}`)).body.map((one: any) => one.subject)
    expect(await names('')).toEqual(['Refund', FIRE, 'Order "2027/03" is late'])
    expect(await names('updated_since=2000-01-01T00:00:00Z&order_type=asc')).toEqual(['Danke', 'Order "2027/03" is late', FIRE, 'Refund'])
    expect(await names('email=kim.kunde@northwind.test&updated_since=2000-01-01T00:00:00Z')).toEqual(['Danke'])
    expect((await api('/tickets')).body[0].description_text).toBeUndefined()
    expect((await api('/tickets?include=description')).body[0].description_text).toBe('I would like my money back.')
    const first = await api('/tickets?per_page=2')
    expect(first.body).toHaveLength(2)
    expect(first.headers.get('link')).toContain('page=2')
    expect((await api('/tickets?per_page=2&page=2')).body).toHaveLength(1)
    for (const more of ['per_page=101', 'page=0', 'email=nobody@x.test', 'order_by=subject', 'color=red', 'updated_since=yesterday', 'include=everything']) expect({ more, status: (await api(`/tickets?${more}`)).status }).toEqual({ more, status: 400 })
  })
})

describe('the search', () => {
  it('knows AND, OR and parentheses, and a text between quotes is one value', async () => {
    expect(await subjects('priority:3')).toEqual([FIRE])
    expect(await subjects("(status:2 OR status:3) AND type:'Question'")).toEqual(['Order "2027/03" is late'])
    expect(await subjects("tag:'vip' OR status:5")).toEqual(['Danke', FIRE])
    expect(await subjects("tag:'vip OR status:5'")).toEqual([])
    expect(await subjects("cf_contract:'Gold' AND cf_printers:>3 AND cf_on_site:true")).toEqual([FIRE])
    expect(await subjects('type:null')).toEqual(['Danke', 'Refund'])
    expect(await subjects("created_at:>'2027-03-28' AND created_at:<'2027-03-29'")).toEqual([FIRE])
  })
  it.each(['status:2', '"status:2', '""', '"status:2 AND"', '"(status:2"', '"status:\'2\'"', '"type:Question"', '"subject:\'x\'"', "\"created_at:>'yesterday'\"", '"tag:>\'a\'"', '"priority:3 priority:4"', `"tag:'${'x'.repeat(510)}'"`])('%s is refused', async (query) => {
    expect((await find(query)).status).toBe(400)
  })
  it('gives no eleventh page, and knows a new ticket only after some minutes', async () => {
    expect((await find('"status:2"', '&page=11')).status).toBe(400)
    await make({ tags: ['fresh'] })
    expect(await subjects("tag:'fresh'")).toEqual([])
    later(4 * MINUTE)
    expect(await subjects("tag:'fresh'")).toEqual(['x'])
  })
})

describe('customers and companies', () => {
  it('an address and a name are there once', async () => {
    const taken = (field: string) => ({ status: 409, body: { errors: [{ field, code: 'duplicate_value' }] } })
    expect(await api('/contacts', 'POST', { name: 'Kim', email: 'KIM@kunde.test' })).toMatchObject(taken('email'))
    expect(await api('/companies', 'POST', { name: 'northwind', custom_fields: { region: 'Nord' } })).toMatchObject(taken('name'))
    expect(await api('/companies', 'POST', { name: 'New', domains: ['kunde.test'], custom_fields: { region: 'Nord' } })).toMatchObject(taken('domains'))
  })
  it('a customer needs a name and a way to reach them, and a company the field that its administrator asks for', async () => {
    expect(await api('/contacts', 'POST', { email: 'a@b.test' })).toMatchObject({ status: 400, body: { errors: [{ field: 'name', code: 'missing_field' }] } })
    expect(await api('/contacts', 'POST', { name: 'A' })).toMatchObject({ status: 400, body: { errors: [{ code: 'missing_field' }] } })
    expect(await api('/companies', 'POST', { name: 'New' })).toMatchObject({ status: 400, body: { errors: [{ field: 'region', code: 'missing_field' }] } })
  })
  it('are found by the beginning of a word', async () => {
    const names = async (term: string) => (await api(`/contacts/autocomplete?term=${encodeURIComponent(term)}`)).body.map((one: any) => one.name)
    expect(await names('KUN')).toEqual(['Kim Kunde', 'Kim Kunde'])
    expect(await names('unde')).toEqual([])
    expect((await api(`/companies/autocomplete?name=${encodeURIComponent('sö')}`)).body.companies).toMatchObject([{ name: "O'Neill & Söhne" }])
    expect((await api('/contacts?email=kim@kunde.test')).body).toMatchObject([{ phone: '+49 30 0000001' }])
  })
  it('a deleted company is gone, and its customers stay without one', async () => {
    const { id } = state().companies.find((one: any) => one.name === 'Northwind')
    expect((await api(`/companies/${id}`, 'DELETE')).status).toBe(204)
    expect((await api(`/companies/${id}`)).status).toBe(404)
    expect((await api('/contacts?email=otto@northwind.test')).body).toMatchObject([{ company_id: null }])
  })
})

it('prepared answers, articles, groups and colleagues are read', async () => {
  const folders = (await api('/canned_response_folders')).body
  expect(folders.map((one: any) => [one.name, one.responses_count])).toEqual([['Printers', 2], ['Money', 1], ['Empty', 0]])
  expect((await api(`/canned_response_folders/${folders[1].id}/responses`)).body).toMatchObject([{ title: 'Refund', content: 'We pay a refund within 14 days.' }])
  const [found] = (await api('/search/solutions?term=14+days')).body
  expect((await api(`/solutions/articles/${found.id}`)).body).toMatchObject({ title: 'How a refund works', status: 2 })
  expect((await api('/groups')).body.map((one: any) => one.name)).toEqual(['Support', 'Billing'])
  expect((await api('/agents?email=member@acme.test')).body).toMatchObject([{ contact: { name: 'Mia Member' } }])
})
it('what is not there is answered without a word, and a wrong method has its own', async () => {
  expect(await api('/nothing')).toMatchObject({ status: 404 })
  expect(await api('/tickets/1')).toMatchObject({ status: 404 })
  expect((await api('/tickets', 'PUT', {})).status).toBe(405)
  expect((await ask(`${apps.at('acme.freshdesk.com')}/elsewhere`)).status).toBe(404)
})
it('begins with the tickets that a test names, and shows no secret', async () => {
  const world = apps.openWorld({ freshdesk: { tickets: [{ customer: 'una', subject: 'Only one', text: 'x', fields: { cf_contract: 'Silver' } }] } })
  const { body } = await ask(`${world.url}/_dev/state`)
  expect(JSON.stringify(body.services?.freshdesk ?? body.freshdesk ?? body)).toContain('Only one')
  world.close()
  for (const wrong of [{ freshdesk: {} }, { freshdesk: { tickets: [{ customer: 'una', subject: 'x', fields: { cf_contract: 'no' } }] } }, { freshdesk: { tickets: [{ customer: 'una', subject: 'x', status: 'open' }] } }]) expect(() => apps.openWorld(wrong)).toThrow()
  expect(JSON.stringify(state())).not.toContain('made-up-freshdesk-token')
})
