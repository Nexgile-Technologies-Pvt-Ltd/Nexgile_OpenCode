/** Somebody is on holiday, or ill (#2215): what waits goes to those who are here, and the others hear it when they are back. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ApprovalRequest, QuestionRequest, ShownBefore } from '../../contracts/index.ts'
import {
  absencesOf, addNotices, deactivatePerson, endAbsence, endAbsenceEverywhere, getApproval, getPersonInArea, getQuestion, giveRole, listAbsences, listAbsent, listRoleTimes, rolesInAreas, sayAway, sayAwayEverywhere, takeEveryRole, takeRole, todayOf,
} from '../../store/index.ts'
import { InboxClockwork, type Mail } from '../index.ts'
import { HOUR, MINUTE, peopleWorld, reasonQuestion, refundRequest, type PeopleWorld } from './world.ts'

let w: PeopleWorld
let clockwork: InboxClockwork
const mails: Mail[] = []
/** What can be put off. */
const POST: ShownBefore = { as: { name: 'Lamps', handle: '@acme-lamps' }, parts: [{ text: 'New lamps for small rooms.' }] }
const HOME = [['ada', 'finance-lead'], ['ben', 'finance-lead'], ['cora', 'finance-head'], ['sam', 'support'], ['sam', 'finance-lead'], ['otto', 'operator'], ['dora', 'one-lead'], ['dora', 'one-head']] as const
const MONDAY = Date.UTC(2027, 0, 4, 9)

beforeAll(async () => {
  w = await peopleWorld()
  await w.sql`update areas set time_zone = 'Europe/Berlin' where id = 'finance'`
})
afterAll(() => w?.drop())
beforeEach(async () => {
  await w.sql`update approvals set state = 'withdrawn', ended_at = now(), next_at = null, signal_due = false where state = 'open'`
  await w.sql`update questions set state = 'withdrawn', ended_at = now(), next_at = null, signal_due = false where state = 'open'`
  for (const table of ['notices', 'absences', 'area_roles']) await w.sql`delete from ${w.sql(table)}`
  for (const [person, role] of HOME) await w.give(person, role)
  w.clock.at = MONDAY
  mails.length = 0
  clockwork = newClockwork()
  await clockwork.round()
})
const newClockwork = () => new InboxClockwork({ ...w.deps, clock: { now: w.clock.now, waitUntil: async () => {} } }, {
  mail: { mailer: { send: async (mail) => void mails.push(mail), check: async () => {}, close: async () => {} }, address: 'https://agents.example.com' },
})

const inFinance = <T>(work: Parameters<typeof w.t.store.inArea<T>>[1]): Promise<T> => w.t.store.inArea('finance', work)
/** An administrator says it, or the person in this area alone. */
const away = async (person: string, lastDay: string, firstDay: string | null = null): Promise<boolean> => await inFinance((tx) => sayAway(tx, { personId: person, firstDay, lastDay, by: 'otto', at: w.clock.now() }))
const back = async (person: string) => await inFinance((tx) => endAbsence(tx, person, w.clock.now()))
const ask = async (change: Partial<ApprovalRequest> = {}): Promise<string> => (await w.approvals.ask(refundRequest(w, await w.newRun(), change))).approvalId
const askQuestion = async (people: Partial<QuestionRequest['people']> = {}): Promise<string> => {
  const given = reasonQuestion(w, await w.newRun())
  return (await w.questions.ask({ ...given, people: { ...given.people, ...people } })).questionId
}
const row = async (id: string) => (await inFinance((tx) => getApproval(tx, id)))!
const decide = async (id: string, person: string, answer: 'yes' | 'no' = 'yes') => (await w.approvals.decide({ areaId: 'finance', approvalId: id, person, answer, reason: answer === 'no' ? 'Not now.' : null })).kind
async function heard(id: string): Promise<string[]> {
  const before = await w.notices(id)
  await clockwork.round()
  return (await w.notices(id)).filter((one) => !before.includes(one))
}
const mailed = (): string[] => mails.splice(0).map(({ to }) => to.replace('@acme.test', '')).sort()

