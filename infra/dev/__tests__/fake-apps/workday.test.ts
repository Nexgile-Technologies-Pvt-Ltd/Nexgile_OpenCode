/** The made-up Workday (CNX-9, #2017). Each refusal of its guide has a test here; the documents are named in `infra/dev/fake-apps/workday.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { createPrivateKey, sign } from 'node:crypto'
import { startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { deskToken } from '../../fake-apps/desk.ts'
import { DEV_WORKDAY, wid, workdayPerson } from '../../fake-apps/workday.ts'
import { ask, bearer, form, type Got, notRefused, sentTo, type Wrong } from './help.ts'

let apps: FakeApps
let time = new Date('2027-03-31T09:00:00Z')
const later = (ms: number) => void (time = new Date(time.getTime() + ms))
beforeAll(async () => { apps = await startFakeApps({ port: 0, now: () => time }) })
afterAll(() => apps.stop())
beforeEach(() => {
  time = new Date('2027-03-31T09:00:00Z')
  apps.reset()
  apps.limits(false)
})

const { host, pages, tenant, clientId, clientSecret, account } = DEV_WORKDAY
const [PEOPLE, TIME, PROCESSES, REPORTS] = ['/ccx/api/common/v1', '/ccx/api/absenceManagement/v5', '/ccx/api/businessProcess/v1', '/ccx/service/customreport2'] as const
const url = (area: string, path: string) => `${apps.at(host)}${area}/${tenant}${path}`
const get = (area: string, path: string, who = 'olivia'): Promise<Got> => ask(url(area, path), 'GET', undefined, bearer(deskToken('workday', who)))
const post = (area: string, path: string, body: unknown, { who = 'olivia', ...headers }: Record<string, string> = {}): Promise<Got> => ask(url(area, path), 'POST', body, { ...bearer(deskToken('workday', who)), ...headers })
const state = (): any => apps.state('workday')
const MIA = workdayPerson('mia')
const kind = (name: string) => ({ id: state().kinds[name] as string })
const day = (date: string, more: object = {}) => ({ date, dailyQuantity: 1, timeOffType: kind('vacation'), ...more })
const request = (days: unknown[], more: object = {}) => ({ businessProcessParameters: { action: { id: 'd9e4223e446c11de98360015c5e6daf6' }, ...more }, days })
const asks = (days: unknown[], more: object = {}, headers: Record<string, string> = {}, person = MIA) => post(TIME, `/workers/${person}/requestTimeOff`, request(days, more), headers)
const eventOf = (got: Got): string => got.body.businessProcessParameters.overallBusinessProcess.id

describe('people and units', () => {
  it('come in pages of 20, and of 100 at most, with how many there are', async () => {
    for (let at = 0; at < 100; at++) await apps.do('workday', 'hire', { name: `Temp ${at}` })
    const [usual, all, last] = [await get(PEOPLE, '/workers'), await get(PEOPLE, '/workers?limit=100'), await get(PEOPLE, '/workers?limit=100&offset=100')]
    expect([usual.body.total, usual.body.data.length, all.body.data.length, last.body.data.length]).toEqual([108, 20, 100, 8])
    expect((await get(PEOPLE, '/workers?limit=100&offset=500')).body).toEqual({ total: 108, data: [] })
  })
  it('are found by one word of their name, and the birth date comes along with one of them', async () => {
    expect((await get(PEOPLE, '/workers?search=mia%20eddie')).body.data.map(({ descriptor }: any) => descriptor)).toEqual(['Eddie Editor', 'Mia Member', 'Mia Muster'])
    expect((await get(PEOPLE, `/workers/${MIA}`)).body).toMatchObject({ descriptor: 'Mia Member', dateOfBirth: '1988-04-12', primarySupervisoryOrganization: { descriptor: 'Repairs' } })
    expect((await get(PEOPLE, '/workers/me', 'mia')).body.id).toBe(MIA)
    expect((await get(PEOPLE, `/workers/${workdayPerson('adam')}/directReports`)).body.total).toBe(3)
    expect((await get(PEOPLE, `/supervisoryOrganizations/${state().units.night}`)).body.manager).toBeUndefined()
  })
})

describe('time off', () => {
  it('is a business process that the manager ends, and the same request is made as often as it comes while the day has room', async () => {
    const half = day('2027-04-05', { dailyQuantity: 0.5 })
    const [one, two] = [await asks([half], { comment: 'Family' }), await asks([half])]
    expect([one.status, two.status]).toEqual([201, 201])
    expect(eventOf(one)).not.toBe(eventOf(two))
    expect(state().entries.filter(({ person }: any) => person === 'Mia Member')).toMatchObject([{ quantity: 0.5, status: 'Submitted' }, { quantity: 0.5, status: 'Submitted' }])
    await apps.do('workday', 'decide', { request: eventOf(one), answer: 'approve' })
    await apps.do('workday', 'decide', { request: 'mia', answer: 'deny' })
    expect(state().entries.filter(({ person }: any) => person === 'Mia Member')).toMatchObject([{ status: 'Approved' }])
    expect((await get(PROCESSES, `/events/${eventOf(one)}`)).body).toMatchObject({ descriptor: 'Request Time Off: Mia Member', status: { descriptor: 'Successfully Completed' }, creationDate: '2027-03-31T02:00:00.000-07:00' })
    expect((await get(PROCESSES, `/events/${eventOf(one)}/comments`)).body.data).toMatchObject([{ comment: 'Family' }])
  })
  it('on a weekend is taken when somebody asks for it: the days on which a person works are another question', async () => {
    expect((await get(TIME, `/workers/${MIA}/validTimeOffDates?timeOff=${kind('vacation').id}&date=2027-04-09&date=2027-04-10`)).body.data).toMatchObject([{ dailyDefaultQuantity: 1 }, { dailyDefaultQuantity: 0 }])
    expect((await asks([day('2027-04-10')])).status).toBe(201)
  })
  it('counts against what is left, and comes back when it is cancelled', async () => {
    const left = async () => (await get(TIME, `/balances?worker=${MIA}`)).body.data[0].quantity
    const { body } = await asks([day('2027-04-05'), day('2027-04-06')])
    expect(await left()).toBe(28)
    expect((await post(PROCESSES, `/events/${body.businessProcessParameters.overallBusinessProcess.id}/cancel`, { comment: 'No' })).body).toMatchObject({ comment: 'No', status: 'Canceled' })
    expect(await left()).toBe(30)
  })
})

describe('what is refused', () => {
  const says = (code: string) => `"code":"${code}"`
  it('as the documents say', async () => {
    const own = (await asks([day('2027-04-12')])).body.businessProcessParameters.overallBusinessProcess.id as string
    await apps.do('workday', 'vacation', { person: 'victor', days: 1 })
    const rows: Wrong[] = [
      ['nobody', () => ask(url(PEOPLE, '/workers')), 401, says('S19')],
      ['another token', () => ask(url(PEOPLE, '/workers'), 'GET', undefined, bearer('made-up')), 401, says('S19')],
      ['what somebody earns', () => get('/ccx/api/compensation/v2', `/workers/${MIA}`), 403, says('S22')],
      ['a report that is not shared', () => get(REPORTS, '/oowner/Salaries_by_Unit?format=json'), 403, says('S22')],
      ['the absences of a colleague', () => get(TIME, `/workers/${MIA}/timeOffDetails`, 'victor'), 403, says('S22')],
      ['somebody who is not there', () => get(PEOPLE, `/workers/${'0'.repeat(32)}`), 404, says('S21')],
      ['another tenant', () => ask(`${apps.at(host)}${PEOPLE}/other_tenant/workers`, 'GET', undefined, bearer(deskToken('workday', 'olivia'))), 404, says('S21')],
      ['a page that is too large', () => get(PEOPLE, '/workers?limit=101'), 400, says('S25')],
      ['a page that is none', () => get(PEOPLE, '/workers?offset=-1'), 400, says('S25')],
      ['a day that is none', () => get(TIME, `/workers/${MIA}/timeOffDetails?fromDate=2027-02-30`), 400, says('S25')],
      ['a day that is taken', () => asks([day('2027-04-12')]), 400, says('A1008')],
      ['the same day twice in one request', () => asks([day('2027-04-13'), day('2027-04-13')]), 400, says('A1008')],
      ['more than is left', () => asks([day('2027-04-05'), day('2027-04-06')], {}, {}, workdayPerson('victor')), 400, says('A1011')],
      ['a leave', () => asks([day('2027-04-05', { timeOffType: kind('parental') })]), 400, says('A1026')],
      ['a kind that is not there', () => asks([day('2027-04-05', { timeOffType: { id: 'x' } })]), 400, says('A1026')],
      ['no reason', () => asks([day('2027-04-05', { timeOffType: kind('special') })]), 400, says('A1013')],
      ['no position', () => asks([day('2027-04-05')], {}, {}, workdayPerson('nora')), 400, says('A1014')],
      ['no days', () => asks([]), 400, says('A1009')],
      ['no quantity', () => asks([day('2027-04-05', { dailyQuantity: '1' })]), 400, says('A1012')],
      ['no action', () => post(TIME, `/workers/${MIA}/requestTimeOff`, { days: [day('2027-04-05')] }), 400, says('A1001')],
      ['no JSON', () => ask(url(TIME, `/workers/${MIA}/requestTimeOff`), 'POST', 'x', bearer(deskToken('workday', 'olivia'))), 400, says('S5')],
      ['what the company warns of', () => asks([day('2027-04-01', { timeOffType: kind('overtime'), dailyQuantity: 4 })]), 400, 'Warning:'],
      ['rescinding what is not finished', () => post(PROCESSES, `/events/${own}/rescind`, { comment: 'x' }), 400, 'cannot be rescinded'],
      ['cancelling without a word', () => post(PROCESSES, `/events/${own}/cancel`, {}), 400, 'comment is required'],
      ['the request of somebody else', () => get(PROCESSES, `/events/${own}`, 'eddie'), 404, says('S21')],
    ]
    const before = JSON.stringify(state())
    expect(await notRefused(rows)).toEqual([])
    expect(JSON.stringify(state())).toBe(before)
    expect((await asks([day('2027-04-01', { timeOffType: kind('overtime'), dailyQuantity: 4 })], {}, { 'wd-warning-action': 'updateonwarning' })).status).toBe(201)
    await apps.do('workday', 'decide', { request: own, answer: 'approve' })
    expect((await post(PROCESSES, `/events/${own}/cancel`, { comment: 'x' })).status).toBe(400)
  })

  it('a change that took too long is made all the same, and the answer is a failure with the code S38', async () => {
    await apps.do('workday', 'late', { times: 1 })
    const answer = await asks([day('2027-04-05')])
    expect([answer.status, answer.body.errors[0].code]).toEqual([504, 'S38'])
    expect(state().requests.at(-1)).toMatchObject({ type: 'Request Time Off', person: 'Mia Member' })
  })

  it('each functional area that the program does not have', async () => {
    await apps.do('workday', 'areas', { areas: [] })
    for (const [area, path] of [[PEOPLE, '/workers'], [PEOPLE, '/supervisoryOrganizations'], [TIME, `/balances?worker=${MIA}`], [PROCESSES, '/types'], [REPORTS, '/oowner/Headcount_by_Unit?format=json']] as const) expect([path, (await get(area, path)).status]).toEqual([path, 403])
  })

  it('more than ten in a second', async () => {
    apps.limits(true)
    const answers = await Promise.all(Array.from({ length: 12 }, () => get(PEOPLE, '/workers')))
    const refused = answers.filter(({ status }) => status === 429)
    expect(refused).toHaveLength(2)
    expect(Number(refused[0]!.headers.get('retry-after'))).toBeGreaterThan(0)
    later(1_000)
    expect((await get(PEOPLE, '/workers')).status).toBe(200)
  })
})

describe('reports', () => {
  it('leave out what is empty, write a yes as "1", and ask for what they need', async () => {
    const { body } = await get(REPORTS, '/oowner/Headcount_by_Unit?format=json')
    expect(body.Report_Entry[0]).toMatchObject({ Worker: 'Olivia Owner', Is_Manager: '1', Positions_group: [{ Position: 'Managing Director' }] })
    expect(body.Report_Entry[0]).not.toHaveProperty('Cost_Center')
    expect((await get(REPORTS, '/oowner/People_of_a_Unit?format=json')).body.error).toBe('The prompt Unit is required.')
    expect((await get(REPORTS, `/oowner/People_of_a_Unit?format=json&Unit%21WID=${state().units.night}`)).body).toEqual({ Report_Entry: [] })
  })
})

describe('signing in', () => {
  const TOKEN = () => `${apps.at(host)}/ccx/oauth2/${tenant}/token`
  const asClient = { authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}` }
  const BACK = 'http://127.0.0.1:9/back'

  it('a person agrees on the pages of Workday, and the token does not say what it is for', async () => {
    const code = sentTo(await ask(`${apps.at(pages)}/${tenant}/authorize?${new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: BACK, state: 's-1', as: 'mia' })}`)).get('code')!
    const { status, body } = await ask(TOKEN(), 'POST', form({ grant_type: 'authorization_code', code, redirect_uri: BACK }), asClient)
    expect([status, Object.keys(body).sort()]).toEqual([200, ['access_token', 'expires_in', 'refresh_token', 'token_type']])
    expect((await ask(url(PEOPLE, '/workers/me'), 'GET', undefined, bearer(body.access_token))).body.descriptor).toBe('Mia Member')
    expect((await ask(TOKEN(), 'POST', form({ grant_type: 'authorization_code', code, redirect_uri: BACK }), asClient)).body.error).toBe('invalid_grant')
  })

  it('a program shows a statement that its certificate has signed, for this audience, for this user, and only for a while', async () => {
    const { private_key } = (await apps.do('workday', 'certificate')) as { private_key: string }
    const statement = (more: object = {}, key = private_key): string => {
      const text = [{ alg: 'RS256', typ: 'JWT' }, { iss: clientId, sub: account, aud: 'wd', exp: time.getTime() / 1_000 + 300, ...more }].map((part) => Buffer.from(JSON.stringify(part)).toString('base64url')).join('.')
      return `${text}.${sign('RSA-SHA256', Buffer.from(text), createPrivateKey(key)).toString('base64url')}`
    }
    const shows = (assertion: string) => ask(TOKEN(), 'POST', form({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }))
    const good = await shows(statement())
    expect(good.status).toBe(200)
    const isu = bearer(good.body.access_token)
    // it works nowhere, and sees everybody
    expect((await ask(url(PEOPLE, '/workers/me'), 'GET', undefined, isu)).status).toBe(404)
    expect((await ask(url(TIME, `/workers/${MIA}/timeOffDetails`), 'GET', undefined, isu)).status).toBe(200)
    const no = async (assertion: string) => (await shows(assertion)).body
    for (const more of [{ iss: 'other' }, { aud: 'https://wd' }, { exp: time.getTime() / 1_000 - 1 }, { exp: time.getTime() / 1_000 + 7_200 }, { sub: 'ISU_Other' }]) expect(await no(statement(more))).toMatchObject({ error: 'invalid_grant' })
    const other = (await apps.do('workday', 'certificate')) as { private_key: string }
    expect((await shows(statement({}, other.private_key))).status).toBe(200)
    apps.reset()
    expect(await no(statement())).toMatchObject({ error: 'invalid_grant', error_description: 'The assertion is not signed with the certificate of the client.' })
  })
})

it('a wrong order for the copy itself is refused with words, and the numbers are the same after each start', async () => {
  for (const [command, input] of [['decide', { request: 'mia', answer: 'approve' }], ['enter', { person: 'nobody', from: '2027-04-05' }], ['hire', { name: 'Mia Member', unit: 'x' }], ['areas', { areas: ['Payroll'] }], ['processes', { more: -1 }], ['late', { times: 'x' }], ['long_report', { rows: 1.5 }], ['vacation', { person: 'mia', days: -1 }]] as const) {
    await expect(apps.do('workday', command, input as never)).rejects.toThrow()
  }
  expect(MIA).toBe(wid('worker/mia'))
  expect(MIA).toMatch(/^[0-9a-f]{32}$/)
})
