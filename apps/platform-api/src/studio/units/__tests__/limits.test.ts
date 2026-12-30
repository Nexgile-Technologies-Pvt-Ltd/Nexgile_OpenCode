/** The shares of a limit from one word of a Runtime to the next (BLD-10, limits.ts). How a limit is divided is in divide.test.ts. */
import { describe, expect, test } from 'bun:test'
import { StudioLinkLimit, type StudioLinkLimitNow, StudioLinkShare } from '@nexgile/agent-spec/studio-link'
import type { StudioUnitLimit } from '@nexgile/platform-client'
import { AWAY_MS, type DividedLimit, forRuntime, limitsOf, type Member, settled, shareFor, type ShareRow, stateOfShare, usedNow } from '../limits.ts'

const NOW = Date.parse('2026-12-30T12:00:00Z')
const HOUR = 3_600_000
const MIDNIGHT = '2026-12-30T23:00:00.000Z'
const EUROPE = { id: '0190aaaa-0000-7000-8000-000000000001', name: 'Europe' }
const one = (more: Partial<StudioUnitLimit> = {}): StudioUnitLimit => ({ per: 'day', what: 'tokens', amount: '1000', atEnd: 'wait', timeZone: 'Europe/Berlin', ...more })
const divide = (limit: StudioUnitLimit, now = NOW): DividedLimit => limitsOf([{ unit: null, layer: 'own', rules: { models: null, connections: null, monthUsd: null, approverOfUnit: false, content: [], limits: [limit] } }], now)[0]!
const LIMIT = divide(one())
const members = (...ids: string[]): Map<string, Member> => new Map(ids.map((id) => [id, { id, isIdle: false, isHere: true }]))
const says = (id: string, row: Pick<StudioLinkLimitNow, 'number' | 'share'>, more: Partial<StudioLinkLimitNow> = {}) => ({ runtimeId: id, limits: [{ id: LIMIT.id, used: 0, wants: 0, until: MIDNIGHT, ...more, number: row.number, share: row.share }] })
/** Both have their shares and have said so. */
function both(limit = LIMIT, now = NOW): ShareRow[] {
  const there = members('a', 'b')
  let rows = settled(limit, [], { members: there, now })
  for (const id of ['a', 'b']) rows = settled(limit, rows, { members: there, now, said: says(id, rows.find((row) => row.id === id)!) })
  return rows
}
const total = (rows: readonly ShareRow[], now = NOW): number => rows.reduce((sum, row) => sum + Math.max(row.holds, usedNow(row, 'day', now)), 0)
const of = (rows: readonly ShareRow[], id: string): ShareRow => rows.find((row) => row.id === id)!

describe('what a Runtime hears', () => {
  test('whole amounts, with what is there on top only until its moment', () => {
    const limit = one({ what: 'money', amount: '20.5', says: 'Ask your lead.', more: { amount: '4.25', until: '2026-12-30T13:00:00.000Z' } })
    const now = divide(limit)
    expect(forRuntime(now, null, NOW)).toEqual({ id: 'company-own-day-money', unit: null, per: 'day', what: 'money', amount: 24_750_000, atEnd: 'wait', timeZone: 'Europe/Berlin', packages: null, says: 'Ask your lead.', more: { amount: 4_250_000, until: '2026-12-30T13:00:00.000Z' } })
    expect(StudioLinkLimit.parse(forRuntime(now, ['refunds'], NOW)).packages).toEqual(['refunds'])
    const later = divide(limit, NOW + HOUR)
    expect(forRuntime(later, null, NOW + HOUR)).not.toHaveProperty('more')
    expect(later.amount).toBe(20_500_000)
  })
  test('each set of a unit has its own limits', () => {
    const rules = { models: null, connections: null, monthUsd: null, approverOfUnit: false, content: [], limits: [one({ per: 'any_60_minutes', timeZone: null })] }
    expect(limitsOf([{ unit: EUROPE, layer: 'given', rules }, { unit: EUROPE, layer: 'own', rules }], NOW).map(({ id }) => id)).toEqual([`${EUROPE.id}-given-any-60-minutes-tokens`, `${EUROPE.id}-own-any-60-minutes-tokens`])
  })
  test('the share, what others have used, and what it could have', () => {
    const rows = both().map((row) => (row.id === 'b' ? { ...row, used: 120, wants: 120 } : row))
    const share = shareFor(LIMIT, rows, 'a', { members: members('a', 'b'), now: NOW })!
    expect(StudioLinkShare.parse(share)).toEqual(share)
    expect(share).toMatchObject({ id: LIMIT.id, number: 1, share: 500, elsewhere: 120, runtimes: 2 })
    expect(share.most).toBeGreaterThan(700)
    expect(shareFor(LIMIT, rows, 'c', { members: members('a', 'b'), now: NOW })).toBeNull()
  })
})

