/** The made-up SAP SuccessFactors (CNX-9, #2017). Each refusal of its guide has a test here; the documents are named in `infra/dev/fake-apps/successfactors.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { createHash, sign, X509Certificate } from 'node:crypto'
import { selfSignedClient } from '../../certificates.ts'
import { startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { DEV_SUCCESSFACTORS, SUCCESSFACTORS_RIGHTS, successfactorsPerson } from '../../fake-apps/successfactors.ts'
import { ask, bearer, form, type Got, notRefused, type Wrong } from './help.ts'

let apps: FakeApps
let token: string
let time = new Date('2027-03-31T09:00:00Z')
const later = (ms: number) => void (time = new Date(time.getTime() + ms))
beforeAll(async () => { apps = await startFakeApps({ port: 0, now: () => time }) })
afterAll(() => apps.stop())
beforeEach(async () => {
  time = new Date('2027-03-31T09:00:00Z')
  apps.reset()
  apps.limits(false)
  token = (await enters()).body.access_token
})

const { host, company, clientId, user } = DEV_SUCCESSFACTORS
const [MIA, EDDIE, ADAM] = [successfactorsPerson('mia'), successfactorsPerson('eddie'), successfactorsPerson('adam')]
const DSIG = 'http://www.w3.org/2000/09/xmldsig#'
const GRANT = 'urn:ietf:params:oauth:grant-type:saml2-bearer'
const own = selfSignedClient(365)

/** A signed statement as the documents of SAML and of XML signatures say, put together here once more. */
function statement({ issuer = 'www.successfactors.com', audience = 'www.successfactors.com', name = user as string, key = own, shown = key, seconds = 600, recipient = `https://${host}/oauth/token`, client = clientId as string } = {}): string {
  const at = (more: number) => new Date(time.getTime() + more * 1000).toISOString()
  const of = (signature: string) =>
    `<saml2:Assertion xmlns:saml2="urn:oasis:names:tc:SAML:2.0:assertion" ID="_1" IssueInstant="${at(0)}" Version="2.0"><saml2:Issuer>${issuer}</saml2:Issuer>${signature}<saml2:Subject><saml2:NameID>${name}</saml2:NameID>` +
    `<saml2:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml2:SubjectConfirmationData NotOnOrAfter="${at(seconds)}" Recipient="${recipient}"></saml2:SubjectConfirmationData></saml2:SubjectConfirmation></saml2:Subject>` +
    `<saml2:Conditions NotBefore="${at(-30)}" NotOnOrAfter="${at(seconds)}"><saml2:AudienceRestriction><saml2:Audience>${audience}</saml2:Audience></saml2:AudienceRestriction></saml2:Conditions><saml2:AttributeStatement>` +
    `${Object.entries({ api_key: client, use_username: 'true' }).map(([one, value]) => `<saml2:Attribute Name="${one}"><saml2:AttributeValue>${value}</saml2:AttributeValue></saml2:Attribute>`).join('')}</saml2:AttributeStatement></saml2:Assertion>`
  const info = (space: string) => `<ds:SignedInfo${space}><ds:Reference URI="#_1"><ds:DigestValue>${createHash('sha256').update(of('')).digest('base64')}</ds:DigestValue></ds:Reference></ds:SignedInfo>`
  const value = sign('sha256', Buffer.from(info(` xmlns:ds="${DSIG}"`)), key.key).toString('base64')
  return Buffer.from(of(`<ds:Signature xmlns:ds="${DSIG}">${info('')}<ds:SignatureValue>${value}</ds:SignatureValue><ds:X509Certificate>${new X509Certificate(shown.certificate).raw.toString('base64')}</ds:X509Certificate></ds:Signature>`)).toString('base64')
}
const signIn = (assertion: string, more: Record<string, string> = {}): Promise<Got> => ask(`${apps.at(host)}/oauth/token`, 'POST', form({ company_id: company, client_id: clientId, grant_type: GRANT, assertion, ...more }))
async function enters(): Promise<Got> {
  await apps.do('successfactors', 'certificate', { pem: own.certificate })
  return signIn(statement())
}

