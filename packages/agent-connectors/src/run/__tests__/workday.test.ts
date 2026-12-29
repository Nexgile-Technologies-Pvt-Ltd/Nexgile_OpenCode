/** Answers of Workday that its made-up copy never gives: more than anybody reads, states in other words, absences that only look like one, and what others have begun at the same time. */
import { describe, expect, test } from 'bun:test'
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { attemptOf } from '../../testing/index.ts'
import type { FunctionParts } from '../index.ts'
import { RUN } from '../workday.ts'
import { type Answers, answering } from './answering.ts'

const AT = '2027-03-31T09:00:00Z'
const wid = (number: number): string => number.toString(16).padStart(32, '0')
const [MIA, US, VACATION, SICK, REQUEST] = [wid(1), wid(2), wid(3), wid(4), wid(5)]
const parts = (input: JsonObject, answers: Answers, more: Partial<FunctionParts> = {}) => answering(input, answers, { at: AT, run: { attempt: attemptOf(1, AT), since: '2027-03-31T08:00:00Z' }, me: async () => US, ...more })
const list = (...data: JsonObject[]): Json => ({ data, total: data.length })
const event = (more: JsonObject = {}): JsonObject => ({ id: REQUEST, descriptor: 'Absence Request: Mia Member', status: { descriptor: 'In Progress' }, for: { id: MIA, descriptor: 'Mia Member' }, initiator: { id: US, descriptor: 'Us' }, creationDate: '2027-03-31T09:00:01Z', completedDate: null, effectiveDate: '2027-04-05', ...more })
const entry = (date: string, more: JsonObject = {}): JsonObject => ({ date, timeOffType: { id: VACATION, descriptor: 'Vacation' }, quantity: 1, unit: { descriptor: 'Days' }, status: { descriptor: 'Approved' }, comment: null, ...more })
const WEEK = { person: MIA, type: 'Vacation', from: '2027-04-05', to: '2027-04-09' }
const TYPES = list({ id: VACATION, descriptor: 'Vacation' }, { id: SICK, descriptor: 'Sick' })
const DAYS = list(...['2027-04-05', '2027-04-06'].map((date) => ({ date, dailyDefaultQuantity: 1, unit: { descriptor: 'Days' } })))
const ENTRIES = '/workers/{person}/timeOffDetails'

test('more than anybody reads is told, and nothing is left out in silence', async () => {
  const mine = parts({ person: MIA }, { '/balances': { data: Array.from({ length: 100 }, () => ({ absencePlan: { id: VACATION, descriptor: 'Vacation' }, quantity: 1 })), total: 9_000 } })
  await expect(RUN['find-balances']!(mine)).rejects.toThrow(new BadInput('Workday has more than 5000 balances there. Ask for less at once.'))
  expect(mine.asked).toHaveLength(50)
})

test.each<[string, string | null, string]>([
  ['Rescinded', AT, 'withdrawn'], ['Canceled', AT, 'withdrawn'], ['Cancelled', AT, 'withdrawn'], ['Not Approved', AT, 'refused'], ['Denied', AT, 'refused'], ['Successfully Completed', AT, 'approved'], ['Sent Back', null, 'asked'],
  // words that nobody knows here: until it is over somebody still has to do something, and afterwards nobody guesses
  ['Under Review', null, 'asked'], ['Closed', AT, 'other'],
])('a request that is "%s" (over: %s) is %s', async (words, completedDate, state) => {
  const steps = list({ businessProcessStep: { descriptor: 'Approval' }, awaitingPersons: [{ id: US, descriptor: 'Us' }] })
  const mine = parts({ request: REQUEST }, { '/events/{request}': event({ status: { descriptor: words }, completedDate }), '/events/{request}/inProgressSteps': steps })
  expect(await RUN['read-request']!(mine)).toMatchObject({ title: 'Absence Request', state, stateName: words, waitsFor: completedDate === null ? [{ step: 'Approval', person: US }] : [] })
  // whatever is over waits for nobody, and nobody is asked for whom
  expect(mine.asked).toHaveLength(completedDate === null ? 2 : 1)
})

test('entries are one absence when they are of one kind, with one state and one comment, and only a weekend lies between them', async () => {
  const [friday, monday, thursday] = ['2027-04-09', '2027-04-12', '2027-04-15']
  const seen = async (...all: JsonObject[]) => ((await RUN['find-absences']!(parts(WEEK, { [ENTRIES]: list(...all), '/workers/{person}/leavesOfAbsence': list() }))) as { absences: JsonObject[] }).absences.map(({ from, to, quantity }) => [from, to, quantity])
  expect(await seen(entry(monday), entry(friday))).toEqual([[friday, monday, '2']])
  expect(await seen(entry(friday), entry(monday), entry(thursday))).toEqual([[friday, monday, '2'], [thursday, thursday, '1']])
  for (const other of [{ comment: 'Moving house' }, { status: { descriptor: 'Submitted' } }, { timeOffType: { id: SICK, descriptor: 'Sick' } }, { unit: { descriptor: 'Hours' } }] as JsonObject[]) expect(await seen(entry(friday), entry(monday, other))).toEqual([[friday, friday, '1'], [monday, monday, '1']])
})

