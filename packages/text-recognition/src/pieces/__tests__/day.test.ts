import { expect, test } from 'bun:test'
import { dayIn } from '../day.ts'

test.each([
  ['EINGEGANGEN 07 AUG 2026', '2026-08-07'], ['PAID 22.07.2027 Front desk', '2027-07-22'], ['CHECKED 2026-07-12', '2026-07-12'], ['GEBUCHT 23 DEZ 2027', '2027-12-23'], ['14. März 2026', '2026-03-14'],
])('%s', (text, day) => expect(dayIn(text)).toBe(day))
test.each(['RECEIVED', '', '31.02.2026', '99.99.2026', 'Order 4711/2026'])('no day in "%s"', (text) => expect(dayIn(text)).toBeNull())
test('a day that can be two is said by nobody', () => expect(dayIn('03/04/2026')).toBeNull())
