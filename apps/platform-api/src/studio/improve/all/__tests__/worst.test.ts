import { describe, expect, test } from 'bun:test'
import { byWorst, type Weighed } from '../worst.ts'

const PROJECT = { id: '01a2273d-97a2-7000-9e62-918f72541c97', title: 'Refunds' }
const agent = (name: string, [critical, high, medium, low]: [number, number, number, number], over: Partial<Weighed> = {}): Weighed => ({ agent: name, title: null, project: PROJECT, open: { critical, high, medium, low }, back: 0, late: 0, proposals: 0, ...over })
/** In the order of the page, whatever the order before was. */
const sorted = (agents: Weighed[]): string[] => {
  const forward = agents.toSorted(byWorst).map((one) => one.agent!)
  expect(agents.toReversed().toSorted(byWorst).map((one) => one.agent!)).toEqual(forward)
  return forward
}

describe('the agent with the worst findings first', () => {
  test('one critical finding is worse than any number of high ones, and so on down', () => {
    expect(sorted([agent('none', [0, 0, 0, 0]), agent('low', [0, 0, 0, 900]), agent('medium', [0, 0, 1, 0]), agent('high', [0, 1, 0, 0]), agent('critical', [1, 0, 0, 0]), agent('many-high', [0, 90, 9, 9]), agent('two-critical', [2, 0, 0, 0])]))
      .toEqual(['two-critical', 'critical', 'many-high', 'high', 'medium', 'low', 'none'])
  })

  test('of the same findings, what came back is worse, then a day that is over, then a proposal that waits', () => {
    expect(sorted([agent('a', [0, 2, 0, 0]), agent('proposal', [0, 2, 0, 0], { proposals: 2 }), agent('late', [0, 2, 0, 0], { late: 1 }), agent('back', [0, 2, 0, 0], { back: 1 })])).toEqual(['back', 'late', 'proposal', 'a'])
  })

  test('the rest is as in a book, with numbers as numbers, by the name that people read', () => {
    expect(sorted([agent('agent-10', [0, 0, 0, 0]), agent('agent-9', [0, 0, 0, 0]), agent('x', [0, 0, 0, 0], { title: 'Ärger' }), agent('b', [0, 0, 0, 0], { title: 'Berta' })])).toEqual(['agent-9', 'agent-10', 'x', 'b'])
  })

  test('two agents of the same name in two projects have one order, and so do two that say nothing else', () => {
    const [first, second] = [agent('refunds', [0, 0, 0, 0]), agent('refunds', [0, 0, 0, 0], { project: { ...PROJECT, id: '01a2273d-97a2-7000-9e62-918f72541c98' } })]
    expect([byWorst(first, second), byWorst(second, first)]).toEqual([-1, 1])
  })
})
