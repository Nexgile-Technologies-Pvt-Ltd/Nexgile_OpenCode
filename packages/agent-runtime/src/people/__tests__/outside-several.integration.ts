/** Several people outside the company have to say yes, on a real PostgreSQL (STP-3): how many, one of each group, a person who is added, the reminder and the end, and what the record keeps. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createContentChecks, MemoryHiddenValues, parseContentPolicy } from '../../content-checks/index.ts'
import type { ApprovalRequest, Json, Question } from '../../contracts/index.ts'
import { listTroubles } from '../../store/index.ts'
import { MailRefused } from '../index.ts'
import type { NewPerson, OutsideAnswer } from '../outside/desk.ts'
import { type Asked, asks, outsideWorld, type OutsideWorld, supplier, suppliers } from './outside-world.ts'
import { HOUR } from './world.ts'

const DAY = 24 * HOUR
const YES = { field: 'reason', is: 'broken' }
let o: OutsideWorld

beforeAll(async () => {
  o = await outsideWorld()
})
afterAll(() => o?.drop())
beforeEach(() => o.clean())

const at = (number: number): string => `offers-${number}@supplier.test`
/** What the supplier with this number says, on their page. */
async function says(number: number, answer: 'yes' | 'no', address = at(number)): Promise<OutsideAnswer> {
  const page = await o.enter(address)
  return await o.desk.answer(page, (await o.desk.page(page))!.about === 'question' ? { form: { reason: answer === 'yes' ? 'broken' : 'other', note: `From ${number}` } } : { answer, reason: answer === 'yes' ? null : `Not for ${number}.` })
}
const eight = (change = {}) => asks(suppliers(8), { enough: 3, yes: YES, remindMs: 2 * DAY, endMs: 5 * DAY, ...change })
const long = (days: number): Pick<ApprovalRequest, 'people'>['people'] => ({ role: 'role:support', standInRole: null, deadline: new Date(o.w.clock.at + days * DAY).toISOString(), end: new Date(o.w.clock.at + days * DAY).toISOString() })
const leads = (days: number) => ({ ...long(days), role: 'role:finance-lead' })
const askEight = (change = {}, days = 20): Promise<Asked> => o.question(eight(change), { people: long(days) })
const told = () => o.w.engine.told.at(-1)!.value as unknown as Question
const isReminder = ({ text }: { text: string }) => text.includes('we have not heard from you yet')
const settled = () => o.mails.filter(({ subject }) => subject.startsWith('Settled:')).map(({ to }) => to).toSorted()
const events = async (asked: Asked, ...types: string[]) => (await o.w.events(asked.runId)).filter(({ type }) => types.includes(type))
const listed = async () => await o.w.t.store.inArea('finance', (tx) => listTroubles(tx, { limit: 50 }), 'test')
const troubles = async () => (await listed()).map(({ code }) => code)
const add = (asked: Asked, person: string, change: Partial<NewPerson> = {}) => o.desk.add({ areaId: 'finance', about: asked.about, id: asked.id, person, asks: { email: 'new@supplier.test', name: 'New Supplier', language: 'en', group: null, insteadOf: null, ...change } })

