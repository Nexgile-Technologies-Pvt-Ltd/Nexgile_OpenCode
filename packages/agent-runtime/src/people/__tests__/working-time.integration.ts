/** The time of an answer runs only while people work: approvals and questions on a real PostgreSQL, from the question to its last end. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ApprovalRequest, AskedPeople, QuestionRequest } from '../../contracts/index.ts'
import { answerUntil, type AnswerClock, NOTHING_SAID, type WorkingTime, workTimes } from '../../work-time/index.ts'
import { InboxClockwork } from '../index.ts'
import { outsideWorld, type OutsideWorld } from './outside-world.ts'
import { HOUR, type PeopleWorld, reasonQuestion, refundRequest } from './world.ts'

const DAY = 24 * HOUR
/** Friday, 4 June 2027, 15:00 in Berlin. */
const FRIDAY = Date.UTC(2027, 5, 4, 13)
let o: OutsideWorld
let w: PeopleWorld
let said: WorkingTime = NOTHING_SAID

beforeAll(async () => {
  o = await outsideWorld()
  w = o.w
  w.deps.workTimes = workTimes(() => ({ said, timeZone: 'Europe/Berlin' }))
})
afterAll(() => o?.drop())
beforeEach(async () => {
  await w.sql`update approvals set state = 'withdrawn', ended_at = now(), next_at = null, signal_due = false where state = 'open'`
  await w.sql`update questions set state = 'withdrawn', ended_at = now(), next_at = null, signal_due = false where state = 'open'`
  await w.sql`delete from notices`
  w.engine.told.length = 0
  o.mails.length = 0
  said = NOTHING_SAID
  w.clock.at = FRIDAY
})

const people = (clock: AnswerClock | undefined, deadlineMs: number, endMs: number, change: Partial<AskedPeople> = {}): AskedPeople => ({
  role: 'role:finance-lead', standInRole: 'role:finance-head', ...answerUntil(w.approvals, 'finance', w.clock.now(), { deadlineMs, endMs, ...(clock && { clock }) }), ...change,
})
const approval = async (change: Partial<ApprovalRequest>) => (await w.approvals.ask(refundRequest(w, await w.newRun(), change))).approvalId
const question = async (change: Partial<QuestionRequest>) => (await w.questions.ask(reasonQuestion(w, await w.newRun(), change))).questionId
const clockwork = () => new InboxClockwork({ ...w.deps, clock: { now: w.clock.now, waitUntil: async () => {} } }, { mail: null })
/** What people hear, and when, in the time of Berlin. */
async function goesOn(id: string, hours: number, state: () => Promise<string>): Promise<string[]> {
  const seen: string[] = []
  for (let hour = 0; hour <= hours; hour++) {
    const before = await w.notices(id)
    await clockwork().round()
    const at = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(w.clock.now())
    for (const one of (await w.notices(id)).slice(before.length)) seen.push(`${at} ${one}`)
    if ((await state()) !== 'open') return [...seen, `${at} ${await state()}`]
    w.clock.forward(HOUR)
  }
  return seen
}
const stateOfApproval = (id: string) => async () => (await w.approvals.get('finance', id))!.state
const row = async (table: 'approvals' | 'questions', id: string) => (await w.sql`select clock, remind_at, due_at, ends_at, remind_stand_in_at from ${w.sql(table)} where id = ${id}`)[0] as { clock: string | null; remind_at: Date; due_at: Date; ends_at: Date; remind_stand_in_at: Date | null }