describe('an approval is asked for while somebody is away', () => {
  test('with one of two leads here, nothing is different', async () => {
    expect(await away('ada', '2027-01-15')).toBe(true)
    const id = await ask()
    expect(await w.notices(id)).toEqual(['asked ada', 'asked ben'])
    expect(await row(id)).toMatchObject({ standInAskedAt: null, passedOn: false, lastStep: null })
    expect(await heard(id)).toEqual([])
    expect(mailed()).toEqual(['ben'])
  })

  test('with both leads away the stand-in is asked at once, and not after the deadline; the last end stays', async () => {
    for (const lead of ['ada', 'ben']) await away(lead, '2027-01-15')
    const id = await ask()
    expect((await w.notices(id)).toSorted()).toEqual(['asked ada', 'asked ben', 'stand_in cora'])
    const now = w.clock.now()
    expect(await row(id)).toMatchObject({ standInAskedAt: now, deadlineAt: now, passedOn: true, handedOverBy: null, lastStep: 'stand_in', endsAt: new Date(w.clock.at + 96 * HOUR), remindStandInAt: new Date(w.clock.at + 48 * HOUR) })
    expect(await heard(id)).toEqual([])
    expect(mailed()).toEqual(['cora'])
    // the stand-in is reminded in the middle of what is left, and a yes of theirs is enough
    w.clock.forward(48 * HOUR)
    expect(await heard(id)).toEqual(['remind ada', 'remind ben', 'remind cora'])
    expect(mailed()).toEqual(['cora'])
    expect(await decide(id, 'cora')).toBe('taken')
    expect((await row(id)).state).toBe('given')
  })

  test('two people are needed: the one who is here and the stand-in, and the same person never counts twice', async () => {
    await away('ada', '2027-01-15')
    const id = await ask({ twoPeople: true })
    expect((await w.notices(id)).toSorted()).toEqual(['asked ada', 'asked ben', 'stand_in cora'])
    expect([await decide(id, 'ben'), await decide(id, 'ben'), (await row(id)).state]).toEqual(['taken', 'taken', 'open'])
    expect([await decide(id, 'cora'), (await row(id)).state]).toEqual(['taken', 'given'])
  })

  test('nobody stands in: the operators hear it at once', async () => {
    for (const lead of ['ada', 'ben']) await away(lead, '2027-01-15')
    const { people } = refundRequest(w, 'x')
    const id = await ask({ people: { ...people, standInRole: null } })
    expect((await w.notices(id)).toSorted()).toEqual(['asked ada', 'asked ben', 'nobody otto'])
    await clockwork.round()
    expect(mails.map(({ to, text }) => [to, text.includes('too few people who can answer it are here')])).toEqual([['otto@acme.test', true]])
  })

  test('the stand-in is away too: the operators hear it at once, and nobody gets a right by that', async () => {
    for (const one of ['ada', 'ben', 'cora']) await away(one, '2027-01-15')
    const id = await ask()
    expect((await w.notices(id)).toSorted()).toEqual(['asked ada', 'asked ben', 'nobody otto', 'stand_in cora'])
    for (const person of ['otto', 'sam', 'nils', 'dora']) expect([person, await decide(id, person)]).toEqual([person, 'refused'])
    // whoever is away can look in all the same
    expect(await decide(id, 'ada')).toBe('taken')
  })

  test('whoever started the run does not decide it because the others are away', async () => {
    for (const one of ['ada', 'ben']) await away(one, '2027-01-15')
    const id = await ask()
    expect(await decide(id, 'sam')).toBe('refused')
    expect((await row(id)).passedOn).toBe(true)
  })

  test('the stand-in is the same person as the one who is away', async () => {
    await away('dora', '2027-01-15')
    const { people } = refundRequest(w, 'x')
    const id = await ask({ people: { ...people, role: 'role:one-lead', standInRole: 'role:one-head' } })
    expect((await w.notices(id)).toSorted()).toEqual(['asked dora', 'nobody otto', 'stand_in dora'])
  })

  test('nobody has the role at all: as before, the operators hear it, and the stand-in is asked at the deadline', async () => {
    for (const one of ['ada', 'ben', 'sam']) await w.take(one, 'finance-lead')
    const id = await ask()
    expect(await w.notices(id)).toEqual(['nobody otto'])
    expect((await row(id)).standInAskedAt).toBeNull()
  })

  test('a question goes to the stand-in too', async () => {
    await away('sam', '2027-01-15')
    const end = new Date(w.clock.at + 48 * HOUR).toISOString()
    const id = await askQuestion({ standInRole: 'role:finance-head', end })
    expect((await w.notices(id)).toSorted()).toEqual(['asked sam', 'stand_in cora'])
    expect(await inFinance((tx) => getQuestion(tx, { id }))).toMatchObject({ passedOn: true, standInAskedAt: w.clock.now(), endsAt: new Date(end) })
    expect((await w.questions.answer({ areaId: 'finance', questionId: id, person: 'cora', answer: { reason: 'broken' } })).kind).toBe('taken')
  })

  test('an approver asks back, and whoever started the run is away: the operators hear that it waits', async () => {
    await away('sam', '2027-01-15')
    const id = await ask()
    expect((await w.approvals.askBack({ areaId: 'finance', approvalId: id, person: 'ada', question: 'Which invoice?' })).kind).toBe('taken')
    const [{ id: back }] = (await w.sql`select id from questions where about_approval = ${id}`) as Array<{ id: string }> as [{ id: string }]
    expect((await w.notices(back)).toSorted()).toEqual(['asked sam', 'nobody otto'])
    expect((await w.questions.answer({ areaId: 'finance', questionId: back, person: 'sam', answer: { text: 'INV-4711' } })).kind).toBe('taken')
  })
})