describe('three of eight have to say yes', () => {
  test('two and a no leave it open, the third yes settles it, and the other four hear that nobody waits for them', async () => {
    const asked = await askEight()
    await o.round()
    expect(o.mails.map(({ to }) => to)).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map(at))
    // the people of the area are not asked while those outside can settle it
    expect(await o.w.notices(asked.id)).toEqual([])
    const before = o.w.engine.told.length
    expect(await says(1, 'yes')).toMatchObject({ kind: 'taken' })
    o.w.clock.forward(HOUR)
    expect(await says(2, 'no')).toMatchObject({ kind: 'taken' })
    expect(await says(5, 'yes')).toMatchObject({ kind: 'taken' })
    expect(o.w.engine.told).toHaveLength(before)
    expect((await o.w.questions.get('finance', asked.id))!.state).toBe('open')
    expect(await o.w.notices(asked.id)).toEqual([])
    expect(await says(8, 'yes')).toMatchObject({ kind: 'taken' })
    expect(o.w.engine.told).toHaveLength(before + 1)
    expect(told()).toMatchObject({
      state: 'answered', answer: { reason: 'broken', note: 'From 8' },
      outside: { reached: true, answers: [
        { name: 'Supplier 1', yes: true, answer: { reason: 'broken', note: 'From 1' } }, { name: 'Supplier 2', yes: false, answer: { reason: 'other', note: 'From 2' } },
        { name: 'Supplier 5', yes: true, answer: { reason: 'broken', note: 'From 5' } }, { name: 'Supplier 8', yes: true, answer: { reason: 'broken', note: 'From 8' } },
      ] },
    })
    expect(await o.states(asked)).toEqual(['answered', 'answered', 'not_needed', 'not_needed', 'answered', 'not_needed', 'not_needed', 'answered'])
    await o.round()
    expect(settled()).toEqual([3, 4, 6, 7].map(at))
    // the words of each stand in the record, and the answer of the question once
    expect((await events(asked, 'outside.answered')).map(({ actor, details }) => ['id' in actor && actor.id.startsWith('outside:'), details.said, details.answer, details.askedId])).toEqual([
      [true, 'yes', { reason: 'broken', note: 'From 1' }, asked.id], [true, 'no', { reason: 'other', note: 'From 2' }, asked.id], [true, 'yes', { reason: 'broken', note: 'From 5' }, asked.id], [true, 'yes', { reason: 'broken', note: 'From 8' }, asked.id],
    ])
    expect(await events(asked, 'question.answered')).toHaveLength(1)
    expect((await events(asked, 'outside.sent')).filter(({ details }) => details.kind === 'settled')).toHaveLength(4)
    // and the end of each of the others too
    expect((await events(asked, 'outside.ended')).map(({ details }) => details.result)).toEqual(Array(4).fill('not_needed'))
  })

  test('six no: three cannot say yes any more, so it ends with a no, and nobody has to press anything', async () => {
    const asked = await askEight()
    await o.round()
    for (const one of [1, 2, 3, 4, 5]) await says(one, 'no')
    expect((await o.w.questions.get('finance', asked.id))!.state).toBe('open')
    await says(6, 'no')
    expect(told()).toMatchObject({ state: 'answered', outside: { reached: false } })
    expect(told().outside!.answers.map(({ yes }) => yes)).toEqual([false, false, false, false, false, false])
    expect(await o.states(asked)).toEqual([...Array(6).fill('answered'), 'not_needed', 'not_needed'])
  })

  test('two who press at the same moment are both heard, and the question ends once', async () => {
    const asked = await askEight()
    await o.round()
    await says(1, 'yes')
    await says(2, 'yes')
    const pages = await Promise.all([3, 4, 5].map((one) => o.enter(at(one))))
    const before = o.w.engine.told.length
    const said = await Promise.all(pages.map((page) => o.desk.answer(page, { form: { reason: 'broken' } })))
    expect(said.map(({ kind }) => kind).toSorted()).toEqual(['late', 'late', 'taken'])
    expect(o.w.engine.told).toHaveLength(before + 1)
    expect(await events(asked, 'question.answered')).toHaveLength(1)
    expect((await o.states(asked)).filter((state) => state === 'answered')).toHaveLength(3)
  })

  test('nobody says yes for another one: each page answers once, and an old answer stays', async () => {
    const asked = await askEight()
    await o.round()
    const page = await o.enter(at(1))
    expect(await o.desk.answer(page, { form: { reason: 'broken' } })).toMatchObject({ kind: 'taken' })
    expect(await o.desk.answer(page, { form: { reason: 'broken' } })).toEqual({ kind: 'late' })
    expect(await o.desk.page(page)).toMatchObject({ standing: 'answered', text: '', facts: [], form: null })
    expect((await o.w.questions.get('finance', asked.id))!.state).toBe('open')
    expect((await o.rows(asked)).map(({ said }) => said)).toEqual(['yes', ...Array(7).fill(null)])
  })

  test('a person of the area answers for all of them', async () => {
    const asked = await askEight()
    await o.round()
    await says(1, 'no')
    expect(await o.w.questions.answer({ areaId: 'finance', questionId: asked.id, person: 'sam', answer: { reason: 'broken' } })).toMatchObject({ kind: 'taken' })
    expect(told()).toMatchObject({ outside: { reached: true, answers: [{ name: 'Supplier 1', yes: false }] } })
    expect(await o.states(asked)).toEqual(['answered', ...Array(7).fill('not_needed')])
  })

  test('without a named yes each form is one, and who does not answer says so with a reason', async () => {
    const { yes: _, ...open } = eight({ enough: 2 })
    const asked = await o.question({ ...open, people: suppliers(3) }, { people: long(20) })
    await o.round()
    const page = await o.enter(at(1))
    expect((await o.desk.page(page))!.mayDecline).toBe(true)
    expect(await o.desk.answer(page, { answer: 'no', reason: ' ' })).toMatchObject({ kind: 'refused', problem: { code: 'reason_missing' } })
    expect(await o.desk.answer(page, { answer: 'no', reason: 'We do not make this part.' })).toMatchObject({ kind: 'taken' })
    expect((await o.desk.page(page))!.answered).toMatchObject({ answer: 'no', reason: 'We do not make this part.' })
    expect(await says(2, 'no')).toMatchObject({ kind: 'taken' })
    expect(await says(3, 'yes')).toMatchObject({ kind: 'taken' })
    expect(told().outside).toMatchObject({ reached: true, answers: [{ yes: false, reason: 'We do not make this part.' }, { yes: true }, { yes: true }] })
    expect(await o.states(asked)).toEqual(['answered', 'answered', 'answered'])
  })
})

