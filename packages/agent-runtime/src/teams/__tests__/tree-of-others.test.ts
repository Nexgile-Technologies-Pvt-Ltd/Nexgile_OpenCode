/** Agents of other packages in the tree of who asked whom: their run is not a place of its own, and nothing that they did is lost or counted twice. */
import { describe, expect, test } from 'bun:test'
import type { AskedRow } from '../../store/index.ts'
import { type Asked, treeOf } from '../index.ts'

const SALES = { package: 'new-offer', workflow: 'flow', by: null }
const EXPERT = { package: 'credit-check', workflow: 'ask:expert', by: 'write/credit-check.expert' }
const row = (runs: AskedRow['runs'], place: string | null, agent: string | null, more: Partial<AskedRow> = {}): AskedRow => ({
  runs, place, agent, times: 1, done: 1, failed: 0, canceled: 0, open: 0, calls: 0, callsWithoutPrice: 0, costUsd: '0', ...more,
})
const FLOW = row([SALES], null, null)
const WRITER = row([SALES], 'write', 'writer', { calls: 2, costUsd: '0.2' })
const ASKED = row([SALES], 'write/credit-check.expert', 'credit-check/expert', { times: 2, failed: 1 })
const ITS_RUN = row([SALES, EXPERT], null, null, { times: 2, failed: 1 })
const WORKS = row([SALES, EXPERT], 'answer', 'expert', { calls: 3, callsWithoutPrice: 1, costUsd: '0.03' })
const READER = row([SALES, EXPERT], 'answer/reader', 'reader', { calls: 1, costUsd: '0.001' })

const drawn = (tree: readonly Asked[]) => {
  const names = new Map(tree.map(({ id, agent, workflow }) => [id, agent ?? workflow]))
  return tree.map(({ kind, package: name, agent, workflow, askedBy, times, calls, costUsd, totalUsd }) => [askedBy && (names.get(askedBy) ?? 'nobody'), `${kind} ${name} ${agent ?? workflow}`, times, calls, costUsd, totalUsd])
}

describe('an agent of another package', () => {
  test('is a helper as the others are: one place with what it did in its runs, and its own helpers below it', () => {
    const tree = treeOf([FLOW, WRITER, ASKED, ITS_RUN, WORKS, READER])
    expect(drawn(tree)).toEqual([
      [null, 'workflow new-offer flow', 1, 0, '0', '0.231'],
      ['flow', 'agent new-offer writer', 1, 2, '0.2', '0.231'],
      ['writer', 'helper credit-check expert', 2, 3, '0.03', '0.031'],
      ['expert', 'helper credit-check reader', 1, 1, '0.001', '0.001'],
    ])
    expect(tree[2]).toMatchObject({ workflow: 'ask:expert', step: 'write', done: 1, failed: 1, callsWithoutPrice: 1 })
    expect(new Set(tree.map(({ id }) => id)).size).toBe(tree.length)
  })

  test('stands there too when it was refused before its run began, and before it has done anything', () => {
    expect(drawn(treeOf([FLOW, WRITER, ASKED]))[2]).toEqual(['writer', 'helper credit-check expert', 2, 0, '0', '0'])
    expect(drawn(treeOf([FLOW, WRITER, ASKED, ITS_RUN]))).toHaveLength(3)
  })

  test('can ask one of a third package', () => {
    const third = { package: 'bank', workflow: 'ask:clerk', by: 'answer/bank.clerk' }
    const tree = treeOf([FLOW, WRITER, ASKED, ITS_RUN, WORKS, row([SALES, EXPERT], 'answer/bank.clerk', 'bank/clerk'), row([SALES, EXPERT, third], null, null), row([SALES, EXPERT, third], 'answer', 'clerk', { calls: 1, costUsd: '1' })])
    expect(drawn(tree).slice(2)).toEqual([['writer', 'helper credit-check expert', 2, 3, '0.03', '1.03'], ['expert', 'helper bank clerk', 1, 1, '1', '1']])
  })

  test('is the run itself, when somebody looks at that one alone', () => {
    const alone = { ...EXPERT, by: null }
    expect(drawn(treeOf([row([alone], null, null), row([alone], 'answer', 'expert', { calls: 1, costUsd: '1' })]))).toEqual([[null, 'workflow credit-check ask:expert', 1, 0, '0', '1'], ['ask:expert', 'agent credit-check expert', 1, 1, '1', '1']])
  })

  test('stays there when nothing is left of the record of who asked it', () => {
    expect(drawn(treeOf([FLOW, ITS_RUN, WORKS]))).toEqual([
      [null, 'workflow new-offer flow', 1, 0, '0', '0.03'], ['flow', 'workflow credit-check ask:expert', 2, 0, '0', '0.03'], ['ask:expert', 'agent credit-check expert', 1, 3, '0.03', '0.03'],
    ])
  })
})
