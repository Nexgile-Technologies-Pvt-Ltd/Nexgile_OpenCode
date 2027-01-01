/** When fewer keys find their partner in another source than before (CMP-8): where the lines are, and what the clock and people do to them. Without a database. */
import { describe, expect, test } from 'bun:test'
import type { EntryContent } from '@nexgile/agent-ontology/entry'
import { ASK_FOR_MS, judge, type Judged, type SourceLook, type WatchedText } from '../judge.ts'
import { isWorthALook, type PairCount, PARTNERS_GONE, partnersFell, placeOfPart } from '../partners.ts'
import type { Watched } from '../store.ts'

const DAY = 86_400_000
const START = Date.UTC(2027, 0, 4)
const DIGEST = 'sha256:one'
const pair = (share: number, more: Partial<PairCount> = {}): PairCount => ({
  place: placeOfPart('erp'), source: 'erp', connectionId: 'c-erp', table: { schema: 'dbo', name: 'KNA1' }, column: 'KUNNR', to: { source: 'crm', connectionId: 'c-crm', table: { schema: 'public', name: 'accounts' } }, keys: 1_000, share, ...more,
})
const shares = (share: number, place = placeOfPart('erp')) => ({ digest: DIGEST, of: { [place]: share } })
const fell = (was: number, is: number, { keys = 1_000, earlier = null }: { keys?: number; earlier?: 'maybe' | 'broken' | null } = {}): 'maybe' | 'broken' | null => {
  const before = earlier ? partnersFell([pair(0)], shares(1), { digest: DIGEST, earlier: [], isRight: () => false }).changes.map((one) => ({ ...one, effect: earlier })) : []
  return partnersFell([pair(is, { keys })], shares(was), { digest: DIGEST, earlier: before, isRight: () => false }).changes.at(0)?.effect ?? null
}

describe('a share that fell', () => {
  test('the example of the plan, and where the lines are', () => {
    expect(fell(0.989, 0.61)).toBe('broken')
    expect([fell(0.989, 0.9391), fell(0.989, 0.939), fell(0.989, 0.7891), fell(0.989, 0.789)]).toEqual([null, 'maybe', 'maybe', 'broken'])
    // it is the same, or better
    expect([fell(0.61, 0.61), fell(0.61, 0.989), fell(0, 0)]).toEqual([null, null, null])
  })
  test('of a few keys a single one says nothing, unless hardly any is left', () => {
    expect([fell(1, 0.9, { keys: 10 }), fell(1, 0.6, { keys: 10 }), fell(1, 0.5, { keys: 10 })]).toEqual([null, null, 'broken'])
    expect([fell(1, 0.75, { keys: 4 }), fell(1, 0, { keys: 4 }), fell(1, 0, { keys: 1 })]).toEqual([null, 'broken', 'broken'])
    expect([fell(1, 0.951, { keys: 100 }), fell(1, 0.95, { keys: 100 })]).toEqual([null, 'maybe'])
  })
  test('one that fell is back when it is nearly as good as before, and a stop does not become a question by a better night', () => {
    expect([fell(0.989, 0.96, { earlier: 'maybe' }), fell(0.989, 0.9641, { earlier: 'maybe' }), fell(0.989, 0.96)]).toEqual(['maybe', null, null])
    expect([fell(0.989, 0.9, { earlier: 'broken' }), fell(0.989, 0.9, { earlier: 'maybe' })]).toEqual(['broken', 'maybe'])
  })
  test('the sentence names no source and no number, because people read it who may not ask the other source', () => {
    const { changes: [change] } = partnersFell([pair(0.61)], shares(0.989), { digest: DIGEST, earlier: [], isRight: () => false })
    expect(change).toEqual({
      effect: 'broken', code: 'partners', place: 'partners of erp', text: PARTNERS_GONE, fact: PARTNERS_GONE, table: { schema: 'dbo', name: 'KNA1' }, column: 'KUNNR', was: null, is: null, fits: [], isLikely: false,
      partners: { was: 0.989, is: 0.61, keys: 1_000, from: { connectionId: 'c-erp' }, to: { source: 'crm', connectionId: 'c-crm', table: { schema: 'public', name: 'accounts' } } },
    })
    expect(PARTNERS_GONE).not.toMatch(/crm|accounts|\d/)
  })
})

describe('the best share is what later ones are held against', () => {
  const next = (before: Parameters<typeof partnersFell>[1], share: number, isRight = false) => partnersFell([pair(share)], before, { digest: DIGEST, earlier: [], isRight: () => isRight })
  test('a fall in small steps is seen too', () => {
    let known = next(null, 0.99).shares
    const nights = [0.98, 0.975, 0.97, 0.955, 0.945, 0.94].map((share) => { const { changes, shares: after } = next(known, share); known = after; return changes.length })
    expect(nights).toEqual([0, 0, 0, 0, 0, 1])
    expect(known).toEqual(shares(0.99))
  })
  test('it gets better with a better night, and is the one of today when somebody says that it is right', () => {
    expect(next(shares(0.9), 0.97).shares).toEqual(shares(0.97))
    expect(next(shares(0.99), 0.61, true)).toEqual({ changes: [], shares: shares(0.61) })
  })
  test('of another text it says nothing, and what nobody could count stays as it was', () => {
    expect(partnersFell([pair(0.2)], { ...shares(0.99), digest: 'sha256:other' }, { digest: DIGEST, earlier: [], isRight: () => false })).toEqual({ changes: [], shares: shares(0.2) })
    expect(partnersFell([], shares(0.99), { digest: DIGEST, earlier: [], isRight: () => false })).toEqual({ changes: [], shares: shares(0.99) })
    const two = partnersFell([pair(0.5, { place: placeOfPart('shop') })], shares(0.99), { digest: DIGEST, earlier: [], isRight: () => false })
    expect(two).toEqual({ changes: [], shares: { digest: DIGEST, of: { 'partners of erp': 0.99, 'partners of shop': 0.5 } } })
  })
  test('a source is looked at again only when a share moved', () => {
    const isWorth = (...[pairs, before, digest = DIGEST, isSaid = false]: [PairCount[], ReturnType<typeof shares> | null, string?, boolean?]): boolean => isWorthALook(pairs, before, digest, isSaid)
    expect([isWorth([pair(0.985)], shares(0.99)), isWorth([pair(0.98)], shares(0.99)), isWorth([pair(0.99)], null), isWorth([pair(0.99)], shares(0.99), 'sha256:other'), isWorth([], null)]).toEqual([false, true, true, true, false])
    // it is exactly what it was before the fall: that is the news
    expect(isWorth([pair(0.99)], shares(0.99), DIGEST, true)).toBe(true)
  })
})