describe('who counts', () => {
  test('two of the eight have the same address: one email, one voice', async () => {
    const asked = await o.question(asks([supplier(1), supplier(2, { email: at(1).toUpperCase() }), supplier(3)], { enough: 'all', yes: YES }), { people: long(20) })
    await o.round()
    expect(o.mails.map(({ to }) => to)).toEqual([at(1), at(3)])
    expect((await o.rows(asked)).map(({ state, why }) => [state, why])).toEqual([['asked', null], ['not_allowed', 'twice'], ['asked', null]])
    await says(1, 'yes')
    expect((await o.w.questions.get('finance', asked.id))!.state).toBe('open')
    await says(3, 'yes')
    expect(told().outside!.reached).toBe(true)
  })

  test('one who stands in two groups speaks for both of them', async () => {
    const [ana, kai] = [supplier(1, { group: 'Purchasing' }), supplier(2, { group: 'Quality', email: at(1) })]
    await o.question(asks([ana, kai], { enough: 'each_group', yes: YES }), { people: long(20) })
    await o.round()
    expect(o.mails).toHaveLength(1)
    await says(1, 'yes')
    expect(told().outside!.reached).toBe(true)
  })

  test('one of each group: a yes settles its group, its others hear it, and the other group is asked still', async () => {
    const asked = await o.question(asks([supplier(1, { group: 'Purchasing' }), supplier(2, { group: 'Purchasing' }), supplier(3, { group: 'Quality' })], { enough: 'each_group', yes: YES }), { people: long(20) })
    await o.round()
    await says(2, 'yes')
    expect(await o.states(asked)).toEqual(['not_needed', 'answered', 'asked'])
    await o.round()
    expect(settled()).toEqual([at(1)])
    expect((await o.w.questions.get('finance', asked.id))!.state).toBe('open')
    await says(3, 'no')
    expect(told().outside!.reached).toBe(false)
  })

  test('all of them: the first no ends it', async () => {
    await o.question(asks(suppliers(3), { enough: 'all', yes: YES }), { people: long(20) })
    await o.round()
    await says(2, 'no')
    expect(told()).toMatchObject({ state: 'answered', outside: { reached: false } })
  })

  test('one is enough, and a no of another one does not end it', async () => {
    const asked = await o.question(asks(suppliers(3), { enough: 'one', yes: YES }), { people: long(20) })
    await o.round()
    await says(1, 'no')
    expect((await o.w.questions.get('finance', asked.id))!.state).toBe('open')
    await says(2, 'yes')
    expect(told().outside!.reached).toBe(true)
  })
})

