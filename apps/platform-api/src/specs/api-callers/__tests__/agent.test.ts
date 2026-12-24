/** The note about an API's callers as the agent reads it (IMP-4): words only, so no database. */
import { describe, expect, test } from 'bun:test'
import { apiCallersText } from '../agent.ts'

describe('the note about callers that the agent reads', () => {
  test('the period is the days that every log covers, so a last call after it is no contradiction', () => {
    // found with Magda: one gateway's log covered September to November, another one October only. The note said "The logs
    // cover 2026-10-01 to 2026-10-31" beside a last call on 2026-11-30, and the agent reported the two as an inconsistency.
    const text = apiCallersText({
      lookedAt: '2026-12-24T22:02:00.000Z',
      period: { from: '2026-10-01', to: '2026-10-31', months: 1 },
      routes: [{ route: 'GET /records', callers: 1, code: [], outside: ['portal-web'], tell: [], lastUse: '2026-11-30' }],
      total: 1,
      notCalled: [{ route: 'GET /records/{id}/end-date', months: 1 }],
      hidden: 0,
    })
    expect(text).toContain('Every imported log covers 2026-10-01 to 2026-10-31')
    expect(text).toContain('a last call can be on another day that one log covers')
    expect(text).not.toContain('The logs cover')
    expect(text).toContain('Last call in a log: 2026-11-30.')
  })

  test('without a log it says so, and names no period', () => {
    const text = apiCallersText({ lookedAt: null, period: null, routes: [], total: 0, notCalled: [], hidden: 0 })
    expect(text).toContain('No log says who calls from outside.')
    expect(text).not.toContain('covers')
  })
})
