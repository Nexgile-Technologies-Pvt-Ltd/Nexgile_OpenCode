/**
 * What the made-up HubSpot plays for HubSpot in depth (ACT-7, #2141): records of any kind, batches, joins, fields and pipelines, quotes, campaigns,
 * marketing emails, lists, consent and forms. Each refusal of its guide has a test here or in `hubspot.test.ts`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { DEV_HUBSPOT, startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { deskToken } from '../../fake-apps/desk.ts'
import { ask, bearer, sentTo, startApp, type TestApp } from './help.ts'

let apps: FakeApps
let app: TestApp
let time = new Date('2027-03-31T09:00:00Z')
const later = (ms: number) => void (time = new Date(time.getTime() + ms))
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
/** Eleven seconds pass before each, so none of these tests meets the limit of ten seconds. */
const api = (path: string, method = 'GET', body?: unknown) => (later(11_000), ask(`${apps.at('api.hubapi.com')}${path}`, method, body, bearer(MIA)))
const crm = (path: string, method = 'GET', body?: unknown) => api(`/crm/objects/2026-09${path}`, method, body)
const order = (command: string, input: unknown = {}): Promise<any> => apps.do('hubspot', command, input)
const state = () => apps.state('hubspot')
const contact = (email: string): string => String(state().contacts.find((one: any) => one.email === email).id)
const deal = (): string => String(state().deals[0].id)
const to = (id: string, associationTypeId: number) => ({ to: { id }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId }] })
const values = (properties: Record<string, unknown>, more: Record<string, unknown> = {}) => ({ properties, ...more })
const codeOf = ({ status, body }: { status: number; body: any }) => [status, body?.errors?.[0]?.code ?? body?.category]
const MACHINES = '/2-3456789'
const PRINTER = '70000000001'
const EMAIL = '/marketing/emails/2026-09/60000000001'
const LISTS = '/crm/lists/2026-09'

