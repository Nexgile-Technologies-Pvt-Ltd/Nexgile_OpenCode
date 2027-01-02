/** What is not done yet is late only once its days are over until today (#2481). */
import { describe, expect, test } from 'bun:test'
import { lateByToday } from '../waiting.ts'

const LATE = 'is_missing(paid_on) or days_between(due_on, paid_on) > 14'
const over = (text: string, title = 'Late bills', day = 'due_on'): string => lateByToday(text, { title, day })

describe('a bill that is not paid is late once as many days have passed until today', () => {
  test.each([
    [LATE, '(is_missing(paid_on) and days_between(due_on, today()) > 14) or days_between(due_on, paid_on) > 14'],
    ['days_between(due_on, paid_on) >= 15 or is_missing(paid_on)', 'days_between(due_on, paid_on) >= 15 or (is_missing(paid_on) and days_between(due_on, today()) >= 15)'],
    ['is_missing(order.left_on) or order.left_on > order.promised_on', '(is_missing(order.left_on) and today() > order.promised_on) or order.left_on > order.promised_on'],
    ['promised_on < left_on or is_missing(left_on)', 'promised_on < left_on or (is_missing(left_on) and promised_on < today())'],
    [`not cancelled and (${LATE}) and amount > 0`, 'not cancelled and ((is_missing(paid_on) and days_between(due_on, today()) > 14) or days_between(due_on, paid_on) > 14) and amount > 0'],
    [`100 * count(${LATE}) / count()`, '100 * count((is_missing(paid_on) and days_between(due_on, today()) > 14) or days_between(due_on, paid_on) > 14) / count()'],
  ])('%s', (text, now) => expect(over(text)).toBe(now))
})
test.each(['Overdue bills', 'Overdue amount', 'Überfällige Rechnungen', 'Offene Posten', 'Ueberfaellige Posten', 'Factures impayées', 'Facturas vencidas'])('%s are those that are late now', (title) => {
  expect(over(LATE, title, '')).toBe('is_missing(paid_on) and days_between(due_on, today()) > 14')
  expect(over(`not cancelled and (${LATE})`, title, '')).toBe('not cancelled and (is_missing(paid_on) and days_between(due_on, today()) > 14)')
  expect(over(`not (${LATE})`, title, '')).toBe('not (is_missing(paid_on) and days_between(due_on, today()) > 14)')
  // by the day on which they were due: of what was due in December, what is late now
  expect(over(LATE, title)).toBe('is_missing(paid_on) and days_between(due_on, today()) > 14')
  // a share of each month is one of all that came late in it
  expect(over(`100 * count(${LATE}) / count()`, title)).toContain('or days_between(due_on, paid_on) > 14')
  expect(over(`100 * count(${LATE}) / count()`, title, '')).not.toContain('or days_between(due_on, paid_on) > 14')
})
test('"late" and "opened" say nothing of now', () => { for (const title of ['Late bills', 'Bills paid late', 'Opened accounts', 'Openings']) expect(over(LATE, title, '')).toBe('(is_missing(paid_on) and days_between(due_on, today()) > 14) or days_between(due_on, paid_on) > 14') })
describe('what says something else stays as it is', () => {
  test.each([
    'is_missing(paid_on)', 'is_missing(paid_on) and days_between(due_on, today()) > 14', 'is_missing(valid_until) or valid_until >= today()', 'is_missing(state) or state != "cancelled"', 'is_missing(ends_on) or days_between(today(), ends_on) > 30',
    'is_missing(paid_on) or days_between(due_on, sent_on) > 14', 'is_missing(paid_on) or days_between(due_on, paid_on) <= 14', 'is_missing(paid_on) or is_test or days_between(due_on, paid_on) > 14', 'is_missing(paid_on) or', '',
  ])('%s', (text) => expect(over(text, 'Overdue bills', '')).toBe(text))
})
