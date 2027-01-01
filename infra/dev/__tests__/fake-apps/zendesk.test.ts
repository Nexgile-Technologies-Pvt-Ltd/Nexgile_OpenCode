/** The made-up Zendesk (CNX-8, #2016). Each refusal of its guide has a test here; the documents are named in `infra/dev/fake-apps/zendesk.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { DEV_ZENDESK, startFakeApps, zendeskField, zendeskMacro, zendeskSignature, type FakeApps } from '../../fake-apps.ts'
import { deskToken } from '../../fake-apps/desk.ts'
import { ask, bearer, form, pkce, sentTo, startApp, type TestApp } from './help.ts'

let apps: FakeApps
let app: TestApp
let time = new Date('2027-03-31T09:00:00Z')
const later = (ms: number) => void (time = new Date(time.getTime() + ms))
const MINUTE = 60_000
beforeAll(async () => {
  apps = await startFakeApps({ port: 0, now: () => time })
  app = startApp()
})
afterAll(async () => {
  app.stop()
  await apps.stop()
})
beforeEach(() => {
  time = new Date('2027-03-31T09:00:00Z')
  apps.reset()
  app.answers = null
  app.seen.length = 0
})

const [MIA, ADAM] = [deskToken('zendesk', 'mia'), deskToken('zendesk', 'adam')]
const at = () => apps.at('acme.zendesk.com')
const api = (path: string, method = 'GET', body?: unknown, token = MIA) => ask(path.startsWith('http') ? path : `${at()}/api/v2${path}`, method, body, bearer(token))
const make = (ticket: Record<string, unknown>, token = MIA) => api('/tickets', 'POST', { ticket: { subject: 'x', comment: { body: 'text' }, ...ticket } }, token)
const change = (id: number, ticket: Record<string, unknown>, token = MIA) => api(`/tickets/${id}`, 'PUT', { ticket }, token)
const find = (query: string, more = '') => api(`/search/export?filter[type]=ticket&query=${encodeURIComponent(query)}${more}`)
const subjects = async (query: string) => (await find(query)).body.results.map((one: any) => one.subject)
const state = () => apps.state('zendesk')
const idOf = (subject: string): number => state().tickets.find((one: any) => one.subject === subject).id
const FIRE = 'Hilfe, mein Drucker brennt! 🔥'
const numberOf = (name: string) => Number(name.replace('field_', ''))

describe('signing in', () => {
  const BACK = 'http://127.0.0.1:4170/back'
  const page = (more: Record<string, string> = {}) => ask(`${at()}/oauth/authorizations/new?${new URLSearchParams({ client_id: DEV_ZENDESK.clientId, redirect_uri: BACK, response_type: 'code', scope: 'tickets:read users:read', state: 's-1', as: 'mia', ...more })}`)
  const trade = (fields: Record<string, string>) => ask(`${at()}/oauth/tokens`, 'POST', form({ client_id: DEV_ZENDESK.clientId, client_secret: DEV_ZENDESK.clientSecret, ...fields }))

  it('a person agrees, gets a token that ends, and may do what they agreed to', async () => {
    const { verifier, challenge } = pkce()
    const back = sentTo(await page({ code_challenge: challenge, code_challenge_method: 'S256' }))
    expect(back.get('state')).toBe('s-1')
    const { body } = await trade({ grant_type: 'authorization_code', code: back.get('code')!, redirect_uri: BACK, code_verifier: verifier })
    expect(body).toMatchObject({ token_type: 'bearer', expires_in: 1800, scope: 'tickets:read users:read' })
    expect((await api('/users/me', 'GET', undefined, body.access_token)).body.user).toMatchObject({ name: 'Mia Member', role: 'agent' })
    expect(await make({}, body.access_token)).toMatchObject({ status: 403, body: { error: 'Forbidden' } })
    // a code is good once, and using it again ends what was given for it
    expect((await trade({ grant_type: 'authorization_code', code: back.get('code')!, redirect_uri: BACK, code_verifier: verifier })).body.error).toBe('invalid_grant')
    expect((await api('/users/me', 'GET', undefined, body.access_token)).status).toBe(401)
  })
  it('a token that ran out is renewed, and the renewal replaces the refresh token too', async () => {
    const first = (await trade({ grant_type: 'authorization_code', code: sentTo(await page()).get('code')!, redirect_uri: BACK })).body
    later(31 * MINUTE)
    expect((await api('/users/me', 'GET', undefined, first.access_token)).status).toBe(401)
    const second = (await trade({ grant_type: 'refresh_token', refresh_token: first.refresh_token })).body
    expect((await api('/users/me', 'GET', undefined, second.access_token)).status).toBe(200)
    expect((await trade({ grant_type: 'refresh_token', refresh_token: first.refresh_token })).body.error).toBe('invalid_grant')
  })
  it('the program itself works as the person who is written down for it', async () => {
    const { body } = await trade({ grant_type: 'client_credentials', scope: 'users:read' })
    expect(body.refresh_token).toBeUndefined()
    expect((await api('/users/me', 'GET', undefined, body.access_token)).body.user).toMatchObject({ name: 'Adam Admin', role: 'admin' })
    expect((await trade({ grant_type: 'client_credentials', scope: 'everything' })).body.error).toBe('invalid_scope')
  })
  it.each([[{ as: '' }, 'access_denied'], [{ scope: 'fly' }, 'invalid_scope'], [{ response_type: 'token' }, 'unsupported_response_type']] as Array<[Record<string, string>, string]>)('%p is refused', async (more, error) => {
    expect(sentTo(await page(more)).get('error')).toBe(error)
  })
  it('a wrong secret gets nothing', async () => {
    expect(await trade({ grant_type: 'client_credentials', client_secret: 'no' })).toMatchObject({ status: 401, body: { error: 'invalid_client' } })
  })
  it('somebody without a seat in this Zendesk is refused', async () => {
    expect((await api('/users/me', 'GET', undefined, deskToken('zendesk', 'grace'))).status).toBe(403)
  })
})

describe('tickets', () => {
  it('a public comment goes to the customer as a mail, and a note does not', async () => {
    const id = idOf(FIRE)
    expect((await change(id, { comment: { body: 'For us', public: false } })).status).toBe(200)
    expect(state().mails).toEqual([])
    expect((await change(id, { comment: { body: 'Hello Kim' } })).status).toBe(200)
    expect(state().mails).toMatchObject([{ to: 'kim@kunde.test', ticket: id, text: 'Hello Kim' }])
    expect((await api(`/tickets/${id}/comments`)).body.comments.map((one: any) => [one.plain_body, one.public])).toEqual([['Die Farben sind sehr schön.\nWas soll ich tun?', true], ['For us', false], ['Hello Kim', true]])
  })
  it('a new one takes a customer that nobody knows yet, and its fields', async () => {
    const made = await make({ subject: 'Neu', requester: { email: 'new@kunde.test', name: 'Nele Neu' }, external_id: 'a-1', custom_fields: [{ id: numberOf(zendeskField('parts')), value: ['ink'] }, { id: numberOf(zendeskField('refund')), value: 12.5 }] })
    expect(made.status).toBe(201)
    expect(made.body.ticket).toMatchObject({ status: 'new', external_id: 'a-1' })
    expect((await api('/tickets?external_id=a-1')).body).toMatchObject({ count: 1, tickets: [{ id: made.body.ticket.id }] })
    expect(state().customers.at(-1)).toEqual({ name: 'Nele Neu', email: 'new@kunde.test' })
    expect(state().tickets.at(-1).fields).toEqual({ Parts: ['ink'], 'Refund in euros': '12.5' })
  })
  it.each([
    [{ status: 'closed' }], [{ priority: 'very' }], [{ assignee_id: 1 }], [{ group_id: 1 }], [{ tags: ['two words'] }], [{ comment: { body: ' ' } }], [{ colour: 'red' }],
    [{ custom_fields: [{ id: numberOf(zendeskField('contract')), value: 'Gold' }] }], [{ custom_fields: [{ id: numberOf(zendeskField('printers')), value: 'three' }] }], [{ custom_fields: [{ id: numberOf(zendeskField('visit')), value: '2027-13-01' }] }], [{ custom_fields: [{ id: numberOf(zendeskField('score')), value: 1 }] }], [{ custom_fields: [{ id: 5, value: 'x' }] }],
  ])('%j is refused, and nothing is done', async (ticket) => {
    const before = JSON.stringify(state().tickets)
    expect(await change(idOf(FIRE), { subject: 'changed', ...ticket })).toMatchObject({ status: 422, body: { error: 'RecordInvalid' } })
    expect(JSON.stringify(state().tickets)).toBe(before)
  })
  it('a closed one cannot be changed', async () => {
    expect(await change(idOf('Danke'), { status: 'open' })).toMatchObject({ status: 422, body: { details: { status: [{ description: 'status: closed prevents ticket update' }] } } })
  })
  it('a safe change is refused when somebody was faster', async () => {
    const id = idOf(FIRE)
    const seen = (await api(`/tickets/${id}`)).body.ticket.updated_at
    expect((await change(id, { priority: 'low', safe_update: true, updated_stamp: seen })).status).toBe(200)
    expect(await change(id, { priority: 'high', safe_update: true, updated_stamp: seen })).toMatchObject({ status: 409, body: { error: 'UpdateConflict' } })
  })
  it('what somebody writes beside a change stands in the history, the newest first', async () => {
    const id = idOf(FIRE)
    await change(id, { status: 'open', metadata: { custom: { mark: 'one' } } })
    await change(id, { status: 'pending', metadata: { custom: { mark: 'two' } } })
    const { audits, meta } = (await api(`/tickets/${id}/audits?sort=-created_at&page[size]=2`)).body
    expect(audits.map((one: any) => one.metadata.custom.mark)).toEqual(['two', 'one'])
    expect(meta.has_more).toBeTrue()
  })
  it('a deleted one is away', async () => {
    const id = idOf(FIRE)
    expect((await api(`/tickets/${id}`, 'DELETE')).status).toBe(204)
    expect(await api(`/tickets/${id}`)).toMatchObject({ status: 404, body: { error: 'RecordNotFound' } })
  })
})

describe('the search', () => {
  it('takes words between quotes as they are, and one property twice as one or the other', async () => {
    expect(await subjects('"drucker" "brennt"')).toEqual([FIRE])
    expect(await subjects('status:open status:pending')).toEqual([FIRE, 'Order "2027/03" is late'])
    expect(await subjects('"status:open"')).toEqual([])
    expect(await subjects('druck*')).toEqual([FIRE])
    expect(await subjects('"druck*"')).toEqual([])
    expect(await subjects('requester:kim@kunde.test')).toEqual([FIRE])
    expect(await subjects(`organization:"O'Neill & Söhne"`)).toEqual(['Order "2027/03" is late'])
    expect(await subjects('tags:"vip" priority:high')).toEqual([FIRE])
    expect(await subjects('-status:closed updated>=2027-03-29T00:00:00Z')).toEqual(['Refund'])
    expect(await find('color:red')).toMatchObject({ status: 400 })
  })
  it('knows a new ticket only after some minutes, and a changed one as it was', async () => {
    await make({ subject: 'Fresh' })
    await change(idOf(FIRE), { status: 'solved' })
    expect(await subjects('"fresh"')).toEqual([])
    expect(await subjects('status:solved')).toEqual([])
    later(3 * MINUTE)
    expect(await subjects('"fresh"')).toEqual(['Fresh'])
    expect(await subjects('status:solved')).toEqual([FIRE])
  })
  it('gives a next address on the last page too', async () => {
    const first = (await find('status<closed', '&page[size]=2')).body
    expect(first.results).toHaveLength(2)
    const second = (await api(first.links.next)).body
    expect(second.results).toHaveLength(1)
    expect(second.meta.has_more).toBeFalse()
    expect(second.links.next).toBeString()
  })
})

describe('the export of what has changed', () => {
  const since = (seconds: number, token = ADAM) => api(`/incremental/tickets/cursor?start_time=${seconds}&per_page=1000`, 'GET', undefined, token)
  const now = () => Math.floor(time.getTime() / 1000)
  it('is for administrators, for a time more than a minute ago, and leaves out the last minute', async () => {
    expect((await since(now() - 3600, MIA)).status).toBe(403)
    expect(await since(now() - 30)).toMatchObject({ status: 400, body: { description: 'StartTimeTooRecent' } })
    await make({ subject: 'Fresh' })
    expect((await since(now() - 3600)).body).toMatchObject({ tickets: [], end_of_stream: true })
    later(2 * MINUTE)
    expect((await since(now() - 3600)).body.tickets.map((one: any) => one.subject)).toEqual(['Fresh'])
  })
  it('takes ten calls a minute', async () => {
    for (let n = 0; n < 10; n++) expect((await since(now() - 3600)).status).toBe(200)
    const refused = await since(now() - 3600)
    expect(refused.status).toBe(429)
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0)
  })
})

it('a macro says how the ticket would look, with the names filled in, and changes nothing', async () => {
  const id = idOf(FIRE)
  const before = JSON.stringify(state())
  expect((await api(`/tickets/${id}/macros/${zendeskMacro('pull')}/apply`)).body.result.ticket).toMatchObject({ status: 'pending', comment: { body: 'Hallo Kim Kunde,\n\nbitte ziehen Sie den Stecker. Wir melden uns.', public: true } })
  expect((await api(`/tickets/${id}/macros/${zendeskMacro('escalate')}/apply`)).body.result.ticket).toMatchObject({ tags: ['vip', 'second_line'], fields: [{ id: numberOf(zendeskField('on_site')), value: true }] })
  expect(JSON.stringify(state())).toBe(before)
  expect((await api('/macros/search?query=answer')).body.macros.map((one: any) => one.active)).toEqual([false])
  expect((await api('/macros/search?query=answer&active=true')).body.macros).toEqual([])
})

it('drafts of help articles are found by nobody', async () => {
  expect((await api('/help_center/articles/search?query=refund')).body.results.map((one: any) => one.title)).toEqual(['How a refund works'])
  expect((await api('/help_center/articles/search?query=drucker&locale=en-us')).body.results).toEqual([])
  expect((await api('/help_center/articles/search?query=')).status).toBe(400)
})

describe('events', () => {
  beforeEach(() => apps.do('zendesk', 'app', { request_url: `${app.url}/events` }))
  it('are signed over the time and the body', async () => {
    await apps.do('zendesk', 'write', { customer: 'kim', text: 'Hallo?' })
    const [seen] = app.seen
    expect(seen!.body).toMatchObject({ type: 'zen:event-type:ticket.created', detail: { status: 'NEW', subject: 'Hallo?' } })
    const stamp = seen!.headers.get('x-zendesk-webhook-signature-timestamp')!
    expect(stamp).toBe('2027-03-31T09:00:00Z')
    expect(seen!.headers.get('x-zendesk-webhook-signature')).toBe(zendeskSignature(stamp, seen!.text, DEV_ZENDESK.webhookSecret))
  })
  it('a customer who writes again opens a ticket that waited for them', async () => {
    await apps.do('zendesk', 'write', { customer: 'una', text: 'And now?', ticket: 'Order "2027/03" is late' })
    await apps.settle()
    expect(app.seen.map(({ body }) => body.type)).toEqual(['zen:event-type:ticket.comment_added', 'zen:event-type:ticket.status_changed'])
    expect(state().tickets.find((one: any) => one.customer.startsWith('una')).status).toBe('open')
  })
  it('come again after a 409, and not after a 500', async () => {
    app.answers = () => new Response(null, { status: app.seen.length === 1 ? 409 : 500 })
    await apps.do('zendesk', 'write', { customer: 'kim', text: 'Hallo?' })
    await apps.settle()
    expect(app.seen).toHaveLength(2)
  })
})

it('a colleague works in Zendesk, and a world begins with the tickets of a test', async () => {
  await apps.do('zendesk', 'change', { person: 'eddie', ticket: FIRE, status: 'solved', note: 'Done' })
  expect(state().tickets[0]).toMatchObject({ status: 'solved', comments: [{ isPublic: true }, { from: 'editor@acme.test', isPublic: false, body: 'Done' }] })
  await expect(apps.do('zendesk', 'change', { person: 'eddie', ticket: FIRE, status: 'gone' })).rejects.toThrow('is not one of')
  await expect(apps.do('zendesk', 'write', { customer: 'nobody', text: 'x' })).rejects.toThrow('there is no customer')
  const world = apps.openWorld({ zendesk: { tickets: [{ id: 7, customer: 'percy', subject: 'One', text: 'x', fields: { contract: 'contract_none' } }] } })
  expect(world.state('zendesk').tickets).toMatchObject([{ id: 7, customer: 'percy@kunde.test', fields: { Contract: 'contract_none' } }])
  world.close()
  for (const wrong of [{ tickets: [{ subject: 'x', colour: 'red' }] }, { tickets: [{ subject: 'x', fields: { none: 1 } }] }, { things: [] }]) expect(() => apps.openWorld({ zendesk: wrong })).toThrow()
})