describe('somebody goes away while it waits', () => {
  test('the stand-in is asked on the first day of it, by the clock of the area, and not before', async () => {
    const id = await ask()
    await away('ada', '2027-01-15', '2027-01-05')
    await away('ben', '2027-01-15', '2027-01-05')
    expect(await heard(id)).toEqual([])
    w.clock.at = Date.UTC(2027, 0, 4, 22, 59, 59)
    expect([await inFinance((tx) => todayOf(tx, w.clock.now())), await heard(id)]).toEqual(['2027-01-04', []])
    // midnight in Berlin
    w.clock.at = Date.UTC(2027, 0, 4, 23)
    expect([await inFinance((tx) => todayOf(tx, w.clock.now())), await heard(id)]).toEqual(['2027-01-05', ['stand_in cora']])
    expect(await row(id)).toMatchObject({ passedOn: true, deadlineAt: w.clock.now(), endsAt: new Date(MONDAY + 96 * HOUR) })
    expect(await heard(id)).toEqual([])
  })

  test('a program that stood still over the beginning of it asks when it is there again', async () => {
    const id = await ask()
    for (const lead of ['ada', 'ben']) await away(lead, '2027-01-15', '2027-01-05')
    w.clock.forward(30 * HOUR)
    clockwork = newClockwork()
    expect(await heard(id)).toContain('stand_in cora')
  })

  test('two programs do it once', async () => {
    const ids = await Promise.all(Array.from({ length: 12 }, () => ask()))
    for (const lead of ['ada', 'ben']) await away(lead, '2027-01-15')
    const other = newClockwork()
    await Promise.all([clockwork.round(), other.round()])
    await Promise.all([clockwork.round(), other.round()])
    for (const id of ids) {
      expect((await w.notices(id)).filter((one) => one.startsWith('stand_in'))).toEqual(['stand_in cora'])
      expect(await row(id)).toMatchObject({ passedOn: true, standInAskedAt: w.clock.now() })
    }
  })

  test('the stand-in goes away after they were asked: the operators hear it', async () => {
    for (const lead of ['ada', 'ben']) await away(lead, '2027-01-15')
    const id = await ask()
    expect(await heard(id)).toEqual([])
    await away('cora', '2027-01-06')
    expect(await heard(id)).toEqual(['nobody otto'])
  })

  test('an approval that is put off waits for nobody, and one that was decided neither', async () => {
    const [put, done] = [await ask({ effect: 'compensated', shows: POST, waitsUntil: null }), await ask()]
    await decide(done, 'ada')
    expect((await w.approvals.decide({ areaId: 'finance', approvalId: put, person: 'ada', answer: 'yes', reason: null, goesAt: new Date(w.clock.at + 30 * HOUR).toISOString() })).kind).toBe('taken')
    for (const lead of ['ada', 'ben']) await away(lead, '2027-01-15')
    expect([await heard(put), await heard(done)]).toEqual([[], []])
    w.clock.forward(30 * HOUR)
    await clockwork.round()
    // who is away has said yes before, and their yes counts
    expect((await row(put)).state).toBe('given')
  })
})

