/**
 * SCP-6 in the web app, rendered with `react-dom/server` and the real English strings: the sets of a project, the form of
 * one, the answers side by side with what became of them, and what somebody who was asked reads at the end. The dialogs
 * and the requests run in the browser (`e2e/specs/specs-question-sets.e2e.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { MergedQuestion, MyQuestionSet, QuestionSet, QuestionSetSummary, type PersonsAnswer } from '@nexgile/platform-client'
import { setupI18n } from '@nexgile/shared/i18n'
import { en, render, textOf } from '../../__tests__/fixtures'
import { QuestionAnswers } from '../AnswersPage'
import { Overview } from '../AnswerSheet'
import { emptyForm, faultsOf, formOf, type SettleAction } from '../model'
import { SentSet } from '../SentSet'
import { SetFields } from '../SetFields'
import { SetRows } from '../SetRows'

// the days that tell two of one name apart are written with the texts of the app
setupI18n()

const ID = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const AT = '2026-12-23T09:00:00.000Z'
const PLACE = { orgSlug: 'acme', projectKey: 'WINE' }
const EVIL = '<img src=x onerror=alert(1)>'
const noop = () => {}
const client = { call: () => new Promise(() => {}) } as never

const summary = (n: number, over: Partial<QuestionSetSummary> = {}): QuestionSetSummary =>
  QuestionSetSummary.parse({ id: ID(n), state: 'draft', title: `Set ${n}`, forRole: null, dueOn: null, questions: 2, people: 1, done: 0, answers: 0, asked: 0, gaps: [], createdByName: 'Eddie', sentByName: null, sentAt: null, closed: null, updatedAt: AT, ...over })
const person = (n: number, over: Partial<QuestionSet['asks'][number]> = {}): QuestionSet['asks'][number] => ({ id: ID(n), userId: ID(100 + n), name: `Person ${n}`, email: null, outside: false, state: 'waiting', questions: 2, answered: 0, passedByName: null, lastAnswerAt: null, remindedAt: null, ...over })
const SENT: Partial<QuestionSetSummary> = { state: 'open', sentAt: AT, sentByName: 'Lena Lead', dueOn: '2027-01-12' }
const set = (over: Partial<QuestionSet> = {}): QuestionSet =>
  QuestionSet.parse({
    ...summary(1), intro: 'Hello', passed: [],
    items: [
      { id: ID(11), kind: 'choice', text: 'How long may an order be changed?', help: null, options: ['Until it is sent', 'Never'], unit: null, becomes: null, document: null, openPoint: 4 },
      { id: ID(12), kind: 'number', text: 'After how many days?', help: 'Working days', options: [], unit: 'days', becomes: null, document: null, openPoint: null },
    ],
    asks: [person(1)],
    ...over,
  })
const around = { items: [], outside: 'yes' as const, toSettle: 0, documents: [{ id: ID(30), title: 'Orders', specSlug: 'orders' }] }

describe('the list', () => {
  const lists = (items: QuestionSetSummary[], chosen: string[] = []) => render(<SetRows items={items} at={PLACE} chosen={new Set(chosen)} onChosen={noop} onSend={noop} onAction={noop} />)

  test('two sets of one title are told apart in the row and in what can be done with it', () => {
    const title = 'Returns, for the warehouse'
    const html = lists([summary(1, { title, updatedAt: '2026-12-01T10:00:00.000Z' }), summary(2, { title, updatedAt: '2026-12-20T10:00:00.000Z' }), summary(3, { title: 'Payments' })])
    for (const name of [`${title} (changed Dec 1, 2026)`, `${title} (changed Dec 20, 2026)`, 'Payments']) {
      expect(textOf(html)).toContain(name)
      expect(html).toContain(`aria-label="${en('specs.rows.choose', { name })}"`)
    }
  })

  test('#2544: in a project that can only be read each set opens, with its answers, and nothing can be done with it', () => {
    const items = [summary(1, { gaps: ['no_people', 'no_date'], people: 0 }), summary(2), summary(3, { ...SENT, people: 8, done: 3 }), summary(4, { ...SENT, state: 'closed', closed: { at: AT, early: false } })]
    const html = render(<SetRows items={items} at={PLACE} readOnly chosen={new Set([ID(1)])} onChosen={noop} onSend={noop} onAction={noop} />)
    expect([...html.matchAll(/data-set-part="(\w+)"/g)].map((m) => m[1])).toEqual(['unsent', 'open', 'closed'])
    for (const n of [1, 2, 3, 4]) expect(html).toContain(`href="/o/acme/specs/WINE/question-sets/${ID(n)}"`)
    for (const gone of ['type="checkbox"', 'data-sets-send', 'data-set-choose-all']) expect(html).not.toContain(gone)
    const text = textOf(html)
    for (const gone of ['Nobody is chosen to answer.', en('specs.questionSets.list.open')]) expect(text).not.toContain(gone)
  })

  test('three parts; only sets that are not sent can be chosen, and what they lack is said', () => {
    const html = lists([summary(1, { gaps: ['no_people', 'no_date'], people: 0 }), summary(2, { state: 'proposed', forRole: 'Dispatch' }), summary(3, { ...SENT, people: 8, done: 3 }), summary(4, { ...SENT, state: 'closed', closed: { at: AT, early: false } })])
    expect([...html.matchAll(/data-set-part="(\w+)"/g)].map((m) => m[1])).toEqual(['unsent', 'open', 'closed'])
    for (const [n, may] of [[1, true], [2, true], [3, false], [4, false]] as const) expect([n, html.includes(`aria-label="${en('specs.rows.choose', { name: summary(n).title })}"`)]).toEqual([n, may])
    const text = textOf(html)
    expect(text).toContain('Nobody is chosen to answer.')
    // the day can be given with sending, so its lack stops nothing
    expect(text).not.toContain('There is no last day.')
    expect(text).toContain('Dispatch · 2 questions · 1 person')
    expect(text).toContain('2 questions · 3 of 8 people finished Until Jan 12, 2027')
    expect(text).toContain('The last day was Jan 12, 2027')
    // closed by hand, the last day may still be to come
    const early = textOf(lists([summary(5, { ...SENT, state: 'closed', closed: { at: '2026-12-24T09:00:00.000Z', early: true } })]))
    expect(early).toContain('Closed on Dec 24, 2026')
    expect(early).not.toContain('Jan 12, 2027')
    expect(html).toContain(`href="/o/acme/specs/WINE/question-sets/${ID(3)}"`)
  })

  test('the button counts what is chosen and is not there for none; one set needs no "Choose all"', () => {
    expect(lists([summary(1), summary(2)])).not.toContain('data-sets-send')
    expect(textOf(lists([summary(1), summary(2)], [ID(1), ID(2)]))).toContain('Send 2 sets')
    // somebody sent it meanwhile: it is not counted
    expect(textOf(lists([summary(1), summary(2, SENT)], [ID(1), ID(2)]))).toContain('Send 1 set')
    expect(lists([summary(1)])).not.toContain('data-set-choose-all')
  })

  test('a title is text', () => {
    expect(lists([summary(1, { title: EVIL }), summary(2, { ...SENT, title: EVIL, forRole: EVIL })])).not.toContain('<img')
  })
})

describe('the form', () => {
  const fields = (over: Partial<Parameters<typeof SetFields>[0]> = {}) => render(<SetFields form={formOf(set())} faults={{ questions: new Map() }} busy={false} at={PLACE} people={{ status: 'ready', value: { people: [], truncated: false } }} around={around} onChange={noop} {...over} />)

  test('each question has its own fields: options for a choice, a unit for a number, the open point it came from', () => {
    const html = fields()
    expect(html.match(/data-question=/g)).toHaveLength(2)
    expect(html.match(/data-question-field="options"/g)).toHaveLength(1)
    expect(html.match(/data-question-field="unit"/g)).toHaveLength(1)
    expect(html).toContain('href="/o/acme/specs/WINE/open-points/OP-4"')
    expect(textOf(html)).toContain('Person 1')
    // the first cannot go up, the last not down
    expect(html.match(/<button[^>]*disabled=""[^>]*data-question-(up|down)/g)).toHaveLength(2)
  })

  test('somebody outside the organisation can be asked only by who may invite guests; else it says why not', () => {
    expect(fields()).toContain('data-set-email')
    for (const [outside, words] of [['not_you', 'specs.questionSets.people.notYou'], ['off', 'specs.questionSets.people.off']] as const) {
      const html = fields({ around: { ...around, outside } })
      expect(html).not.toContain('data-set-email')
      expect(textOf(html)).toContain(en(words))
    }
  })

  test('what is wrong stands at its field, and the field says that it is wrong', () => {
    const form = emptyForm({ questions: [{ key: 'a', kind: 'choice', text: '', help: 'x', options: '', unit: '', becomes: '', documentId: '', openPoint: null }] })
    const html = fields({ form, faults: faultsOf(form, Date.parse(AT)) })
    expect(html.match(/aria-invalid="true"/g)).toHaveLength(3)
    for (const key of ['titleMissing', 'textMissing', 'optionsFew']) expect(textOf(html)).toContain(en(`specs.questionSets.form.${key}`))
  })
})

describe('a set that was sent', () => {
  const sent = (over: Partial<QuestionSet> = {}) => render(<SentSet set={set({ ...SENT, asked: 8, answers: 3, ...over })} me={ID(102)} around={around} at={PLACE} orgId={ID(80)} projectId={ID(81)} client={client} onSet={noop} onSaid={noop} onStale={noop} />)

  test('each person with how far they are; who is done or gone is not reminded', () => {
    const html = sent({
      asks: [
        person(1), person(2, { state: 'started', answered: 1, remindedAt: '2026-12-01T09:00:00.000Z' }), person(3, { state: 'done', answered: 2 }), person(4, { state: 'gone', answered: 1 }),
        person(5, { userId: null, name: null, email: 'dana@client.test', outside: true, state: 'invited', passedByName: 'Person 1' }), person(6, { remindedAt: new Date().toISOString() }),
      ],
    })
    const row = (n: number) => html.split('<tr ').find((r) => r.includes(n === 5 ? 'data-asked="dana@client.test"' : `data-asked="${ID(100 + n)}"`))!
    expect([1, 2, 3, 4, 5, 6].map((n) => [row(n).includes('data-asked-remind'), row(n).includes('data-asked-remove')])).toEqual([[true, true], [true, true], [false, true], [false, false], [true, true], [false, true]])
    expect(textOf(row(2))).toContain('1 of 2')
    // whoever sent them can be among those who are asked: nobody writes to them, so their way there is here
    expect(html.match(/data-set-mine/g)).toHaveLength(1)
    expect(row(2)).toContain(`href="/answer/acme/${ID(1)}"`)
    expect(textOf(row(2))).toContain('Reminded on Dec 1, 2026')
    expect(textOf(row(5))).toContain('Has not opened the link')
    expect(textOf(row(5))).toContain('Person 1 named this person.')
    expect(textOf(html)).toContain('3 of 8 answers are in')
    // one of them is chosen, not all
    expect(textOf(html)).toContain('Until it is sent or Never')
  })

  test('a question somebody gave back is named with who would know, and can be asked of somebody', () => {
    const html = sent({ passed: [{ questionId: ID(12), personId: ID(1), who: EVIL, note: 'Ask on Mondays' }] })
    expect(html).not.toContain('<img')
    expect(textOf(html)).toContain('Person 1 says that this person knows:')
    expect(textOf(html)).toContain('Ask on Mondays')
    expect(html).toContain(`data-passed-ask="${ID(12)}"`)
  })

  test('a closed one is read, copied, or opened again; nobody is reminded, added or taken out', () => {
    const html = sent({ state: 'closed', closed: { at: AT, early: true }, passed: [{ questionId: ID(12), personId: ID(1), who: null, note: null }] })
    for (const gone of ['data-asked-remind', 'data-asked-remove', 'data-ask-somebody', 'data-set-close=""', 'data-passed-ask']) expect(html).not.toContain(gone)
    expect(textOf(html)).toContain('Open again')
    expect(textOf(html)).toContain('before the last day')
    expect(html).toContain(`href="/o/acme/specs/WINE/question-sets/new?copy=${ID(1)}"`)
    expect(html).toContain(`href="/o/acme/specs/WINE/question-sets/answers?set=${ID(1)}"`)
  })
})

describe('#2544: a set in a project that can only be read', () => {
  const read = (over: Partial<QuestionSet> = {}) => render(<SentSet readOnly set={set({ ...SENT, asked: 8, answers: 3, ...over })} me={ID(102)} around={around} at={PLACE} orgId={ID(80)} projectId={ID(81)} client={client} onSet={noop} onSaid={noop} onStale={noop} />)

  test('says who answered how much and what was asked, and offers nothing that changes it', () => {
    for (const state of ['open', 'closed'] as const) {
      const html = read({ state, closed: state === 'closed' ? { at: AT, early: false } : null, asks: [person(1), person(2)], passed: [{ questionId: ID(12), personId: ID(1), who: 'Omar', note: null }] })
      expect(html).not.toContain('<button')
      expect(html).not.toContain('?copy=')
      expect(html).not.toContain('data-set-mine')
      expect(html).toContain(`href="/o/acme/specs/WINE/question-sets/answers?set=${ID(1)}"`)
      for (const words of ['3 of 8 answers are in', 'Person 1', 'Omar', 'After how many days?']) expect(textOf(html)).toContain(words)
    }
  })

  test('one that was never sent is read too: whom it was for and what it asks, without answers', () => {
    const html = read({ state: 'draft', sentAt: null, sentByName: null, asked: 0, answers: 0, asks: [person(1, { state: 'not_asked' })] })
    expect(html).not.toContain('<button')
    expect(html).not.toContain('question-sets/answers')
    expect(html).not.toContain('role="progressbar"')
    for (const words of ['Draft', 'Person 1', 'Not asked yet', 'After how many days?']) expect(textOf(html)).toContain(words)
    expect(textOf(read({ state: 'draft', sentAt: null, asks: [], items: [] }))).toMatch(/Nobody is chosen to answer\..*There are no questions in it\./)
  })
})

describe('the answers side by side', () => {
  const a = (n: number, over: Partial<PersonsAnswer> = {}): PersonsAnswer => ({ askId: ID(n), setId: ID(1), personName: `Person ${n}`, email: null, outside: false, role: null, state: 'answered', given: { chosen: [0], other: null, number: null, words: null }, group: 1, note: null, who: null, at: AT, ...over })
  const question = (over: Partial<MergedQuestion> = {}): MergedQuestion =>
    MergedQuestion.parse({ key: 'a'.repeat(64), kind: 'choice', text: 'How long may an order be changed?', options: ['Until it is sent', 'For 24 hours'], unit: null, becomes: null, document: null, openPoint: null, sets: [{ id: ID(1), title: 'Dispatch', open: true }], answers: [a(1)], verdict: 'same', answersKey: 'b'.repeat(64), outcome: null, toSettle: true, ...over })
  const view = (over: Partial<MergedQuestion> = {}, more: Partial<Parameters<typeof QuestionAnswers>[0]> = {}) => render(<QuestionAnswers question={question(over)} at={PLACE} documents={around.documents} points busy={false} problem={null} onAction={(_: SettleAction) => {}} {...more} />)
  const actions = (html: string) => [...html.matchAll(/data-settle="(\w+)"/g)].map((m) => m[1])

  test('two people who differ stand beside each other with their roles, and an open point fits best', () => {
    const html = view({ verdict: 'differ', answers: [a(1, { role: 'Dispatch' }), a(2, { role: 'Sales', given: { chosen: [1], other: null, number: null, words: null }, group: 2, note: EVIL })] })
    expect(html.match(/data-answer-group=/g)).toHaveLength(2)
    expect(textOf(html)).toMatch(/Until it is sent.*Person 1.*\(Dispatch\).*For 24 hours.*Person 2.*\(Sales\)/)
    expect(html).not.toContain('<img')
    expect(actions(html)).toEqual(['open_point', 'requirement', 'settled'])
    expect(actions(view({ verdict: 'differ', answers: [a(1), a(2, { group: 2 })] }, { points: false }))).toEqual(['requirement', 'settled'])
  })

  test('what somebody said before they were asked again stands by itself, never under the answer of now', () => {
    const html = view({ verdict: 'same', answers: [a(1), a(2), a(3, { setId: ID(2), personName: 'Person 1', given: { chosen: [1], other: null, number: null, words: null }, group: null, note: 'Not on Mondays' })] })
    expect(html).toContain('data-answer-groups="1"')
    const text = textOf(html)
    expect(text).toMatch(/Everybody agrees.*Until it is sent.*Person 1.*Person 2.*Earlier answers of people who answered again \(1\).*For 24 hours.*Person 1.*Not on Mondays/)
    expect(actions(html)).toEqual(['requirement', 'settled'])
  })

  test('#2544: in a project that can only be read they stand there, and nobody decides what becomes of them', () => {
    const over: Partial<MergedQuestion> = { verdict: 'differ', answers: [a(1), a(2, { given: { chosen: [1], other: null, number: null, words: null }, group: 2 })] }
    const html = view(over, { readOnly: true })
    expect(actions(html)).toEqual([])
    expect(html.match(/data-answer-group=/g)).toHaveLength(2)
  })

  test('who gave no answer is named with the reason', () => {
    const none = { given: null, group: null, at: null }
    const text = textOf(view({ verdict: 'waiting', toSettle: false, answers: [a(1), a(2, { ...none, state: 'waiting' }), a(3, { ...none, state: 'waiting', personName: null, email: 'dana@client.test', outside: true }), a(4, { ...none, state: 'unknown', note: 'Ask legal' }), a(5, { ...none, state: 'passed', who: 'Omar' })] }))
    expect(text).toContain('No answer yet: Person 2 and dana@client.test')
    expect(text).toContain('Do not know: Person 4')
    expect(text).toContain('Person 4: Ask legal')
    expect(text).toContain('Person 5 says that this person knows: Omar')
  })

  test('nobody knows: it is offered as an assumption', () => {
    const html = view({ verdict: 'nobody', answers: [a(1, { given: null, group: null, state: 'unknown' })] })
    expect(textOf(html)).toContain('Make an assumption')
    expect(actions(html)).toEqual(['open_point', 'settled'])
  })

  test('what became of it, with the way there, and that somebody answered after it', () => {
    const outcome = (over: Partial<NonNullable<MergedQuestion['outcome']>>): NonNullable<MergedQuestion['outcome']> => ({ kind: 'settled', at: AT, byName: 'Eddie', note: null, openPoint: null, suggestion: null, changedSince: false, ...over })
    const point = view({ verdict: 'differ', toSettle: false, outcome: outcome({ kind: 'open_point', byName: null, openPoint: { number: 7, state: 'open' } }) })
    expect(point).toContain('href="/o/acme/specs/WINE/open-points/OP-7"')
    expect(textOf(point)).toContain('The answers differ, so an open point was made:')
    // the question was asked for this open point, so none was made
    const same = view({ verdict: 'differ', openPoint: 7, toSettle: false, outcome: outcome({ kind: 'open_point', byName: null, openPoint: { number: 7, state: 'open' } }) })
    expect(textOf(same)).toContain('The answers differ. They are in the open point that the question is about:')
    expect(actions(point)).toEqual([])
    const suggested = view({ toSettle: false, outcome: outcome({ kind: 'requirement', suggestion: { id: ID(40), status: 'pending', documentId: ID(30) } }) })
    expect(suggested).toContain('href="/o/acme/specs/WINE/s/orders/requirements"')
    // the document is gone: nothing leads there
    expect(view({ toSettle: false, outcome: outcome({ kind: 'requirement', suggestion: { id: ID(40), status: 'pending', documentId: ID(31) } }) })).not.toContain('data-answers-document')
    const newer = view({ outcome: outcome({ note: EVIL, changedSince: true }) })
    expect(newer).not.toContain('<img')
    expect(textOf(newer)).toContain('Somebody answered or changed an answer after that.')
    expect(actions(newer)).toEqual(['requirement', 'settled'])
  })
})

describe('what somebody who was asked reads at the end', () => {
  const none = { given: null, note: null, who: null }
  const q = (n: number, over: Partial<MyQuestionSet['items'][number]>): MyQuestionSet['items'][number] => ({ askId: ID(n), kind: 'choice', text: `Question ${n}`, help: null, options: ['One', 'Two'], unit: null, state: 'waiting', ...none, ...over })
  const mine = (items: MyQuestionSet['items'], open = true) => render(<Overview set={MyQuestionSet.parse({ id: ID(1), title: 'T', intro: null, dueOn: '2027-01-12', open, askedByName: 'Lena', items })} until="Jan 12, 2027" onChange={noop} />)

  test('every answer in words, with the way to change it, and how many questions still wait', () => {
    const html = mine([
      q(1, { state: 'answered', given: { chosen: [1], other: EVIL, number: null, words: null }, note: 'Not in May' }), q(2, { kind: 'number', options: [], unit: 'days', state: 'answered', given: { chosen: [], other: null, number: 1500.5, words: null } }),
      q(3, { state: 'unknown' }), q(4, { state: 'passed', who: 'Omar' }), q(5, {}),
    ])
    expect(html).not.toContain('<img')
    const text = textOf(html)
    for (const words of ['Two and', 'Not in May', '1,500.5 days', 'I do not know', 'You named somebody else: Omar', 'No answer yet', '1 question still waits for you.']) expect(text).toContain(words)
    expect(html.match(/data-answer-change=/g)).toHaveLength(5)
    expect(html).toContain('data-answer-go-on')
  })

  test('all answered: thanks and until when they can be changed; closed: to read only', () => {
    const done = mine([q(1, { state: 'unknown' })])
    expect(textOf(done)).toContain('Thank you, everything is answered')
    expect(textOf(done)).toContain('You can change your answers until Jan 12, 2027.')
    expect(done).not.toContain('data-answer-go-on')
    const closed = mine([q(1, {}), q(2, { state: 'unknown' })], false)
    for (const gone of ['data-answer-change', 'data-answer-go-on', 'Thank you']) expect(closed).not.toContain(gone)
  })
})