const query = (values: Record<string, string>) => new URLSearchParams(values).toString()
const get = (path: string, values: Record<string, string> = {}, as = token): Promise<Got> => ask(`${apps.at(host)}/odata/v2${path}?${query(values)}`, 'GET', undefined, bearer(as))
const rows = async (path: string, values: Record<string, string> = {}) => (await get(path, values)).body.d.results as any[]
const save = (body: unknown, values: Record<string, string> = { workflowConfirmed: 'true' }): Promise<Got> => ask(`${apps.at(host)}/odata/v2/upsert?${query(values)}`, 'POST', body, bearer(token))
const date = (day: string) => `/Date(${Date.parse(day)})/`
const absence = (code: string, from: string, to = from, more: object = {}) => ({ __metadata: { uri: 'EmployeeTime' }, externalCode: code, userId: MIA, timeType: 'VACATION', startDate: date(from), endDate: date(to), ...more })
const state = (): any => apps.state('successfactors')
const ofMia = () => state().absences.filter(({ person }: any) => person === 'Mia Member')

describe('people and units', () => {
  it('are found by a part of their name, by their address, by their manager and by their status', async () => {
    const found = async ($filter: string) => (await rows('/User', { $filter, $select: 'defaultFullName' })).map((one) => one.defaultFullName)
    expect(await found("tolower(firstName) like '%mia%' and status in 't','f'")).toEqual(['Mia Member', 'Mia Muster', 'Mia Gone'])
    expect(await found("(tolower(lastName) like '%o''neil%' or tolower(email) eq 'member@acme.test') and status eq 't'")).toEqual(['Mia Member', "Sean O'Neil"])
    expect(await found(`manager/userId eq '${ADAM}' and status in 't'`)).toEqual(['Eddie Editor', 'Mia Member', 'José Müller'])
    expect(await found("userId in '100001','100006'")).toEqual(['Olivia Owner', 'Nora Nobody'])
  })
  it('come with a salary and a birth date for whoever does not say which columns', async () => {
    expect((await get(`/User('${MIA}')`)).body.d).toMatchObject({ defaultFullName: 'Mia Member', salary: '54321', dateOfBirth: date('1988-04-12'), department: 'Repairs (REP)', manager: { __deferred: { uri: `${apps.at(host)}/odata/v2/User('${MIA}')/manager` } } })
    const [one] = await rows('/User', { $filter: `userId eq '${MIA}'`, $select: 'userId,manager/userId,manager/defaultFullName', $expand: 'manager' })
    expect(one).toEqual({ __metadata: expect.anything(), userId: MIA, manager: { __metadata: expect.anything(), userId: ADAM, defaultFullName: 'Adam Admin' } })
    // the first of the two had it all, and the state remembers that
    expect(state().gave_away).toBe(1)
    await get('/User', { $select: 'userId', $expand: 'manager' })
    expect(state().gave_away).toBe(2)
  })
  it('without a filter are only those who work here, and in pages of 1,000 with the address of the next one', async () => {
    expect((await rows('/User')).some(({ status }) => status !== 't')).toBe(false)
    await apps.do('successfactors', 'units', { more: 1_500 })
    const first = (await get('/FODepartment', { $select: 'externalCode' })).body.d
    expect([first.results.length, (await ask(first.__next, 'GET', undefined, bearer(token))).body.d.results.length]).toEqual([1_000, 505])
    expect((await rows('/FODepartment', { $top: '2', $filter: "status eq 'A'" })).map(({ name, headOfUnit }) => [name, headOfUnit])).toEqual([['Acme', '100001'], ['Repairs', ADAM]])
  })
  it('a unit has the people whose job is in it', async () => {
    expect((await rows('/EmpJob', { $filter: "department eq 'REP'", $select: 'userId' })).map(({ userId }) => userId)).toEqual([EDDIE, MIA, '100008', '100010'])
  })
})

