/** The made-up Dynamics 365 (CNX-8, #2016). Each refusal of its guide has a test here; the documents are named in `infra/dev/fake-apps/dynamics.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { DEV_ENTRA, startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { DYNAMICS_HOST } from '../../fake-apps/microsoft/entra.ts'
import { ask, form, pkce, sentTo } from './help.ts'

let apps: FakeApps
let time = new Date('2027-03-31T09:00:00Z')
let mia: string
beforeAll(async () => { apps = await startFakeApps({ port: 0, now: () => time }) })
afterAll(() => apps.stop())
const accessOf = async (person?: string): Promise<string> => (await apps.do('dynamics', 'token', person === undefined ? {} : { person })).access_token
beforeEach(async () => {
  time = new Date('2027-03-31T09:00:00Z')
  apps.reset()
  mia = await accessOf('mia')
})

const DATA = '/api/data/v9.2'
const WORDS = '@OData.Community.Display.V1.FormattedValue'
const api = (path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}, token = mia) => ask(path.startsWith('http') ? path : `${apps.at(DYNAMICS_HOST)}${DATA}${path}`, method, body, { authorization: `Bearer ${token}`, ...headers })
const state = () => apps.state('dynamics') as any
const code = async (answer: ReturnType<typeof api>) => { const { status, body } = await answer; return [status, body?.error?.code] }
const search = (more: Record<string, string>) => new URLSearchParams(more).toString()
const titles = async (filter: string, token = mia) => {
  const { status, body } = await api(`/incidents?${search({ $select: 'title', $filter: filter, $orderby: 'ticketnumber' })}`, 'GET', undefined, {}, token)
  if (status !== 200) throw new Error(JSON.stringify(body))
  return body.value.map(({ title }: any) => title.slice(0, 8))
}
const fire = () => state().cases[0]
const caseOf = (id: string, select: string, token = mia, headers = {}) => api(`/incidents(${id})?$select=${select}`, 'GET', undefined, headers, token).then(({ body }) => body)
const newCase = (more: object = {}) => ({ title: 'New', 'customerid_contact@odata.bind': `/contacts(${fire().customerid.id})`, ...more })

describe('signing in, with the made-up Entra', () => {
  const login = () => `${apps.at('login.microsoftonline.com')}/${DEV_ENTRA.domain}/oauth2/v2.0`
  const { clientId, clientSecret } = DEV_ENTRA.connections
  const token = (fields: Record<string, string>) => ask(`${login()}/token`, 'POST', form({ client_id: clientId, client_secret: clientSecret, ...fields }))
  it('a person agrees, and works with their own user', async () => {
    const [proof, back, scope] = [pkce(), 'http://127.0.0.1:9999/back', `https://${DYNAMICS_HOST}/user_impersonation offline_access`]
    const given = sentTo(await ask(`${login()}/authorize?${form({ client_id: clientId, response_type: 'code', redirect_uri: back, scope, state: 's', code_challenge: proof.challenge, code_challenge_method: 'S256', as: 'mia' })}`))
    const { status, body } = await token({ grant_type: 'authorization_code', code: given.get('code')!, redirect_uri: back, code_verifier: proof.verifier })
    expect(status).toBe(200)
    expect(body.scope).toBe(`https://${DYNAMICS_HOST}/user_impersonation`)
    expect(body.refresh_token).toBeString()
    expect((await api('/WhoAmI', 'GET', undefined, {}, body.access_token)).body.UserId).toBe(state().users.mia)
  })
  it('a program works with the user that an administrator has made for it, and with none it is nobody', async () => {
    const { body } = await token({ grant_type: 'client_credentials', scope: `https://${DYNAMICS_HOST}/.default` })
    expect((await api('/WhoAmI', 'GET', undefined, {}, body.access_token)).body.UserId).toBe(state().users.app)
    await apps.do('dynamics', 'app_user', { on: false })
    expect(await code(api('/WhoAmI', 'GET', undefined, {}, body.access_token))).toEqual([403, '0x80072560'])
  })
  it('nobody without a token, with one for something else, or without a user here', async () => {
    const graph = (await token({ grant_type: 'client_credentials', scope: 'https://graph.microsoft.com/.default' })).body.access_token
    for (const wrong of ['', 'x', graph]) expect((await api('/WhoAmI', 'GET', undefined, {}, wrong)).status).toBe(401)
    expect(await code(api('/WhoAmI', 'GET', undefined, {}, await accessOf('grace')))).toEqual([403, '0x80072560'])
    expect((await token({ grant_type: 'client_credentials', scope: 'https://other.crm4.dynamics.com/.default' })).body.error).toBe('invalid_resource')
  })
  it('an access ends after an hour', async () => {
    time = new Date(time.getTime() + 3_600_000)
    expect((await api('/WhoAmI')).status).toBe(401)
  })
})

describe('what the tables look like', () => {
  const asked = (query: object, token = mia) => api(`/RetrieveMetadataChanges(Query=@p1)?${search({ '@p1': JSON.stringify(query) })}`, 'GET', undefined, {}, token)
  const named = (name: string) => ({ FilterOperator: 'And', Conditions: [{ ConditionOperator: 'Equals', PropertyName: 'LogicalName', Value: { Type: 'System.String', Value: name } }] })
  it('one question gives a table with its columns, choices and ways to others, and null for what was not asked', async () => {
    const { body } = await asked({ Properties: { AllProperties: false, PropertyNames: ['EntitySetName', 'PrimaryIdAttribute', 'Attributes', 'ManyToOneRelationships'] }, Criteria: named('incident'), AttributeQuery: { Properties: { AllProperties: false, PropertyNames: ['AttributeType', 'AttributeTypeName', 'OptionSet', 'IsSecured'] } } })
    const [table] = body.EntityMetadata
    expect(body.EntityMetadata).toHaveLength(1)
    expect(table).toMatchObject({ LogicalName: 'incident', EntitySetName: 'incidents', PrimaryIdAttribute: 'incidentid', DisplayName: null })
    const column = (name: string) => table.Attributes.find((one: any) => one.LogicalName === name)
    expect(column('prioritycode')).toMatchObject({ AttributeType: 'Picklist', RequiredLevel: null })
    expect(column('prioritycode').OptionSet.Options.map((one: any) => [one.Value, one.Label.UserLocalizedLabel.Label])).toEqual([[1, 'High'], [2, 'Normal'], [3, 'Low']])
    expect(column('new_machines')).toMatchObject({ AttributeType: 'Virtual', AttributeTypeName: { Value: 'MultiSelectPicklistType' } })
    expect(column('new_margin').IsSecured).toBeTrue()
    // a lookup of the company is written with its capitals
    expect(table.ManyToOneRelationships.find((one: any) => one.ReferencingAttribute === 'new_machine').ReferencingEntityNavigationPropertyName).toBe('new_Machine')
  })
  it('finds the tables that people work with, and refuses a value of another type', async () => {
    const forPeople = (type: string) => ({ Properties: { PropertyNames: ['DisplayName'] }, Criteria: { FilterOperator: 'And', Conditions: [{ ConditionOperator: 'Equals', PropertyName: 'IsValidForAdvancedFind', Value: { Type: type, Value: 'True' } }] } })
    const names = (await asked(forPeople('System.Boolean'))).body.EntityMetadata.map((one: any) => one.LogicalName)
    expect(names).toContain('new_machine')
    expect(names).not.toContain('activitymimeattachment')
    expect((await asked(forPeople('System.String'))).status).toBe(400)
  })
})

describe('a question', () => {
  it('compares, and knows words, signs and choices', async () => {
    expect(await titles('prioritycode eq 1')).toEqual(['Hilfe, m'])
    expect(await titles("contains(title,'DRUCKER') or contains(title,'broken')")).toEqual(['Hilfe, m', '100% bro'])
    expect(await titles("title eq 'Order \"2027/03\" isn''t here'")).toEqual(['Order "2'])
    expect(await titles(`_customerid_value eq ${fire().customerid.id} and statecode eq 0`)).toEqual(['Hilfe, m'])
    expect(await titles('new_serialnumber ne null')).toEqual(['Hilfe, m'])
    expect(await titles('createdon ge 2027-03-31T09:00:00Z')).toHaveLength(3)
    await api(`/incidents(${fire().id})`, 'PATCH', { new_machines: '100000002,100000000' })
    expect(await titles('Microsoft.Dynamics.CRM.ContainValues(PropertyName=\'new_machines\',PropertyValues=["100000002"])')).toEqual(['Hilfe, m'])
    expect(await titles('not Microsoft.Dynamics.CRM.ContainValues(PropertyName=\'new_machines\',PropertyValues=["100000002"])')).toHaveLength(2)
  })
  it('"%" and "_" stand for any sign, unless they are in brackets', async () => {
    expect(await titles("contains(title,'1%n_again')")).toEqual(['100% bro'])
    expect(await titles("contains(title,'100[%] broken[_]a')")).toEqual(['100% bro'])
    expect(await titles("contains(title,'Hilfe[%]')")).toEqual([])
    expect(await titles("startswith(title,'_rder')")).toEqual(['Order "2'])
    expect(await code(api(`/incidents?${search({ $filter: "startswith(title,'%x')" })}`))).toEqual([400, '0x80048570'])
  })
  it('refuses a column that is not there, a value of another kind, and an open quote', async () => {
    for (const filter of ["new_nothing eq 'x'", "customerid eq null and nothing eq 1", "prioritycode eq '1'", `_customerid_value eq '${fire().customerid.id}'`, "title eq 'It's'", 'title eq 5']) expect(await code(api(`/incidents?${search({ $filter: filter })}`)), filter).toEqual([400, '0x80060888'])
    expect(await code(api('/incidents?$select=title,customerid'))).toEqual([400, '0x80060888'])
    expect(await code(api('/incidents?$skip=1'))).toEqual([400, '0x80060888'])
    expect((await api('/things')).status).toBe(404)
  })
  it('looks behind a lookup, for what comes along and for what is asked', async () => {
    const one = async (expand: string, token = mia) => { const { status, body } = await api(`/incidents(${fire().id})?${search({ $select: 'title', $expand: expand })}`, 'GET', undefined, {}, token); return status === 200 ? body : [status, body.error.code] }
    expect(await one('customerid_contact($select=fullname),customerid_account($select=name)')).toMatchObject({ customerid_contact: { contactid: fire().customerid.id, fullname: 'Kim Kunde' }, customerid_account: null })
    await apps.do('dynamics', 'secure', { field: 'contact.emailaddress1' })
    expect((await one('customerid_contact($select=emailaddress1)')).customerid_contact.emailaddress1).toBeNull()
    for (const wrong of ['customerid', 'customerid_contact($select=nope)', 'ownerid($select=fullname)', 'customerid_contact($expand=x)']) expect(await one(wrong)).toEqual([400, '0x80060888'])
    await apps.do('dynamics', 'write', { customer: 'una', text: 'Hello' })
    await apps.do('dynamics', 'make', { table: 'email', fields: { subject: 'About nothing', directioncode: false } })
    const mails = async (filter: string) => { const { status, body } = await api(`/emails?${search({ $select: 'subject', $filter: filter })}`); return status === 200 ? body.value.map(({ subject }: any) => subject) : [status, body.error.code] }
    expect(await mails('regardingobjectid_incident_email/incidentid ne null')).toEqual(['Hello'])
    expect(await mails("regardingobjectid_incident_email/title eq 'Hello'")).toEqual(['Hello'])
    expect(await mails('regardingobjectid_nothing/incidentid ne null')).toEqual([400, '0x80060888'])
  })
  it('knows who asks', async () => {
    const { body } = await api(`/systemusers?${search({ $select: 'fullname', $filter: "Microsoft.Dynamics.CRM.EqualUserId(PropertyName='systemuserid')" })}`)
    expect(body.value.map(({ fullname }: any) => fullname)).toEqual(['Mia Member'])
  })
  it('comes in pages, and says the words for people only when they are asked for', async () => {
    const first = await api('/incidents?$select=title,prioritycode,_customerid_value&$orderby=ticketnumber', 'GET', undefined, { prefer: 'odata.maxpagesize=2,odata.include-annotations="*"' })
    expect(first.body.value).toHaveLength(2)
    expect(first.body.value[0]).toMatchObject({ prioritycode: 1, [`prioritycode${WORDS}`]: 'High', [`_customerid_value${WORDS}`]: 'Kim Kunde', '_customerid_value@Microsoft.Dynamics.CRM.lookuplogicalname': 'contact' })
    const link = first.body['@odata.nextLink'].replace(`https://${DYNAMICS_HOST}`, apps.at(DYNAMICS_HOST))
    const second = await api(link, 'GET', undefined, { prefer: 'odata.maxpagesize=2' })
    expect(second.body.value.map((one: any) => one.title)).toEqual(['100% broken_again'])
    expect(second.body['@odata.nextLink']).toBeUndefined()
    expect(Object.keys(second.body.value[0]).sort()).toEqual(['@odata.etag', '_customerid_value', 'incidentid', 'prioritycode', 'title'])
  })
})

describe('a record', () => {
  it('is made with a number of ours, and only once', async () => {
    const id = randomUUID()
    const made = await api(`/incidents(${id})?$select=ticketnumber`, 'PATCH', newCase(), { 'if-none-match': '*', prefer: 'return=representation' })
    expect(made.status).toBe(201)
    expect(made.body).toMatchObject({ incidentid: id, ticketnumber: expect.stringMatching(/^CAS-01004-/) })
    expect(await code(api(`/incidents(${id})`, 'PATCH', newCase(), { 'if-none-match': '*' }))).toEqual([412, '0x80060892'])
    expect(await code(api('/incidents', 'POST', newCase({ incidentid: id })))).toEqual([412, '0x80040237'])
    expect(state().cases).toHaveLength(4)
  })
  it('needs a customer, and takes what it is told', async () => {
    expect(await code(api('/incidents', 'POST', { title: 'x' }))).toEqual([400, '0x80040203'])
    const { status, headers } = await api('/incidents', 'POST', newCase({ new_machines: '100000001,100000000', new_dueday: '2027-04-01', new_visit: '2027-04-01T10:00:00+02:00', new_refund: 12.505, 'new_Machine@odata.bind': `/new_machines(${state().machines[0].id})` }))
    expect(status).toBe(204)
    const id = /\((.+)\)$/.exec(headers.get('odata-entityid')!)![1]!
    expect(await caseOf(id, 'new_machines,new_dueday,new_visit,new_refund,_new_machine_value')).toMatchObject({ new_machines: '100000000,100000001', new_dueday: '2027-04-01', new_visit: '2027-04-01T08:00:00Z', new_refund: 12.51, _new_machine_value: state().machines[0].id })
  })
  it('refuses what does not fit', async () => {
    const cases: Array<[object, string]> = [
      [{ title: 'x'.repeat(201) }, '0x80044331'], [{ prioritycode: 9 }, '0x8004431a'], [{ prioritycode: '1' }, '0x80048d19'], [{ new_nothing: 1 }, '0x80048d19'], [{ customerid: fire().customerid.id }, '0x80048d19'], [{ 'new_machine@odata.bind': null }, '0x80048d19'],
      [{ 'primarycontactid@odata.bind': `/accounts(${state().accounts[0].id})` }, '0x80048d19'], [{ new_dueday: '2027-02-31T00:00:00Z' }, '0x80048d19'], [{ statuscode: 5 }, '0x80048408'], [{ statecode: 1 }, '0x80040203'], [{ casetypecode: 3 }, '0x80040265'],
    ]
    for (const [body, wants] of cases) expect(await code(api('/incidents', 'POST', newCase(body))), JSON.stringify(body)).toEqual([400, wants])
    expect(await code(api('/incidents', 'POST', newCase({ 'primarycontactid@odata.bind': `/contacts(${randomUUID()})` })))).toEqual([404, '0x80040217'])
  })
  it('is changed in the version that somebody has read, and never made by a change', async () => {
    const { id } = fire()
    const { '@odata.etag': version } = await caseOf(id, 'title')
    expect((await api(`/incidents(${id})`, 'PATCH', { prioritycode: 3 }, { 'if-match': version })).status).toBe(204)
    expect(await code(api(`/incidents(${id})`, 'PATCH', { prioritycode: 1 }, { 'if-match': version }))).toEqual([412, '0x80060882'])
    expect(await code(api(`/incidents(${randomUUID()})`, 'PATCH', newCase(), { 'if-match': '*' }))).toEqual([404, '0x80040217'])
    expect((await api(`/incidents(${id})`, 'PATCH', { 'new_Machine@odata.bind': null })).status).toBe(204)
    expect(fire()).toMatchObject({ prioritycode: 3 })
    expect(fire().new_machine).toBeUndefined()
  })
  it('a second contact with the same address is refused when the call asks for that', async () => {
    const kim = { lastname: 'Kunde', emailaddress1: 'KIM@kunde.test' }
    expect(await code(api('/contacts', 'POST', kim, { 'mscrm.suppressduplicatedetection': 'false' }))).toEqual([412, '0x80040333'])
    expect((await api('/contacts', 'POST', kim)).status).toBe(204)
  })
  it('a viewer changes nothing', async () => {
    const victor = await accessOf('victor')
    const { id } = fire()
    for (const answer of [api('/incidents', 'POST', newCase(), {}, victor), api(`/incidents(${id})`, 'PATCH', { title: 'x' }, {}, victor), api(`/incidents(${id})`, 'DELETE', undefined, {}, victor)]) expect(await code(answer)).toEqual([403, '0x80040220'])
    expect((await api(`/incidents(${id})`, 'GET', undefined, {}, victor)).status).toBe(200)
  })
  it('is deleted, and then it is not there', async () => {
    const { id } = fire()
    expect((await api(`/incidents(${id})`, 'DELETE')).status).toBe(204)
    expect(await code(api(`/incidents(${id})`, 'DELETE'))).toEqual([404, '0x80040217'])
  })
  it('takes what was written about it with it', async () => {
    const { id } = fire()
    const about = { 'regardingobjectid_incident_task@odata.bind': `/incidents(${id})` }
    expect((await api('/tasks', 'POST', { subject: 'Call back', ...about })).status).toBe(204)
    expect((await api('/annotations', 'POST', { notetext: 'A note', 'objectid_incident@odata.bind': `/incidents(${id})` })).status).toBe(204)
    const written = () => [...state().tasks, ...state().notes].filter((one) => one.subject === 'Call back' || one.notetext === 'A note').length
    expect(written()).toBe(2)
    await api(`/incidents(${id})`, 'DELETE')
    expect(written()).toBe(0)
  })
})

describe('a secured column', () => {
  it('is empty for whoever may not see it, and nothing in the answer says why', async () => {
    const { id } = fire()
    expect((await caseOf(id, 'new_margin')).new_margin).toBeNull()
    expect((await caseOf(id, 'new_margin', await accessOf('olivia'))).new_margin).toBe(12.5)
    expect(await titles('new_margin gt 1')).toEqual([])
    expect(await code(api(`/incidents(${id})`, 'PATCH', { new_margin: 1 }))).toEqual([403, '0x8004f507'])
  })
  it('the rights of a user say it', async () => {
    const rights = async (person: string) => (await api(`/systemusers(${state().users[person]})/Microsoft.Dynamics.CRM.RetrievePrincipalAttributePrivileges()`)).body.AttributePrivileges
    expect(await rights('mia')).toEqual([])
    expect(await rights('olivia')).toMatchObject([{ CanRead: 4, CanUpdate: 4 }])
    await apps.do('dynamics', 'secure', { field: 'incident.prioritycode' })
    expect((await caseOf(fire().id, 'prioritycode')).prioritycode).toBeNull()
    await apps.do('dynamics', 'secure', { field: 'incident.prioritycode', person: 'mia' })
    expect((await caseOf(fire().id, 'prioritycode')).prioritycode).toBe(1)
    expect(await rights('mia')).toHaveLength(1)
  })
})

describe('a case and its customer', () => {
  const party = (way: string, id: string, participationtypemask: number) => ({ [`partyid_${way}@odata.bind`]: `/${way}s(${id})`, participationtypemask })
  const draft = async (parties: object[], more: object = {}) => {
    const id = randomUUID()
    const { status, body } = await api('/emails', 'POST', { activityid: id, subject: 'Re: Hilfe', description: '<p>Hallo</p>', 'regardingobjectid_incident_email@odata.bind': `/incidents(${fire().id})`, email_activity_parties: parties, ...more })
    if (status !== 204) throw new Error(JSON.stringify(body))
    return id
  }
  const send = (id: string) => api(`/emails(${id})/Microsoft.Dynamics.CRM.SendEmail`, 'POST', { IssueSend: true })
  it('is resolved with an action of its own, once', async () => {
    const { id } = fire()
    const close = (Status: number) => api('/CloseIncident', 'POST', { IncidentResolution: { subject: 'Done', 'incidentid@odata.bind': `/incidents(${id})` }, Status })
    expect(await code(close(6))).toEqual([400, '0x80048408'])
    expect((await close(5)).status).toBe(204)
    expect(fire()).toMatchObject({ statecode: 1, statuscode: 5 })
    expect(state().resolutions).toMatchObject([{ subject: 'Done' }])
    expect(await code(close(5))).toEqual([400, '0x800404cf'])
    expect((await api(`/incidents(${id})`, 'PATCH', { statecode: 0, statuscode: 1 })).status).toBe(204)
  })
  it('an opportunity is won or lost with an action of its own, once', async () => {
    const make = async (): Promise<string> => { const id = randomUUID(); expect((await api(`/opportunities(${id})`, 'PATCH', { name: 'Ten printers' })).status).toBe(204); return id }
    const close = (how: string, id: string, status: number, more: object = {}) => code(api(`/${how}Opportunity`, 'POST', { OpportunityClose: { subject: 'Best price', 'opportunityid@odata.bind': `/opportunities(${id})`, ...more }, Status: status }))
    const [won, lost] = [await make(), await make()]
    const statuses = (await api("/RetrieveMetadataChanges(Query=@p1)?" + search({ '@p1': JSON.stringify({ Criteria: { FilterOperator: 'And', Conditions: [{ ConditionOperator: 'Equals', PropertyName: 'LogicalName', Value: { Type: 'System.String', Value: 'opportunity' } }] }, Properties: { AllProperties: false, PropertyNames: ['Attributes'] }, AttributeQuery: { Properties: { AllProperties: false, PropertyNames: ['LogicalName', 'OptionSet'] } } }) }))).body.EntityMetadata[0].Attributes.find(({ LogicalName: name }: any) => name === 'statuscode').OptionSet.Options
    const [open, isWon, isLost] = [0, 1, 2].map((state) => statuses.find(({ State }: any) => State === state).Value)
    for (const wrong of [open, isLost, 77]) expect(await close('Win', won, wrong)).toEqual([400, '0x80048408'])
    expect(await close('Win', won, isWon, { nope: 1 })).toEqual([400, '0x80048d19'])
    expect([await close('Win', won, isWon, { actualrevenue: 9.5 }), await close('Lose', lost, isLost)]).toEqual([[204, undefined], [204, undefined]])
    expect(await close('Lose', won, isLost)).toEqual([400, '0x80040203'])
    expect(state().closings).toEqual([{ opportunity: won, subject: 'Best price', text: '', revenue: 9.5 }, { opportunity: lost, subject: 'Best price', text: '', revenue: null }])
    expect(state().opportunities.map(({ statecode }: any) => statecode).sort()).toEqual([0, 1, 2])
  })
  it('a mail is a draft until it is sent, and goes out once', async () => {
    const id = await draft([party('queue', state().queues.Support, 1), party('contact', fire().customerid.id, 2)])
    expect(state().mails).toEqual([])
    const { status, body } = await send(id)
    expect([status, body.Subject]).toEqual([200, expect.stringMatching(/^Re: Hilfe CRM:\d{7}$/)])
    expect(state().mails).toMatchObject([{ to: 'kim@kunde.test', from: 'support@fabrikam.test', text: '<p>Hallo</p>' }])
    expect((await send(id)).status).toBe(400)
    await ask(`${apps.url}/_dev/settle`, 'POST', {})
    expect(state().emails[0]).toMatchObject({ statuscode: 3, sender: 'support@fabrikam.test', torecipients: 'kim@kunde.test;' })
  })
  it('nothing goes to somebody who wants no mail, to nobody, or in the name of a colleague', async () => {
    const [from, to] = [party('queue', state().queues.Support, 1), party('contact', fire().customerid.id, 2)]
    expect((await send(await draft([from]))).status).toBe(400)
    expect((await send(await draft([to]))).status).toBe(400)
    expect((await send(await draft([party('systemuser', state().users.eddie, 1), to]))).status).toBe(403)
    await apps.do('dynamics', 'change', { table: 'contact', id: fire().customerid.id, fields: { donotemail: true } })
    expect((await send(await draft([from, to]))).status).toBe(400)
    expect(state().mails).toEqual([])
  })
  it('a customer writes, with a file, and a note of a colleague holds one too', async () => {
    const { mail } = await apps.do('dynamics', 'write', { customer: 'kim', case: fire().title, text: 'Es <brennt>\nnoch', files: [{ name: 'bild.txt', text: 'Bild' }] })
    const { body } = await api(`/emails(${mail})?$select=description,sender,directioncode,attachmentcount`)
    expect(body).toMatchObject({ description: '<div>Es &lt;brennt><br>noch</div>', sender: 'kim@kunde.test', directioncode: false, attachmentcount: 1 })
    const [file] = (await api(`/activitymimeattachments?${search({ $select: 'filename,filesize', $filter: `_objectid_value eq ${mail}` })}`)).body.value
    expect(file).toMatchObject({ filename: 'bild.txt', filesize: 4 })
    expect((await api(`/activitymimeattachments(${file.activitymimeattachmentid})/body/$value`)).text).toBe('QmlsZA==')
    const note = { notetext: 'Intern', filename: 'a.txt', documentbody: 'QmlsZA==', 'objectid_incident@odata.bind': `/incidents(${fire().id})` }
    expect((await api('/annotations', 'POST', note)).status).toBe(204)
    expect(state().notes[0]).toMatchObject({ isdocument: true, filesize: 4 })
    expect(await code(api('/annotations', 'POST', { ...note, documentbody: 'A'.repeat(5_242_884) }))).toEqual([400, '0x80044a02'])
  })
})

describe('commands and ordered failures', () => {
  it('an ordered failure looks like one of Dynamics', async () => {
    apps.fault({ fault: 'limit_429', service: 'dynamics' })
    const { status, headers, body } = await api('/WhoAmI')
    expect([status, headers.get('retry-after') !== null, body.error.code]).toEqual([429, true, '0x80072322'])
    apps.fault({ fault: 'error_500', service: 'dynamics' })
    expect((await api('/WhoAmI')).status).toBe(500)
    apps.fault({ fault: 'token_ended', service: 'dynamics' })
    expect((await api('/WhoAmI')).status).toBe(401)
    expect((await api('/WhoAmI')).status).toBe(401)
  })
  it('a column that somebody has added today can be written', async () => {
    expect((await api('/incidents', 'POST', newCase({ new_hall: 'A' }))).status).toBe(400)
    await apps.do('dynamics', 'add_field', { table: 'incident', name: 'new_hall' })
    expect((await api('/incidents', 'POST', newCase({ new_hall: 'A' }))).status).toBe(204)
  })
  it('a command says what it cannot do, and a world begins with cases of its own', async () => {
    await expect(apps.do('dynamics', 'make', { table: 'nothing', fields: {} })).rejects.toThrow('table is one of')
    await expect(apps.do('dynamics', 'change', { case: 'nothing', fields: {} })).rejects.toThrow('there is no case')
    await expect(apps.do('dynamics', 'secure', { field: 'incident.nothing' })).rejects.toThrow('field is a table')
    const world = apps.openWorld({ dynamics: { cases: [{ customer: 'una', subject: 'One' }] } })
    expect((world.state('dynamics') as any).cases.map(({ title }: any) => title)).toEqual(['One'])
    expect(() => apps.openWorld({ dynamics: { cases: [{ subject: 'x', nothing: 1 }] } })).toThrow()
  })
})