describe('an approval that is asked for on a Friday afternoon, with one day for each side', () => {
  test('before: it is over on Sunday, and nobody was at work', async () => {
    const id = await approval({ people: people(undefined, DAY, 2 * DAY) })
    expect(await goesOn(id, 60, stateOfApproval(id))).toEqual(['Sat 5, 03:00 remind ada', 'Sat 5, 03:00 remind ben', 'Sat 5, 15:00 stand_in cora', 'Sun 6, 03:00 remind cora', 'Sun 6, 15:00 over'])
    expect((await row('approvals', id)).clock).toBeNull()
  })

  test('only working days count: nobody hears anything at the weekend, and it is over on Tuesday', async () => {
    const id = await approval({ people: people('working_days', DAY, 2 * DAY) })
    expect(await goesOn(id, 120, stateOfApproval(id))).toEqual(['Mon 7, 03:00 remind ada', 'Mon 7, 03:00 remind ben', 'Mon 7, 15:00 stand_in cora', 'Tue 8, 03:00 remind cora', 'Tue 8, 15:00 over'])
  })

  test('only working hours count: the reminder comes while people work', async () => {
    const id = await approval({ people: people('working_hours', 8 * HOUR, 16 * HOUR) })
    expect(await goesOn(id, 120, stateOfApproval(id))).toEqual(['Mon 7, 11:00 remind ada', 'Mon 7, 11:00 remind ben', 'Mon 7, 15:00 stand_in cora', 'Tue 8, 11:00 remind cora', 'Tue 8, 15:00 over'])
  })

  test('a holiday on Monday moves it by one more day, and so does a day on which the company is closed', async () => {
    said = { holidays: 'de-be', closed: ['2027-05-18'] }
    // Friday before Whitsun, whose Monday is a holiday
    w.clock.at = Date.UTC(2027, 4, 14, 13)
    const id = await approval({ people: people('working_days', DAY, 2 * DAY) })
    const { due_at, ends_at } = await row('approvals', id)
    expect([due_at, ends_at]).toEqual([new Date(Date.UTC(2027, 4, 19, 13)), new Date(Date.UTC(2027, 4, 20, 13))])
  })
})

describe('what happens in between', () => {
  test('the program was off over the weekend: the stand-in, who was asked late, has their own day', async () => {
    const id = await approval({ people: people('working_days', DAY, 2 * DAY) })
    // Tuesday 14:00: one hour before the end, and nothing ran since Friday
    w.clock.at = Date.UTC(2027, 5, 8, 12)
    await clockwork().round()
    expect(await w.notices(id)).toEqual(['asked ada', 'asked ben', 'stand_in cora'])
    const { ends_at, remind_stand_in_at } = await row('approvals', id)
    expect([remind_stand_in_at, ends_at]).toEqual([new Date(Date.UTC(2027, 5, 9, 0)), new Date(Date.UTC(2027, 5, 9, 12))])
  })

  test('handed over on Friday evening: the stand-in is reminded in the middle of the working time that is left', async () => {
    const id = await approval({ people: people('working_days', DAY, 2 * DAY) })
    w.clock.at = Date.UTC(2027, 5, 4, 16)
    expect(await w.approvals.handOver({ areaId: 'finance', approvalId: id, person: 'ada' })).toMatchObject({ kind: 'taken' })
    const { ends_at, remind_stand_in_at } = await row('approvals', id)
    // from Friday 18:00 until Tuesday 15:00 are 45 hours of working days, and their middle is Monday 16:30
    expect([remind_stand_in_at, ends_at]).toEqual([new Date(Date.UTC(2027, 5, 7, 14, 30)), new Date(Date.UTC(2027, 5, 8, 13))])
  })

  test('the working time changes while something waits: what was promised stays, and the next step goes by the new one', async () => {
    const id = await approval({ people: people('working_days', DAY, 2 * DAY) })
    const before = await row('approvals', id)
    said = { week: { mon: '09:00-17:00', tue: '09:00-17:00', wed: '09:00-17:00', thu: '09:00-17:00', fri: '09:00-17:00', sat: '09:00-17:00' } }
    await clockwork().round()
    expect(await row('approvals', id)).toEqual(before)
    const other = await approval({ people: people('working_days', DAY, 2 * DAY) })
    expect((await row('approvals', other)).due_at).toEqual(new Date(Date.UTC(2027, 5, 5, 13)))
  })

  test('a question back about an approval counts as the approval does', async () => {
    const id = await approval({ people: people('working_days', 2 * DAY, 4 * DAY) })
    const asked = await w.approvals.askBack({ areaId: 'finance', approvalId: id, person: 'ada', question: 'Is the letter there?' })
    expect(asked).toMatchObject({ kind: 'taken' })
    const [back] = (await w.sql`select id, clock, remind_at, ends_at from questions where state = 'open'`) as Array<{ clock: string; remind_at: Date; ends_at: Date }>
    const { ends_at } = await row('approvals', id)
    expect(back).toMatchObject({ clock: 'working_days', ends_at })
    // 4 working days from Friday 15:00 on end on Thursday 15:00, and the middle is Tuesday
    expect([back!.remind_at, ends_at]).toEqual([new Date(Date.UTC(2027, 5, 8, 13)), new Date(Date.UTC(2027, 5, 10, 13))])
  })
})

