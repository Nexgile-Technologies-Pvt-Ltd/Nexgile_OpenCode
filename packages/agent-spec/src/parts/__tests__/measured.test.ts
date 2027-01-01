import { describe, expect, test } from 'bun:test'
import { allowedCost, COST_LINES, COST_OF_ALL_PARTS, TEST_SUITES, TESTS_IN_BOTH_MODES } from '../index.ts'

describe('what was measured with every part on (RDY-2)', () => {
  test('every suite ran in both modes, and nothing is red', () => {
    for (const suite of TEST_SUITES)
      for (const { green, red } of Object.values(TESTS_IN_BOTH_MODES.suites[suite])) {
        expect(green, suite).toBeGreaterThan(0)
        expect(red, suite).toBe(0)
      }
  })

  test('all parts together cost no more than they may', () => {
    for (const line of COST_LINES) {
      const { none, all, allowed } = COST_OF_ALL_PARTS.lines[line]
      expect(none, line).toBeGreaterThan(0)
      expect(allowed, line).toBeCloseTo(allowedCost(line, none), 5)
      expect(all, line).toBeLessThanOrEqual(allowed)
    }
  })

  test('the days are days that have been', () => {
    for (const { on } of [TESTS_IN_BOTH_MODES, COST_OF_ALL_PARTS]) expect(Date.parse(`${on}T00:00:00Z`)).toBeLessThan(Date.now() + 86_400_000)
  })
})
