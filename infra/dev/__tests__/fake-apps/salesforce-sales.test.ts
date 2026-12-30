/** The made-up Salesforce for sales (ACT-6, #2140): campaigns, mails, products, notes, events, many records at once, the older interface and the search. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { deskToken } from '../../fake-apps/desk.ts'
import { ask } from './help.ts'

let apps: FakeApps
const START = new Date('2027-03-31T09:00:00Z')
let time = START
beforeAll(async () => { apps = await startFakeApps({ port: 0, now: () => time }) })
afterAll(() => apps.stop())
beforeEach(() => {
  time = START
  apps.reset()
})

const HOST = 'fabrikam.my.salesforce.com'
const DATA = '/services/data/v69.0'
type Who = 'mia' | 'eddie' | 'victor'
const api = (path: string, method = 'GET', body?: unknown, who: Who = 'mia') => ask(`${apps.at(HOST)}${DATA}${path}`, method, body, { authorization: `Bearer ${deskToken('salesforce', who)}` })
const state = () => apps.state('salesforce') as any
const query = async (text: string): Promise<any[]> => (await api(`/query?q=${encodeURIComponent(text)}`)).body.records
const make = (kind: string, fields: object, who?: Who) => api(`/sobjects/${kind}`, 'POST', fields, who)
const made = async (kind: string, fields: object): Promise<string> => { const { status, body } = await make(kind, fields); if (status !== 201) throw new Error(JSON.stringify(body)); return body.id }
const code = async (answer: ReturnType<typeof api>) => { const { status, body } = await answer; return [status, body[0]?.errorCode] }
const many = (method: string, records: object[], who?: Who) => api('/composite/sobjects', method, { allOrNone: false, records }, who)
const member = (more: object) => ({ attributes: { type: 'CampaignMember' }, CampaignId: fair(), ...more })
const fair = (): string => state().campaigns[0].Id
const kim = (): string => state().contacts[0].Id
const vera = (): string => state().leads[0].Id
const deal = (): string => state().opportunities[0].Id
const priced = (product: string, book: number): any => state().prices.find((one: any) => one.Name === product && one.Pricebook2Id === state().price_books[book].Id)

describe('many records at once', () => {
  it('each has a result of its own in the order of the request, and one that is refused stops no other', async () => {
    const { status, body } = await many('POST', [member({ LeadId: vera() }), member({ ContactId: kim() }), member({ LeadId: vera(), ContactId: kim() }), member({ LeadId: vera() })])
    expect(status).toBe(200)
    expect(body.map((one: any) => [one.success, one.errors[0]?.statusCode])).toEqual([[true, undefined], [false, 'DUPLICATE_VALUE'], [false, 'FIELD_INTEGRITY_EXCEPTION'], [false, 'DUPLICATE_VALUE']])
    expect(body[0].id).toStartWith('00v')
    expect((await many('PATCH', [{ attributes: { type: 'CampaignMember' }, id: body[0].id, Status: 'Responded' }, { attributes: { type: 'CampaignMember' }, id: '00v000000000ZZZ', Status: 'Sent' }])).body).toMatchObject([{ success: true }, { success: false, errors: [{ statusCode: 'INVALID_CROSS_REFERENCE_KEY' }] }])
    const gone = () => api(`/composite/sobjects?ids=${body[0].id}&allOrNone=false`, 'DELETE')
    expect((await gone()).body).toMatchObject([{ success: true }])
    expect((await gone()).body).toMatchObject([{ success: false, errors: [{ statusCode: 'ENTITY_IS_DELETED' }] }])
  })
  it('takes 200 records, and ten changes of the kind between them', async () => {
    const some = (count: number) => Array.from({ length: count }, (_, at) => ({ attributes: { type: 'Account' }, Name: `Firm ${at}` }))
    expect(await code(many('POST', some(201)))).toEqual([400, 'EXCEEDED_ID_LIMIT'])
    expect((await many('POST', some(200))).body).toHaveLength(200)
    expect(await code(many('POST', Array.from({ length: 11 }, (_, at) => ({ attributes: { type: at % 2 ? 'Account' : 'Task' }, Name: 'x', Subject: 'x' }))))).toEqual([400, 'EXCEEDED_MAX_TYPES_LIMIT'])
  })
  it('a record that somebody else writes is busy for a moment, and one that an approval holds stays as it is', async () => {
    await apps.do('salesforce', 'busy', { record: fair() })
    expect((await many('POST', [member({ LeadId: vera() })])).body[0].errors[0].statusCode).toBe('UNABLE_TO_LOCK_ROW')
    expect((await many('POST', [member({ LeadId: vera() })])).body[0].success).toBe(true)
    await apps.do('salesforce', 'lock', { record: deal() })
    expect(await code(api(`/sobjects/Opportunity/${deal()}`, 'PATCH', { NextStep: 'x' }))).toEqual([400, 'ENTITY_IS_LOCKED'])
    await apps.do('salesforce', 'lock', { record: deal(), back: true })
    expect((await api(`/sobjects/Opportunity/${deal()}`, 'PATCH', { NextStep: 'x' })).status).toBe(204)
  })
})

describe('campaigns', () => {
  it('have their states and their numbers, and only a "Marketing User" changes them', async () => {
    const id = await made('Campaign', { Name: 'New' })
    expect(await query(`SELECT Label, HasResponded, IsDefault FROM CampaignMemberStatus WHERE CampaignId = '${id}' ORDER BY SortOrder ASC`)).toMatchObject([{ Label: 'Sent', HasResponded: false, IsDefault: true }, { Label: 'Responded', HasResponded: true }])
    await made('CampaignMember', { CampaignId: id, LeadId: vera(), Status: 'Responded' })
    expect(state().campaigns.at(-1)).toMatchObject({ NumberOfLeads: 1, NumberOfResponses: 1, NumberOfContacts: 0 })
    expect(await code(make('CampaignMember', { CampaignId: id, ContactId: kim(), Status: 'Came' }))).toEqual([400, 'FIELD_INTEGRITY_EXCEPTION'])
    for (const who of ['eddie', 'victor'] as const) expect(await code(make('Campaign', { Name: 'x' }, who))).toEqual([403, 'INSUFFICIENT_ACCESS_OR_READONLY'])
    await api(`/sobjects/Campaign/${id}`, 'DELETE')
    expect(await query(`SELECT Id FROM CampaignMember WHERE CampaignId = '${id}'`)).toEqual([])
  })
})

describe('mails', () => {
  const send = (...inputs: object[]) => api('/actions/standard/emailSimple', 'POST', { inputs })
  const mail = { emailSubject: 'Hello', emailBody: 'Good day' }
  it('go to a contact or a lead by their number, with a result for each, and are written down at the person', async () => {
    const { status, body } = await send({ ...mail, recipientId: kim(), logEmailOnSend: true }, { ...mail, recipientId: deal() }, { ...mail, recipientAddresses: 'nobody' })
    expect([status, body.map((one: any) => [one.isSuccess, one.errors?.[0].statusCode])]).toEqual([400, [[true, undefined], [false, 'INVALID_ID_FIELD'], [false, 'INVALID_EMAIL_ADDRESS']]])
    expect(state().mails).toMatchObject([{ to: 'kim@kunde.test', subject: 'Hello' }])
    expect(await query(`SELECT RelationId, RelationType, RelationAddress FROM EmailMessageRelation WHERE RelationId = '${kim()}'`)).toMatchObject([{ RelationType: 'ToAddress', RelationAddress: 'kim@kunde.test' }])
  })
  it('of a lead cannot be written down at another record, ten are the most, and those of the day come to an end', async () => {
    expect((await send({ ...mail, recipientId: vera(), relatedRecordId: deal(), logEmailOnSend: true })).body[0].errors[0].statusCode).toBe('FIELD_INTEGRITY_EXCEPTION')
    expect((await send(...Array.from({ length: 11 }, () => ({ ...mail, recipientId: kim() })))).status).toBe(400)
    await apps.do('salesforce', 'mails_left', { mails: 1 })
    expect((await api('/limits')).body.SingleEmail.Remaining).toBe(1)
    expect((await send({ ...mail, recipientId: kim() }, { ...mail, recipientId: kim() })).body.map((one: any) => one.errors?.[0].statusCode)).toEqual([undefined, 'SINGLE_EMAIL_LIMIT_EXCEEDED'])
  })
})

describe('products of a deal', () => {
  it('come from one price book, make the amount of the deal, and go with it', async () => {
    const [usual, partner] = [priced('Printer X-17', 0), priced('Printer X-17', 1)]
    const id = await made('OpportunityLineItem', { OpportunityId: deal(), PricebookEntryId: usual.Id, Quantity: 2, UnitPrice: 1_000.5, Discount: 10 })
    expect((await query(`SELECT Subtotal, TotalPrice, ListPrice, ProductCode FROM OpportunityLineItem WHERE Id = '${id}'`))[0]).toMatchObject({ Subtotal: 2_001, TotalPrice: 1_800.9, ListPrice: 1_200, ProductCode: 'PX-17' })
    expect(state().opportunities[0]).toMatchObject({ Amount: 1_800.9, HasOpportunityLineItem: true, Pricebook2Id: usual.Pricebook2Id })
    // what somebody writes there is ignored
    await api(`/sobjects/Opportunity/${deal()}`, 'PATCH', { Amount: 5 })
    expect(state().opportunities[0].Amount).toBe(1_800.9)
    expect(await code(make('OpportunityLineItem', { OpportunityId: deal(), PricebookEntryId: partner.Id, Quantity: 1, UnitPrice: 1 }))).toEqual([400, 'FIELD_INTEGRITY_EXCEPTION'])
    expect(await code(make('OpportunityLineItem', { OpportunityId: deal(), PricebookEntryId: priced('Scanner S-2', 0).Id, Quantity: 1, UnitPrice: 1 }))).toEqual([400, 'FIELD_INTEGRITY_EXCEPTION'])
    expect(await code(make('OpportunityLineItem', { OpportunityId: deal(), PricebookEntryId: usual.Id, Quantity: 1 }))).toEqual([400, 'REQUIRED_FIELD_MISSING'])
    expect(await code(api(`/sobjects/Opportunity/${deal()}`, 'PATCH', { Pricebook2Id: partner.Pricebook2Id }))).toEqual([400, 'FIELD_INTEGRITY_EXCEPTION'])
  })
  it('a deal keeps the history of its stages', async () => {
    await api(`/sobjects/Opportunity/${deal()}`, 'PATCH', { StageName: 'Closed Won' })
    expect((await query(`SELECT StageName, Amount FROM OpportunityHistory WHERE OpportunityId = '${deal()}' ORDER BY CreatedDate ASC`)).at(-1)).toMatchObject({ StageName: 'Closed Won' })
  })
})

describe('notes, events and who belongs to a company', () => {
  it('a note is a file that is linked once', async () => {
    const note = await made('ContentNote', { Title: 'Talk', Content: Buffer.from('<p>Ten &amp; more</p>').toString('base64') })
    expect((await query(`SELECT TextPreview, FileType FROM ContentNote WHERE Id = '${note}'`))[0]).toMatchObject({ TextPreview: 'Ten & more', FileType: 'SNOTE' })
    const link = { ContentDocumentId: note, LinkedEntityId: deal(), ShareType: 'V' }
    await made('ContentDocumentLink', link)
    expect(await code(make('ContentDocumentLink', link))).toEqual([400, 'DUPLICATE_VALUE'])
  })
  it('an event has a beginning and an end or a length, and at most 14 days', async () => {
    const id = await made('Event', { Subject: 'Meeting', StartDateTime: '2027-04-05T08:00:00Z', DurationInMinutes: 45 })
    expect((await query(`SELECT EndDateTime, ActivityDate FROM Event WHERE Id = '${id}'`))[0]).toMatchObject({ EndDateTime: '2027-04-05T08:45:00.000+0000', ActivityDate: '2027-04-05' })
    expect(await code(make('Event', { Subject: 'x', StartDateTime: '2027-04-05T08:00:00Z' }))).toEqual([400, 'REQUIRED_FIELD_MISSING'])
    for (const EndDateTime of ['2027-04-05T07:00:00Z', '2027-04-20T08:00:00Z']) expect(await code(make('Event', { Subject: 'x', StartDateTime: '2027-04-05T08:00:00Z', EndDateTime }))).toEqual([400, 'FIELD_INTEGRITY_EXCEPTION'])
  })
  it('a contact belongs to a company once, and the direct way stays', async () => {
    const [direct] = await query(`SELECT Id, AccountId FROM AccountContactRelation WHERE ContactId = '${kim()}'`)
    expect(await code(make('AccountContactRelation', { ContactId: kim(), AccountId: direct.AccountId }))).toEqual([400, 'DUPLICATE_VALUE'])
    expect(await code(api(`/sobjects/AccountContactRelation/${direct.Id}`, 'DELETE'))).toEqual([400, 'FIELD_INTEGRITY_EXCEPTION'])
  })
  it('nothing is given to somebody who has left', async () => {
    await apps.do('salesforce', 'leaves', { person: 'eddie' })
    expect(await code(api(`/sobjects/Opportunity/${deal()}`, 'PATCH', { OwnerId: state().users.eddie }))).toEqual([400, 'INACTIVE_OWNER_OR_USER'])
  })
})

describe('leads', () => {
  const assign = (...leads: string[]) => api('/actions/standard/invocableApplyLeadAssignmentRules', 'POST', { inputs: leads.map((leadId) => ({ leadId })) })
  it('the rule of the company gives them away, up to 20 at once', async () => {
    const other = await made('Lead', { LastName: 'Phone', Company: 'x', Status: 'Open - Not Contacted', LeadSource: 'Phone Inquiry' })
    expect((await assign(vera(), other)).status).toBe(200)
    expect(state().leads.map((one: any) => one.OwnerId)).toEqual([state().queues.Support, state().users.adam])
    expect((await assign(...Array.from({ length: 21 }, () => vera()))).status).toBe(400)
    expect((await assign(kim())).status).toBe(400)
  })
})

describe('the older interface', () => {
  const soap = async (inside: string, { session = deskToken('salesforce', 'mia'), action = '""' as string | null, type = 'text/xml; charset=UTF-8' } = {}) => {
    const body = `<?xml version="1.0" encoding="UTF-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns="urn:partner.soap.sforce.com"><s:Header><SessionHeader><sessionId>${session}</sessionId></SessionHeader></s:Header><s:Body>${inside}</s:Body></s:Envelope>`
    const response = await fetch(`${apps.at(HOST)}/services/Soap/u/69.0`, { method: 'POST', headers: { 'content-type': type, ...(action !== null && { SOAPAction: action }) }, body })
    return { status: response.status, text: await response.text() }
  }
  const render = (body: string, more = `<whoId>${kim()}</whoId>`) => soap(`<renderEmailTemplate><renderRequests><templateBodies>${body}</templateBodies>${more}</renderRequests></renderEmailTemplate>`)
  it('gives a template its values, those of a person from "whoId" and all others from "whatId"', async () => {
    expect((await render('Dear {!Contact.Name} of {!Organization.Name}')).text).toContain('<mergedBody>Dear Kim Kunde of Fabrikam</mergedBody>')
    expect((await render('{!Opportunity.Name}', `<whatId>${deal()}</whatId><whoId>${kim()}</whoId>`)).text).toContain(`<mergedBody>${state().opportunities[0].Name}</mergedBody>`)
    expect((await render('{!Contact.Nothing}')).text).toContain('EMAIL_TEMPLATE_MERGEFIELD_ERROR')
    expect((await render('x', `<whoId>${deal()}</whoId>`)).text).toContain('INVALID_ID_FIELD')
    expect((await soap(`<renderEmailTemplate>${'<renderRequests><templateBodies>x</templateBodies></renderRequests>'.repeat(11)}</renderEmailTemplate>`)).status).toBe(500)
  })
  const convert = (more: string) => soap(`<convertLead><leadConverts><leadId>${vera()}</leadId><convertedStatus>Closed - Converted</convertedStatus>${more}</leadConverts></convertLead>`)
  it('turns a lead into a customer once, and fills only what is empty at a company that is there', async () => {
    const [company, count] = [state().accounts[0], state().accounts.length]
    expect((await convert(`<contactId>${kim()}</contactId>`)).text).toContain('REQUIRED_FIELD_MISSING')
    expect((await convert('<opportunityName>x</opportunityName><doNotCreateOpportunity>true</doNotCreateOpportunity>')).text).toContain('INVALID_FIELD')
    const { text } = await convert(`<accountId>${company.Id}</accountId><doNotCreateOpportunity>true</doNotCreateOpportunity>`)
    expect(text).toContain(`<accountId>${company.Id}</accountId>`)
    expect(text).toContain('<success>true</success>')
    expect(state().accounts).toHaveLength(count)
    expect(state().accounts[0].Name).toBe(company.Name)
    expect(state().leads[0]).toMatchObject({ IsConverted: true, ConvertedAccountId: company.Id })
    expect((await convert('')).text).toContain('<success>false</success>')
  })
  it('knows no other session, no message without its headers, and no other call', async () => {
    expect(await soap('<convertLead/>', { session: 'x' })).toMatchObject({ status: 500, text: expect.stringContaining('INVALID_SESSION_ID') })
    expect((await soap('<convertLead/>', { action: null })).text).toContain('SOAPAction')
    expect((await soap('<convertLead/>', { type: 'application/json' })).status).toBe(415)
    expect((await soap('<getUserInfo/>')).text).toContain('INVALID_OPERATION')
    expect((await soap('<a><b></a>')).text).toContain('INVALID_SOAP')
  })
})

describe('the search by words', () => {
  const search = (q: string, sobjects: object[] = [{ name: 'Contact', fields: ['Id', 'Name'] }, { name: 'Account', fields: ['Id', 'Name'] }]) => api('/parameterizedSearch', 'POST', { q, sobjects, in: 'ALL' })
  it('looks through several kinds, and learns of a new record a little later', async () => {
    expect(new Set((await search('kunde')).body.searchRecords.map((one: any) => one.attributes.type))).toEqual(new Set(['Contact', 'Account']))
    await made('Account', { Name: 'Nordlicht AG' })
    expect((await search('Nordl*')).body.searchRecords).toEqual([])
    time = new Date(time.getTime() + 61_000)
    expect((await search('Nordl*')).body.searchRecords).toMatchObject([{ Name: 'Nordlicht AG' }])
  })
  it('refuses the signs of its language, a word of one letter, and a kind that is none', async () => {
    expect(await code(search('kunde?'))).toEqual([400, 'MALFORMED_SEARCH'])
    expect(await code(search('k'))).toEqual([400, 'MALFORMED_SEARCH'])
    expect(await code(search('kunde', [{ name: 'Nothing__c' }]))).toEqual([400, 'INVALID_TYPE'])
  })
})
