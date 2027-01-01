/** The made-up Salesforce (CNX-8, #2016). Each refusal of its guide has a test here; the documents are named in `infra/dev/fake-apps/salesforce.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { randomUUID, sign } from 'node:crypto'
import { startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { deskToken } from '../../fake-apps/desk.ts'
import { DEV_SALESFORCE } from '../../fake-apps/salesforce.ts'
import { ask } from './help.ts'

let apps: FakeApps
let time = new Date('2027-03-31T09:00:00Z')
const later = (ms: number) => void (time = new Date(time.getTime() + ms))
beforeAll(async () => { apps = await startFakeApps({ port: 0, now: () => time }) })
afterAll(() => apps.stop())
beforeEach(() => {
  time = new Date('2027-03-31T09:00:00Z')
  apps.reset()
})

const MIA = deskToken('salesforce', 'mia')
const HOST = 'fabrikam.my.salesforce.com'
const DATA = '/services/data/v69.0'
const api = (path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}, token = MIA) => ask(`${apps.at(HOST)}${path}`, method, body, { authorization: `Bearer ${token}`, ...headers })
const state = () => apps.state('salesforce') as any
const code = async (answer: ReturnType<typeof api>) => { const { status, body } = await answer; return [status, body[0]?.errorCode] }
const query = (text: string, token = MIA) => api(`${DATA}/query?q=${encodeURIComponent(text)}`, 'GET', undefined, {}, token)
const found = async (text: string, token = MIA) => { const { status, body } = await query(text, token); if (status !== 200) throw new Error(JSON.stringify(body)); return body.records as any[] }
const subjects = async (where: string) => (await found(`SELECT Subject FROM Case WHERE ${where} ORDER BY CaseNumber`)).map(({ Subject }) => Subject.slice(0, 8))
const make = (apiName: string, fields: object, headers: Record<string, string> = {}, more: object = {}) => api(`${DATA}/ui-api/records`, 'POST', { apiName, fields, ...more }, headers)
const fire = () => state().cases[0]

describe('signing in', () => {
  it('a session says whose it is, and that does not count among the calls of the day', async () => {
    expect((await api('/services/oauth2/userinfo')).body).toMatchObject({ user_id: state().users.mia, organization_id: DEV_SALESFORCE.organization, preferred_username: 'member@acme.test' })
    expect(state().calls_today).toBe(0)
  })
  it('knows no other session, and none of another company', async () => {
    for (const token of ['', 'x', deskToken('salesforce', 'grace')]) expect(await code(api(`${DATA}/sobjects`, 'GET', undefined, {}, token))).toEqual([401, 'INVALID_SESSION_ID'])
    expect((await api('/services/oauth2/userinfo', 'GET', undefined, {}, 'x')).status).toBe(403)
  })
  const token = async (form: Record<string, string>) => {
    const response = await fetch(`${apps.at(HOST)}/services/oauth2/token`, { method: 'POST', body: new URLSearchParams(form) })
    return { status: response.status, body: (await response.json()) as any }
  }
  it('a program signs in with its secret, and hears nothing about an end', async () => {
    const { status, body } = await token({ grant_type: 'client_credentials', client_id: DEV_SALESFORCE.clientId, client_secret: DEV_SALESFORCE.clientSecret })
    expect(status).toBe(200)
    expect(Object.keys(body).sort()).toEqual(['access_token', 'id', 'instance_url', 'issued_at', 'scope', 'token_type'])
    expect((await api('/services/oauth2/userinfo', 'GET', undefined, {}, body.access_token)).body.email).toBe('admin@acme.test')
    expect(await token({ grant_type: 'client_credentials', client_id: DEV_SALESFORCE.clientId, client_secret: 'x' })).toMatchObject({ status: 400, body: { error: 'invalid_client' } })
  })
  it('a token without the right "api" reads no data', async () => {
    const { body } = await token({ grant_type: 'client_credentials', client_id: DEV_SALESFORCE.clientId, client_secret: DEV_SALESFORCE.clientSecret, scope: 'openid' })
    expect(await code(api(`${DATA}/sobjects`, 'GET', undefined, {}, body.access_token))).toEqual([403, 'INVALID_SESSION_ID'])
  })
  it('a statement signed with the certificate stands for a person, and a wrong one for nobody', async () => {
    const { client_id: iss, private_key: key, audience: aud } = await apps.do('salesforce', 'certificate')
    const other = (await apps.openWorld().do('salesforce', 'certificate')).private_key
    const seconds = time.getTime() / 1000
    const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
    const signed = (claims: object = {}, by: string = key) => {
      const text = `${part({ alg: 'RS256' })}.${part({ iss, aud, sub: 'editor@acme.test', exp: seconds + 180, ...claims })}`
      return token({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${text}.${sign('sha256', Buffer.from(text), by).toString('base64url')}` })
    }
    const { body } = await signed()
    expect(body.refresh_token).toBeUndefined()
    expect((await api('/services/oauth2/userinfo', 'GET', undefined, {}, body.access_token)).body.email).toBe('editor@acme.test')
    // the address of the company is as good as the one where everybody signs in
    expect((await signed({ aud: `https://${HOST}` })).status).toBe(200)
    for (const [claims, by, error] of [[{ iss: 'x' }, key, 'invalid_client_id'], [{ aud: 'https://other.my.salesforce.com' }, key, 'invalid_grant'], [{ sub: 'owner@globex.test' }, key, 'invalid_grant'], [{ exp: seconds - 181 }, key, 'invalid_grant'], [{ exp: seconds + 3_600 }, key, 'invalid_grant'], [{}, other, 'invalid_grant']] as const) expect(await signed(claims, by)).toMatchObject({ status: 400, body: { error } })
  })
  it('the calls of a day end, and begin again a day later', async () => {
    await apps.do('salesforce', 'day', { calls: 1 })
    expect((await api(`${DATA}/limits`)).body.DailyApiRequests.Remaining).toBe(0)
    expect(await code(api(`${DATA}/limits`))).toEqual([403, 'REQUEST_LIMIT_EXCEEDED'])
    later(86_400_000)
    expect((await api(`${DATA}/limits`)).status).toBe(200)
  })
})

describe('a question in SOQL', () => {
  it('finds with every comparison, and with records that are linked', async () => {
    expect(await subjects("Priority = 'high'")).toEqual(['Hilfe, m'])
    expect(await subjects("Subject LIKE '%schön%' OR Subject LIKE '%drucker%'")).toEqual(['Hilfe, m'])
    expect(await subjects("Contact.Email = 'una.o\\'neill@oneill.test'")).toEqual(['Order "2'])
    expect(await subjects("Contact.Account.Name LIKE 'North%' AND IsClosed = true")).toEqual(['100% bro'])
    expect(await subjects("(IsClosed = false AND Refund__c >= 49.9) OR (Origin IN ('Web', 'Phone'))")).toEqual(['Hilfe, m', 'Order "2'])
    expect(await subjects("Machines__c INCLUDES ('Printer;Phone')")).toEqual(['Hilfe, m'])
    expect(await subjects("NOT Status = 'New'")).toEqual(['100% bro'])
    expect(await subjects('Due_Day__c = null AND CreatedDate >= 2027-03-31T11:00:00+02:00')).toHaveLength(3)
    expect(await subjects('CreatedDate > 2027-03-31T09:00:00Z')).toEqual([])
    expect(await subjects(`ContactId = '${fire().ContactId.slice(0, 15)}'`)).toEqual(['Hilfe, m'])
  })
  it('a sign for "any" is one only when it is not escaped', async () => {
    expect(await subjects("Subject LIKE '100\\% broken\\_again'")).toEqual(['100% bro'])
    expect(await subjects("Subject LIKE '1%n_again'")).toEqual(['100% bro'])
    expect(await subjects("Subject LIKE '10\\%%'")).toEqual([])
    expect(await code(query("SELECT Id FROM Case WHERE Subject = '100\\% broken\\_again'"))).toEqual([400, 'MALFORMED_QUERY'])
  })
  it('gives a linked record inside, null for none, and times with a zone', async () => {
    await apps.do('salesforce', 'make', { kind: 'Case', fields: { Subject: 'Alone' } })
    const [first, , , last] = await found('SELECT Id, CreatedDate, Contact.Name, Contact.Account.Name, Owner.Name, RecordType.Name FROM Case ORDER BY CaseNumber')
    expect(first).toMatchObject({ attributes: { type: 'Case', url: `${DATA}/sobjects/Case/${first.Id}` }, CreatedDate: '2027-03-31T09:00:00.000+0000', Contact: { Name: 'Kim Kunde', Account: { Name: 'Kunde GmbH' } }, Owner: { Name: 'Olivia Owner' }, RecordType: { Name: 'Question' } })
    expect(last).toMatchObject({ Contact: null })
    expect(first.Id).toMatch(/^500[0-9A-Z]{12}[A-Z0-5]{3}$/)
  })
  it('refuses what is no question, what nobody has, and a value of another kind', async () => {
    const wants: Array<[string, string]> = [
      ["SELECT Id FROM Case WHERE Subject = 'it's'", 'MALFORMED_QUERY'], ["SELECT Id FROM Case WHERE Subject = 'x", 'MALFORMED_QUERY'], ["SELECT Id FROM Case WHERE Subject = 'a\\d'", 'MALFORMED_QUERY'], ['SELECT * FROM Case', 'MALFORMED_QUERY'], ["SELECT Id FROM Case WHERE Origin = 'Web' AND Status = 'New' OR IsClosed = true", 'MALFORMED_QUERY'], ['SELECT Id FROM Case; DELETE', 'MALFORMED_QUERY'],
      ['SELECT Id, Nothing FROM Case', 'INVALID_FIELD'], ['SELECT Id, Margin__c FROM Case', 'INVALID_FIELD'], ['SELECT Nobody.Name FROM Case', 'INVALID_FIELD'], ['SELECT Owner.Email FROM Case', 'INVALID_FIELD'], ['SELECT Id FROM Nothing', 'INVALID_TYPE'], ['SELECT Id, Id FROM Case', 'INVALID_FIELD'],
      ["SELECT Id FROM Case WHERE Description LIKE '%x%'", 'INVALID_FIELD'], ["SELECT Id FROM Case WHERE IsClosed = 'true'", 'INVALID_FIELD'], ['SELECT Id FROM Case WHERE Subject = 3', 'INVALID_FIELD'], ["SELECT Id FROM Case WHERE CreatedDate > '2027-03-31T09:00:00Z'", 'INVALID_FIELD'], ['SELECT Id FROM Case WHERE CreatedDate > 2027-03-31', 'INVALID_FIELD'],
      ["SELECT Id FROM Case WHERE ContactId = 'kim'", 'INVALID_QUERY_FILTER_OPERATOR'], ["SELECT Id FROM Case WHERE ContactId LIKE '003%'", 'INVALID_QUERY_FILTER_OPERATOR'], ['SELECT Id FROM ContentDocumentLink', 'MALFORMED_QUERY'], ['', 'MALFORMED_QUERY'],
    ]
    for (const [text, error] of wants) expect([text, ...(await code(query(text)))]).toEqual([text, 400, error])
    expect((await found('SELECT Margin__c FROM Case', deskToken('salesforce', 'olivia')))[0].Margin__c).toBe(12.5)
  })
  it('gives two thousand records at once, and the address of the next ones', async () => {
    for (let index = 0; index < 2_005; index++) await apps.do('salesforce', 'make', { kind: 'Machine__c', fields: { Name: `M-${index}` } })
    const first = (await query('SELECT Name FROM Machine__c ORDER BY Name')).body
    expect([first.totalSize, first.done, first.records.length]).toEqual([2_006, false, 2_000])
    const last = (await api(first.nextRecordsUrl)).body
    expect([last.done, last.records.length, last.nextRecordsUrl]).toEqual([true, 6, undefined])
    expect(await code(api(`${DATA}/query/01gX-2000`))).toEqual([400, 'INVALID_QUERY_LOCATOR'])
  })
})

describe('records', () => {
  it('describe names the fields that this account sees, with their choices and what is needed', async () => {
    const { fields, recordTypeInfos } = (await api(`${DATA}/sobjects/Case/describe`)).body
    const of = (name: string) => fields.find((one: any) => one.name === name)
    expect(of('Contract_Level__c')).toMatchObject({ type: 'picklist', restrictedPicklist: true, custom: true, updateable: true, inlineHelpText: 'What the customer pays for' })
    expect(of('Contract_Level__c').picklistValues.map(({ value }: any) => value)).toEqual(['Gold', 'Silver', 'Ohne Vertrag'])
    expect([of('Margin__c'), of('CaseNumber').createable, of('ContactId').referenceTo, of('Description').filterable]).toEqual([undefined, false, ['Contact'], false])
    expect(recordTypeInfos.map(({ developerName }: any) => developerName)).toEqual(['Question', 'Return', 'Master'])
    await apps.do('salesforce', 'hide', { person: 'mia', field: 'Case.Priority' })
    expect((await api(`${DATA}/sobjects/Case/describe`)).body.fields.some(({ name }: any) => name === 'Priority')).toBe(false)
    expect(await code(api(`${DATA}/sobjects/Nothing/describe`))).toEqual([404, 'NOT_FOUND'])
    expect((await api(`${DATA}/sobjects`)).body.sobjects.map(({ name }: any) => name)).toContain('Machine__c')
  })
  it('one key makes one record, for thirty days, and only for the same request', async () => {
    const key = randomUUID()
    const first = await make('Case', { Subject: 'New' }, { 'idempotency-key': key })
    expect([first.status, first.body.apiName, (await make('Case', { Subject: 'New' }, { 'idempotency-key': key })).body]).toEqual([201, 'Case', first.body])
    expect(state().cases).toHaveLength(4)
    expect(await code(make('Case', { Subject: 'Other' }, { 'idempotency-key': key }))).toEqual([422, 'INVALID_INPUT'])
    expect(await code(make('Case', { Subject: 'New' }, { 'idempotency-key': 'x' }))).toEqual([400, 'INVALID_INPUT'])
    await apps.do('salesforce', 'still_running', { times: 1 })
    expect([(await make('Case', { Subject: 'New' }, { 'idempotency-key': key })).status, (await make('Case', { Subject: 'New' }, { 'idempotency-key': key })).status]).toEqual([409, 201])
    later(31 * 86_400_000)
    await make('Case', { Subject: 'New' }, { 'idempotency-key': key })
    expect(state().cases).toHaveLength(5)
  })
  it('says field by field what is wrong with a new record', async () => {
    const { status, body } = await make('Contact', { FirstName: 'Nele', Email: 'nele', Phone: '1'.repeat(41) })
    expect([status, body[0].message]).toEqual([400, 'An error occurred while trying to create the record. Please try again.'])
    expect(Object.entries(body[0].output.fieldErrors).map(([name, [one]]: any) => [name, one.errorCode, one.fieldLabel])).toEqual([['Email', 'INVALID_EMAIL_ADDRESS', 'Email'], ['Phone', 'STRING_TOO_LONG', 'Phone'], ['LastName', 'REQUIRED_FIELD_MISSING', 'Last Name']])
    expect((await make('Case', { Subject: 'Back', RecordTypeId: '012000000000002AAA' })).body[0].output.errors).toMatchObject([{ errorCode: 'FIELD_CUSTOM_VALIDATION_EXCEPTION', message: 'A return needs the serial number.' }])
    expect((await make('Case', { Subject: 'Back', RecordTypeId: '012000000000002AAA', Serial_Number__c: 'X' })).status).toBe(201)
    for (const [fields, error] of [[{ Nothing: 1 }, 'INVALID_FIELD'], [{ CaseNumber: '1' }, 'INVALID_FIELD_FOR_INSERT_UPDATE'], [{ Margin__c: 1 }, 'INVALID_FIELD']] as const) expect(await code(make('Case', fields))).toEqual([400, error])
    for (const [fields, error] of [[{ Refund__c: 'x' }, 'JSON_PARSER_ERROR'], [{ Refund__c: 1e17 }, 'NUMBER_OUTSIDE_VALID_RANGE'], [{ Contract_Level__c: 'gold' }, 'INVALID_OR_NULL_FOR_RESTRICTED_PICKLIST'], [{ ContactId: 'x' }, 'MALFORMED_ID'], [{ ContactId: '003000000000999AAA' }, 'INVALID_CROSS_REFERENCE_KEY'], [{ ContactId: fire().Id }, 'FIELD_INTEGRITY_EXCEPTION'], [{ Visit__c: '2027-03-01' }, 'JSON_PARSER_ERROR']] as const) expect((Object.values((await make('Case', fields)).body[0].output.fieldErrors)[0] as any)[0].errorCode).toBe(error)
    expect(await code(make('CaseComment', { ParentId: fire().Id, CommentBody: 'x' }))).toEqual([400, 'INVALID_TYPE'])
    expect(state().cases).toHaveLength(4)
  })
  it('makes a double only for whoever says so', async () => {
    const kim = { LastName: 'Kunde', Email: 'KIM@kunde.test' }
    expect((await make('Contact', kim)).body[0].output.errors[0].errorCode).toBe('DUPLICATES_DETECTED')
    expect((await make('Contact', kim, {}, { allowSaveOnDuplicate: true })).status).toBe(201)
  })
  it('changes a record, and not one that somebody has changed since', async () => {
    const path = `${DATA}/sobjects/Case/${fire().Id}`
    const since = time.toUTCString()
    later(5_000)
    expect((await api(path, 'PATCH', { Status: 'Closed', Refund__c: 12.345 }, { 'if-unmodified-since': since })).status).toBe(204)
    expect(fire()).toMatchObject({ IsClosed: true, ClosedDate: '2027-03-31T09:00:05.000Z', Refund__c: 12.35, LastModifiedDate: '2027-03-31T09:00:05.000Z' })
    expect(await code(api(path, 'PATCH', { Status: 'New' }, { 'if-unmodified-since': since }))).toEqual([412, 'PRECONDITION_FAILED'])
    expect((await api(path, 'PATCH', { Status: 'New' }, { 'if-unmodified-since': 'yesterday' })).status).toBe(400)
    expect(await code(api(path, 'PATCH', { Subject: 'x'.repeat(256) }))).toEqual([400, 'STRING_TOO_LONG'])
    expect((await api(`${path}?fields=Subject,LastModifiedDate`)).body).toMatchObject({ LastModifiedDate: '2027-03-31T09:00:05.000+0000' })
    expect(await code(api(`${path}?fields=Margin__c`))).toEqual([400, 'INVALID_FIELD'])
    expect([await code(api(`${DATA}/sobjects/Case/x`)), await code(api(`${DATA}/sobjects/Case/500000000000999AAA`))]).toEqual([[400, 'MALFORMED_ID'], [404, 'NOT_FOUND']])
  })
  it('somebody who may only read changes nothing', async () => {
    const victor = deskToken('salesforce', 'victor')
    const before = JSON.stringify([state().cases, state().comments, state().mails])
    expect((await found('SELECT Id FROM Case', victor))).toHaveLength(3)
    expect(await code(api(`${DATA}/sobjects/Case/${fire().Id}`, 'PATCH', { Status: 'Closed' }, {}, victor))).toEqual([403, 'INSUFFICIENT_ACCESS_OR_READONLY'])
    expect(await code(api(`${DATA}/ui-api/records`, 'POST', { apiName: 'Case', fields: {} }, {}, victor))).toEqual([403, 'INSUFFICIENT_ACCESS_OR_READONLY'])
    expect((await api(`${DATA}/actions/standard/emailSimple`, 'POST', { inputs: [{ emailSubject: 'a', emailBody: 'b', recipientAddresses: 'kim@kunde.test' }] }, {}, victor)).status).toBe(400)
    expect(JSON.stringify([state().cases, state().comments, state().mails])).toBe(before)
  })
})

describe('mails, comments and files of a case', () => {
  const send = (input: object) => api(`${DATA}/actions/standard/emailSimple`, 'POST', { inputs: [input] })
  it('a mail goes to the customer and stands at the case, with the sign that brings an answer back to it', async () => {
    const mail = { emailSubject: 'Your printer', emailBody: 'We come.', recipientAddresses: 'kim@kunde.test', relatedRecordId: fire().Id, logEmailOnSend: true, addThreadingTokenToSubject: true }
    expect(await send(mail)).toMatchObject({ status: 200, body: [{ isSuccess: true, errors: null }] })
    expect(state().mails).toEqual([{ to: 'kim@kunde.test', subject: expect.stringMatching(/^Your printer \[ thread::\w+:: \]$/), text: 'We come.', from: 'member@acme.test', record: fire().Id }])
    expect(state().emails).toMatchObject([{ ParentId: fire().Id, Incoming: false, Status: '3', TextBody: 'We come.' }])
    for (const more of [{ recipientAddresses: 'kim' }, { emailBody: undefined }, { relatedRecordId: undefined }, { relatedRecordId: 'x' }, { senderType: 'OrgWideEmailAddress', senderAddress: 'boss@fabrikam.test' }, { nothing: 1 }]) expect(await send({ ...mail, ...more })).toMatchObject({ status: 400, body: [{ isSuccess: false, errors: [{ statusCode: expect.any(String) }] }] })
    expect(state().mails).toHaveLength(1)
  })
  it('a comment stands at the case and goes to nobody', async () => {
    expect((await api(`${DATA}/sobjects/CaseComment`, 'POST', { ParentId: fire().Id, CommentBody: 'Second call.', IsPublished: false })).body).toMatchObject({ success: true })
    expect([state().comments.length, state().mails]).toEqual([1, []])
  })
  it('a file comes with a mail of the customer, and another one goes to the case', async () => {
    await apps.do('salesforce', 'write', { case: fire().CaseNumber, text: 'A picture.', files: [{ name: 'fire.txt', text: 'hot' }] })
    expect((await make('ContentVersion', { PathOnClient: 'answer.txt', Title: 'answer', VersionData: Buffer.from('cold').toString('base64'), FirstPublishLocationId: fire().Id })).status).toBe(201)
    const files = await found(`SELECT ContentDocument.Title, ContentDocument.FileExtension, ContentDocument.ContentSize, ContentDocument.LatestPublishedVersionId FROM ContentDocumentLink WHERE LinkedEntityId = '${fire().Id}'`)
    expect(files.map(({ ContentDocument: { Title, FileExtension, ContentSize } }) => [Title, FileExtension, ContentSize])).toEqual([['fire', 'txt', 3], ['answer', 'txt', 4]])
    const response = await fetch(`${apps.at(HOST)}${DATA}/sobjects/ContentVersion/${files[1].ContentDocument.LatestPublishedVersionId}/VersionData`, { headers: { authorization: `Bearer ${MIA}` } })
    expect(await response.text()).toBe('cold')
  })
})

describe('what a test can do', () => {
  it('begins with cases of its own, and refuses what is none', () => {
    const world = apps.openWorld({ salesforce: { cases: [{ customer: 'una', subject: 'Mine', type: 'Return', fields: { Serial_Number__c: 'X' } }] } })
    expect((world.state('salesforce') as any).cases).toMatchObject([{ Subject: 'Mine', CaseNumber: '00001001', Serial_Number__c: 'X' }])
    world.close()
    for (const start of [{ cases: 'x' }, { other: [] }, { cases: [{ subject: 'Mine', type: 'Return' }] }, { cases: [{ subject: 'Mine', fields: { Nothing: 1 } }] }]) expect(() => apps.openWorld({ salesforce: start })).toThrow()
  })
  it('an administrator adds a field, and a colleague changes a record', async () => {
    await apps.do('salesforce', 'add_field', { kind: 'Case', name: 'Floor__c' })
    await apps.do('salesforce', 'change', { record: fire().CaseNumber, fields: { Floor__c: '3', Status: 'Working' } })
    expect((await found("SELECT Floor__c FROM Case WHERE Floor__c = '3'"))).toHaveLength(1)
    await expect(apps.do('salesforce', 'change', { record: fire().Id, fields: { Contract_Level__c: 'x' } })).rejects.toThrow('bad value')
  })
  it('puts records of its own in the place of all that are there of one kind, or changes nothing', async () => {
    const Id = '001MADEUP000000007'
    expect(await apps.do('salesforce', 'records', { kind: 'Account', records: [{ Id, Name: 'Nordwerk' }, { Name: 'Ohne Nummer' }] })).toMatchObject({ records: 2 })
    expect((await found('SELECT Id, Name FROM Account ORDER BY Name')).map(({ Id, Name }) => [Id, Name])).toEqual([[Id, 'Nordwerk'], [expect.stringMatching(/^001.{15}$/), 'Ohne Nummer']])
    for (const wrong of [{ kind: 'Accounts', records: [] }, { kind: 'Account' }, { kind: 'Account', records: ['x'] }, { kind: 'Account', records: [{ Id: '003MADEUP000000007', Name: 'x' }] }, { kind: 'Account', records: [], more: 1 }, { kind: 'Account', records: [{ Nmae: 'x' }] }]) {
      expect(await apps.do('salesforce', 'records', wrong).then(() => 'taken', () => 'refused')).toBe('refused')
    }
    expect(await found('SELECT Id FROM Account')).toHaveLength(2)
    expect(await apps.do('salesforce', 'records', { kind: 'Account', records: [] })).toMatchObject({ records: 0 })
  })
})

describe('reports', () => {
  const path = '/services/data/v69.0/analytics/reports'
  const report = async (input: Record<string, unknown> = {}): Promise<string> => (await apps.do('salesforce', 'report', { name: 'One', rows: 50, ...input } as never)).id
  it('a deleted one, a filter on a column that it does not offer, and a range that is none', async () => {
    const id = await report()
    const run = (reportMetadata: object) => code(api(`${path}/${id}`, 'POST', { reportMetadata }))
    expect(await run({ reportFilters: [{ column: 'NOPE', operator: 'equals', value: '1' }] })).toEqual([400, 'BAD_REQUEST'])
    expect(await run({ standardDateFilter: { column: 'CLOSE_DATE', durationValue: 'THIS_CENTURY' } })).toEqual([400, 'BAD_REQUEST'])
    await apps.do('salesforce', 'delete_report', { report: id })
    for (const part of ['', '/describe', '/instances']) expect(await code(api(`${path}/${id}${part}`))).toEqual([404, 'NOT_FOUND'])
  })
  it('gives at most 2,000 rows, and says that there are more', async () => {
    const { body } = await api(`${path}/${await report({ rows: 2_100 })}?includeDetails=true`)
    expect(body.allData).toBe(false)
    expect(Object.values<any>(body.factMap).reduce((sum, { rows = [] }) => sum + rows.length, 0)).toBe(2_000)
  })
  it('500 an hour while somebody waits, 1,200 that are fetched later, and the numbers of one stay for a day', async () => {
    const id = await report({ rows: 1 })
    await apps.do('salesforce', 'reports_left', { runs: 1 })
    const { status, body } = await api(`${path}/${id}/instances`, 'POST', { reportMetadata: {} })
    expect([status, body.status]).toEqual([200, 'New'])
    const refused = await api(`${path}/${id}/instances`, 'POST', { reportMetadata: {} })
    expect([refused.status, refused.body[0]]).toEqual([403, { errorCode: 'FORBIDDEN', message: expect.stringContaining('every 60 minutes') }])
    later(3_600_001)
    expect((await api(`${path}/${id}/instances`, 'POST', { reportMetadata: {} })).status).toBe(200)
    expect((await api(`${path}/${id}/instances/${body.id}`)).body.attributes.status).toBe('Success')
    later(86_400_000)
    expect(await code(api(`${path}/${id}/instances/${body.id}`))).toEqual([404, 'NOT_FOUND'])
  })
})
