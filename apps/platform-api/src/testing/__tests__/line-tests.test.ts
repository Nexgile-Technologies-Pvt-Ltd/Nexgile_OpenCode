/** WRK-3: what the tests of a line say together, the worst first. The rest is in line-tests.integration.ts. */
import { describe, expect, test } from 'bun:test'
import type { LineTestCounts } from '@nexgile/platform-client'
import { lineTestState } from '../line-tests.ts'

const counts = (over: Partial<LineTestCounts>): LineTestCounts => ({ active: 0, drafts: 0, failed: 0, blocked: 0, toCheck: 0, notRun: 0, passed: 0, ...over })

describe('the state of a line', () => {
  test('is the worst of its Active tests; a draft counts only alone', () => {
    const all = { active: 5, drafts: 1, failed: 1, blocked: 1, toCheck: 1, notRun: 1, passed: 2 }
    expect(lineTestState(counts(all), true)).toBe('failed')
    expect(lineTestState(counts({ ...all, failed: 0 }), true)).toBe('blocked')
    expect(lineTestState(counts({ ...all, failed: 0, blocked: 0 }), true)).toBe('to_check')
    expect(lineTestState(counts({ ...all, failed: 0, blocked: 0, toCheck: 0 }), true)).toBe('not_run')
    expect(lineTestState(counts({ active: 2, drafts: 3, passed: 2 }), true)).toBe('passed')
    expect(lineTestState(counts({ drafts: 1 }), true)).toBe('draft')
    expect(lineTestState(counts({}), true)).toBe('none')
  })

  test('for somebody who does not see runs says only whether there are tests', () => {
    expect(lineTestState(counts({ active: 1 }), false)).toBe('hidden')
    expect(lineTestState(counts({ drafts: 1 }), false)).toBe('draft')
    expect(lineTestState(counts({}), false)).toBe('none')
  })
})
