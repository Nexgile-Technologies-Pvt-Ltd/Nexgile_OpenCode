/** What the usual programs print at the end of their tests, as they do it today. */
import { expect, test } from 'bun:test'
import { testsIn } from '../tests-run.ts'

test.each([
  ['node --test', '# tests 3\n# suites 0\n# pass 2\n# fail 1\n# cancelled 0\n', { passed: 2, failed: 1 }],
  ['node --test at a terminal', 'ℹ tests 14\nℹ pass 14\nℹ fail 0\n', { passed: 14, failed: 0 }],
  ['jest', 'Test Suites: 1 failed, 3 passed, 4 total\nTests:       2 failed, 12 passed, 14 total\nTime:        1.2 s\n', { passed: 12, failed: 2 }],
  ['vitest with colours', ' Test Files  \x1b[32m2 passed\x1b[39m (2)\n      Tests  \x1b[32m14 passed\x1b[39m (14)\n', { passed: 14, failed: 0 }],
  ['pytest', '=================== 1 failed, 13 passed in 0.12s ===================\n', { passed: 13, failed: 1 }],
  ['pytest, all of them red', '=== 3 failed in 0.02s ===', { passed: 0, failed: 3 }],
  ['unittest', '..F\n----\nRan 14 tests in 0.001s\n\nFAILED (failures=1, errors=2)\n', { passed: 11, failed: 3 }],
  ['unittest, all green', 'Ran 1 test in 0.001s\r\n\r\nOK\r\n', { passed: 1, failed: 0 }],
  ['Maven', 'Tests run: 3, Failures: 0, Errors: 0, Skipped: 0\nTests run: 14, Failures: 1, Errors: 1, Skipped: 0\n', { passed: 12, failed: 2 }],
  ['mocha', '  14 passing (12ms)\n  1 failing\n', { passed: 14, failed: 1 }],
  ['cargo', 'test result: ok. 14 passed; 0 failed; 0 ignored; 0 measured\n', { passed: 14, failed: 0 }],
  ['bun', ' 14 pass\n 0 fail\n 30 expect() calls\n', { passed: 14, failed: 0 }],
  ['a commit', '6170261 The price\n\n src/price.js | 2 +-\n 2 files changed, 2 insertions(+), 1 deletion(-)\n', null],
  ['a text about it', 'The bypass 4 passes a password. 3 fail2ban rules\n', null],
  ['nothing', '', null],
])('the end of %s', (_, output, said) => {
  expect(testsIn(output)).toEqual(said)
})

test('an output of a megabyte is read at once', () => {
  const from = performance.now()
  expect(testsIn(`${'12 1 (2 | 3, '.repeat(80_000)}\n# pass 3\n`)).toEqual({ passed: 3, failed: 0 })
  expect(performance.now() - from).toBeLessThan(500)
})
