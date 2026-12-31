import { type AgentPackage } from '@nexgile/agent-spec/schema'
import { describe, expect, test } from 'bun:test'
import { canCover, coveredBy, touchedBy } from '../cover.ts'
import type { SeenCase } from '../seen.ts'
import { toLookAt } from '../sets.ts'

const titled = (...ids: string[]) => Object.fromEntries(ids.map((id) => [id, { title: `The ${id}` }]))
const pkg = {
  rules: titled('too-late', 'too-much'), reads: titled('order', 'customer'), actions: titled('refund'),
  workflows: {
    refund: { title: 'Refund', steps: [{ id: 'pay', kind: 'end', title: 'Paid', result: 'paid' }, { id: 'no', kind: 'end', title: 'Refused', result: 'refused' }] },
    complaint: { title: 'Complaint', steps: [{ id: 'out', kind: 'end', title: 'Answered', result: 'answered' }] },
  },
} as unknown as AgentPackage
const seen = (...events: object[]) => ({ runs: [{ events: events.map((event) => ({ event })) }] }) as unknown as SeenCase

describe('what the cases of a set touch of their package', () => {
  test('rules, what is read and done, and how it ended; each once, and nothing that the package does not have', () => {
    const one = seen(
      { type: 'rule.decided', rule: 'too-late' }, { type: 'rule.decided', rule: 'too-late' }, { type: 'rule.decided', rule: 'of-an-older-version' }, { type: 'rule.decided', rule: 'constructor' },
      { type: 'action.asked', tool: { kind: 'read', id: 'order' } }, { type: 'action.asked', tool: { kind: 'action', id: 'refund' } }, { type: 'action.asked', tool: { kind: 'action', id: 'order' } }, { type: 'run.done' },
    )
    expect(touchedBy(pkg, one, { expect: { result: 'paid', actions: [], kept: [] } })).toEqual(['action:refund', 'read:order', 'result:paid', 'rule:too-late'])
    expect(touchedBy(pkg, seen(), { expect: { actions: [], kept: [] } })).toEqual([])
  })
  test('what is left is said by its title, and a result of a workflow without a case counts for nothing', () => {
    const can = canCover(pkg, ['refund', 'refund', 'gone'])
    expect(can.results.map(({ id }) => id).sort()).toEqual(['paid', 'refused'])
    expect(coveredBy(can, new Set(['rule:too-late', 'read:order', 'action:refund', 'result:paid', 'rule:unknown']))).toEqual({
      rules: { all: 2, touched: 1, left: [{ id: 'too-much', title: 'The too-much' }] }, tools: { all: 3, touched: 2, left: [{ id: 'customer', title: 'The customer' }] },
      results: { all: 2, touched: 1, left: [{ id: 'refused', title: 'refused' }] },
    })
  })
  test('of a package without rules and tools nothing is left', () => {
    const empty = { rules: {}, reads: {}, actions: {}, workflows: {} } as unknown as AgentPackage
    const none = { all: 0, touched: 0, left: [] }
    expect(coveredBy(canCover(empty, ['refund']), new Set())).toEqual({ rules: none, tools: none, results: none })
  })
})

describe('which tests a person looks at before they go on', () => {
  const rows = (n: number, asks: number[] = []) => Array.from({ length: n }, (_, at) => ({ run: `r${at}`, test: `t${at}`, asks: asks.includes(at) }))
  const all = new Set(rows(100).map(({ run }) => run))
  const looks = (person: string, ...tests: number[]) => tests.map((at) => ({ person, test: `t${at}` }))

  test('ten, or all of a smaller set', () => {
    expect(toLookAt(rows(100), [], 'olga', all)).toMatchObject({ need: 10, done: 0 })
    expect(toLookAt(rows(4), looks('olga', 1, 2), 'olga', all)).toEqual({ need: 4, done: 2, tests: ['t0', 't1', 't2', 't3'], seen: ['t1', 't2'] })
    expect(toLookAt([...rows(1), { run: 'x', test: null, asks: true }], [], 'olga', all)).toMatchObject({ need: 1 })
  })
  test('whichever they have opened count, and the second person gets others than the first', () => {
    expect(toLookAt(rows(100), looks('olga', 50, 60, 70), 'olga', all)).toEqual({ need: 10, done: 3, tests: ['t0', 't1', 't2', 't3', 't4', 't5', 't6', 't50', 't60', 't70'], seen: ['t50', 't60', 't70'] })
    const second = toLookAt(rows(100), looks('olga', 0, 1, 2, 3, 4, 5, 6, 7, 8, 9), 'omar', all)
    expect(second).toMatchObject({ done: 0, tests: Array.from({ length: 10 }, (_, at) => `t${at + 10}`) })
    // too few for two: then they see the same ones
    expect(toLookAt(rows(12), looks('olga', 0, 1, 2, 3, 4, 5, 6, 7, 8, 9), 'omar', all).tests).toHaveLength(10)
  })
  test('each one that a rule of the area names, however many, and whether or not this person may read it', () => {
    const named = Array.from({ length: 15 }, (_, at) => at * 2)
    expect(toLookAt(rows(100, named), looks('olga', 0, 1), 'olga', all)).toMatchObject({ need: 16, done: 2 })
    const without = toLookAt(rows(20, [3]), [], 'olga', new Set(['r8', 'r9']))
    expect(without).toEqual({ need: 3, done: 0, tests: ['t3', 't8', 't9'], seen: [] })
  })
})
