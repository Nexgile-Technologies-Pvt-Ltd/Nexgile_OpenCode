import { describe, expect, test } from 'bun:test'
import { type Candidate, drawn, SET_PLANS } from '../plans.ts'

const run = (id: string, more: Partial<Candidate> = {}): Candidate => ({ id, workflow: 'refund', result: 'refunded', uses: ['agent:clerk', 'tool:order'], isMarked: false, isCorrected: false, ...more })

describe('how the runs of a set are drawn', () => {
  const many = Array.from({ length: 90 }, (_, at) => run(`r${at}`))
  const few = [run('no-1', { result: 'refused' }), run('no-2', { result: 'refused', isMarked: true }), run('failed', { result: 'failed' }), run('other', { workflow: 'complaint' })]

  test('by lot: as they come', () => {
    expect(drawn('lot', [...many, ...few]).slice(0, 3)).toEqual(['r0', 'r1', 'r2'])
  })
  test('evenly over results: the small ones are all there before the large one is through', () => {
    const out = drawn('results', [...many, ...few])
    expect(out).toHaveLength(94)
    expect(new Set(out.slice(0, 5))).toEqual(new Set(['r0', 'no-1', 'failed', 'other', 'r1']))
    // the same result of another workflow is another one
    expect(out.slice(0, 6)).toContain('no-2')
  })
  test('evenly over reasons: one of each, and those without a reason count as one', () => {
    expect(drawn('reasons', many.slice(0, 6), new Map([['r1', 'late'], ['r2', 'late'], ['r3', 'late'], ['r4', 'rude']]))).toEqual(['r0', 'r1', 'r4', 'r5', 'r2', 'r3'])
  })
  test('one of each kind of case: workflow, result, agents and tools, in whatever order it used them', () => {
    expect(drawn('kinds', [...many, run('turned', { uses: ['tool:order', 'agent:clerk'] }), run('more', { uses: ['agent:clerk', 'tool:order', 'tool:customer'] }), ...few])).toEqual(['r0', 'more', 'no-1', 'failed', 'other'])
  })
  test('only those of which a person has said something, and only those that a person has corrected', () => {
    const all = [...many, ...few, run('put-right', { isCorrected: true })]
    expect(drawn('marked', all)).toEqual(['no-2'])
    expect(drawn('corrected', all)).toEqual(['put-right'])
  })
  test('nothing in, nothing out, and never the same run twice', () => {
    for (const plan of SET_PLANS) {
      expect(drawn(plan, [])).toEqual([])
      const out = drawn(plan, [...many, ...few])
      expect(new Set(out).size).toBe(out.length)
    }
  })
})