describe('the emails', () => {
  test('nothing goes to somebody who is away, and one email says on their return what still waits', async () => {
    await away('ada', '2027-01-08')
    const ids = [await ask(), await ask(), await ask()]
    await clockwork.round()
    expect(mailed()).toEqual(['ben'])
    w.clock.forward(20 * HOUR)
    for (const id of ids.slice(0, 2)) expect(await decide(id, 'ben')).toBe('taken')
    await clockwork.round()
    expect(mailed()).toEqual([])
    // Friday, a minute before midnight in Berlin
    w.clock.at = Date.UTC(2027, 0, 8, 22, 59)
    await w.sql`update approvals set ends_at = ${new Date(Date.UTC(2027, 0, 20))}, due_at = ${new Date(Date.UTC(2027, 0, 20))}, next_at = ${new Date(Date.UTC(2027, 0, 20))} where id = ${ids[2]}`
    await clockwork.round()
    expect(mailed()).toEqual([])
    w.clock.forward(MINUTE)
    await clockwork.round()
    const [mail, ...more] = mails.splice(0)
    expect([mail!.to, more]).toEqual(['ada@acme.test', []])
    expect(ids.map((id) => mail!.text.includes(id))).toEqual([false, false, true])
    expect(await w.sql`select person_id from absences`).toHaveLength(0)
    w.clock.forward(HOUR)
    await clockwork.round()
    expect(mailed()).toEqual([])
  })

  test('back earlier, or only later away: what waited goes out at the next round', async () => {
    for (const say of [() => back('ada'), () => away('ada', '2027-01-20', '2027-01-12')]) {
      await away('ada', '2027-01-15')
      const id = await ask()
      await clockwork.round()
      expect(mailed()).toEqual(['ben'])
      await say()
      await clockwork.round()
      expect(mailed()).toEqual(['ada'])
      await decide(id, 'ben')
      w.clock.forward(HOUR)
    }
  })

  test('a text that can hurt somebody goes out all the same, and the rest of what waits does not go along', async () => {
    await away('otto', '2027-01-15')
    await away('ada', '2027-01-15')
    const id = await ask()
    await inFinance((tx) => addNotices(tx, { about: 'harm', id: `run:${'x'}` }, 'asked', ['ada'], w.clock.now()))
    await clockwork.round()
    const [harm] = mails.filter(({ to }) => to === 'ada@acme.test')
    expect([mailed(), harm!.text.includes(id)]).toEqual([['ada', 'ben'], false])
  })

  test('what only the operators can repair goes to them when every one of them is away, and to those who are here otherwise', async () => {
    const { people } = refundRequest(w, 'x')
    const alone = { people: { ...people, standInRole: null } }
    for (const one of ['ada', 'ben', 'otto']) await away(one, '2027-01-15')
    await ask(alone)
    await clockwork.round()
    expect(mailed()).toEqual(['otto'])
    await w.give('nils', 'operator')
    w.clock.forward(HOUR)
    await clockwork.round()
    expect(mailed()).toEqual(['nils'])
    await ask(alone)
    w.clock.forward(HOUR)
    await clockwork.round()
    expect(mailed()).toEqual(['nils'])
  })

  test('somebody without a role is said to be away by nobody, and who has lost the last role is not kept in the list', async () => {
    expect(await away('nils', '2027-01-15')).toBe(false)
    await away('dora', '2027-01-05')
    for (const role of ['one-lead', 'one-head']) await w.take('dora', role)
    w.clock.forward(48 * HOUR)
    await clockwork.round()
    expect(await w.sql`select person_id from absences`).toHaveLength(0)
  })
})

