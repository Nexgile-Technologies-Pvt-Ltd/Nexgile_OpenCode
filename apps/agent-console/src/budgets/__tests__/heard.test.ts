import { expect, test } from 'bun:test'
import { heardBy } from '../pages/Heard.tsx'
import type { Budget, Part } from '../words.ts'

const NOW = Date.parse('2026-12-30T10:00:00Z')
const part = (more: Partial<Part>): Part => ({ subject: null, limit: '600', used: '0', guessed: '0', held: '0', isFull: false, hasNothingFree: false, roomAt: null, share: null, warnedAt: null, stoppedAt: null, waiting: 0, waitingSince: null, paused: 0, given: [], ...more })
const ofKey = (more: Partial<Budget>): Budget => ({
  id: 'key', for: 'access_key', unit: null, package: null, packageTitle: null, agent: null, agentTitle: null, whose: null, per: 'hour', what: 'runs', limit: '600', atEnd: 'refuse', asks: 'starts', says: null, tell: null, timeZone: null, more: null, locked: false, twoPeople: false, rolls: false,
  start: '2026-12-30T10:00:00.000Z', end: '2026-12-30T11:00:00.000Z', all: null, each: { count: 0, limit: '600', those: [], unnamed: 0 }, ...more,
})
const read = (budgets: Budget[]) => {
  const { headers, body } = heardBy(budgets, NOW)
  return { headers: headers.split('\n'), error: JSON.parse(body).error }
}

test('an area without a limit for keys shows an example', () => {
  const { headers, error } = read([ofKey({ for: 'person' }), ofKey({ what: 'money' }), ofKey({ atEnd: 'warn' }), ofKey({ limit: '0' })])
  expect(headers).toEqual(['429 Too Many Requests', 'RateLimit-Limit: 600', 'RateLimit-Remaining: 0', 'RateLimit-Reset: 212', 'Retry-After: 212'])
  expect([error.code, error.reason, error.budget]).toEqual(['too_many', 'budget_over', { for: 'access_key', per: 'any_60_minutes', until: '2026-12-30T10:03:32.000Z', own: { what: 'runs', limit: 600, left: 0 }, seconds: 212 }])
})

test('the numbers are those of a limit of this area: of one that is reached, then of one for a single key', () => {
  const each = ofKey({ limit: '30' })
  const ofShop = ofKey({ id: 'shop', whose: { id: 'k-1', name: 'shop' }, per: 'any_24_hours', what: 'tokens', limit: '5000', each: null, all: part({ limit: '5000' }) })
  expect(read([each, ofShop]).error.budget).toMatchObject({ per: 'any_24_hours', own: { what: 'tokens', limit: 5000, left: 0 } })
  const reached = ofKey({ limit: '30', each: { count: 1, limit: '30', those: [part({ subject: { id: 'k-2', name: 'warehouse' }, limit: '35', used: '35', isFull: true, roomAt: '2026-12-30T10:00:41.500Z' })], unnamed: 0 } })
  // somebody gave this one five more
  expect(read([ofShop, reached]).headers).toEqual(['429 Too Many Requests', 'RateLimit-Limit: 35', 'RateLimit-Remaining: 0', 'RateLimit-Reset: 42', 'Retry-After: 42'])
})