describe('an absence that is asked for', () => {
  const answers = (value: Json, ...there: JsonObject[]): Answers => ({ '/workers/{person}/eligibleAbsenceTypes': TYPES, '/workers/{person}/validTimeOffDates': DAYS, [ENTRIES]: list(...there), '/workers/{person}/requestTimeOff': value })
  const TAKEN = { businessProcessParameters: { overallBusinessProcess: { id: REQUEST }, overallStatus: 'In Progress' } }

  test('is refused only beside one of the same kind', async () => {
    expect(await RUN['ask-absence']!(parts(WEEK, answers(TAKEN, entry('2027-04-05', { timeOffType: { id: SICK, descriptor: 'Sick' } }))))).toMatchObject({ request: REQUEST, state: 'asked', days: 2, quantity: '2' })
    const mine = parts(WEEK, answers(TAKEN, entry('2027-04-05')))
    await expect(RUN['ask-absence']!(mine)).rejects.toThrow(new BadInput('For 2027-04-05 there is an entry of the kind "Vacation" already (Approved).'))
    expect(mine.asked.some(({ method }) => method !== 'GET')).toBe(false)
  })

  test('without a number of the request is known by nobody', async () => {
    for (const said of [{}, { businessProcessParameters: {} }, { businessProcessParameters: { overallBusinessProcess: { descriptor: 'Absence Request' } } }] as Json[]) await expect(RUN['ask-absence']!(parts(WEEK, answers(said)))).rejects.toThrow(new TypeError('Workday did not say which request this is.'))
  })
})

describe('a lost request', () => {
  const looked = (events: JsonObject[], entries: JsonObject[], more: Partial<FunctionParts> = {}) => {
    const mine = parts(WEEK, { '/workers/{person}/eligibleAbsenceTypes': TYPES, [ENTRIES]: list(...entries), '/events': list(...events) }, more)
    return { mine, found: RUN['absence-asked']!(mine) }
  }
  test('is one that this account has begun since then, and none of before', async () => {
    const { mine, found } = looked([event({ id: wid(6), creationDate: '2027-03-31T08:58:59Z' }), event()], [entry('2027-04-05')])
    expect(await found).toEqual({ found: [{ request: REQUEST, state: 'asked', stateName: 'In Progress' }] })
    // the day before: where the company lives it can still be yesterday
    expect(mine.asked.find(({ path }) => path === '/events')!.query).toMatchObject({ worker: MIA, initiator: [US], initiatedOnOrAfter: '2027-03-30' })
    const program = looked([event()], [entry('2027-04-05')], { isProgram: true, me: async () => { throw new Error('A program is nobody.') } })
    expect(await program.found).toMatchObject({ found: [{ request: REQUEST }] })
    expect(program.mine.asked.find(({ path }) => path === '/events')!.query).not.toHaveProperty('initiator')
  })

  test('whose days are there already is not said to be missing before the request had time to appear', async () => {
    await expect(looked([], [entry('2027-04-05')]).found).rejects.toThrow(new BadInput('Workday shows the days, and not yet the request that they belong to.'))
    expect(await looked([], [entry('2027-04-05')], { now: () => new Date('2027-03-31T09:01:00Z') }).found).toEqual({ found: [] })
    // the days of another kind say nothing
    expect(await looked([], [entry('2027-04-05', { timeOffType: { id: SICK, descriptor: 'Sick' } })]).found).toEqual({ found: [] })
  })
})

test('Workday counts in days, so what lies before the last question starts nothing', async () => {
  const all = ['2027-03-31T07:59:59Z', '2027-03-31T08:00:00Z'].map((at, index) => event({ id: wid(10 + index), creationDate: at, completedDate: at, status: { descriptor: 'Approved' } }))
  for (const start of ['started-requests', 'finished-requests']) expect(await RUN[start]!(parts({}, { '/events': list(...all) }))).toMatchObject({ requests: [{ request: wid(11) }] })
})

test('a report gives the columns that somebody has chosen and no other, and says which of them hold rows of their own', async () => {
  const Report_Entry: JsonObject[] = [{ Worker: 'Mia Member', Salary: '54321', Skills: [{ name: 'Lamps' }] }, { Worker: 'Eddie Editor', Salary: '54322' }]
  const mine = parts({ report: 'lmcneil/Headcount' }, { '/{owner}/{report}': { Report_Entry } }, { own: ['worker', 'skills', 'Worker', 'Skills'] })
  const read = await RUN['read-report']!(mine)
  expect(read).toMatchObject({ rows: [{ row: 1, columns: { Worker: 'Mia Member' } }, { row: 2, columns: { Worker: 'Eddie Editor' } }] })
  expect(JSON.stringify((read as { rows: Json }).rows)).not.toContain('5432')
  expect(mine.notes).toEqual([expect.stringMatching(/^"skills" holds rows of its own/i)])
})
