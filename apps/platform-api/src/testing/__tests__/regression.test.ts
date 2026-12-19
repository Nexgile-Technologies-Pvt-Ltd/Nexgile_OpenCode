/**
 * TST-7: the pure parts of **Create regression test** (`testing/regression.ts`): the title, the expected behaviour a
 * bug's description states, the steps and the description. The route is tested on PostgreSQL in
 * `regression.integration.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { expectedOfBug, REGRESSION_TITLE_END, regressionDescription, regressionSteps, regressionTitle } from '../regression.ts'

describe('regressionTitle', () => {
  test("the bug's title without its end punctuation, then 'stays fixed'", () => {
    expect(regressionTitle({ title: 'Dark mode is lost after a reload.', description: 'x' })).toBe('Dark mode is lost after a reload stays fixed')
    expect(regressionTitle({ title: '  Coupon ignored?!  ', description: 'x' })).toBe('Coupon ignored stays fixed')
  })

  test("an untitled bug takes its description's first line; nothing at all is 'The bug'", () => {
    expect(regressionTitle({ title: '', description: '\n\n## Dark mode resets\n\nmore' })).toBe('Dark mode resets stays fixed')
    expect(regressionTitle({ title: '', description: '...' })).toBe('The bug stays fixed')
  })

  test('at most 300 code points: the bug title is cut with an ellipsis, never the ending; emoji count as one', () => {
    for (const title of ['a'.repeat(300), '🌙'.repeat(300), `${'b'.repeat(287)}.`]) {
      const out = regressionTitle({ title, description: 'x' })
      expect([...out].length).toBeLessThanOrEqual(300)
      expect(out.endsWith(REGRESSION_TITLE_END)).toBe(true)
    }
    expect(regressionTitle({ title: '🌙'.repeat(300), description: 'x' })).toBe(`${'🌙'.repeat(287)}…${REGRESSION_TITLE_END}`)
    // one that fits stays whole
    const fits = 'c'.repeat(300 - REGRESSION_TITLE_END.length)
    expect(regressionTitle({ title: fits, description: 'x' })).toBe(`${fits}${REGRESSION_TITLE_END}`)
  })
})

describe('expectedOfBug', () => {
  test('a label on its line, with the lines after it up to a blank line, a label or a heading', () => {
    expect(expectedOfBug('It goes light.\n\nExpected: it stays dark')).toBe('it stays dark')
    expect(expectedOfBug('Expected result: it stays dark\nafter every reload\n\nActual: light')).toBe('it stays dark\nafter every reload')
    expect(expectedOfBug('**Expected result:** the page stays dark 🌙\n**Actual:** it goes light')).toBe('the page stays dark 🌙')
    expect(expectedOfBug('__Expected behaviour__: dark\n## Notes\nx')).toBe('dark')
    expect(expectedOfBug('- Expected: dark\n- Actual: light')).toBe('dark')
    expect(expectedOfBug('EXPECTED OUTCOME: Dark')).toBe('Dark')
  })

  test('a heading or a bold line alone: what is under it, a list kept, up to the next heading or label', () => {
    expect(expectedOfBug('Steps\n\n## Expected\n\n- dark\n- no flash\n\n## Actual\n\nlight')).toBe('- dark\n- no flash')
    expect(expectedOfBug('**Expected**\nIt stays dark.\n\nStill dark after two reloads.\n**Actual**\nlight')).toBe('It stays dark.\n\nStill dark after two reloads.')
    expect(expectedOfBug('### Expected result:\nDark\nActual: light')).toBe('Dark')
  })

  test('prose, an empty part, or no part at all: null', () => {
    expect(expectedOfBug('Expected the page to stay dark, but it went light')).toBeNull()
    expect(expectedOfBug('I expected: nothing in particular')).toBeNull()
    expect(expectedOfBug('## Expected\n\n## Actual\nlight')).toBeNull()
    expect(expectedOfBug('Expected:\n\nActual: light')).toBeNull()
    expect(expectedOfBug('')).toBeNull()
    expect(expectedOfBug('It goes light.')).toBeNull()
  })

  test('the first part that says something; Windows line ends; cut to 4,000 characters', () => {
    expect(expectedOfBug('Expected:\r\nDark\r\n\r\nActual: light')).toBe('Dark')
    expect(expectedOfBug('## Expected\n\n## Details\nExpected: dark')).toBe('dark')
    const long = expectedOfBug(`Expected: ${'x'.repeat(5000)}`)!
    expect([...long].length).toBe(4000)
    expect(long.endsWith('…')).toBe(true)
  })
})

describe('regressionSteps', () => {
  const copy = [
    { action: 'Pick dark mode', expected: 'Dark' },
    { action: 'Reload', expected: 'It reloads' },
  ]

  test("the execution's steps with the bug's expected behaviour last, or the step's own when it states none", () => {
    expect(regressionSteps(copy, 'Still dark')).toEqual([copy[0], { action: 'Reload', expected: 'Still dark' }])
    expect(regressionSteps(copy, null)).toEqual(copy)
  })

  test('without an execution (or a copy with no step): one empty step, its expected result filled in when known', () => {
    expect(regressionSteps(null, null)).toEqual([{ action: '', expected: '' }])
    expect(regressionSteps(null, 'Dark')).toEqual([{ action: '', expected: 'Dark' }])
    expect(regressionSteps([], 'Dark')).toEqual([{ action: '', expected: 'Dark' }])
  })

  test('the copy is not changed, and at most 50 steps are taken', () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ action: `a${i}`, expected: `e${i}` }))
    const out = regressionSteps(many, 'Last')
    expect(out).toHaveLength(50)
    expect(out[49]).toEqual({ action: 'a49', expected: 'Last' })
    expect(many[59]).toEqual({ action: 'a59', expected: 'e59' })
  })
})

describe('regressionDescription', () => {
  test("a link to the bug, why the case is there, then the bug's words; within 20,000 characters", () => {
    const text = regressionDescription({ number: 3, description: 'It goes **light**' }, '/o/acme/specs/NEX/tests/bugs/3')
    expect(text).toBe('Guards against [BUG-3](/o/acme/specs/NEX/tests/bugs/3) coming back once it is fixed. Rewrite the title as the behaviour it checks.\n\n## The bug\n\nIt goes **light**')
    const long = regressionDescription({ number: 3, description: '🌙'.repeat(20_000) }, '/o/acme/specs/NEX/tests/bugs/3')
    expect([...long].length).toBe(20_000)
  })
})