describe('what is said', () => {
  test('a day that is over is not taken, and a first day that is over means from today on', async () => {
    expect(await away('ada', '2027-01-03')).toBe(false)
    expect(await away('ada', '2027-01-04', '2026-12-20')).toBe(true)
    expect(await inFinance((tx) => listAbsences(tx, ['ada', 'ben'], w.clock.now()))).toEqual(new Map([['ada', { firstDay: '2027-01-04', lastDay: '2027-01-04', saidBy: 'otto', isNow: true }]]))
    expect(await inFinance((tx) => listAbsent(tx, w.clock.now()))).toEqual(new Map([['ada', '2027-01-04']]))
    w.clock.at = Date.UTC(2027, 0, 4, 23)
    expect(await inFinance((tx) => listAbsent(tx, w.clock.now()))).toEqual(new Map())
    expect(await inFinance((tx) => listAbsences(tx, ['ada'], w.clock.now()))).toEqual(new Map())
  })

  test('a person says it for all of their areas, each by its own clock, and the newest word counts', async () => {
    await w.sql`update areas set time_zone = 'Pacific/Auckland' where id = 'sales'`
    await w.sql`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values ('sales', 'ada', 'approver', 'hand', 'test', now())`
    const everywhere = (firstDay: string | null, lastDay: string) => w.t.store.asAdministrator((tx) => sayAwayEverywhere(tx, { personId: 'ada', firstDay, lastDay, by: 'ada', at: w.clock.now() }))
    const said = () => w.t.store.asAdministrator((tx) => absencesOf(tx, 'ada', w.clock.now()))
    await away('ada', '2027-02-01')
    expect(await everywhere('2027-01-05', '2027-01-08')).toEqual(['finance', 'sales'])
    // 13:30 in Berlin, and after midnight in Auckland
    w.clock.at = Date.UTC(2027, 0, 4, 12, 30)
    expect(await said()).toEqual(new Map([
      ['finance', { firstDay: '2027-01-05', lastDay: '2027-01-08', saidBy: 'ada', isNow: false }], ['sales', { firstDay: '2027-01-05', lastDay: '2027-01-08', saidBy: 'ada', isNow: true }],
    ]))
    // only today: in Auckland it is over already
    expect(await everywhere(null, '2027-01-04')).toEqual(['finance'])
    expect(await w.t.store.asAdministrator((tx) => endAbsenceEverywhere(tx, 'ada', w.clock.now()))).toEqual(['finance'])
    expect(await said()).toEqual(new Map())
    expect(await w.t.store.asAdministrator((tx) => sayAwayEverywhere(tx, { personId: 'nils', firstDay: null, lastDay: '2027-01-08', by: 'nils', at: w.clock.now() }))).toEqual([])
  })
})

