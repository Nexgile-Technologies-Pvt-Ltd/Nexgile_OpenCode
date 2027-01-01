/** USE-3 (#2467): the time that a question over the company map is about, as its card says it on the day on which it is asked. */
import { describe, expect, test } from 'bun:test'
import { periodOf } from '../ask.ts'

describe('the time of a question', () => {
  const days = 'Days are those of Europe/Berlin. "last month" is 2026-12-01 to 2026-12-31. "this year" is 2026-01-01 to 2026-12-31.'
  test('is said with its days', () => {
    expect(periodOf("SELECT turnover FROM customer WHERE during('last month')", days)).toBe('Last month, 2026-12-01 to 2026-12-31')
    expect(periodOf("select turnover from customer where DURING ( 'this year' )", days)).toBe('This year, 2026-01-01 to 2026-12-31')
  })
  test('that names its days itself is said as it is, and so is one whose days nobody said', () => {
    expect(periodOf("SELECT turnover FROM customer WHERE during('2026-11')", days)).toBe('2026-11')
    expect(periodOf("SELECT turnover FROM customer WHERE during('last week')", days)).toBe('last week')
  })
  test('is not said when there is none, or when there are two', () => {
    expect(periodOf('SELECT turnover FROM customer', days)).toBeNull()
    expect(periodOf("SELECT turnover FROM customer WHERE during('last month') OR during('this year')", days)).toBeNull()
    expect(periodOf("SELECT turnover FROM customer WHERE during('last month') AND during('last month')", days)).toBe('Last month, 2026-12-01 to 2026-12-31')
  })
})