/** Night after night for one thing, as the rows are kept between two looks. */
function nights() {
  const thing = { id: 'customer', title: 'Customer', in: { crm: { object: 'account', key: 'no' }, erp: { object: 'debtor', key: 'no' } }, leading: 'crm' } as unknown as EntryContent
  let text: WatchedText = { key: { kind: 'thing', id: 'customer' }, title: 'Customer', content: thing, digest: DIGEST, state: 'approved', approvedAt: new Date(START - DAY) }
  let watched: Watched[] = []
  const look = (share: number | null, at: number): Judged => {
    const readAt = new Date(START + at)
    const seen: SourceLook = { now: { engine: 'sqlserver', tables: [] }, readAt, lookedAt: readAt, prints: new Map(), since: () => 0, counts: share === null ? new Map() : new Map([['thing/customer', { digest: DIGEST, pairs: [pair(share)], countedAt: readAt }]]) }
    const { judged } = judge([text], watched, ['erp'], seen)
    watched = judged
    if (judged.some(({ stops }) => stops)) text = { ...text, state: 'outdated' }
    return judged[0]!
  }
  return {
    look, said: (share: number, at: number) => { const { finding, stops, isNews } = look(share, at); return `${finding?.state ?? 'right'}${stops ? ' stops' : ''}${isNews ? ' news' : ''}` },
    told: () => { watched = watched.map((one) => ({ ...one, told: one.finding ? `${one.finding.state} ${one.finding.seen}` : one.told })) },
    set: (more: Partial<WatchedText>) => { text = { ...text, ...more } },
    answer: (more: Partial<Watched>) => { watched = watched.map((one) => ({ ...one, ...more })) },
    watched: () => watched,
  }
}

describe('night after night', () => {
  test('a great fall stops the thing once, it is back when the source is, and it does not count again by itself', () => {
    const w = nights()
    expect(w.said(0.989, 0)).toBe('right')
    expect(w.said(0.61, DAY)).toBe('stopped stops news')
    w.told()
    expect([w.said(0.6, 2 * DAY), w.said(0.64, 3 * DAY), w.said(0.9, 4 * DAY)]).toEqual(['stopped', 'stopped', 'stopped'])
    // the numbers of the change are those of the last night
    expect(w.watched()[0]!.finding!.changes[0]!.partners).toMatchObject({ was: 0.989, is: 0.9 })
    expect(w.said(0.985, 5 * DAY)).toBe('back news')
  })
  test('a small fall is asked for seven days, with one message, and then it stops', () => {
    const w = nights()
    w.look(0.989, 0)
    expect(w.said(0.92, DAY)).toBe('asked news')
    w.told()
    expect([w.said(0.91, 2 * DAY), w.said(0.925, 4 * DAY), w.said(0.92, DAY + ASK_FOR_MS - 1)]).toEqual(['asked', 'asked', 'asked'])
    expect(w.said(0.92, DAY + ASK_FOR_MS)).toBe('stopped stops news')
  })
  test('a small fall that becomes a great one stops it at once, and one that goes away is right again without a word', () => {
    const w = nights()
    w.look(0.989, 0)
    w.look(0.92, DAY)
    w.told()
    expect(w.said(0.5, 2 * DAY)).toBe('stopped stops news')
    const other = nights()
    other.look(0.989, 0)
    other.look(0.92, DAY)
    other.told()
    expect(other.said(0.98, 2 * DAY)).toBe('right')
  })
  test('"it is right as it is" counts from then on, and a further fall is a new change', () => {
    const w = nights()
    w.look(0.989, 0)
    w.look(0.92, DAY)
    w.answer({ right: [{ place: placeOfPart('erp'), is: null }] })
    const answered = w.look(0.92, DAY)
    expect([answered.finding, answered.right, answered.shares]).toEqual([null, [], shares(0.92)])
    expect([w.said(0.91, 2 * DAY), w.said(0.87, 3 * DAY)]).toEqual(['right', 'asked news'])
  })
  test('somebody who approves the thing after the fall has seen it, and the share of that day counts', () => {
    const w = nights()
    w.look(0.989, 0)
    w.look(0.61, DAY)
    w.set({ state: 'approved', approvedAt: new Date(START + DAY + 1_000) })
    expect(w.said(0.61, 2 * DAY)).toBe('right')
    expect(w.watched()[0]!.shares).toEqual(shares(0.61))
  })
  test('before anybody has counted there is nothing to say', () => {
    const w = nights()
    expect(w.look(null, 0)).toBeUndefined()
    expect(w.said(0.4, DAY)).toBe('right')
  })
})