describe('a refusal of each part', () => {
  const FIELDS = '/crm/properties/2026-09'
  const TICKETS = '/crm/pipelines/2026-09/tickets'
  const field = (more: Record<string, unknown>) => ({ name: 'size', label: 'Size', type: 'string', fieldType: 'text', groupName: 'contactinformation', ...more })
  it.each<[string, () => Promise<any>, unknown[]]>([
    ['a kind that nobody knows', () => crm('/spaceships'), [400, 'INVALID_OBJECT_TYPE']],
    ['a property that is not there', () => crm('/products', 'POST', values({ name: 'A', wheels: '4' })), [400, 'PROPERTY_DOESNT_EXIST']],
    ['a price in words', () => crm('/products', 'POST', values({ name: 'A', price: 'ten' })), [400, 'INVALID_INTEGER']],
    ['a day that is no midnight', () => crm(MACHINES, 'POST', values({ serial: 'S', next_service: '2027-09-01T10:00:00Z' })), [400, 'INVALID_DATE']],
    ['a choice that is not there', () => crm(MACHINES, 'POST', values({ serial: 'S', place: 'west' })), [400, 'INVALID_OPTION']],
    ['a value that is there once only', () => crm(MACHINES, 'POST', values({ serial: 'DR-4711-0001' })), [409, 'CONFLICT']],
    ['a record without its main property', () => crm(MACHINES, 'POST', values({ running_hours: '1' })), [400, 'REQUIRED_FIELD']],
    ['a line of a product that is not there', () => crm('/line_items', 'POST', values({ hs_product_id: '1', quantity: '1' })), [400, 'INVALID_OBJECT_IDS']],
    ['a survey answer that a program writes', () => crm('/feedback_submissions', 'POST', values({})), [403, 'MISSING_SCOPES']],
    ['a field with two choices of one name', () => api(`${FIELDS}/contacts`, 'POST', field({ type: 'enumeration', fieldType: 'select', options: [{ label: 'A', value: 'a' }, { label: 'A', value: 'b' }] })), [400, 'INVALID_OPTION']],
    ['a field whose form does not fit', () => api(`${FIELDS}/contacts`, 'POST', field({ fieldType: 'select' })), [400, 'INVALID_FIELD_TYPE']],
    ['a field in no group', () => api(`${FIELDS}/contacts`, 'POST', field({ groupName: 'nowhere' })), [400, 'PROPERTY_GROUP_NOT_FOUND']],
    ['a field of HubSpot itself that is changed', () => api(`${FIELDS}/contacts/email`, 'PATCH', { label: 'Post' }), [400, 'READ_ONLY_PROPERTY_DEFINITION']],
    ['a stage that is in use, when the request asks for the check', () => api(`${TICKETS}/0/stages/1?validateReferencesBeforeDelete=true`, 'DELETE'), [400, 'STAGE_IN_USE']],
    ['two stages of one name', async () => api(`${TICKETS}/7/stages`, 'POST', { label: (await api(TICKETS)).body.results.find((one: any) => one.id === '7').stages[0].label, displayOrder: 5, metadata: { ticketState: 'OPEN' } }), [400, 'DUPLICATE_STAGE_LABEL']],
    ['a stage of a deal without its probability', () => api('/crm/pipelines/2026-09/deals/default/stages', 'POST', { label: 'Talk', displayOrder: 9 }), [400, 'REQUIRED_FIELD']],
    ['somebody who is put into a list with rules', () => api(`${LISTS}/12/memberships/add`, 'PUT', [contact('kim@kunde.test')]), [400, 'INVALID_LIST_TYPE']],
    ['a second list of one name', () => api(`${LISTS}/`, 'POST', { name: String(state().lists[0].name), objectTypeId: '0-1', processingType: 'MANUAL' }), [400, 'DUPLICATE_LIST_NAMES']],
    ['a campaign without a name', () => api('/marketing/campaigns/2026-09', 'POST', { properties: {} }), [400, 'REQUIRED_FIELD']],
    ['a campaign that is not there', () => api('/marketing/campaigns/2026-09/00000000-0000-4000-8000-000000000000'), [404, 'OBJECT_NOT_FOUND']],
    ['an email with a kind of mail that is not there', () => api(EMAIL, 'PATCH', { subscriptionDetails: { subscriptionId: '9' } }), [400, 'INVALID_SUBSCRIPTION']],
    ['an email that has not gone out and is stopped', () => api(`${EMAIL}/unpublish`, 'POST'), [400, 'INVALID_STATE']],
    ['the consent of more than 100 people at once', () => api('/communication-preferences/2026-09/statuses/batch/read?channel=EMAIL', 'POST', { inputs: Array.from({ length: 101 }, (_, n) => `p-${n}@kunde.test`) }), [400, 'INVALID_JSON']],
  ])('%s', async (_, asked, expected) => expect(codeOf(await asked())).toEqual(expected))
})

describe('batches', () => {
  const people = async (count: number): Promise<string[]> => (await order('people', { count, list: '11' })).contacts
  const batch = (does: string, inputs: unknown[], more: Record<string, unknown> = {}) => crm(`/contacts/batch/${does}`, 'POST', { inputs, ...more })
  const level = (id: string, value = 'silver', more: Record<string, unknown> = {}) => ({ id, properties: { contract_level: value }, ...more })

  it('a hundred go at once and no more', async () => {
    const ids = await people(101)
    expect((await batch('update', ids.map((id) => level(id)))).status).toBe(400)
    const { status, body } = await batch('update', ids.slice(0, 100).map((id) => level(id)))
    expect([status, body.status, body.results.length]).toEqual([200, 'COMPLETE', 100])
  })

  it('those that are wrong are named, and the others are done', async () => {
    const [one, two] = await people(2)
    const { status, body } = await batch('update', [level(one!, 'silver', { objectWriteTraceId: '0' }), level(two!, 'platinum', { objectWriteTraceId: '1' })])
    expect([status, body.numErrors, body.results.map(({ id }: any) => id)]).toEqual([207, 1, [one]])
    expect(JSON.stringify(body.errors)).toContain('"1"')
    expect((await crm(`/contacts/${one}?properties=contract_level`)).body.properties.contract_level).toBe('silver')
  })

  it('one that is not there is told, beside those that are read', async () => {
    const [one] = await people(1)
    const { status, body } = await batch('read', [{ id: one }, { id: '1' }], { properties: ['email'] })
    expect([status, body.results.length, body.errors[0].context.ids]).toEqual([207, 1, ['1']])
  })

  it('it can say no to all of them for the sake of one, or that another request works on them', async () => {
    const [one, two] = await people(2)
    await order('batches', { refuses: 'whole' })
    expect((await batch('update', [level(one!), level(two!, 'platinum')])).status).toBe(400)
    expect((await crm(`/contacts/${one}?properties=contract_level`)).body.properties.contract_level).not.toBe('silver')
    await order('batches', { refuses: 'each', locked: 1 })
    expect((await batch('update', [level(one!)])).status).toBe(423)
    expect((await batch('update', [level(one!)])).status).toBe(200)
  })

  it('it counts how many requests came, and which records more than one of them has changed', async () => {
    const [one, two] = await people(2)
    await order('requests', { again: true })
    for (const ids of [[one], [one, two]]) await batch('update', ids.map((id) => level(id!)))
    const { requests, twice } = await order('requests')
    expect([Object.values(requests), twice]).toEqual([[2], 1])
  })

  it('two contacts that became one: the old number leads to the one that is left', async () => {
    const [kim, otto] = [contact('kim@kunde.test'), contact('otto@northwind.test')]
    await order('merge', { contact: 'otto@northwind.test', into: 'kim@kunde.test' })
    const { body } = await batch('read', [{ id: otto }], { properties: ['email', 'hs_merged_object_ids'] })
    expect(body.results).toMatchObject([{ id: kim, properties: { hs_merged_object_ids: otto } }])
  })
})