describe('an approval', () => {
  const three = (change = {}) => asks(suppliers(5), { enough: 3, ...change })
  test('three yes are one voice, and with it alone the action is done', async () => {
    const asked = await o.approval(three())
    await o.round()
    await says(1, 'yes')
    await says(2, 'no')
    await says(3, 'yes')
    expect((await o.w.approvals.get('finance', asked.id))).toMatchObject({ state: 'open', decisions: [] })
    await says(4, 'yes')
    expect((await o.w.approvals.get('finance', asked.id))!).toMatchObject({ state: 'given', decisions: [{ answer: 'yes', person: expect.stringMatching(/^outside:/) }] })
    expect(await events(asked, 'approval.said')).toHaveLength(1)
    expect((await events(asked, 'approval.asked'))[0]!.details).toMatchObject({ outsideNeeded: 3 })
    expect((await events(asked, 'outside.answered')).map(({ details }) => [details.said, details.reason])).toEqual([['yes', null], ['no', 'Not for 2.'], ['yes', null], ['yes', null]])
  })

  test('where two people have to say yes, all of those outside are one of them', async () => {
    const asked = await o.approval(three(), { twoPeople: true })
    await o.round()
    for (const one of [1, 2, 3]) await says(one, 'yes')
    expect((await o.w.approvals.get('finance', asked.id))!.state).toBe('open')
    expect(await o.w.notices(asked.id)).toContain('asked ada')
    expect(await o.states(asked)).toEqual(['answered', 'answered', 'answered', 'not_needed', 'not_needed'])
    expect(await o.w.approvals.decide({ areaId: 'finance', approvalId: asked.id, person: 'ada', answer: 'yes', reason: null })).toMatchObject({ kind: 'taken', approval: { state: 'given' } })
  })

  test('so many no that three cannot say yes any more refuse it, with the reason of the last', async () => {
    const asked = await o.approval(three())
    await o.round()
    for (const one of [1, 2]) await says(one, 'no')
    expect((await o.w.approvals.get('finance', asked.id))!.state).toBe('open')
    await says(3, 'no')
    expect(await o.w.approvals.get('finance', asked.id)).toMatchObject({ state: 'refused', decisions: [{ answer: 'no', reason: 'Not for 3.' }] })
  })
})

