/**
 * The filters of `audit.list` and `audit.export` (PLT-10 step 8), without a database: the range rules (defaults,
 * the 400-day limit at its boundary, order), the action filter (exact names, prefixes, repeats, how it reaches SQL)
 * and what an export records of them. The queries themselves run in test/audit-api.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import { AuditExportBody, AuditListQuery } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { actionMatch, auditFilters, filtersRecord } from '../search.ts'

const NOW = new Date('2026-11-29T12:00:00.000Z')
const DAY = 86_400_000

function refusal(f: () => unknown): { path: string; message: string } {
  try {
    f()
  } catch (err) {
    expect(err).toBeInstanceOf(ApiError)
    expect((err as ApiError).code).toBe('validation_failed')
    return ((err as ApiError).details as Array<{ path: string; message: string }>)[0]!
  }
  throw new Error('expected a validation_failed refusal')
}

describe('the range', () => {
  test('defaults: the last 30 days with no upper bound; from alone has no upper bound; to alone starts 30 days earlier', () => {
    expect(auditFilters({}, NOW, 'query')).toMatchObject({ from: '2026-10-30T12:00:00.000Z', to: null })
    expect(auditFilters({ from: '2026-11-01T00:00:00Z' }, NOW, 'query')).toMatchObject({ from: '2026-11-01T00:00:00.000Z', to: null })
    expect(auditFilters({ to: '2026-06-30T00:00:00Z' }, NOW, 'query')).toMatchObject({ from: '2026-05-31T00:00:00.000Z', to: '2026-06-30T00:00:00.000Z' })
  })

  test('offsets are converted to UTC with milliseconds', () => {
    expect(auditFilters({ from: '2026-11-29T13:30:00+05:30', to: '2026-11-29T12:00:00.5Z' }, NOW, 'body')).toMatchObject({
      from: '2026-11-29T08:00:00.000Z',
      to: '2026-11-29T12:00:00.500Z',
    })
  })

  test('400 days is allowed; 400 days and 1 ms, or 401 days, is refused naming the field', () => {
    const to = '2026-11-29T00:00:00.000Z'
    const from = (ms: number) => new Date(Date.parse(to) - ms).toISOString()
    expect(auditFilters({ from: from(400 * DAY), to }, NOW, 'query').from).toBe(from(400 * DAY))
    expect(refusal(() => auditFilters({ from: from(400 * DAY + 1), to }, NOW, 'query'))).toEqual({ path: 'query.to', message: 'the range is longer than 400 days' })
    expect(refusal(() => auditFilters({ from: from(401 * DAY), to }, NOW, 'body')).path).toBe('body.to')
    // Only from, more than 400 days ago.
    expect(refusal(() => auditFilters({ from: '2025-01-01T00:00:00Z' }, NOW, 'query')).path).toBe('query.to')
  })

  test('from after to is refused; from equal to to is an empty range', () => {
    expect(refusal(() => auditFilters({ from: '2026-11-02T00:00:00Z', to: '2026-11-01T00:00:00Z' }, NOW, 'body'))).toEqual({ path: 'body.from', message: 'must not be after to' })
    expect(auditFilters({ from: '2026-11-01T00:00:00Z', to: '2026-11-01T00:00:00Z' }, NOW, 'body').from).toBe('2026-11-01T00:00:00.000Z')
    // A future from with the default to (now).
    expect(refusal(() => auditFilters({ from: '2027-01-01T00:00:00Z' }, NOW, 'query')).path).toBe('query.from')
  })

  test('text that is not a time is refused (the route schema refuses it first)', () => {
    expect(refusal(() => auditFilters({ from: 'yesterday' }, NOW, 'query')).path).toBe('query.from')
    expect(AuditListQuery.safeParse({ from: '2026-11-01' }).success).toBe(false)
    expect(AuditListQuery.safeParse({ from: '2026-11-01T00:00:00Z' }).success).toBe(true)
  })
})

describe('the action filter', () => {
  test('one value or several; repeats are dropped; names and prefixes are checked', () => {
    expect(auditFilters({ action: 'member.*' }, NOW, 'query').actions).toEqual(['member.*'])
    expect(auditFilters({ action: ['org.created', 'member.*', 'org.created'] }, NOW, 'query').actions).toEqual(['org.created', 'member.*'])
    for (const bad of ['*', 'member', 'member.', 'Member.removed', 'member.*.x', "x.y'; drop table audit_events; --", 'a.b,c.d', '{a.b}']) {
      expect(refusal(() => auditFilters({ action: bad }, NOW, 'query')).path).toBe('query.action')
    }
    expect(refusal(() => auditFilters({ action: ['org.created', 'nope'] }, NOW, 'body')).path).toBe('body.filters.action')
  })

  test('the route schemas: at most 20 values (21 refused), each at most 100 characters', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => `area.verb_${String.fromCharCode(97 + (i % 26))}${'x'.repeat(Math.floor(i / 26))}`)
    expect(AuditListQuery.safeParse({ action: many(20) }).success).toBe(true)
    expect(AuditListQuery.safeParse({ action: many(21) }).success).toBe(false)
    const body = (action: string[]) => ({ format: 'jsonl', from: '2026-11-01T00:00:00Z', to: '2026-11-02T00:00:00Z', filters: { action } })
    expect(AuditExportBody.safeParse(body(many(20))).success).toBe(true)
    expect(AuditExportBody.safeParse(body(many(21))).success).toBe(false)
    expect(AuditListQuery.safeParse({ action: `a.${'b'.repeat(99)}` }).success).toBe(false)
    expect(AuditExportBody.safeParse({ ...body([]), filters: { action: [], extra: 1 } }).success).toBe(false)
  })

  test('how it reaches SQL: one exact name alone is a single value; otherwise exact names and prefixes as array literals', () => {
    expect(actionMatch([])).toEqual({ one: null, set: false, exact: '{}', prefixes: '{}' })
    expect(actionMatch(['member.removed'])).toEqual({ one: 'member.removed', set: false, exact: '{}', prefixes: '{}' })
    expect(actionMatch(['member.*'])).toEqual({ one: null, set: true, exact: '{}', prefixes: '{member.}' })
    expect(actionMatch(['org.created', 'org.updated', 'auth.sign_in.*'])).toEqual({ one: null, set: true, exact: '{org.created,org.updated}', prefixes: '{auth.sign_in.}' })
    expect(() => actionMatch(['a.b"}'])).toThrow(TypeError)
  })
})

describe('what an export records of its filters', () => {
  test('only the filters that were set, with the action values as given', () => {
    expect(filtersRecord(auditFilters({}, NOW, 'body'))).toEqual({})
    const f = auditFilters({ actorType: 'user', actorId: 'u1', action: ['member.*'], targetType: 'member', targetId: 't1', outcome: 'denied' }, NOW, 'body')
    expect(filtersRecord(f)).toEqual({ actorType: 'user', actorId: 'u1', action: ['member.*'], targetType: 'member', targetId: 't1', outcome: 'denied' })
  })
})
