import { describe, expect, test } from 'bun:test'
import type { AgentNews } from '../digest-store.ts'
import { digestOf } from '../digest.ts'

const NOW = new Date('2027-01-14T08:00:00Z')
const days = (n: number) => new Date(NOW.getTime() - n * 86_400_000)
const news = (over: Partial<AgentNews> = {}): AgentNews => ({ project: 'Refunds', agent: 'refunds', title: 'Refund clerk', open: 1, worst: 'high', fresh: 0, back: 0, proposals: 0, needs: 0, late: 0, newer: 0, ...over })
const digest = (those: AgentNews[], sentAt: Date | null = days(1)) => digestOf(those, { every: 'day', ofAll: false, sentAt }, NOW)

describe('the message of the day', () => {
  test('is silent when nothing is new', () => {
    expect(digest([])).toBeNull()
    expect(digest([news()])).toBeNull()
    expect(digest([news({ proposals: 3, needs: 1, late: 2 })])).toBeNull()
  })

  test('comes for a new finding, one that came back, and a proposal or a day that is new', () => {
    for (const over of [{ fresh: 1 }, { back: 1 }, { newer: 1, proposals: 1 }, { newer: 1, late: 1 }]) expect(digest([news(over)])).not.toBeNull()
  })

  test('says again after a week what waits, and not that findings are open', () => {
    expect(digest([news({ proposals: 1 })], days(6.9))).toBeNull()
    expect(digest([news({ proposals: 1 })], days(7))).toMatchObject({ proposals: 1 })
    expect(digest([news({ late: 1 })], null)).toMatchObject({ late: 1 })
    expect(digest([news({ open: 40 })], days(70))).toBeNull()
  })

  test('adds up all agents and names ten of them, by the name that people read', () => {
    const many = Array.from({ length: 14 }, (_, nth) => news({ agent: `agent-${nth}`, title: nth === 0 ? null : `"Agent ${nth}"`, fresh: 1, open: 2 }))
    expect(digest(many)).toMatchObject({ fresh: 14, moreAgents: 4, moreOpen: 8 })
    expect(digest(many)!.agents.map(({ agent }) => agent)).toEqual(['agent-0', ...Array.from({ length: 9 }, (_, nth) => `Agent ${nth + 1}`)])
    expect(digest([news({ agent: null, title: null, project: 'x'.repeat(500), fresh: 1 })])!.agents).toEqual([{ name: 'x'.repeat(200), agent: null, open: 1, worst: 'high' }])
  })
})
