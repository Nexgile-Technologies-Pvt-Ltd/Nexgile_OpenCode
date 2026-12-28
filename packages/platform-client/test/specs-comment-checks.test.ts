import { describe, expect, test } from 'bun:test'
import { AskAboutCommentsBody, COMMENT_LIMITS, CommentCheck, SPECS_COMMENT_CHECK_ROUTES, SpecComment, ThreadAsked } from '../src/index.ts'

const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const AT = '2026-12-28T06:00:00.000Z'

describe('RVW-6: is this comment right?', () => {
  test('one route, of a document and of a signed-in person; it starts work and does not wait for it', () => {
    expect(Object.values(SPECS_COMMENT_CHECK_ROUTES).map((r) => [r.method, r.path, r.auth, r.scope, r.status])).toEqual([['POST', '/api/v1/orgs/:orgId/documents/:documentId/comment-threads/ask-agent', 'session', 'org', 202]])
  })

  test('without a choice all comments, or one to twenty of them, and nothing else', () => {
    expect(AskAboutCommentsBody.parse({})).toEqual({})
    const some = (n: number) => ({ threadIds: Array.from({ length: n }, (_, i) => id(i)) })
    expect([0, 1, COMMENT_LIMITS.asksAtOnce, COMMENT_LIMITS.asksAtOnce + 1].map((n) => AskAboutCommentsBody.safeParse(some(n)).success)).toEqual([false, true, true, false])
    for (const body of [{ threadIds: ['x'] }, { instruction: 'Resolve it.' }]) expect([body, AskAboutCommentsBody.safeParse(body).success]).toEqual([body, false])
  })

  test('an answer is one of three words with the places it read; a place that the reader may not open has no name', () => {
    const hidden = { readable: false, type: 'document' }
    const check = { verdict: 'cannot_tell', read: [hidden], mightKnow: { userId: id(1), name: 'Chen Wei' } }
    expect(CommentCheck.parse(check)).toEqual(check as never)
    const wrong = [{ verdict: 'maybe' }, { read: Array.from({ length: COMMENT_LIMITS.checkPlaces + 1 }, () => hidden) }, { read: [{ ...hidden, name: 'Prices' }] }, { mightKnow: { userId: id(1) } }]
    for (const part of wrong) expect([part, CommentCheck.safeParse({ ...check, ...part }).success]).toEqual([part, false])
  })

  test('an ordinary comment has none, and a thread that nobody asked about says nothing', () => {
    const comment = { id: id(2), threadId: id(3), authorUserId: id(1), authorName: 'Ana', source: 'person', sourceRef: {}, body: 'x', mentions: [], editedAt: null, deletedAt: null, createdAt: AT, attachments: [] }
    expect(SpecComment.parse(comment)).toEqual(comment as never)
    const asked = { state: 'failed', by: null, byName: null, at: AT, problem: { code: 'no_answer', reason: null } }
    expect(ThreadAsked.parse(asked)).toEqual(asked as never)
    expect(ThreadAsked.safeParse({ ...asked, state: 'done' }).success).toBe(false)
  })
})
