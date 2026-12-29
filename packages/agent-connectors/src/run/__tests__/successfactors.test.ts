/** What SuccessFactors is asked, and answers of it that its made-up copy never gives: more than anybody reads, an upsert that says nothing, an absence without an end, two jobs since one day, and an approval with several steps. */
import { describe, expect, test } from 'bun:test'
import { BadInput, NotDone } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { RUN } from '../successfactors.ts'
import { type Answers, answering } from './answering.ts'

const AT = '2027-03-31T09:00:00Z'
const [ID, MIA, ADAM] = ['3f2504e0-4f89-51d3-9a0c-0305e82c3301', '107031', '103221']
const parts = (input: JsonObject, answers: Answers) => answering(input, answers, { at: AT, run: { key: 'run-1/a', uuid: ID, since: '2027-03-31T08:00:00Z' } })
const rows = (...results: JsonObject[]): Json => ({ d: { results } })
const VACATION = { externalCode: 'VACATION', externalName_localized: 'Vacation', unit: 'DAYS', category: 'ABSENCE', loaStartEventReason: null, workflowConfiguration: 'TO_MANAGER' }
const absence = (more: JsonObject = {}): JsonObject => ({
  externalCode: ID, userId: MIA, timeType: 'VACATION', startDate: '/Date(1806883200000)/', endDate: '/Date(1807228800000)/', undeterminedEndDate: false, approvalStatus: 'PENDING', quantityInDays: '5', quantityInHours: '40', comment: null, createdBy: MIA,
  createdDateTime: '/Date(1806483600000+0000)/', lastModifiedDateTime: '/Date(1806483600000+0000)/', workflowRequestId: '834', cancellationWorkflowRequestId: null, timeTypeNav: VACATION, ...more,
})
const JOBS = rows({ userId: MIA, seqNumber: '1', department: 'REP', timeTypeProfileCode: 'FULL' })
const KINDS = rows({ timeType: 'VACATION', enabledInEssScenario: true, TimeTypeProfile_mdfSystemEffectiveStartDate: '/Date(1577836800000)/', timeTypeNav: VACATION })
const WEEK = { person: MIA, from: '2027-04-05', to: '2027-04-09' }

describe('what it is asked', () => {
  test('an ID with a quote stands in an address and in a question as itself', async () => {
    const mine = parts({ person: "o'neil" }, { "/User('{person}')": { d: { userId: "o'neil", defaultFullName: "Sean O'Neil", status: 't' } }, '/EmpJob': rows() })
    expect(await RUN['read-person']!(mine)).toMatchObject({ person: "o'neil", works: true, unit: null })
    expect([mine.asked[0]!.values.person, mine.asked[1]!.query.$filter]).toEqual(["o''neil", "userId eq 'o''neil'"])
    const other = parts({ request: "x'y" }, { "/EmployeeTime('{request}')": { d: absence({ externalCode: "x'y", workflowRequestId: null }) }, '/User': rows() })
    await RUN['read-request']!(other)
    expect(other.asked[0]!.values.request).toBe("x''y")
  })

  test('no more than what is wanted: what is decided, absences alone, one person, and names of those too who have left', async () => {
    const mine = parts({ person: MIA, type: 'Vacation' }, { '/TimeType': rows(VACATION), '/EmployeeTime': rows(), '/User': rows() })
    await RUN['finished-requests']!(mine)
    expect(mine.asked.map(({ query }) => query.$filter)).toEqual([
      "category eq 'ABSENCE'",
      `lastModifiedDateTime ge datetimeoffset'2027-03-31T08:00:00Z' and approvalStatus in 'APPROVED','REJECTED','CANCELLED' and userId eq '${MIA}' and timeType eq 'VACATION'`,
    ])
    const started = parts({}, { '/EmployeeTime': rows(absence()), '/User': rows({ userId: MIA, defaultFullName: 'Mia Member' }) })
    expect(await RUN['started-requests']!(started)).toMatchObject({ requests: [{ personName: 'Mia Member' }] })
    expect(started.asked[1]!.query.$filter).toBe(`userId in '${MIA}' and status in 't','f','T','F'`)
  })
})

describe('what it answers', () => {
  test('more than anybody reads is told, and nothing is left out in silence', async () => {
    let count = 0
    const link = 'https://api.example.test/odata/v2/EmployeeTime?$skiptoken=1'
    const page = (): Json => ({ d: { results: Array.from({ length: 1_000 }, () => absence({ externalCode: `one-${++count}` })), __next: link } })
    const [mine, all] = [parts(WEEK, { '/EmployeeTime': page }), parts(WEEK, { '/EmployeeTime': () => (count >= 4_000 ? { d: { results: (page() as { d: { results: JsonObject[] } }).d.results } } : page()) })]
    expect(((await RUN['find-absences']!(all)) as { absences: unknown[] }).absences).toHaveLength(5_000)
    await expect(RUN['find-absences']!(mine)).rejects.toThrow(new BadInput('SuccessFactors has more than 5000 absences there. Ask for less at once.'))
    expect(mine.asked).toHaveLength(6)
  })

  test('of two jobs since one day the later one holds', async () => {
    const jobs = rows(...['1', '10', '2'].map((seqNumber) => ({ userId: MIA, seqNumber, department: `UNIT-${seqNumber}` })))
    expect(await RUN['read-person']!(parts({ person: MIA }, { "/User('{person}')": { d: { userId: MIA, defaultFullName: 'Mia Member', status: 'f' } }, '/EmpJob': jobs }))).toMatchObject({ unit: 'UNIT-10', works: false })
  })

  test('an upsert that does not say what became of it is known by nobody, and one that failed without a reason is not done', async () => {
    const asks = (said: Json) => RUN['ask-absence']!(parts({ ...WEEK, type: 'Vacation' }, { '/EmpJob': JOBS, '/AvailableTimeType': KINDS, '/EmployeeTime': rows(), '/upsert': said }))
    for (const said of [{ d: [] }, { d: [{ key: null }] }, { d: [{ status: 'QUEUED' }] }, { d: {} }, {}] as Json[]) await expect(asks(said)).rejects.toThrow(TypeError)
    await expect(asks({ d: [{ status: 'ERROR', message: null }] })).rejects.toThrow(new NotDone('SuccessFactors has not saved it, and says no reason.'))
  })

  test('an absence of which nobody knows the end has none', async () => {
    const open = absence({ undeterminedEndDate: true, endDate: '/Date(253402214400000)/' })
    expect(await RUN['find-absences']!(parts(WEEK, { '/EmployeeTime': rows(open, absence()) }))).toMatchObject({ absences: [{ from: '2027-04-05', to: null }, { from: '2027-04-05', to: '2027-04-09' }] })
  })

  test('with several steps, it waits for whoever has the turn', async () => {
    const step = (stepNum: string, role: string, ownerId: string | null) => ({ stepNum, role, ownerId })
    const workflow = { currentStepNum: '2', lastModifiedDateTime: '/Date(1806483600000+0000)/', wfRequestStepNav: { results: [step('1', 'Employee Manager', '100001'), step('2', 'HR', ADAM), step('2', 'HR', null), step('3', 'Head', '100002')] } }
    const mine = parts({ request: ID }, { "/EmployeeTime('{request}')": { d: absence() }, '/WfRequest({workflow}L)': { d: workflow }, '/User': rows({ userId: ADAM, defaultFullName: 'Adam Admin' }) })
    expect(await RUN['read-request']!(mine)).toMatchObject({ waitsFor: [{ step: 'HR', person: ADAM, name: 'Adam Admin' }, { step: 'HR', person: null, name: null }] })
  })
})
