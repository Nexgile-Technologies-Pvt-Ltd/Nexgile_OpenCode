/** SCN-5: numbers that prove a repair, read out of what programs said. */
import { describe, expect, test } from 'bun:test'
import { barriersIn, isOnlyWords, measuredIn, type Measurement, measureWords, unitOf, withMeasurement } from '../measure.ts'

describe('a number that a program printed', () => {
  test('the last one counts, with its unit in the words that people use', () => {
    expect(measuredIn('ok 1\nMEASURED 51 questions\nok 2\nMEASURED 2 queries\n')).toEqual({ value: 2, unit: 'questions' })
    expect(measuredIn('\u001b[32m✓ MEASURED 12,5 ms\u001b[0m')).toEqual({ value: 12.5, unit: 'milliseconds' })
    expect(measuredIn('stdout | "MEASURED 0 rows"')).toEqual({ value: 0, unit: 'rows' })
    expect(measuredIn('MEASURED 7')).toEqual({ value: 7, unit: null })
    expect(measuredIn('MEASURED 7 apples')).toEqual({ value: 7, unit: null })
  })
  test('nothing that only looks like it', () => {
    for (const text of ['', 'measured 51 questions', 'NOT_MEASURED 51 questions', 'MEASURED: 51', 'MEASURED many questions', 'MEASURED\n51 questions']) expect(measuredIn(text), text).toBeNull()
  })
  test('a command that says the number itself', () => {
    expect(['echo "MEASURED 2 questions"', "node -e 'console.log(\"MEASURED 2 rows\")'", 'printf MEASURED\\ 2'].map(isOnlyWords)).toEqual([true, true, true])
    expect(['node tools/count.js', 'npm test -- measured.test.ts'].map(isOnlyWords)).toEqual([false, false])
  })
  test('units', () => {
    expect(['Queries', 'calls', 'KB', 'percent', 'barriers', 'toString', ''].map(unitOf)).toEqual(['questions', 'requests', 'kilobytes', 'percent', 'barriers', null, null])
  })
})

test('the answer of the accessibility checker, and no other', () => {
  expect(barriersIn('Accessibility check of http://localhost:5173/pay (axe-core 4.10.2): 2 rules failed on 5 elements.\n- label')).toEqual({ page: 'http://localhost:5173/pay', barriers: 5 })
  expect(barriersIn('Accessibility check of http://localhost:5173/pay (axe-core 4.10.2): no problems found.')).toEqual({ page: 'http://localhost:5173/pay', barriers: 0 })
  expect(barriersIn('The page has no barriers.')).toBeNull()
})

test('words that go with a number: one line, no secret, not longer than people read', () => {
  const token = ['ghp', '0123456789abcdefghijklmnopqrstuvwxyz'].join('_')
  expect(measureWords(`curl -H "Authorization: Bearer ${token}"\n  http://x.test`, 300)).not.toContain(token)
  expect(measureWords('one page\n\tof  50 orders\u0000', 200)).toBe('one page of 50 orders')
  expect(measureWords('😀'.repeat(300), 200)).toBe(`${'😀'.repeat(199)}…`)
  expect([measureWords(' \n ', 9), measureWords(undefined, 9)]).toEqual([null, null])
})

test('the newest of a finding, a moment and a way counts, and a first "before" is never lost to one that could not be measured', () => {
  const one = (over: Partial<Measurement>): Measurement => ({ finding: 1, moment: 'before', way: 'command', value: 51, unit: 'questions', of: null, by: 'x', passed: true, missing: null, at: '2026-12-31T00:00:00.000Z', ...over })
  const kept = withMeasurement([one({})], one({ value: null, unit: null, missing: 'It does not build.' }))
  expect(kept.map((m) => m.value)).toEqual([51])
  expect(withMeasurement(kept, one({ value: 40 })).map((m) => m.value)).toEqual([40])
  expect(withMeasurement(kept, one({ moment: 'after', value: 2 })).map((m) => m.value)).toEqual([51, 2])
  expect(withMeasurement(kept, one({ finding: 2, value: 9 })).map((m) => m.value)).toEqual([51, 9])
  expect(withMeasurement(Array.from({ length: 40 }, (_, i) => one({ finding: i + 1 })), one({ finding: 99 }))).toHaveLength(40)
})