describe('the reminder, the end and the emails', () => {
  test('after two days one reminder, after five the end of the links, and then the people of the area are asked', async () => {
    const asked = await askEight()
    await o.round()
    await says(1, 'yes')
    o.mails.length = 0
    o.w.clock.forward(2 * DAY - 1)
    await o.round()
    expect(o.mails).toEqual([])
    o.w.clock.forward(1)
    await o.round()
    expect(o.mails.map(({ to }) => to).toSorted()).toEqual([2, 3, 4, 5, 6, 7, 8].map(at))
    expect(o.mails.every(isReminder)).toBe(true)
    o.mails.length = 0
    o.w.clock.forward(3 * DAY - 1)
    await o.round()
    expect(await o.states(asked)).toEqual(['answered', ...Array(7).fill('asked')])
    o.w.clock.forward(1)
    await o.round()
    expect(await o.states(asked)).toEqual(['answered', ...Array(7).fill('over')])
    // nobody outside gets an email about it
    expect(o.mails.map(({ to }) => to)).toEqual(['sam@acme.test'])
    expect(await o.w.notices(asked.id)).toContain('asked sam')
    expect((await o.w.questions.get('finance', asked.id))!.state).toBe('open')
  })

  test('the end is never later than that of the question, and the reminder stands before it', async () => {
    const asked = await askEight({ remindMs: 9 * DAY, endMs: 10 * DAY }, 4)
    const [one] = await o.rows(asked)
    expect(one!.endsAt.getTime() - o.w.clock.at).toBe(4 * DAY)
    o.w.clock.forward(2 * DAY)
    await o.round()
    expect(o.mails.filter(isReminder)).toHaveLength(8)
  })

  test('"remind now" sends the one reminder at once, and it does not come a second time', async () => {
    const asked = await askEight()
    await o.round()
    await says(1, 'yes')
    o.mails.length = 0
    expect(await o.desk.remindNow({ areaId: 'finance', about: 'question', id: asked.id })).toEqual({ kind: 'done', people: 7 })
    await o.round()
    expect(o.mails).toHaveLength(7)
    expect(await o.desk.remindNow({ areaId: 'finance', about: 'question', id: asked.id })).toEqual({ kind: 'late' })
    o.w.clock.forward(3 * DAY)
    await o.round()
    expect(o.mails).toHaveLength(7)
  })

  test('the email names what it is about, and its two links open the page with the answer chosen', async () => {
    await askEight()
    await o.round()
    const { text, html } = o.sentTo(at(1))[0]!
    expect(text).toContain('Please check the new price.\n\nPrice: 4200.00 EUR\nOrder: PO-2291\n\nYes, it is right:\nhttps://agents.example.com/answer/finance#')
    const [yes, no] = [...text.matchAll(/#[\w-]+\.\d+\.[\w-]+(\.yes|\.no)/g)].map(([, answer]) => answer)
    expect([yes, no]).toEqual(['.yes', '.no'])
    expect(html).toContain('>Yes, it is right</a>')
    expect(html).toContain('>No, something is wrong</a>')
    expect(html).toContain('>4200.00 EUR</td>')
  })

  test('the mail server refuses one of the eight: it is shown, seven are asked still, and another address takes the place', async () => {
    const asked = await askEight()
    o.answers.set(at(4), new MailRefused('The mail server takes no email for them', '550'))
    await o.round()
    expect(await o.states(asked)).toEqual(['asked', 'asked', 'asked', 'not_delivered', 'asked', 'asked', 'asked', 'asked'])
    expect(await troubles()).toEqual(['outside.not_delivered'])
    expect((await listed())[0]!.message).toContain('When too few are left who can still answer, people of the area are asked.')
    // seven are enough for three, so nobody here has to do it
    expect(await o.w.notices(asked.id)).toEqual([])
    const refused = (await o.rows(asked))[3]!
    expect(await add(asked, 'sam', { email: 'other@supplier.test', name: 'Supplier 4', insteadOf: refused.id })).toMatchObject({ kind: 'done' })
    await o.round()
    expect(o.sentTo('other@supplier.test')).toHaveLength(1)
    const rows = await o.rows(asked)
    expect(rows).toHaveLength(9)
    expect(rows[8]).toMatchObject({ state: 'asked', insteadOf: refused.id, addedBy: 'sam', given: { email: 'other@supplier.test' } })
    expect((await events(asked, 'outside.asked')).at(-1)).toMatchObject({ actor: { kind: 'person', id: 'sam' }, details: { insteadOf: refused.id, by: 'sam', address: 'other@supplier.test' } })
    for (const one of [1, 2]) await says(one, 'yes')
    await says(9, 'yes', 'other@supplier.test')
    expect(told().outside!.answers.at(-1)).toMatchObject({ name: 'Supplier 4', yes: true })
    // a second one for the same place is not possible
    expect(await add(asked, 'sam', { email: 'third@supplier.test', insteadOf: refused.id })).toEqual({ kind: 'late' })
  })

  test('when those who are left are too few, people of the area are asked, and one more person makes them enough again', async () => {
    const asked = await o.question(asks(suppliers(3), { enough: 3, yes: YES, endMs: 5 * DAY }), { people: long(20) })
    o.answers.set(at(3), new MailRefused('The mail server takes no email for them', '550'))
    await o.round()
    expect(await o.w.notices(asked.id)).toEqual(['asked sam'])
    expect((await o.rows(asked)).every(({ canSettle }) => !canSettle)).toBe(true)
    expect(await add(asked, 'sam')).toMatchObject({ kind: 'done' })
    expect((await o.rows(asked)).every(({ canSettle }) => canSettle)).toBe(true)
    await o.round()
    for (const one of [1, 2]) await says(one, 'yes')
    await says(4, 'yes', 'new@supplier.test')
    expect(told().outside!.reached).toBe(true)
  })
})

describe('one more person', () => {
  test('gets the words of the package in their language, and the rules of the area hold', async () => {
    const asked = await o.question(asks([...suppliers(2), supplier(3, { language: 'de', subject: 'Stimmt dieser Preis?' })], { enough: 3, yes: YES }), { people: long(20) })
    await o.round()
    expect(await add(asked, 'sam', { email: 'x@elsewhere.test' })).toEqual({ kind: 'not_asked', why: 'domain' })
    expect(await add(asked, 'sam', { email: 'no address' })).toEqual({ kind: 'not_asked', why: 'address' })
    expect(await add(asked, 'sam', { email: at(2).toUpperCase() })).toEqual({ kind: 'not_asked', why: 'twice' })
    expect(await add(asked, 'sam', { name: 'A\u0000B' })).toMatchObject({ kind: 'refused', problem: { code: 'bad_character' } })
    expect(await add(asked, 'sam', { group: 'Quality' })).toMatchObject({ kind: 'refused', problem: { code: 'unknown_group' } })
    expect(await o.rows(asked)).toHaveLength(3)
    expect(await add(asked, 'sam', { language: 'de' })).toMatchObject({ kind: 'done' })
    await o.round()
    expect(o.sentTo('new@supplier.test')[0]).toMatchObject({ subject: 'Stimmt dieser Preis?' })
    expect(o.sentTo('new@supplier.test')[0]!.text).toStartWith('Guten Tag New Supplier')
  })

  test('nobody is asked twice when two press at the same moment', async () => {
    const asked = await askEight()
    const both = await Promise.all([add(asked, 'sam'), add(asked, 'sam')])
    expect(both.map(({ kind }) => kind).toSorted()).toEqual(['done', 'late'])
    expect(await o.rows(asked)).toHaveLength(9)
  })

  test('twenty people, and not one more', async () => {
    const asked = await o.question(asks(suppliers(19), { enough: 3, yes: YES }), { people: long(20) })
    expect(await add(asked, 'sam')).toMatchObject({ kind: 'done' })
    expect(await add(asked, 'sam', { email: 'one-more@supplier.test' })).toEqual({ kind: 'many' })
    // another address for one of them is no more person
    expect(await add(asked, 'sam', { email: 'one-more@supplier.test', insteadOf: (await o.rows(asked))[0]!.id })).toMatchObject({ kind: 'done' })
    expect((await o.states(asked))[0]).toBe('taken_back')
  })

  test('with one of each group they need one of the groups', async () => {
    const asked = await o.question(asks([supplier(1, { group: 'Purchasing' }), supplier(2, { group: 'Quality' })], { enough: 'each_group', yes: YES }), { people: long(20) })
    await o.round()
    expect(await add(asked, 'sam')).toMatchObject({ kind: 'refused', problem: { code: 'unknown_group' } })
    expect(await add(asked, 'sam', { group: 'Sales' })).toMatchObject({ kind: 'refused', problem: { code: 'unknown_group' } })
    await says(1, 'yes')
    // this group has said yes, so nobody of it is needed any more
    expect(await add(asked, 'sam', { group: 'Purchasing' })).toEqual({ kind: 'late' })
    expect(await add(asked, 'sam', { group: 'Quality' })).toMatchObject({ kind: 'done' })
    await o.round()
    await says(3, 'yes', 'new@supplier.test')
    expect(told().outside!.answers.map(({ group, yes }) => [group, yes])).toEqual([['Purchasing', true], ['Quality', true]])
  })

  test('whoever adds somebody to an approval cannot decide it, and whoever cannot decide it adds nobody', async () => {
    const asked = await o.approval(asks(suppliers(3), { enough: 3 }))
    await o.round()
    // Sam started the run, and Otto has no right to decide
    expect(await add(asked, 'sam')).toMatchObject({ kind: 'refused', problem: { code: 'own' } })
    expect(await add(asked, 'otto')).toMatchObject({ kind: 'refused', problem: { code: 'not_asked' } })
    expect(await add(asked, 'ada')).toMatchObject({ kind: 'done' })
    expect(await o.w.approvals.decide({ areaId: 'finance', approvalId: asked.id, person: 'ada', answer: 'yes', reason: null })).toMatchObject({ kind: 'refused', problem: { code: 'wanted' } })
    expect(await add(asked, 'ada', { email: 'one-more@supplier.test' })).toMatchObject({ kind: 'refused', problem: { code: 'wanted' } })
    expect(await o.w.approvals.decide({ areaId: 'finance', approvalId: asked.id, person: 'ben', answer: 'yes', reason: null })).toMatchObject({ kind: 'taken', approval: { state: 'given' } })
  })

  test('who has said yes adds nobody, because both would be one voice', async () => {
    const asked = await o.approval(asks(suppliers(3), { enough: 3 }), { twoPeople: true, people: leads(4) })
    await o.w.approvals.decide({ areaId: 'finance', approvalId: asked.id, person: 'ada', answer: 'yes', reason: null })
    expect(await add(asked, 'ada')).toMatchObject({ kind: 'refused', problem: { code: 'said_before' } })
    expect(await add(asked, 'ben')).toMatchObject({ kind: 'done' })
  })

  test('after the end nobody is added, and nobody is reminded', async () => {
    const asked = await askEight()
    await o.round()
    for (const one of [1, 2, 3]) await says(one, 'yes')
    expect(await add(asked, 'sam')).toEqual({ kind: 'late' })
    expect(await o.desk.remindNow({ areaId: 'finance', about: 'question', id: asked.id })).toEqual({ kind: 'late' })
  })

  test('what the area hides is hidden here too, and the email arrives all the same', async () => {
    const policy = parseContentPolicy({ places: { input: { email: 'hide' }, to_system: { email: 'let_through' } } })
    const before = o.w.deps.content
    const asked = await askEight()
    o.w.deps.content = createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => policy })
    try {
      expect(await add(asked, 'sam')).toMatchObject({ kind: 'done' })
      expect((await o.rows(asked)).at(-1)!.given!.email).toMatch(/^\[email/)
      await o.round()
      expect(o.sentTo('new@supplier.test')).toHaveLength(1)
      expect(JSON.stringify(await o.w.events(asked.runId))).not.toContain('new@supplier.test')
      expect(await add(asked, 'sam')).toEqual({ kind: 'not_asked', why: 'twice' })
    } finally {
      o.w.deps.content = before
    }
  })

  test('a name that a rule of the area refuses is not taken, and nobody more is asked', async () => {
    const policy = parseContentPolicy({ places: { input: { iban: 'refuse' } } })
    const before = o.w.deps.content
    const asked = await askEight()
    o.w.deps.content = createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => policy })
    try {
      expect(await add(asked, 'sam', { name: 'Payee DE89 3704 0044 0532 0130 00' })).toMatchObject({ kind: 'refused', problem: { code: 'content_refused' } })
      expect(await o.rows(asked)).toHaveLength(8)
      expect(await add(asked, 'sam')).toMatchObject({ kind: 'done' })
    } finally {
      o.w.deps.content = before
    }
  })
})
