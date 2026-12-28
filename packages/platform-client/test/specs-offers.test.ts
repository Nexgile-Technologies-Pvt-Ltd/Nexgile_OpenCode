import { describe, expect, test } from 'bun:test'
import { CommentSuggestion, OFFER_REASONS, OFFERS_AT_ONCE, SPECS_OFFER_ROUTES, TakeBackBody, TakenOffers, TakeOffersBody, UpdateMeBody } from '../src/index.ts'

const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`

describe('RVW-4: taking the change that a finding offers', () => {
  test('both routes are of a document, of a signed-in person, and take a list', () => {
    expect(Object.values(SPECS_OFFER_ROUTES).map((r) => [r.method, r.path, r.auth, r.scope])).toEqual([
      ['POST', '/api/v1/orgs/:orgId/documents/:documentId/comment-threads/take-offers', 'session', 'org'],
      ['POST', '/api/v1/orgs/:orgId/documents/:documentId/comment-threads/take-back', 'session', 'org'],
    ])
  })

  test('what is asked: its own passage and a suggestion, unless said otherwise; the texts that the person saw go with the findings', () => {
    expect(TakeOffersBody.parse({ threadIds: [id(1)] })).toEqual({ threadIds: [id(1)], side: 'here', accept: false })
    expect(TakeOffersBody.safeParse({ threadIds: [id(1), id(2)], texts: ['a', ''], side: 'there', accept: true }).success).toBe(true)
    const wrong = [{}, { threadIds: [] }, { threadIds: Array.from({ length: OFFERS_AT_ONCE + 1 }, (_, i) => id(i)) }, { threadIds: ['1'] }, { threadIds: [id(1)], texts: [] }, { threadIds: [id(1)], texts: ['a', 'b'] }, { threadIds: [id(1)], texts: ['x'.repeat(4001)] }, { threadIds: [id(1)], side: 'both' }, { threadIds: [id(1)], accept: 1 }, { threadIds: [id(1)], who: 'me' }]
    for (const body of wrong) expect([body, TakeOffersBody.safeParse(body).success]).toEqual([body, false])
    expect([TakeBackBody.safeParse({ suggestionIds: [id(1)] }).success, TakeBackBody.safeParse({ suggestionIds: [] }).success]).toEqual([true, false])
  })

  test('each finding has an answer of its own, with a reason for everything that is not in the text', () => {
    const items = OFFER_REASONS.map((reason, i) => ({ threadId: id(i), state: i < 3 ? 'waits' : 'refused', reason, suggestionId: i < 3 ? id(100 + i) : null, documentId: i < 3 ? id(200) : null }))
    expect(TakenOffers.parse({ items }).items).toHaveLength(OFFER_REASONS.length)
    expect(TakenOffers.safeParse({ items: [{ ...items[0], reason: 'because' }] }).success).toBe(false)
  })

  test('the change of a thread, without its ids for whoever may not open its document; the choice to accept at once', () => {
    const waits = { id: null, documentId: null, status: 'pending', side: 'there', authorUserId: id(1), authorName: 'Olivia', canUndo: false }
    expect(CommentSuggestion.parse(waits)).toEqual(waits as never)
    expect(CommentSuggestion.safeParse({ ...waits, status: 'rejected' }).success).toBe(false)
    expect([UpdateMeBody.safeParse({ acceptsAtOnce: true }).success, UpdateMeBody.safeParse({ acceptsAtOnce: 'on' }).success]).toEqual([true, false])
  })
})