describe('an absence', () => {
  it('waits for the manager, and is there once with the same external code', async () => {
    expect((await save(absence('one', '2027-04-05', '2027-04-06', { comment: 'Family' }))).body).toEqual({ d: [{ key: 'EmployeeTime/externalCode=one', status: 'OK', editStatus: 'UPSERTED', message: null, index: 0, httpCode: 200, inlineResults: [] }] })
    const { d } = (await get("/EmployeeTime('one')", { $expand: 'timeTypeNav', $select: 'approvalStatus,quantityInDays,workflowRequestId,createdDateTime,timeTypeNav/externalName_localized' })).body
    expect(d).toMatchObject({ approvalStatus: 'PENDING', quantityInDays: '2', workflowRequestId: '834', createdDateTime: `/Date(${time.getTime()}+0000)/`, timeTypeNav: { externalName_localized: 'Vacation' } })
    expect((await get('/WfRequest(834L)', { $expand: 'wfRequestStepNav' })).body.d).toMatchObject({ status: 'PENDING', currentStepNum: '1', wfRequestStepNav: { results: [{ stepNum: '1', ownerId: ADAM, role: 'Employee Manager' }] } })
    await save(absence('one', '2027-04-05', '2027-04-06'))
    expect(ofMia()).toMatchObject([{ request: 'one', status: 'PENDING', comment: null }])
    expect(state().workflows.map(({ status }: any) => status)).toEqual(['CANCELLED', 'PENDING'])
  })
  it('of a kind that nobody approves is approved at once, and so is everything that an administrator of all objects enters', async () => {
    await save(absence('sick', '2027-04-05', undefined, { timeType: 'SICK' }), {})
    await apps.do('successfactors', 'administrator', { yes: true })
    await save(absence('two', '2027-04-07'))
    expect([ofMia().map(({ status }: any) => status), state().workflows]).toEqual([['APPROVED', 'APPROVED'], []])
  })
  it('is approved or refused in SuccessFactors, and taken back by whoever may, for one kind after somebody agreed', async () => {
    const of = async (code: string) => (await get(`/EmployeeTime('${code}')`)).body.d.approvalStatus
    const back = (code: string, day: string, more: object = {}) => save(absence(code, day, day, { approvalStatus: 'CANCELLED', ...more }))
    await save([absence('yes', '2027-04-05'), absence('no', '2027-04-06'), absence('special', '2027-04-07', undefined, { timeType: 'SPECIAL' })])
    await apps.do('successfactors', 'decide', { request: 'no', answer: 'deny' })
    for (const request of ['yes', 'special']) await apps.do('successfactors', 'decide', { request, answer: 'approve' })
    expect([await of('yes'), await of('no'), await of('special')]).toEqual(['APPROVED', 'REJECTED', 'APPROVED'])
    await back('yes', '2027-04-05')
    await back('special', '2027-04-07', { timeType: 'SPECIAL' })
    expect([await of('yes'), await of('special')]).toEqual(['CANCELLED', 'PENDING_CANCELLATION'])
    await apps.do('successfactors', 'decide', { request: 'special', answer: 'deny' })
    expect(await of('special')).toBe('APPROVED')
  })
  it('counts against what is left, in days or in hours, and half a day is a half', async () => {
    const left = async () => (await rows('/EmpTimeAccountBalance', { $filter: `userId in '${MIA}'`, balanceAsOfDate: '2027-12-31' })).filter(({ accountClosed }) => !accountClosed).map(({ balance, timeUnit }) => `${balance} ${timeUnit}`)
    expect(await left()).toEqual(['30 DAYS', '12.5 HOURS'])
    await save([absence('half', '2027-04-05', undefined, { fractionQuantity: 0.5 }), absence('hours', '2027-04-06', undefined, { timeType: 'OVERTIME', fractionQuantity: 4 })])
    expect(ofMia().map(({ quantity }: any) => quantity)).toEqual([0.5, 0.5])
    expect(await left()).toEqual(['29.5 DAYS', '8.5 HOURS'])
    // whoever is in a group is not named
    expect((await rows('/WfRequestStep', { $filter: "approverType eq 'DYNAMIC_GROUP'" }))).toMatchObject([{ ownerId: null, role: 'HR Time' }])
  })
  it('touched by the system has a new time of its last change and is the same otherwise', async () => {
    await save(absence('one', '2027-04-05'))
    later(60_000)
    const { request } = ofMia()[0]
    await apps.do('successfactors', 'touch', { request })
    expect(await rows('/EmployeeTime', { $filter: `lastModifiedDateTime ge datetimeoffset'${time.toISOString()}'` })).toMatchObject([{ externalCode: 'one', approvalStatus: 'PENDING' }])
  })
  it('of a person who is there by now, for a test that hires one', async () => {
    const { person, request } = await apps.do('successfactors', 'hire', { name: 'April Summer' })
    expect((await get(`/EmployeeTime('${request}')`)).body.d).toMatchObject({ userId: person, approvalStatus: 'APPROVED' })
    const entered = await apps.do('successfactors', 'enter', { person: 'mia', from: '2027-05-03', to: '2027-05-04' })
    expect(ofMia()).toMatchObject([{ request: entered.request, status: 'APPROVED', quantity: 2 }])
  })
})

