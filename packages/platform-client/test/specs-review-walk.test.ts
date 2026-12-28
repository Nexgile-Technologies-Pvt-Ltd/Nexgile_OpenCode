import { describe, expect, test } from 'bun:test'
import { AnswerReviewWalkBody, REVIEW_WALK_LIMITS, ReviewWalk, ReviewWalkQuestion, SPECS_REVIEW_WALK_ROUTES, StartReviewWalkBody, SuggestionSourceRef } from '../src/index.ts'

const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const AT = '2026-12-28T06:00:00.000Z'

describe('RVW-5: the findings, one question at a time', () => {
  test('the routes are of a document and of a signed-in person', () => {
    const path = '/api/v1/orgs/:orgId/documents/:documentId/review-walk'
    expect(Object.values(SPECS_REVIEW_WALK_ROUTES).map((r) => [r.method, r.path, r.auth, r.scope])).toEqual([
      ['GET', path, 'session', 'org'],
      ['POST', path, 'session', 'org'],
      ['POST', `${path}/answer`, 'session', 'org'],
      ['POST', `${path}/skip`, 'session', 'org'],
      ['POST', `${path}/ask`, 'session', 'org'],
    ])
  })

  test('starting has what is missing written, unless said otherwise', () => {
    expect(StartReviewWalkBody.parse({})).toEqual({ again: false, write: 'missing' })
    expect(StartReviewWalkBody.safeParse({ write: 'all' }).success).toBe(false)
  })

  test('an answer is one of the agent, by the question that was seen, or own words; never both, and never a deletion in own words', () => {
    const answer = { madeAt: AT, n: 1 }
    const own = { text: ' One day. ', change: 'insert' }
    expect(AnswerReviewWalkBody.parse({ threadId: id(1), answer })).toEqual({ threadId: id(1), answer, accept: false })
    expect(AnswerReviewWalkBody.parse({ threadId: id(1), own, accept: true }).own).toEqual({ text: 'One day.', change: 'insert' })
    const wrong = [{}, { answer, own }, { answer: { n: 1 } }, { answer: { madeAt: AT, n: REVIEW_WALK_LIMITS.answers } }, { own: { ...own, text: ' ' } }, { own: { ...own, change: 'delete' } }, { own: { ...own, text: 'x'.repeat(REVIEW_WALK_LIMITS.ownChars + 1) } }]
    for (const body of wrong) expect([body, AnswerReviewWalkBody.safeParse({ threadId: id(1), ...body }).success]).toEqual([body, false])
  })

  test('a walk with a question, and one that nobody started', () => {
    const answers = [
      { title: 'It stays', pro: 'people asked for it', con: '', side: 'here', change: 'replace', text: 'stays, greyed out', settles: [id(2)] },
      { title: 'It goes', pro: '', con: 'it is lost', side: 'there', change: 'delete', text: '', settles: [] },
    ]
    const question = { madeAt: AT, question: 'What happens to it?', why: '', answers, recommended: 0, anchor: { type: 'document' } }
    expect(ReviewWalkQuestion.parse(question)).toEqual(question as never)
    expect(ReviewWalkQuestion.safeParse({ ...question, recommended: 3 }).success).toBe(false)
    const step = { threadId: id(1), state: 'open', by: null, suggestionId: null, because: null, asked: { id: null, name: null, hasAnswered: true }, question }
    const writing = { state: 'writing', jobId: id(9), startedAt: AT, left: 1, problem: null }
    expect(ReviewWalk.safeParse({ id: id(8), startedAt: AT, startedBy: { id: id(7), name: 'Olivia' }, steps: [step], others: 0, writing }).success).toBe(true)
    expect(ReviewWalk.safeParse({ id: null, startedAt: null, startedBy: null, steps: [], others: 7, writing: { state: 'none', jobId: null, startedAt: null, left: 0, problem: null } }).success).toBe(true)
    expect(ReviewWalk.safeParse({ id: null, startedAt: null, startedBy: null, steps: [{ ...step, state: 'lost' }], others: 0, writing }).success).toBe(false)
  })

  test('the suggestion of an answer says what it answers, which answer was taken and what spoke for it', () => {
    expect(SuggestionSourceRef.parse({ offer: 'here', answerTo: 'What happens to it?', answer: 'It stays', because: 'people asked for it' })).toBeDefined()
    expect(SuggestionSourceRef.safeParse({ answerTo: 'x'.repeat(201) }).success).toBe(false)
  })
})
