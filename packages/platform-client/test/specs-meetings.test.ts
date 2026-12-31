import { describe, expect, test } from 'bun:test'
import { AnswerMeetingQuestionBody, AskMeetingQuestionsBody, MEETING_LIMITS, MeetingCasesBody, MeetingPoint, MeetingPoints, ReadMeetingBody, SPECS_MEETINGS_ROUTES, SuggestMeetingPointsBody, UpdateMeetingPointBody } from '../src/index.ts'

const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`

const point = {
  id: id(1),
  kind: 'change',
  state: 'open',
  ticked: true,
  place: { type: 'page', documentId: id(2), kind: 'requirements', specSlug: 'basket-merge', name: null, title: 'Basket merge', folder: ['Checkout'], at: '1.2' },
  was: 'THE shop SHALL keep one line for it',
  text: 'THE shop SHALL keep one line with the higher number',
  short: 'Changes 1.2: the higher number is kept',
  notBefore: null,
  phase: null,
  who: null,
  quote: 'Then we keep the higher number.',
  second: 452,
  speaker: 'Jonas',
  droppedSecond: null,
  maySuggest: true,
  result: null,
  problem: null,
  doneBy: null,
  asked: null,
  why: null,
  isOutside: false,
  criteria: [],
  questions: [],
  cases: null,
}

describe('KNW-4: what a meeting decided', () => {
  test('the routes of a file, for a signed-in person: a program neither reads a meeting nor suggests from it', () => {
    expect(Object.values(SPECS_MEETINGS_ROUTES).map((r) => [r.id, r.method, r.path.replace('/api/v1/orgs/:orgId/spec-projects/:projectId/meetings/:fileId', ''), r.auth, r.scope])).toEqual([
      ['specs.meetings.get', 'GET', '', 'session', 'org'],
      ['specs.meetings.read', 'POST', '/read', 'session', 'org'],
      ['specs.meetings.update', 'PATCH', '/points/:pointId', 'session', 'org'],
      ['specs.meetings.suggest', 'POST', '/suggest', 'session', 'org'],
      ['specs.meetings.cases', 'POST', '/cases', 'session', 'org'],
      ['specs.meetings.answer', 'PATCH', '/questions/:questionId', 'session', 'org'],
      ['specs.meetings.ask', 'POST', '/ask', 'session', 'org'],
    ])
  })

  test('one press names its points: one to a hundred of them, and nothing that they should say', () => {
    const some = (n: number) => ({ points: Array.from({ length: n }, (_, i) => id(i)) })
    expect([0, 1, MEETING_LIMITS.suggest, MEETING_LIMITS.suggest + 1].map((n) => SuggestMeetingPointsBody.safeParse(some(n)).success)).toEqual([false, true, true, false])
    for (const body of [{}, { points: ['x'] }, { ...some(1), text: 'Something else' }]) expect([body, SuggestMeetingPointsBody.safeParse(body).success]).toEqual([body, false])
    expect(ReadMeetingBody.parse({})).toEqual({ again: false })
  })

  test('another place is a page, or a new one with a name in one line and at most six folders above it', () => {
    const at = (place: object) => UpdateMeetingPointBody.safeParse({ place }).success
    const folders = (n: number) => Array.from({ length: n }, (_, i) => `F${i}`)
    expect(UpdateMeetingPointBody.parse({ place: { type: 'new', title: '  Gift cards ', folder: ['Checkout'] } })).toEqual({ place: { type: 'new', title: 'Gift cards', folder: ['Checkout'] } })
    expect([at({ type: 'page', documentId: id(2) }), at({ type: 'new', title: 'A', folder: folders(6) }), at({ type: 'new', title: 'A'.repeat(120), folder: [] })]).toEqual([true, true, true])
    for (const wrong of [{ type: 'page', documentId: 'x' }, { type: 'new', title: ' ', folder: [] }, { type: 'new', title: 'A/B', folder: [] }, { type: 'new', title: 'A\nB', folder: [] }, { type: 'new', title: 'A', folder: folders(7) }, { type: 'new', title: 'A', folder: ['..\\x'] }, { type: 'new', title: 'A'.repeat(121), folder: [] }, { type: 'phase', phaseId: id(3), name: 'One' }]) expect([wrong, at(wrong)]).toEqual([wrong, false])
    expect([UpdateMeetingPointBody.safeParse({}).success, UpdateMeetingPointBody.safeParse({ ticked: false }).success, UpdateMeetingPointBody.safeParse({ ticked: false, text: 'x' }).success]).toEqual([false, true, false])
  })

  test('a point says what was said, where it goes and what became of it; nobody is named that the project does not name', () => {
    expect(MeetingPoint.parse(point)).toEqual(point as never)
    const other = [
      { kind: 'page', place: { type: 'new', title: 'Gift cards', folder: ['Checkout', 'Payment'], foldersThere: 1 }, was: null },
      { kind: 'page', place: { type: 'phase', phaseId: id(4), name: 'Phase 2' }, notBefore: 'February', phase: { id: id(4), name: 'Phase 2' }, text: '' },
      { kind: 'todo', place: null, who: 'Mia', second: null, speaker: null },
      { state: 'done', result: { type: 'work_item', id: id(5), key: 'SHOP-12', status: 'open' }, doneBy: { id: null, name: null } },
      { state: 'asked', maySuggest: false, asked: { who: { id: id(6), name: 'Eddie Editor' }, by: { id: id(7), name: 'Victor Viewer' } } },
    ]
    for (const part of other) expect([part, MeetingPoint.safeParse({ ...point, ...part }).success]).toEqual([part, true])
    for (const part of [{ kind: 'decision' }, { state: 'accepted' }, { short: 'x'.repeat(201) }, { second: -1 }, { problem: 'no' }, { place: { type: 'page', documentId: id(2) } }]) expect([part, MeetingPoint.safeParse({ ...point, ...part }).success]).toEqual([part, false])
  })

  test('nobody had it read yet: no reading and no points, and why it cannot be read', () => {
    const none = { fileId: id(9), reading: null, points: [], notReadable: 'no_text', mayTake: false, isRestricted: false, price: null, pages: [], mayAsk: false }
    expect(MeetingPoints.parse(none)).toEqual(none as never)
    expect(MeetingPoints.safeParse({ ...none, notReadable: 'secret' }).success).toBe(false)
    // what the press costs is said before it, as a range
    expect([{ lowUsd: 0.02, highUsd: 0.2 }, { lowUsd: -1, highUsd: 1 }, { highUsd: 1 }].map((price) => MeetingPoints.safeParse({ ...none, price }).success)).toEqual([true, false, false])
  })

  test('SOU-4: what a decision needs besides: a criterion rests on words with a second or on a question, and says where it goes', () => {
    const criterion = { id: id(10), kind: 'add', state: 'open', ticked: true, place: null, isOutside: false, was: null, text: 'IF both numbers are the same THEN THE shop SHALL keep it', case: 'limits', quote: 'Then we keep the higher number.', second: 452, speaker: 'Jonas', questionId: null, maySuggest: true, result: null, problem: null, doneBy: null, asked: null }
    const question = { id: id(11), case: 'limits', text: 'What happens above the stock?', answers: [{ answer: 'As many as there are', text: 'IF there are fewer THEN THE shop SHALL keep those' }], state: 'answered', answer: 'As many as there are', answeredBy: { id: id(6), name: 'Eddie Editor' }, answeredAt: '2026-12-30T10:00:00.000Z', setId: null }
    const whole = { ...point, criteria: [criterion, { ...criterion, id: id(12), second: null, questionId: question.id, place: point.place }], questions: [question], cases: { state: 'done', problem: null } }
    expect(MeetingPoint.parse(whole)).toEqual(whole as never)
    // an agent words its answer in the kinds of a statement only, and a stopped look says why
    for (const [is, part] of [
      [false, { criteria: [{ ...criterion, kind: 'page' }] }],
      [false, { criteria: Array.from({ length: MEETING_LIMITS.criteria + 1 }, () => criterion) }],
      [false, { questions: [{ ...question, state: 'closed' }] }],
      [false, { questions: [{ ...question, answers: Array.from({ length: 5 }, () => question.answers[0]) }] }],
      [true, { cases: { state: 'stopped', problem: { code: 'agent_not_ready', reason: 'no_connection' } } }],
      [false, { cases: { state: 'failed', problem: null } }],
    ] as const) expect([part, MeetingPoint.safeParse({ ...whole, ...part }).success]).toEqual([part, is])
  })

  test('SOU-4: an answer is one of those that stand there, own words in one line, skipped, or taken back', () => {
    const may = (body: unknown) => AnswerMeetingQuestionBody.safeParse(body).success
    for (const right of [{ answer: 'chosen', choice: 0 }, { answer: 'chosen', choice: 3 }, { answer: 'other', words: ' the head of finance ' }, { answer: 'other', words: '\u0645\u0631\u0629' }, { answer: 'skip' }, { answer: 'none' }]) expect([right, may(right)]).toEqual([right, true])
    for (const wrong of [{}, { answer: 'chosen' }, { answer: 'chosen', choice: 4 }, { answer: 'chosen', choice: 1.5 }, { answer: 'chosen', choice: '1' }, { answer: 'other' }, { answer: 'other', words: '  ' }, { answer: 'other', words: 'a\nb' }, { answer: 'other', words: 'x'.repeat(501) }, { answer: 'other', words: 'a\u202eb' }, { answer: 'skip', words: 'x' }, { answer: 'yes' }]) expect([wrong, may(wrong)]).toEqual([wrong, false])
    expect(AnswerMeetingQuestionBody.parse({ answer: 'other', words: ' the head of finance ' })).toEqual({ answer: 'other', words: 'the head of finance' })
  })

  test('SOU-4: which decisions an agent goes through, and which questions go to people', () => {
    const some = (n: number) => Array.from({ length: n }, (_, i) => id(i))
    expect([{}, { points: some(1) }, { points: [] }, { points: some(101) }, { points: ['x'] }, { all: true }].map((b) => MeetingCasesBody.safeParse(b).success)).toEqual([true, true, false, false, false, false])
    expect([{ questions: some(30) }, { questions: some(31) }, { questions: [] }, {}, { questions: [id(1), id(1)] }].map((b) => AskMeetingQuestionsBody.safeParse(b).success)).toEqual([true, false, false, false, false])
  })
})