describe('what is refused', () => {
  it('as the documents say', async () => {
    const outside = selfSignedClient(365)
    const no = '"errorHttpCode":"401"'
    const all: Wrong[] = [
      ['a token that nobody gave', () => get('/User', {}, 'nobody'), 401, '[LGN0007]Invalid OAuth token'],
      ['somebody who is not there', () => get("/User('4711')"), 404, 'could not be found'],
      ['what somebody earns', () => get('/EmpCompensation'), 403, 'COE_GENERAL_FORBIDDEN'],
      ['a set of records that does not exist', () => get('/Salaries'), 404, '[COE0009]'],
      ['a column that does not exist', () => get('/User', { $select: 'userId,nickname' }), 400, '[COE0021]Invalid property names: User/nickname'],
      ['a filter on a column that does not exist', () => get('/User', { $filter: "nickname eq 'x'" }), 400, '[COE0021]'],
      ['a filter that is none', () => get('/User', { $filter: "firstName is 'x'" }), 400, 'Invalid filter'],
      ['a column of a record that is not opened', () => get('/User', { $select: 'manager/userId' }), 400, '[COE0022]'],
      ['more rows at once than a page has', () => get('/User', { $top: '1001' }), 400, '$top'],
      ['a day as a text', () => get('/EmployeeTime', { $filter: "startDate ge '2027-04-05'" }), 400, 'Invalid filter'],
      ['balances of everybody', () => get('/EmpTimeAccountBalance'), 400, 'COE_UNSUPPORTED_FEATURE'],
      ['balances by their unit', () => get('/EmpTimeAccountBalance', { $filter: `userId eq '${MIA}' and timeUnit eq 'DAYS'` }), 400, 'COE_UNSUPPORTED_FEATURE'],
      ['a statement signed with another key', () => signIn(statement({ key: outside, shown: own })), 401, no],
      ['a statement with a certificate that nobody registered', () => signIn(statement({ key: outside })), 401, no],
      ['a statement for somebody else', () => signIn(statement({ name: 'nobody' })), 401, 'invalid user'],
      ['a statement for another client', () => signIn(statement({ client: 'other' })), 401, no],
      ['a statement of another issuer', () => signIn(statement({ issuer: 'acme' })), 401, no],
      ['a statement for another system', () => signIn(statement({ audience: 'acme' })), 401, no],
      ['a statement for another address', () => signIn(statement({ recipient: 'https://acme.test' })), 401, no],
      ['a statement that ended', () => signIn(statement({ seconds: -1 })), 401, no],
      ['a statement that was changed after it was signed', () => signIn(Buffer.from(Buffer.from(statement({ name: 'nobody' }), 'base64').toString().replace('nobody', user)).toString('base64')), 401, no],
      ['another company', () => signIn(statement(), { company_id: 'other' }), 401, 'company ID'],
      ['another client', () => signIn(statement(), { client_id: 'other' }), 401, 'client ID'],
      ['another way to sign in', () => signIn(statement(), { grant_type: 'password' }), 400, 'grant type'],
    ]
    expect(await notRefused(all)).toEqual([])
    later(86_400_000)
    expect((await get('/User')).status).toBe(401)
  })
  it('inside of an answer with 200, when an upsert did nothing', async () => {
    await save(absence('there', '2027-04-05', '2027-04-07'))
    await apps.do('successfactors', 'vacation', { person: 'victor', days: 1 })
    const wrong: Array<[unknown, string, Record<string, string>?]> = [
      [absence('a', '2027-04-07', '2027-04-08'), 'collides with "Vacation" from 2027-04-05 to 2027-04-07'],
      [absence('a', '2027-04-10', '2027-04-11'), 'no planned working time'],
      [absence('a', '2027-04-12', '2027-04-11'), 'must not be before'],
      [absence('a', '2027-04-12', '2027-04-13', { userId: successfactorsPerson('victor') }), 'balance of the time account'],
      [absence('a', '2027-04-12', undefined, { timeType: 'HOLIDAY' }), 'is not available for the employee'],
      [absence('a', '2027-04-12', undefined, { userId: '4711' }), 'is not a valid value for userId'],
      [absence('a', '2027-04-12', '2027-04-13', { fractionQuantity: 0.5 }), 'fraction of a day'],
      [absence('a', '2027-04-12', undefined, { timeType: 'SPECIAL', fractionQuantity: 0.5 }), 'fraction of a day'],
      [absence('a', '2027-04-12', undefined, { timeType: 'PARENTAL' }), 'Expected return date must be one day later than end date.'],
      [absence('a', '2027-04-12', undefined, { approvalStatus: 'CANCELLED' }), 'does not exist'],
      [absence('a', '2027-04-12', undefined, { startDate: '2027-04-12' }), 'startDate is required'],
      [absence('a', '2027-04-12', undefined, { reason: 'x' }), '[COE0021]'],
      [absence('a', '2027-04-12'), 'workflowConfirmed=true', {}],
      [{ ...absence('a', '2027-04-12'), __metadata: { uri: 'EmpJob' } }, 'Only EmployeeTime'],
    ]
    for (const [body, says, values] of wrong) {
      const got = await save(body, values)
      expect([says, got.status, got.body.d[0].status, got.body.d[0].httpCode, got.body.d[0].message.includes(says)]).toEqual([says, 200, 'ERROR', 500, true])
    }
    await apps.do('successfactors', 'decide', { request: 'there', answer: 'deny' })
    expect((await save(absence('there', '2027-04-05', '2027-04-07', { approvalStatus: 'CANCELLED' }))).body.d).toMatchObject([{ status: 'ERROR', message: expect.stringContaining('REJECTED cannot be cancelled') }])
    expect(ofMia()).toHaveLength(1)
  })
  it('without the permission for a set of records', async () => {
    const sets = { 'Employee Export': '/User', 'Employee Central HRIS OData API (read-only)': '/EmpJob', 'Employee Central Foundation OData API (read-only)': '/FODepartment', 'Time Management Object Permissions': '/EmployeeTime', 'Manage Workflow Requests': '/WfRequest' }
    expect(Object.keys(sets)).toEqual([...SUCCESSFACTORS_RIGHTS])
    for (const [right, path] of Object.entries(sets)) {
      await apps.do('successfactors', 'rights', { rights: SUCCESSFACTORS_RIGHTS.filter((one) => one !== right) })
      expect([right, (await get(path)).status]).toEqual([right, 403])
    }
    await apps.do('successfactors', 'rights', { rights: [] })
    expect((await save(absence('a', '2027-04-12'))).status).toBe(403)
  })
  it('too many calls, and what a test orders', async () => {
    apps.limits(true)
    const all = await Promise.all(Array.from({ length: 15 }, () => get('/User', { $top: '1' })))
    expect([...new Set(all.map(({ status }) => status))].sort()).toEqual([200, 429])
    apps.limits(false)
    apps.fault({ fault: 'token_ended', service: 'successfactors', path: '/odata/' })
    expect([(await get('/User')).status, (await get('/User')).status]).toEqual([401, 401])
    token = (await enters()).body.access_token
    apps.fault({ fault: 'small_pages', service: 'successfactors', size: 2 })
    const { d } = (await get('/User', { $select: 'userId' })).body
    expect([d.results.length, typeof d.__next]).toEqual([2, 'string'])
  })
  it('a command that means nothing', async () => {
    for (const [command, input] of [['decide', { request: 'nobody', answer: 'approve' }], ['enter', { person: 'mia', from: 'soon' }], ['rights', { rights: ['all'] }], ['administrator', { yes: 1 }], ['touch', { request: 'x' }], ['units', { more: -1 }], ['certificate', { pem: 'x' }], ['vacation', { person: 'nobody', days: 1 }]] as const)
      await expect(apps.do('successfactors', command, input)).rejects.toThrow()
    expect([state().absences.length, state().rights.length]).toEqual([2, SUCCESSFACTORS_RIGHTS.length])
  })
})