describe('quotes', () => {
  const line = (properties: Record<string, string>, quote: string) => crm('/line_items', 'POST', values(properties, { associations: [to(quote, 68)] }))
  const quote = async (): Promise<string> => (await crm('/quotes', 'POST', values({ hs_title: 'Printers', hs_expiration_date: '2027-04-30', hs_currency: 'EUR', hs_acceptance_method: 'clickwrap', hs_template_type: 'CPQ_QUOTE' }, { associations: [to(deal(), 64), to(contact('kim@kunde.test'), 69)] }))).body.id
  const share = (id: string, status = 'APPROVAL_NOT_NEEDED') => crm(`/quotes/${id}`, 'PATCH', values({ hs_status: status }))

  it('one without a line is not shared, and one that is shared stays as it is until it is a draft again', async () => {
    const id = await quote()
    expect(codeOf(await share(id))).toEqual([400, 'MISSING_ASSOCIATION'])
    expect((await line({ hs_product_id: PRINTER, quantity: '10' }, id)).status).toBe(201)
    expect((await share(id)).status).toBe(200)
    expect(codeOf(await crm(`/quotes/${id}`, 'PATCH', values({ hs_title: 'Other' })))).toEqual([400, 'QUOTE_LOCKED'])
    expect((await share(id, 'DRAFT')).status).toBe(200)
    expect((await crm(`/quotes/${id}`, 'PATCH', values({ hs_title: 'Other' }))).status).toBe(200)
    // only the customer accepts, on the page
    expect(codeOf(await share(id, 'ACCEPTED'))).toEqual([400, 'INVALID_QUOTE_STATUS'])
  })

  it('it counts the sums itself, and its link opens what was shared', async () => {
    const id = await quote()
    await line({ hs_product_id: PRINTER, quantity: '10', hs_tax_rate_group_id: '101' }, id)
    expect((await share(id)).status).toBe(200)
    // the page is not there at once
    expect((await ask(`${apps.at('api.hubapi.com')}/crm/objects/2026-09/quotes/${id}?properties=hs_quote_link`, 'GET', undefined, bearer(MIA))).body.properties.hs_quote_link).toBeNull()
    later(30_000)
    const { body } = await crm(`/quotes/${id}?properties=hs_quote_amount,hs_quote_link,hs_status`)
    // 10 × 199.99 and 19 % on it
    expect(Number(body.properties.hs_quote_amount)).toBe(2379.88)
    const page = await fetch(body.properties.hs_quote_link.replace(/^https:\/\/[^/]+/, (host: string) => apps.at(host.slice(8))))
    expect([page.status, (await page.text()).includes('2379.88')]).toEqual([200, true])
  })
})