describe('from one word to the next', () => {
  test('two Runtimes have half each, and the same word again changes nothing', () => {
    const rows = both()
    expect(rows.map(({ share, number, holds }) => [share, number, holds])).toEqual([[500, 1, 500], [500, 1, 500]])
    expect(settled(LIMIT, rows, { members: members('a', 'b'), now: NOW, said: says('a', of(rows, 'a')) })).toEqual(rows)
  })
  test('one needs more: the other gives back first, and never is there more than the limit', () => {
    const there = members('a', 'b')
    let rows = settled(LIMIT, both(), { members: there, now: NOW, said: says('a', { number: 1, share: 500 }, { used: 400, wants: 480 }) })
    const [a, b] = [of(rows, 'a'), of(rows, 'b')]
    expect([a.share, a.number, b.number, stateOfShare(b, NOW)]).toEqual([500, 1, 2, 'told'])
    expect(b.share).toBeLessThan(500)
    expect(total(rows)).toBe(1000)
    // b has used something meanwhile, and then heard of its smaller share
    rows = settled(LIMIT, rows, { members: there, now: NOW, said: says('b', b, { used: 60, wants: 60 }) })
    expect(of(rows, 'a').share).toBeGreaterThan(700)
    expect(of(rows, 'a').number).toBe(2)
    expect(total(rows)).toBeLessThanOrEqual(1000)
  })
  test('a new day begins with nothing used, for one that is away too, and its share stays with it', () => {
    const there = members('a', 'b')
    const rows = settled(LIMIT, both(), { members: there, now: NOW, said: says('b', { number: 1, share: 500 }, { used: 500, wants: 500 }) })
    const tomorrow = Date.parse(MIDNIGHT) + HOUR
    expect([usedNow(of(rows, 'b'), 'day', NOW), usedNow(of(rows, 'b'), 'day', tomorrow)]).toEqual([500, 0])
    const later = settled(LIMIT, rows, { members: there, now: tomorrow, said: says('a', of(rows, 'a'), { used: 400, wants: 500, until: '2026-12-31T23:00:00.000Z' }) })
    expect(stateOfShare(of(later, 'b'), tomorrow)).toBe('away')
    expect(of(later, 'b').holds).toBe(500)
    // nobody can take from b what it goes by without a line
    expect(of(later, 'a').share).toBe(500)
  })
  test('of a time that rolls, what one without a line had used has left it after that time', () => {
    const limit = divide(one({ per: 'any_60_minutes', timeZone: null }))
    const row = { ...both(limit)[0]!, used: 900, holds: 100, usedUntil: null, toldAt: new Date(NOW) }
    expect([usedNow(row, 'any_60_minutes', NOW + HOUR - 1), usedNow(row, 'any_60_minutes', NOW + HOUR)]).toEqual([900, 0])
  })
  test('a third one comes: it waits until the others have given something back', () => {
    const there = members('a', 'b', 'c')
    let rows = settled(LIMIT, both(), { members: there, now: NOW })
    expect(of(rows, 'c')).toMatchObject({ share: 0, holds: 0 })
    for (const id of ['a', 'b', 'c']) rows = settled(LIMIT, rows, { members: there, now: NOW, said: says(id, of(rows, id)) })
    rows = settled(LIMIT, rows, { members: there, now: NOW, said: says('c', of(rows, 'c')) })
    expect(of(rows, 'c').share).toBeGreaterThan(300)
    expect(total(rows)).toBe(1000)
  })
  test('one that is not there gets no share before it comes, and one that nobody of the unit works in gets none before it needs one', () => {
    const there = new Map<string, Member>([['a', { id: 'a', isIdle: false, isHere: true }], ['b', { id: 'b', isIdle: false, isHere: false }], ['c', { id: 'c', isIdle: true, isHere: true }]])
    const rows = settled(LIMIT, [], { members: there, now: NOW })
    expect(rows.map(({ id, share, number }) => [id, share, number])).toEqual([['a', 1000, 1], ['c', 0, 1]])
    const asks = settled(LIMIT, rows, { members: there, now: NOW, said: says('c', of(rows, 'c'), { wants: 50 }) })
    const given = settled(LIMIT, asks, { members: there, now: NOW, said: says('a', of(asks, 'a')) })
    expect(of(given, 'c').share).toBeGreaterThanOrEqual(50)
    expect(total(given)).toBe(1000)
  })
  test('one that belongs to the unit no more keeps what it holds until its time is over, and what it has used counts', () => {
    const before = settled(LIMIT, both(), { members: members('a', 'b'), now: NOW, said: says('b', { number: 1, share: 500 }, { used: 200, wants: 200 }) })
    const gone = settled(LIMIT, before, { members: members('a'), now: NOW })
    // (field by field: Bun's toMatchObject writes over a Date of what it compares)
    expect([of(gone, 'b').holds, of(gone, 'b').leavesAt]).toEqual([500, new Date(MIDNIGHT)])
    expect([stateOfShare(of(gone, 'b'), NOW), of(gone, 'a').share]).toEqual(['leaves', 500])
    // it has heard of it and goes by the limit no more: what it has used stays used
    const said = settled(LIMIT, gone, { members: members('a'), now: NOW, said: { runtimeId: 'b', limits: [] } })
    expect(of(said, 'a').share).toBe(800)
    const tomorrow = Date.parse(MIDNIGHT)
    const next = settled(LIMIT, said, { members: members('a'), now: tomorrow, said: says('a', of(said, 'a')) })
    expect(next.map(({ id, share }) => [id, share])).toEqual([['a', 1000]])
    // it comes back before that
    expect(of(settled(LIMIT, gone, { members: members('a', 'b'), now: NOW }), 'b').leavesAt).toBeNull()
  })
  test('a limit that was lowered under what is used: everybody hears of less, and nobody of more', () => {
    const used = both().map((row) => ({ ...row, used: 400, wants: 400, usedUntil: new Date(MIDNIGHT) }))
    const lower = divide(one({ amount: '300' }))
    const rows = settled(lower, used, { members: members('a', 'b'), now: NOW })
    expect(rows.map(({ share }) => share)).toEqual([150, 150])
    expect(shareFor(lower, rows, 'a', { members: members('a', 'b'), now: NOW })!.most).toBe(150)
  })
  test('zero is zero for everybody, at once', () => {
    const rows = settled(divide(one({ amount: '0', atEnd: 'refuse', says: 'Closed over the holidays.' })), both(), { members: members('a', 'b'), now: NOW })
    expect(rows.map(({ share, number }) => [share, number])).toEqual([[0, 2], [0, 2]])
  })
  test('one is away after a minute without a word', () => {
    const [row] = both()
    expect([stateOfShare(row!, NOW + AWAY_MS), stateOfShare(row!, NOW + AWAY_MS + 1)]).toEqual(['goes', 'away'])
  })
})
