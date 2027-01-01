/** The made-up HubSpot (CNX-8, #2016). Each refusal of its guide has a test here; the documents are named in `infra/dev/fake-apps/hubspot.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { DEV_HUBSPOT, hubspotSignature, startFakeApps, type FakeApps } from '../../fake-apps.ts'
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

const MIA = deskToken('hubspot', 'mia')
const api = (path: string, method = 'GET', body?: unknown, token = MIA) => ask(`${apps.at('api.hubapi.com')}${path}`, method, body, bearer(token))
const crm = (path: string, method = 'GET', body?: unknown, token = MIA) => api(`/crm/objects/2026-09${path}`, method, body, token)
const make = (kind: string, properties: Record<string, unknown>, associations?: unknown[]) => crm(`/${kind}`, 'POST', { properties, ...(associations && { associations }) })
const search = (kind: string, body: unknown) => crm(`/${kind}/search`, 'POST', body)
const state = () => apps.state('hubspot')
const FIRE = 'Hilfe, mein Drucker brennt! 🔥'
const fire = () => state().tickets.find((one: any) => one.subject === FIRE)
const link = (id: string, associationTypeId: number) => ({ to: { id }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId }] })
const contact = (email: string): string => state().contacts.find((one: any) => one.email === email).id

describe('signing in', () => {
  const BACK = 'http://127.0.0.1:4170/back'
  const page = (more: Record<string, string> = {}) => ask(`${apps.at('app.hubspot.com')}/oauth/authorize?${new URLSearchParams({ client_id: DEV_HUBSPOT.clientId, redirect_uri: BACK, scope: 'oauth crm.objects.tickets.read', response_type: 'code', state: 's-1', as: 'mia', ...more })}`)
  const trade = (fields: Record<string, string>) => ask(`${apps.at('api.hubspot.com')}/oauth/2026-09/token`, 'POST', form({ client_id: DEV_HUBSPOT.clientId, client_secret: DEV_HUBSPOT.clientSecret, ...fields }))

  it('an app gets the scopes that somebody agreed to, and no others', async () => {
    const { verifier, challenge } = pkce()
    const back = sentTo(await page({ code_challenge: challenge, code_challenge_method: 'S256' }))
    const { body } = await trade({ grant_type: 'authorization_code', code: back.get('code')!, redirect_uri: BACK, code_verifier: verifier })
    expect(body).toMatchObject({ token_type: 'bearer', expires_in: 1800, hub_id: DEV_HUBSPOT.portal, scopes: ['oauth', 'crm.objects.tickets.read'] })
    expect((await crm(`/tickets/${fire().id}`, 'GET', undefined, body.access_token)).status).toBe(200)
    expect(await crm('/contacts/1', 'GET', undefined, body.access_token)).toMatchObject({ status: 403, body: { category: 'MISSING_SCOPES', errors: [{ context: { requiredGranularScopes: ['crm.objects.contacts.read'] } }] } })
    expect((await crm('/tickets', 'POST', { properties: {} }, body.access_token)).status).toBe(403)
    later(31 * MINUTE)
    expect((await crm(`/tickets/${fire().id}`, 'GET', undefined, body.access_token)).status).toBe(401)
    const { body: next } = await trade({ grant_type: 'refresh_token', refresh_token: body.refresh_token })
    expect((await crm(`/tickets/${fire().id}`, 'GET', undefined, next.access_token)).status).toBe(200)
    await apps.do('hubspot', 'revoke', { person: 'mia' })
    expect((await crm(`/tickets/${fire().id}`, 'GET', undefined, next.access_token)).status).toBe(401)
  })
  it('nobody gets in with an unknown token, a wrong secret, or as a program', async () => {
    expect((await crm('/tickets/1', 'GET', undefined, 'unknown')).status).toBe(401)
    expect((await trade({ grant_type: 'client_credentials' })).body.error).toBe('unsupported_grant_type')
    expect((await trade({ grant_type: 'refresh_token', refresh_token: 'x', client_secret: 'wrong' })).body.error).toBe('invalid_client')
  })
})

describe('records', () => {
  it('a new one has its links, and its values come back as texts', async () => {
    const { status, body } = await make('tickets', { subject: 'New', hs_pipeline_stage: 1, printers: '3.0', on_site: true, visit: '2027-04-02', parts: 'ink;paper', nexgile_attempt: 'a-1' }, [link(contact('kim@kunde.test'), 16)])
    expect({ status, body }).toMatchObject({ status: 201, body: { properties: { hs_pipeline: '0', printers: '3', on_site: 'true', visit: '2027-04-02', parts: 'paper;ink' }, archived: false } })
    const read = await crm(`/tickets/${body.id}?associations=contacts,companies&properties=subject,visit,no_such,hs_ticket_priority`)
    expect(read.body.properties).toMatchObject({ subject: 'New', visit: '2027-04-02', hs_ticket_priority: null })
    expect(read.body.properties).not.toHaveProperty('no_such')
    expect(read.body.associations).toMatchObject({ contacts: { results: [{ id: contact('kim@kunde.test'), type: 'ticket_to_contact' }, { type: 'ticket_to_contact_unlabeled' }] } })
    expect(read.body.associations).not.toHaveProperty('companies')
  })
  it.each([
    ['tickets', { subject: 'x', hs_pipeline_stage: '1', nothing: 'x' }, 'PROPERTY_DOESNT_EXIST'],
    ['tickets', { subject: 'x', hs_pipeline_stage: '1', contract_level: 'Gold' }, 'INVALID_OPTION'],
    ['tickets', { subject: 'x', hs_pipeline_stage: '1', parts: 'paper;glue' }, 'INVALID_OPTION'],
    ['tickets', { subject: 'x', hs_pipeline_stage: '1', printers: 'three' }, 'INVALID_INTEGER'],
    ['tickets', { subject: 'x', hs_pipeline_stage: '1', visit: '2027-04-02T10:00:00Z' }, 'INVALID_DATE'],
    ['tickets', { subject: 'x', hs_pipeline_stage: '1', on_site: 'yes' }, 'INVALID_OPTION'],
    ['tickets', { subject: 'x', hs_pipeline_stage: '1', hours_open: '2' }, 'READ_ONLY_VALUE'],
    ['tickets', { subject: 'x', hs_pipeline_stage: '1', hubspot_owner_id: '7' }, 'INVALID_OWNER_ID'],
    // a stage of the other pipeline
    ['tickets', { subject: 'x', hs_pipeline_stage: '71' }, 'INVALID_OPTION'],
    ['tickets', { subject: 'x' }, 'REQUIRED_FIELD'],
    ['deals', { dealname: 'x' }, 'REQUIRED_FIELD'],
    ['deals', { dealname: 'x', dealstage: 'contractsent', closedate: 'tomorrow' }, 'INVALID_LONG'],
    ['contacts', { phone: '1' }, 'REQUIRED_FIELD'],
    ['companies', { city: 'Cork' }, 'REQUIRED_FIELD'],
    ['notes', { hs_note_body: 'x' }, 'REQUIRED_FIELD'],
  ])('%s with %j is refused, and nothing is made', async (kind, properties, code) => {
    const before = JSON.stringify(state())
    expect(await make(kind, properties)).toMatchObject({ status: 400, body: { status: 'error', category: 'VALIDATION_ERROR', errors: [{ code }] } })
    expect(JSON.stringify(state())).toBe(before)
  })
  it('a link of another kind, or to nobody, is refused before anything is made', async () => {
    const before = JSON.stringify(state())
    for (const one of [link(contact('kim@kunde.test'), 26), link(contact('kim@kunde.test'), 3), link('1', 16)]) expect((await make('tickets', { subject: 'x', hs_pipeline_stage: '1' }, [one])).status).toBe(400)
    expect(JSON.stringify(state())).toBe(before)
  })
  it('a value that is there once only is refused a second time, and is found by it', async () => {
    const first = await make('contacts', { email: 'a@kunde.test', nexgile_attempt: 'a-1' })
    expect(await make('contacts', { email: 'b@kunde.test', nexgile_attempt: 'a-1' })).toMatchObject({ status: 409, body: { category: 'CONFLICT', message: expect.stringContaining(first.body.id) } })
    expect((await make('contacts', { email: 'A@kunde.test' })).status).toBe(409)
    const by = (ids: string[], idProperty = 'nexgile_attempt') => crm('/contacts/batch/read', 'POST', { idProperty, properties: ['email'], inputs: ids.map((id) => ({ id })) })
    expect(await by(['a-1'])).toMatchObject({ status: 200, body: { status: 'COMPLETE', results: [{ id: first.body.id, properties: { email: 'a@kunde.test' } }] } })
    expect(await by(['a-1', 'a-2'])).toMatchObject({ status: 207, body: { results: [{ id: first.body.id }], numErrors: 1, errors: [{ context: { ids: ['a-2'] } }] } })
    expect((await by(['x'], 'firstname')).status).toBe(400)
    await apps.do('hubspot', 'mark', { there: false })
    expect((await by(['a-1'])).status).toBe(400)
    expect((await make('contacts', { email: 'c@kunde.test', nexgile_attempt: 'a-3' })).body.errors[0].code).toBe('PROPERTY_DOESNT_EXIST')
  })
  it('a change sets what it names, an empty text clears, and a deleted one is only in the archive', async () => {
    const { id } = fire()
    expect((await crm(`/tickets/${id}`, 'PATCH', { properties: { hs_pipeline_stage: '2', contract_level: '' } })).body.properties).toMatchObject({ hs_pipeline_stage: '2', contract_level: null })
    expect(fire()).toMatchObject({ serial: 'DR-4711', hs_pipeline_stage: '2' })
    expect(fire()).not.toHaveProperty('contract_level')
    expect((await crm(`/tickets/${id}`, 'DELETE')).status).toBe(204)
    expect((await crm(`/tickets/${id}`, 'DELETE')).status).toBe(204)
    expect((await crm(`/tickets/${id}`)).status).toBe(404)
    expect((await crm(`/tickets/${id}`, 'PATCH', { properties: { subject: 'x' } })).status).toBe(404)
    expect((await crm(`/tickets/${id}?archived=true`)).body.archived).toBe(true)
    expect((await crm('/tickets/batch/read?archived=true', 'POST', { properties: [], inputs: [{ id }] })).body.results).toMatchObject([{ id, archived: true }])
  })
  it('says which properties, stages and colleagues there are', async () => {
    const { body } = await api('/crm/properties/2026-09/tickets')
    const of = (name: string) => body.results.find((one: any) => one.name === name)
    expect(of('contract_level')).toMatchObject({ type: 'enumeration', hubspotDefined: false, options: [{ value: 'gold', label: 'Gold' }, {}, {}] })
    expect([of('nexgile_attempt').hasUniqueValue, of('hours_open').calculated, of('secret_word').hidden, of('subject').hubspotDefined]).toEqual([true, true, true, true])
    expect((await api('/crm/pipelines/2026-09/tickets')).body.results.map((one: any) => one.stages.length)).toEqual([4, 2])
    expect((await api('/crm/pipelines/2026-09/contacts')).status).toBe(400)
    expect((await api('/crm/owners/2026-09?email=member@acme.test')).body.results).toMatchObject([{ firstName: 'Mia', email: 'member@acme.test' }])
    expect((await api('/account-info/2026-09/details')).body).toMatchObject({ portalId: DEV_HUBSPOT.portal, uiDomain: 'app-eu1.hubspot.com' })
  })
})

describe('the search', () => {
  const subjects = async (body: Record<string, unknown>) => {
    // five in a second are possible
    later(1_000)
    return ((await search('tickets', { properties: ['subject'], ...body })).body.results as any[]).map((one) => one.properties.subject)
  }
  const is = (propertyName: string, value: string, operator = 'EQ') => ({ filterGroups: [{ filters: [{ propertyName, operator, value }] }] })

  it('finds words, values and links', async () => {
    expect(await subjects({ query: 'drucker BRENNT' })).toEqual([FIRE])
    expect(await subjects({ query: 'schon' })).toEqual([FIRE])
    expect(await subjects({ query: 'druck' })).toEqual([])
    expect(await subjects(is('hs_pipeline_stage', '2'))).toEqual(['Order "2027/03" is late'])
    expect(await subjects(is('associations.contact', contact('kim@kunde.test')))).toEqual([FIRE])
    expect(await subjects(is('createdate', String(time.getTime() - 3 * 86_400_000), 'GTE'))).toEqual([FIRE, 'Refund'])
    expect(await subjects({ query: 'drucker', ...is('hs_pipeline_stage', '2') })).toEqual([])
  })
  it('knows a new or changed record some moments later', async () => {
    await make('tickets', { subject: 'Brand new', hs_pipeline_stage: '1' })
    await crm(`/tickets/${fire().id}`, 'PATCH', { properties: { hs_pipeline_stage: '3' } })
    expect([await subjects({ query: 'brand' }), await subjects(is('hs_pipeline_stage', '3'))]).toEqual([[], []])
    later(21_000)
    expect([await subjects({ query: 'brand' }), await subjects(is('hs_pipeline_stage', '3'))]).toEqual([['Brand new'], [FIRE]])
  })
  it('goes page by page, and refuses what is too much', async () => {
    const first = (await search('tickets', { limit: 3, sorts: [{ propertyName: 'createdate', direction: 'DESCENDING' }] })).body
    expect([first.total, first.results.length, first.paging.next.after]).toEqual([4, 3, '3'])
    const second = (await search('tickets', { limit: 3, after: '3' })).body
    expect([second.results.length, second.paging]).toEqual([1, undefined])
    const filter = { propertyName: 'subject', operator: 'EQ', value: 'x' }
    for (const wrong of [{ limit: 201 }, { limit: 200, after: '9900' }, { query: 'x'.repeat(3_001) }, { filterGroups: [{ filters: Array(7).fill(filter) }] }, { filterGroups: [{ filters: [{ ...filter, propertyName: 'no_such' }] }] }, { filterGroups: [{ filters: [{ ...filter, operator: 'LIKE' }] }] }]) {
      later(1_000)
      expect((await search('tickets', wrong)).status).toBe(400)
    }
  })
  it('is asked five times in a second, and everything 100 times in ten', async () => {
    const all = await Promise.all(Array.from({ length: 6 }, () => search('tickets', {})))
    expect(all.map(({ status }) => status).sort()).toEqual([200, 200, 200, 200, 200, 429])
    expect(all.find(({ status }) => status === 429)).toMatchObject({ body: { errorType: 'RATE_LIMIT', policyName: 'SECONDLY' } })
    const more = await Promise.all(Array.from({ length: 100 }, () => api('/account-info/2026-09/details')))
    expect(more.filter(({ status }) => status === 429)).toHaveLength(6)
    expect(more.find(({ status }) => status === 429)!.body.policyName).toBe('TEN_SECONDLY_ROLLING')
  })
  it('takes no more calls when those of the day are used up', async () => {
    await apps.do('hubspot', 'day', { calls: 1 })
    expect((await api('/account-info/2026-09/details')).status).toBe(200)
    expect(await api('/account-info/2026-09/details')).toMatchObject({ status: 429, body: { policyName: 'DAILY' } })
  })
})

describe('conversations', () => {
  const threads = async (ticket: string) => (await api(`/conversations/conversations/2026-09/threads?associatedTicketId=${ticket}`)).body.results
  const send = (thread: string, more: Record<string, unknown>) => api(`/conversations/conversations/2026-09/threads/${thread}/messages`, 'POST', { type: 'MESSAGE', text: 'Hello', channelId: '1002', channelAccountId: '148662', recipients: [{ deliveryIdentifiers: [{ type: 'HS_EMAIL_ADDRESS', value: 'kim@kunde.test' }] }], ...more })

  it('a message goes to the customer, and a comment or a note does not', async () => {
    const [thread] = await threads(fire().id)
    expect(thread).toMatchObject({ status: 'OPEN', associatedContactId: contact('kim@kunde.test') })
    expect(thread.assignedTo).toMatch(/^A-\d+$/)
    expect((await send(thread.id, { senderActorId: thread.assignedTo })).status).toBe(201)
    expect((await send(thread.id, { senderActorId: thread.assignedTo, type: 'COMMENT', text: 'For us' })).status).toBe(201)
    await make('notes', { hs_note_body: 'For us too', hs_timestamp: time.toISOString() }, [link(fire().id, 228)])
    expect(state().mails).toMatchObject([{ to: 'kim@kunde.test', text: 'Hello' }])
    const { body } = await api(`/conversations/conversations/2026-09/threads/${thread.id}/messages?sort=-createdAt`)
    expect(body.results.map((one: any) => [one.type, one.direction])).toEqual([['COMMENT', undefined], ['MESSAGE', 'OUTGOING'], ['MESSAGE', 'INCOMING'], ['WELCOME_MESSAGE', undefined]])
  })
  it('refuses one from nobody, to nobody, through another channel, or without a text', async () => {
    const [thread] = await threads(fire().id)
    const from = { senderActorId: thread.assignedTo }
    for (const wrong of [{ senderActorId: 'A-1' }, { ...from, recipients: [] }, { ...from, channelId: '1000' }, { ...from, text: ' ' }]) expect((await send(thread.id, wrong)).status).toBe(400)
    expect((await send('1', from)).status).toBe(404)
    expect(state().mails).toEqual([])
  })
})

describe('what an app hears', () => {
  it('events come as one list, signed with the address that they go to', async () => {
    await apps.do('hubspot', 'app', { request_url: `${app.url}/events/one?a=1` })
    await apps.do('hubspot', 'change', { person: 'mia', ticket: FIRE, properties: { hs_pipeline_stage: '3', hs_ticket_priority: 'LOW' } })
    const { headers, text } = app.seen[0]!
    const events = JSON.parse(text)
    expect(events).toMatchObject([{ subscriptionType: 'ticket.propertyChange', propertyName: 'hs_pipeline_stage', objectId: Number(fire().id), portalId: DEV_HUBSPOT.portal }, { propertyName: 'hs_ticket_priority', propertyValue: 'LOW' }])
    expect(headers.get('x-hubspot-signature-v3')).toBe(hubspotSignature('POST', `${app.url}/events/one?a=1`, text, headers.get('x-hubspot-request-timestamp')!, DEV_HUBSPOT.clientSecret))
    // nothing changed, so nothing is told
    await apps.do('hubspot', 'change', { person: 'mia', ticket: FIRE, properties: { hs_pipeline_stage: '3' } })
    expect(app.seen).toHaveLength(1)
  })
  it('one that nobody took comes again, ten times', async () => {
    app.answers = () => new Response(null, { status: 500 })
    await apps.do('hubspot', 'app', { request_url: app.url })
    await apps.do('hubspot', 'write', { customer: 'una', text: 'Hello?' })
    for (let count = 0; count < 12; count++) await apps.settle()
    expect(app.seen).toHaveLength(11)
    expect(JSON.parse(app.seen[0]!.text)[0].subscriptionType).toBe('ticket.creation')
  })
})

describe('what a person does by hand', () => {
  it('a customer writes, a colleague answers and writes a note', async () => {
    await apps.do('hubspot', 'write', { customer: 'kim', ticket: FIRE, text: 'Still hot' })
    await apps.do('hubspot', 'change', { person: 'eddie', ticket: FIRE, answer: 'We come', note: 'Call them' })
    expect(state().mails).toMatchObject([{ to: 'kim@kunde.test', text: 'We come' }])
    expect(state().notes).toMatchObject([{ hs_note_body: 'Call them' }])
    for (const [command, input] of [['change', { person: 'otto', ticket: FIRE }], ['change', { person: 'mia', ticket: 'none' }], ['change', { person: 'mia', ticket: FIRE, properties: { x: 1 } }], ['write', { customer: 'nobody', text: 'x' }], ['mark', { there: 'yes' }], ['day', { calls: -1 }]] as const) {
      await expect(apps.do('hubspot', command, input)).rejects.toThrow()
    }
  })
  it('a world begins with the tickets of a test', async () => {
    const world = apps.openWorld({ hubspot: { tickets: [{ customer: 'una', subject: 'Only one', stage: '3', fields: { contract_level: 'none' } }] } })
    expect(world.state('hubspot').tickets).toMatchObject([{ subject: 'Only one', hs_pipeline_stage: '3', contract_level: 'none' }])
    world.close()
    expect(() => apps.openWorld({ hubspot: { tickets: [{ customer: 'una', subject: 'x', fields: { contract_level: 'platinum' } }] } })).toThrow('allowed options')
    expect(state().tickets).toHaveLength(4)
  })
})