describe('a role until a day', () => {
  const give = (personId: string, role: string, untilDay: string | null = null) => inFinance((tx) => giveRole(tx, { personId, role, by: 'otto', at: w.clock.now(), reason: 'Stands in over the holidays.', untilDay }))
  const rolesOf = async (person: string) => (await w.t.store.asAdministrator((tx) => rolesInAreas(tx, person, w.clock.now()))).map(({ role }) => role)
  const taken = async () => (await w.sql`select actor_kind, details from area_events where type = 'role.taken' order by number`) as Array<{ actor_kind: string; details: Record<string, unknown> }>

  test('it counts on its last day and no more after midnight, also in the seconds before the clockwork takes it', async () => {
    expect(await give('nils', 'finance-lead', '2027-01-06')).toBe('new')
    const [first, second] = [await ask(), await ask()]
    w.clock.at = Date.UTC(2027, 0, 6, 22, 59, 59)
    await clockwork.round()
    expect([await rolesOf('nils'), await decide(first, 'nils')]).toEqual([['finance-lead'], 'taken'])
    w.clock.at = Date.UTC(2027, 0, 6, 23)
    expect([await rolesOf('nils'), await decide(second, 'nils')]).toEqual([[], 'refused'])
    expect((await inFinance((tx) => getPersonInArea(tx, 'nils', w.clock.now())))!.roles).toEqual([])
    const before = (await taken()).length
    await Promise.all([clockwork.round(), newClockwork().round()])
    const ended = (await taken()).slice(before)
    expect(ended).toEqual([{ actor_kind: 'system', details: { person: 'nils', role: 'finance-lead', source: 'hand', since: new Date(MONDAY).toISOString(), givenBy: 'otto', givenReason: 'Stands in over the holidays.', untilDay: '2027-01-06', isOver: true } }])
    expect(await inFinance((tx) => listRoleTimes(tx, { personId: 'nils', role: 'finance-lead' }))).toMatchObject([{ until: w.clock.now(), end: 'over', untilDay: '2027-01-06', takenBy: null, givenBy: 'otto' }])
  })

  test('given again it has the other end, or none, and the same twice changes nothing', async () => {
    expect([await give('nils', 'finance-lead', '2027-01-06'), await give('nils', 'finance-lead', '2027-01-06'), await give('nils', 'finance-lead', '2027-01-08')]).toEqual(['new', 'same', 'other_end'])
    w.clock.at = Date.UTC(2027, 0, 7, 12)
    await clockwork.round()
    expect(await rolesOf('nils')).toEqual(['finance-lead'])
    expect([await give('nils', 'finance-lead'), await give('nils', 'finance-lead')]).toEqual(['other_end', 'same'])
    w.clock.at = Date.UTC(2027, 1, 7, 12)
    await clockwork.round()
    expect(await rolesOf('nils')).toEqual(['finance-lead'])
    await w.take('nils', 'finance-lead')
  })

  test('whoever stands in with a role until a day hears what waits, and the operators when it ends', async () => {
    for (const lead of ['ada', 'ben', 'cora']) await away(lead, '2027-01-15')
    const id = await ask()
    await heard(id)
    await give('nils', 'finance-lead', '2027-01-05')
    expect(await heard(id)).toEqual(['asked nils'])
    await w.sql`delete from notices where kind = 'nobody'`
    w.clock.at = Date.UTC(2027, 0, 5, 23, 1)
    expect(await heard(id)).toContain('nobody otto')
  })

  test('the last administrator who stays keeps the role without an end', async () => {
    expect([await give('ada', 'administrator', '2027-01-10'), await give('ben', 'administrator')]).toEqual(['new', 'new'])
    // the other one is here only until a day
    expect(await give('ben', 'administrator', '2027-01-20')).toBe('last')
    expect(await inFinance((tx) => takeRole(tx, { personId: 'ben', role: 'administrator' }))).toBe('last')
    expect(await inFinance((tx) => takeEveryRole(tx, 'ben'))).toBe('last')
    expect(await inFinance((tx) => takeRole(tx, { personId: 'ada', role: 'administrator' }))).toMatchObject({ role: 'administrator' })
    await give('ada', 'administrator')
    expect(await give('ben', 'administrator', '2027-01-20')).toBe('other_end')
    expect(await give('ada', 'administrator', '2027-01-20')).toBe('last')
    // an account that is turned off is no administrator who stays
    await give('ben', 'administrator')
    await w.t.store.asAdministrator((tx) => deactivatePerson(tx, 'ben', w.clock.now()))
    expect(await give('ada', 'administrator', '2027-01-20')).toBe('last')
    await w.t.store.asAdministrator((tx) => deactivatePerson(tx, 'ben', null))
  })

  test('two administrators who give each other an end at the same moment: one of them stays', async () => {
    for (const one of ['ada', 'ben']) await give(one, 'administrator')
    const answers = await Promise.all([give('ada', 'administrator', '2027-01-20'), give('ben', 'administrator', '2027-01-20')])
    expect(answers.toSorted()).toEqual(['last', 'other_end'])
  })
})