describe('a question', () => {
  test('counts working hours over a night shift', async () => {
    said = { week: { mon: '22:00-06:00', tue: '22:00-06:00', wed: '22:00-06:00', thu: '22:00-06:00', fri: '22:00-06:00' } }
    const id = await question({ people: people('working_hours', 10 * HOUR, 10 * HOUR, { role: 'role:support', standInRole: null }) })
    // 8 hours in the night to Saturday, and 2 in the one from Monday to Tuesday
    expect(await row('questions', id)).toMatchObject({ clock: 'working_hours', ends_at: new Date(Date.UTC(2027, 5, 7, 22)) })
  })

  test('of the Runtime itself: every hour as before, and working days once the area has said when people work', async () => {
    const ours = (): AskedPeople => people(undefined, DAY, 2 * DAY, { role: 'role:support', standInRole: 'role:finance-head', ours: true })
    expect(await row('questions', await question({ people: ours() }))).toMatchObject({ clock: null, due_at: new Date(FRIDAY + DAY), ends_at: new Date(FRIDAY + 2 * DAY) })
    said = { holidays: 'de-be' }
    expect(await row('questions', await question({ people: ours() }))).toMatchObject({ clock: 'working_days', due_at: new Date(FRIDAY + 3 * DAY), ends_at: new Date(FRIDAY + 4 * DAY) })
  })

  test('whose stand-in is asked at the same moment asks both on a Saturday too', async () => {
    said = { holidays: 'de-be' }
    w.clock.at = FRIDAY + DAY
    const now = w.clock.now().toISOString()
    const id = await question({ people: { role: 'role:finance-lead', standInRole: 'role:finance-head', deadline: now, end: new Date(w.clock.at + 2 * DAY).toISOString(), ours: true } })
    await clockwork().round()
    expect(await w.notices(id)).toEqual(['asked ada', 'asked ben', 'asked sam', 'stand_in cora'])
    // two working days from Monday 00:00 in Berlin on
    expect((await row('questions', id)).ends_at).toEqual(new Date(Date.UTC(2027, 5, 8, 22)))
  })
})

describe('people outside', () => {
  const outside = { from: 'Orders', kinds: [], files: [], people: [{ email: 'jo@supplier.test', name: 'Jo', language: 'en' as const, subject: 'A question', text: 'Is it all right?', page: 'Please say why it came back.' }] }

  test('are reminded, and their link ends, by the clock of the question', async () => {
    const asked = await o.question({ ...outside, remindMs: DAY, endMs: 2 * DAY }, { people: people('working_days', 4 * DAY, 4 * DAY, { role: 'role:support', standInRole: null }) })
    const [link] = (await w.sql`select next_at, ends_at from outside_people where question_id = ${asked.id}`) as Array<{ next_at: Date; ends_at: Date }>
    expect([link!.next_at, link!.ends_at]).toEqual([new Date(FRIDAY + 3 * DAY), new Date(FRIDAY + 4 * DAY)])
  })

  test('with every hour as before', async () => {
    const asked = await o.question({ ...outside, remindMs: DAY, endMs: 2 * DAY }, { people: people(undefined, 4 * DAY, 4 * DAY, { role: 'role:support', standInRole: null }) })
    const [link] = (await w.sql`select next_at, ends_at from outside_people where question_id = ${asked.id}`) as Array<{ next_at: Date; ends_at: Date }>
    expect([link!.next_at, link!.ends_at]).toEqual([new Date(FRIDAY + DAY), new Date(FRIDAY + 2 * DAY)])
  })
})
