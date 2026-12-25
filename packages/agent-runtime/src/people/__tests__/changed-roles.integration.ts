/** People who come and go while something waits (#1569): who can answer now hears of it, and when too few are left, the operators do. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ApprovalRequest } from '../../contracts/index.ts'
import { deactivatePerson } from '../../store/index.ts'
import { InboxClockwork } from '../index.ts'
import { HOUR, peopleWorld, reasonQuestion, refundRequest, type PeopleWorld } from './world.ts'

let w: PeopleWorld
let clockwork: InboxClockwork
beforeAll(async () => {
  w = await peopleWorld()
})
afterAll(() => w?.drop())
beforeEach(async () => {
  await w.sql`update approvals set state = 'withdrawn', ended_at = now(), next_at = null, signal_due = false where state = 'open'`
  await w.sql`update questions set state = 'withdrawn', ended_at = now(), next_at = null, signal_due = false where state = 'open'`
  await w.sql`delete from notices`
  for (const [person, role] of [['ada', 'finance-lead'], ['ben', 'finance-lead'], ['cora', 'finance-head'], ['sam', 'support'], ['sam', 'finance-lead'], ['otto', 'operator']] as const) await w.give(person, role)
  await w.take('nils', 'finance-lead')
  clockwork = newClockwork()
  await clockwork.round()
})
const newClockwork = () => new InboxClockwork({ ...w.deps, clock: { now: w.clock.now, waitUntil: async () => {} } }, { mail: null })

async function asked(change: Partial<ApprovalRequest> = {}): Promise<string> {
  return (await w.approvals.ask(refundRequest(w, await w.newRun(), change))).approvalId
}
/** Who hears something in the next round of the clockwork. */
async function heard(id: string): Promise<string[]> {
  const before = await w.notices(id)
  await clockwork.round()
  return (await w.notices(id)).filter((one) => !before.includes(one))
}

describe('an approval', () => {
  test('the operators hear when the last one who could decide has gone, and not before', async () => {
    const id = await asked()
    expect(await heard(id)).toEqual([])
    await w.take('ada', 'finance-lead')
    expect(await heard(id)).toEqual([])
    await w.t.store.asAdministrator((tx) => deactivatePerson(tx, 'ben', w.clock.now()))
    expect(await heard(id)).toEqual(['nobody otto'])
    expect(await heard(id)).toEqual([])
    await w.t.store.asAdministrator((tx) => deactivatePerson(tx, 'ben', null))
  })

  test('two people are needed: a yes of before counts, and the operators hear when nobody is left for the second', async () => {
    const id = await asked({ twoPeople: true })
    expect((await w.approvals.decide({ areaId: 'finance', approvalId: id, person: 'ada', answer: 'yes', reason: null })).kind).toBe('taken')
    await w.take('ada', 'finance-lead')
    expect(await heard(id)).toEqual([])
    await w.take('ben', 'finance-lead')
    expect(await heard(id)).toEqual(['nobody otto'])
  })

  test('whoever gets the role hears what waits, once, and not what they started themselves', async () => {
    const id = await asked()
    const own = await asked({ excluded: ['nils'] })
    await w.give('nils', 'finance-lead')
    expect([await heard(id), await w.notices(own)]).toEqual([['asked nils'], ['asked ada', 'asked ben', 'asked sam']])
    expect(await heard(id)).toEqual([])
  })

  test('a new stand-in hears it as a stand-in, once the stand-in is asked', async () => {
    const id = await asked()
    await w.give('nils', 'finance-head')
    expect(await heard(id)).toEqual([])
    w.clock.forward(48 * HOUR)
    expect(await heard(id)).toEqual(['stand_in cora', 'stand_in nils'])
    await w.take('nils', 'finance-head')
    await w.give('ada', 'finance-head')
    expect(await heard(id)).toEqual([])
  })
})

describe('a question', () => {
  test('the operators hear when nobody is left who could answer it', async () => {
    const id = (await w.questions.ask(reasonQuestion(w, await w.newRun()))).questionId
    await w.take('sam', 'support')
    expect(await heard(id)).toEqual(['nobody otto'])
    await w.give('nils', 'support')
    expect(await heard(id)).toEqual(['asked nils'])
    await w.take('nils', 'support')
  })

  test('what an approver asks back goes to the operators when whoever started the run has gone, before or after', async () => {
    const askBack = async (id: string) => {
      expect((await w.approvals.askBack({ areaId: 'finance', approvalId: id, person: 'ada', question: 'Which invoice?' })).kind).toBe('taken')
      return ((await w.sql`select id from questions where about_approval = ${id} order by created_at desc, id desc limit 1`) as Array<{ id: string }>)[0]!.id
    }
    const answer = async (questionId: string) => (await w.questions.answer({ areaId: 'finance', questionId, person: 'otto', answer: { text: 'INV-4711' } })).kind
    const id = await asked()
    const first = await askBack(id)
    expect([await w.notices(first), await answer(first)]).toEqual([['asked sam'], 'refused'])
    await w.take('sam', 'support')
    await w.take('sam', 'finance-lead')
    expect(await heard(first)).toEqual(['asked otto'])
    expect(await answer(first)).toBe('taken')
    const second = await askBack(id)
    expect([await w.notices(second), await answer(second)]).toEqual([['asked otto'], 'taken'])
  })
})

test('what was being asked at the moment of the change is found by a second look, and then nobody looks again', async () => {
  const id = await asked()
  await w.give('nils', 'finance-lead')
  const nilsHears = async () => {
    // as if it had been asked with the roles of before, and the look had not seen it yet
    await w.sql`delete from notices where about_id = ${id} and person_id = 'nils'`
    await clockwork.round()
    return (await w.notices(id)).includes('asked nils')
  }
  expect([await nilsHears(), await nilsHears(), await nilsHears()]).toEqual([true, true, false])
})

test('after a month the emails of what still waits are not forgotten, and nobody gets them again', async () => {
  const people = { ...refundRequest(w, 'x').people, deadline: new Date(w.clock.at + 60 * 24 * HOUR).toISOString(), end: new Date(w.clock.at + 120 * 24 * HOUR).toISOString() }
  const [open, closed] = [await asked({ people }), await asked({ people })]
  await w.approvals.decide({ areaId: 'finance', approvalId: closed, person: 'ada', answer: 'yes', reason: null })
  await w.sql`update notices set ended_at = ${w.clock.now()}, result = 'sent', next_at = null`
  w.clock.forward(31 * 24 * HOUR)
  // a new program looks at everything that waits
  clockwork = newClockwork()
  await clockwork.round()
  expect(await w.notices(closed)).toEqual([])
  expect((await w.notices(open)).filter((one) => one.startsWith('asked'))).toEqual(['asked ada', 'asked ben'])
  expect(((await w.sql`select count(*)::int as n from notices where about_id = ${open} and kind = 'asked' and ended_at is null`) as Array<{ n: number }>)[0]!.n).toBe(0)
})

test('while no program ran, somebody left and somebody came: the first round says it', async () => {
  const id = await asked()
  await w.take('ada', 'finance-lead')
  await w.take('ben', 'finance-lead')
  clockwork = newClockwork()
  expect(await heard(id)).toEqual(['nobody otto'])
  await w.give('nils', 'finance-lead')
  clockwork = newClockwork()
  expect(await heard(id)).toEqual(['asked nils'])
})
