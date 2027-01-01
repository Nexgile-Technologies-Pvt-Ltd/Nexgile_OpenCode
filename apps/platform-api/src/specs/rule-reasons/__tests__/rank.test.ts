/** SOU-5: which tickets an agent is asked about for a rule, once people said something about them. */
import { describe, expect, test } from 'bun:test'
import type { Wish } from '@nexgile/spec-model/rule-reasons'
import { rank } from '../rank.ts'

const wish = (n: number): Wish => ({ id: `w${n}`, title: `Orders over 500 euros wait for approval ${n}`, text: 'Orders over 500 euros have to wait until a person approved them.', outcome: 'done', on: '2025-01-02', done: null, commits: [], files: [] })
const rule = { id: 'r', documentId: 'd', anchor: 'req-1', text: 'Orders over 500 euros wait until a person approved them.', textKey: 'k', evidenceKey: null, heading: null }
const wishes = Array.from({ length: 7 }, (_, i) => wish(i + 1))
const digests = new Map(wishes.map((w) => [w.id, 'x']))
const places = { files: new Map(), titles: new Map([['d', 'Orders']]) }
const said = (wishId: string, decision: 'kept' | 'refused') => ({ id: `p-${wishId}`, ruleId: 'r', wishId, decision, fit: 95, waits: false, ruleKey: 'k', wishDigest: 'x' })
const asked = async (pairs: Array<ReturnType<typeof said>>) =>
  (await rank([rule] as never, places, { wishes } as never, digests, { rules: new Map(), pairs: pairs as never }, new Date())).pairs.map((p) => p.wishId)

describe('what is asked about', () => {
  test('five at most, and one that a person refused takes the place of none', async () => {
    const all = await asked([])
    expect(all).toHaveLength(5)
    const next = await asked([said(all[0]!, 'refused'), said(all[1]!, 'refused')])
    expect(next).toHaveLength(5)
    expect(next).not.toContain(all[0]!)
    expect(next).not.toContain(all[1]!)
  })

  test('nothing, once a person kept the reason', async () => {
    expect(await asked([said('w3', 'kept')])).toEqual([])
  })
})