describe('marketing', () => {
  it('an account without the larger plan sends no email for a program', async () => {
    await order('publishing', { allowed: false })
    expect((await api(`${EMAIL}/publish`, 'POST')).status).toBe(403)
    expect(state().sent).toEqual([])
  })

  it('an email goes once, to those of its lists who agreed, and is no draft afterwards', async () => {
    expect((await api(`${EMAIL}/publish`, 'POST')).status).toBe(204)
    const to = state().sent.map((one: any) => one.to)
    expect(to.length).toBeGreaterThan(0)
    expect(new Set(to).size).toBe(to.length)
    expect(codeOf(await api(`${EMAIL}/publish`, 'POST'))).toEqual([400, 'INVALID_STATE'])
    expect(codeOf(await api(EMAIL, 'PATCH', { subject: 'Late' }))).toEqual([400, 'INVALID_STATE'])
  })

  it('whoever has said no gets nothing, also when they are in the list', async () => {
    const before = (await api(`${LISTS}/11/memberships`)).body.results.length
    await order('consent', { email: 'kim@kunde.test', says: 'no' })
    await api(`${EMAIL}/publish`, 'POST')
    expect(state().sent.map((one: any) => one.to)).not.toContain('kim@kunde.test')
    expect((await api(`${LISTS}/11/memberships`)).body.results.length).toBe(before)
  })

  it('a form that somebody sends in is there, the newest first', async () => {
    const form = '7f3c1a52-0b9e-4c8d-9a53-3d1f0e6c2b11'
    for (const message of ['One', 'Two']) { later(1_000); await order('send_form', { values: { email: 'neu@kunde.test', message } }) }
    const { body } = await api(`/form-integrations/v1/submissions/forms/${form}?limit=50`)
    expect(body.results.map((one: any) => one.values.find((value: any) => value.name === 'message').value).slice(0, 2)).toEqual(['Two', 'One'])
  })
})

describe('the plan of the account and the people in it', () => {
  it('a scope that the plan does not have is left out as an optional one, and else nobody gets in', async () => {
    await order('plan', { larger: false })
    const page = (more: Record<string, string>) => ask(`${apps.at('app.hubspot.com')}/oauth/authorize?${new URLSearchParams({ client_id: DEV_HUBSPOT.clientId, redirect_uri: 'http://127.0.0.1:4170/back', response_type: 'code', state: 's', as: 'mia', ...more })}`)
    const custom = 'crm.objects.custom.read'
    const well = await page({ scope: 'oauth crm.objects.tickets.read', optional_scope: custom })
    expect(sentTo(well).get('code')).toEqual(expect.any(String))
    const wrong = await page({ scope: `oauth crm.objects.tickets.read ${custom}` })
    expect(wrong.status === 302 ? sentTo(wrong).get('code') : null).toBeNull()
  })

  it('a person who is forgotten is nowhere any more, not in the archive either', async () => {
    const kim = contact('kim@kunde.test')
    expect((await crm('/contacts/gdpr-delete', 'POST', { objectId: kim })).status).toBe(204)
    expect([(await crm(`/contacts/${kim}`)).status, (await crm(`/contacts/${kim}?archived=true`)).status]).toEqual([404, 404])
    expect(JSON.stringify(state())).not.toContain('kim@kunde.test')
  })

  it('two records are joined with a label, and taken apart again', async () => {
    const [kim, its] = [contact('kim@kunde.test'), deal()]
    const pair = `/crm/objects/2026-09/contacts/${kim}/associations/deals`
    const labels = async () => (await api(pair)).body.results.flatMap((one: any) => one.associationTypes.map(({ typeId }: any) => typeId))
    expect((await api(`${pair}/${its}`, 'PUT', [{ associationCategory: 'USER_DEFINED', associationTypeId: 37 }])).status).toBe(201)
    expect(await labels()).toContain(37)
    expect((await api(`${pair}/${its}`, 'DELETE')).status).toBe(204)
    expect(await labels()).toEqual([])
    expect(codeOf(await api(`${pair}/${its}`, 'PUT', [{ associationCategory: 'USER_DEFINED', associationTypeId: 999 }]))).toEqual([400, 'INVALID_ASSOCIATION_TYPE'])
  })
})
